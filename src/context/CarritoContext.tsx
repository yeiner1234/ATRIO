import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { useAuth } from '@/context/AuthContext';

import { servicioCupones } from '@/services/servicioCupones';

import { servicioCarrito } from '@/services/servicioCarrito';

import { servicioProductos } from '@/services/servicioProductos';

import {
  CLAVES_ALMACENAMIENTO,
  servicioAlmacenamiento,
} from '@/services/storageService';

import type {
  ItemCarrito,
  Producto,
  ResumenCompra,
} from '@/types';

import { calcularResumenCompra } from '@/utils/precio';

import { buscarVariantePorId } from '@/utils/variantes';

export const CANTIDAD_MINIMA = 1;

export const CANTIDAD_MAXIMA = 20;

interface EstadoCarritoPersistido {
  items: ItemCarrito[];
  codigoCupon: string | null;
}

interface ValorCarritoContext {
  items: ItemCarrito[];
  contador: number;
  cargando: boolean;
  error: string | null;
  codigoCupon: string | null;
  porcentajeDescuento: number;
  resumen: ResumenCompra;
  agregarItem: (
    producto: Producto,
    varianteId: string,
    cantidad?: number
  ) => void;
  quitarItem: (productoId: string, varianteId: string) => void;
  cambiarCantidad: (
    productoId: string,
    varianteId: string,
    cantidad: number
  ) => void;
  vaciarCarrito: () => void;
  limpiarCompraConfirmada: () => void;
  devolverAlCarrito: (lineas: ItemCarrito[]) => void;
  sincronizarCarrito: () => Promise<void>;
  aplicarCupon: (codigo: string) => Promise<boolean>;
  quitarCupon: () => void;
}

export const CarritoContext =
  createContext<ValorCarritoContext | null>(null);

function limitarCantidad(cantidad: number, tope: number): number {
  return Math.max(
    CANTIDAD_MINIMA,
    Math.min(CANTIDAD_MAXIMA, tope, cantidad)
  );
}

function mismaLinea(
  item: ItemCarrito,
  productoId: string,
  varianteId: string
): boolean {
  return (
    item.producto.id === productoId &&
    item.varianteId === varianteId
  );
}

/**
 * Descarta líneas persistidas cuya variante ya no exista
 * (p. ej. carritos guardados con el esquema anterior).
 */
function lineasValidas(items: ItemCarrito[]): ItemCarrito[] {
  return items.filter(
    (item) =>
      buscarVariantePorId(item.producto, item.varianteId) !== undefined
  );
}

/**
 * Al iniciar sesión, lo que se agregó como invitado pasa
 * al carrito de la cuenta y se borra del teléfono.
 * Así ese carrito viejo no vuelve a aparecer si la sesión
 * tarda en restaurarse o se cierra después.
 */
async function pasarCarritoInvitadoACuenta(): Promise<void> {
  const guardado =
    await servicioAlmacenamiento.obtenerDato<EstadoCarritoPersistido>(
      CLAVES_ALMACENAMIENTO.carrito
    );

  const invitados = lineasValidas(guardado?.items ?? []).filter(
    (item) => item.producto.activo !== false
  );

  if (invitados.length > 0) {
    const enCuenta = await servicioCarrito.obtenerItems();

    for (const item of invitados) {
      const existente = enCuenta.find(
        (linea) => linea.varianteId === item.varianteId
      );
      const variante = buscarVariantePorId(
        existente?.producto ?? item.producto,
        item.varianteId
      );

      if (!variante || variante.stock <= 0) continue;

      await servicioCarrito.fijarCantidad(
        item.varianteId,
        limitarCantidad(
          (existente?.cantidad ?? 0) + item.cantidad,
          variante.stock
        )
      );
    }
  }

  if (guardado) {
    await servicioAlmacenamiento.eliminarDato(
      CLAVES_ALMACENAMIENTO.carrito
    );
  }
}

/**
 * Devuelve una función estable que lee el último valor.
 * La ref se actualiza en un efecto, no durante el render.
 */
function useLectorDeValor<T>(valor: T): () => T {
  const ref = useRef(valor);

  useEffect(() => {
    ref.current = valor;
  }, [valor]);

  return useCallback(() => ref.current, []);
}

export function CarritoProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { usuario, listo } = useAuth();

  const [items, setItems] = useState<ItemCarrito[]>([]);
  const [codigoCupon, setCodigoCupon] = useState<string | null>(null);

  const [cuponValidado, setCuponValidado] = useState<{
    codigo: string;
    porcentaje: number;
  } | null>(null);

  const [cargando, setCargando] = useState(true);

  const [pendientes, setPendientes] = useState(0);

  const [usuarioCargado, setUsuarioCargado] = useState<
    string | null | undefined
  >(undefined);

  const [error, setError] = useState<string | null>(null);

  const usuarioId = usuario?.id ?? null;

  /*
   * Las lecturas y escrituras al servidor van en una sola fila
   * para que dos toques seguidos no lleguen en desorden y para que
   * una lectura nunca se adelante a una prenda que se está guardando.
   */
  const [encolar] = useState(() => {
    let cola: Promise<unknown> = Promise.resolve();

    return <T,>(operacion: () => Promise<T>): Promise<T> => {
      const resultado = cola.then(operacion);
      cola = resultado.catch(() => undefined);
      return resultado;
    };
  });

  /*
   * Cuenta los cambios hechos en el teléfono. Si cambia mientras
   * se lee el servidor, esa lectura ya es vieja y no se usa.
   */
  const [cambiosLocales] = useState(() => {
    let version = 0;

    return {
      leer: () => version,
      marcar: () => {
        version += 1;
      },
    };
  });

  const leerDelServidor = useCallback(async () => {
    const version = cambiosLocales.leer();
    const reales = await encolar(() => servicioCarrito.obtenerItems());
    if (version === cambiosLocales.leer()) setItems(reales);
  }, [encolar, cambiosLocales]);

  useEffect(() => {
    if (!listo) return;

    let cancelado = false;

    async function cargar() {
      try {
        if (usuarioId) {
          // En la fila para que dos cargas seguidas no pasen dos veces el carrito de invitado
          await encolar(pasarCarritoInvitadoACuenta);

          const version = cambiosLocales.leer();
          const itemsReales = await encolar(() =>
            servicioCarrito.obtenerItems()
          );

          if (!cancelado) {
            if (version === cambiosLocales.leer()) {
              setItems(itemsReales);
            }
            setError(null);
          }
        } else {
          const guardado =
            await servicioAlmacenamiento.obtenerDato<EstadoCarritoPersistido>(
              CLAVES_ALMACENAMIENTO.carrito
            );

          if (!cancelado) {
            setError(null);

            setItems(
              lineasValidas(guardado?.items ?? [])
            );

            setCodigoCupon(
              guardado?.codigoCupon ?? null
            );
          }
        }
      } catch (err) {
        if (!cancelado) {
          setError(
            err instanceof Error
              ? err.message
              : 'No se pudo cargar el carrito.'
          );
        }
      } finally {
        if (!cancelado) {
          setUsuarioCargado(usuarioId);
          setCargando(false);
        }
      }
    }

    void cargar();

    return () => {
      cancelado = true;
    };
    // Depende del id y no del objeto usuario: editar el perfil no debe recargar el carrito
  }, [usuarioId, listo, encolar, cambiosLocales]);

  useEffect(() => {
    if (
      !listo ||
      usuario ||
      cargando ||
      usuarioCargado !== null
    ) {
      return;
    }

    const aPersistir: EstadoCarritoPersistido = {
      items,
      codigoCupon,
    };

    void servicioAlmacenamiento.guardarDato(
      CLAVES_ALMACENAMIENTO.carrito,
      aPersistir
    );
  }, [
    items,
    codigoCupon,
    usuario,
    listo,
    cargando,
    usuarioCargado,
  ]);

  /*
   * Guarda un cambio local en el servidor.
   * Si falla, se relee el carrito real del servidor.
   */
  const persistir = useCallback(
    (
      operacion: () => Promise<void>,
      mensajeError: string
    ) => {
      cambiosLocales.marcar();
      setPendientes((n) => n + 1);

      encolar(operacion)
        .catch(async (err) => {
          setError(
            err instanceof Error
              ? err.message
              : mensajeError
          );

          try {
            await leerDelServidor();
          } catch {
            /* el error ya quedó a la vista */
          }
        })
        .finally(() =>
          setPendientes((n) => n - 1)
        );
    },
    [encolar, leerDelServidor, cambiosLocales]
  );

  /*
   * Los ítems se leen con useLectorDeValor para que
   * sincronizarCarrito no cambie en cada render.
   * La pantalla la llama al enfocarse y, si dependiera
   * de items, cada refresco volvería a disparar otro refresco.
   */
  const leerItems = useLectorDeValor(items);

  /*
   * Refresco silencioso:
   * no toca cargando, y solo limpia error si leyó el carrito.
   * Si falla la red, el carrito y el error se quedan como estaban.
   * El checkout vuelve a validar igualmente.
   */
  const sincronizarCarrito = useCallback(async () => {
    if (!listo || cargando) return;

    try {
      if (usuario) {
        await leerDelServidor();
        setError(null);

        return;
      }

      /*
       * Invitado: el carrito vive en el dispositivo
       * con una copia de cada producto.
       * Se reemplaza esa copia por la versión actual
       * (activo, precio y variantes).
       * obtenerProductoPorId no filtra inactivos.
       */
      const ids = [
        ...new Set(
          leerItems().map(
            (item) => item.producto.id
          )
        ),
      ];

      if (ids.length === 0) return;

      const frescos = await Promise.all(
        ids.map((id) =>
          servicioProductos.obtenerProductoPorId(id)
        )
      );

      const porId = new Map<string, Producto>();

      for (const producto of frescos) {
        if (producto) {
          porId.set(producto.id, producto);
        }
      }

      setItems((actuales) =>
        lineasValidas(
          actuales.map((item) => {
            const actual = porId.get(
              item.producto.id
            );

            return actual
              ? {
                  ...item,
                  producto: actual,
                }
              : item;
          })
        )
      );
    } catch (err) {
      console.warn(
        'CarritoContext: no se pudo refrescar el carrito.',
        err
      );
    }
  }, [usuario, listo, cargando, leerItems, leerDelServidor]);

  const agregarItem = useCallback(
    (
      producto: Producto,
      varianteId: string,
      cantidad = 1
    ) => {
      const variante = buscarVariantePorId(
        producto,
        varianteId
      );

      if (!variante || variante.stock <= 0) return;

      const previos = items;

      const existente = previos.find((item) =>
        mismaLinea(
          item,
          producto.id,
          varianteId
        )
      );

      const nuevaCantidad = limitarCantidad(
        (existente?.cantidad ?? 0) + cantidad,
        variante.stock
      );

      const siguientes = existente
        ? previos.map((item) =>
            mismaLinea(
              item,
              producto.id,
              varianteId
            )
              ? {
                  ...item,
                  cantidad: nuevaCantidad,
                }
              : item
          )
        : [
            ...previos,
            {
              producto,
              varianteId,
              talla: variante.talla,
              colorId: variante.colorId,
              cantidad: nuevaCantidad,
            },
          ];

      setItems(siguientes);
      setError(null);

      if (!usuario) return;

      persistir(
        () =>
          servicioCarrito.fijarCantidad(
            varianteId,
            nuevaCantidad
          ),
        'No se pudo agregar al carrito.'
      );
    },
    [items, usuario, persistir]
  );

  const quitarItem = useCallback(
    (
      productoId: string,
      varianteId: string
    ) => {
      const previos = items;

      setItems(
        previos.filter(
          (item) =>
            !mismaLinea(
              item,
              productoId,
              varianteId
            )
        )
      );

      setError(null);

      if (!usuario) return;

      persistir(
        () =>
          servicioCarrito.quitarItem(varianteId),
        'No se pudo quitar el producto.'
      );
    },
    [items, usuario, persistir]
  );

  const cambiarCantidad = useCallback(
    (
      productoId: string,
      varianteId: string,
      cantidad: number
    ) => {
      const previos = items;

      if (cantidad < CANTIDAD_MINIMA) {
        setItems(
          previos.filter(
            (item) =>
              !mismaLinea(
                item,
                productoId,
                varianteId
              )
          )
        );

        setError(null);

        if (usuario) {
          persistir(
            () =>
              servicioCarrito.quitarItem(
                varianteId
              ),
            'No se pudo actualizar el carrito.'
          );
        }

        return;
      }

      let cantidadFinal = cantidad;

      const siguientes = previos.map((item) => {
        if (
          !mismaLinea(
            item,
            productoId,
            varianteId
          )
        ) {
          return item;
        }

        const variante = buscarVariantePorId(
          item.producto,
          varianteId
        );

        const tope =
          variante?.stock ?? CANTIDAD_MAXIMA;

        cantidadFinal = limitarCantidad(
          cantidad,
          tope
        );

        return {
          ...item,
          cantidad: cantidadFinal,
        };
      });

      setItems(siguientes);
      setError(null);

      if (!usuario) return;

      persistir(
        () =>
          servicioCarrito.fijarCantidad(
            varianteId,
            cantidadFinal
          ),
        'No se pudo actualizar el carrito.'
      );
    },
    [items, usuario, persistir]
  );

  const vaciarCarrito = useCallback(() => {
    setItems([]);
    setCodigoCupon(null);
    setError(null);

    if (!usuario) return;

    persistir(
      () =>
        servicioCarrito.vaciar(),
      'No se pudo vaciar el carrito.'
    );
  }, [usuario, persistir]);

  /*
   * confirmar_compra ya vació el carrito en servidor.
   * No borrar prendas nuevas agregadas durante el pago.
   */
  const limpiarCompraConfirmada = useCallback(() => {
    cambiosLocales.marcar();
    setItems([]);
    setCodigoCupon(null);
    setCuponValidado(null);
    setError(null);
  }, [cambiosLocales]);

  /*
   * Vuelve a guardar en el servidor las prendas de una compra
   * cuyo pago fue rechazado, porque confirmar_compra ya las quitó.
   */
  const devolverAlCarrito = useCallback(
    (lineas: ItemCarrito[]) => {
      cambiosLocales.marcar();
      setItems(lineas);
      setError(null);

      if (!usuario) return;

      for (const linea of lineas) {
        persistir(
          () =>
            servicioCarrito.fijarCantidad(
              linea.varianteId,
              linea.cantidad
            ),
          'No se pudieron devolver las prendas al carrito.'
        );
      }
    },
    [usuario, persistir, cambiosLocales]
  );

  const aplicarCupon = useCallback(
    async (codigo: string) => {
      const validado =
        await servicioCupones.validar(codigo);

      setCuponValidado(validado);
      setCodigoCupon(validado.codigo);

      return true;
    },
    []
  );

  const quitarCupon = useCallback(
    () => setCodigoCupon(null),
    []
  );

  useEffect(() => {
    if (!codigoCupon || !usuario) return;

    let actual = true;

    servicioCupones
      .validar(codigoCupon)
      .then((c) => {
        if (actual) {
          setCuponValidado(c);
        }
      })
      .catch(() => {
        if (actual) {
          setCuponValidado(null);
        }
      });

    return () => {
      actual = false;
    };
  }, [codigoCupon, usuario, items]);

  const porcentajeDescuento =
    cuponValidado?.codigo === codigoCupon
      ? cuponValidado.porcentaje
      : 0;

  const contador = items.reduce(
    (acc, item) => acc + item.cantidad,
    0
  );

  /*
   * Los productos desactivados no se pueden comprar:
   * no suman al total.
   */
  const resumen = useMemo(
    () =>
      calcularResumenCompra(
        items.filter(
          (item) => item.producto.activo !== false
        ),
        porcentajeDescuento
      ),
    [items, porcentajeDescuento]
  );

  const valor = useMemo<ValorCarritoContext>(
    () => ({
      items,
      contador,
      cargando:
        cargando ||
        pendientes > 0 ||
        !listo ||
        usuarioCargado !==
          (usuario?.id ?? null),
      error,
      codigoCupon,
      porcentajeDescuento,
      resumen,
      agregarItem,
      quitarItem,
      cambiarCantidad,
      vaciarCarrito,
      limpiarCompraConfirmada,
      devolverAlCarrito,
      sincronizarCarrito,
      aplicarCupon,
      quitarCupon,
    }),
    [
      items,
      contador,
      cargando,
      pendientes,
      usuarioCargado,
      usuario?.id,
      listo,
      error,
      codigoCupon,
      porcentajeDescuento,
      resumen,
      agregarItem,
      quitarItem,
      cambiarCantidad,
      vaciarCarrito,
      limpiarCompraConfirmada,
      devolverAlCarrito,
      sincronizarCarrito,
      aplicarCupon,
      quitarCupon,
    ]
  );

  return (
    <CarritoContext.Provider value={valor}>
      {children}
    </CarritoContext.Provider>
  );
}