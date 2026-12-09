import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BotonPrimario } from '@/components/common/BotonPrimario';
import { ResumenCarrito } from '@/components/cart/ResumenCarrito';
import { FilaResumenItem } from '@/components/checkout/FilaResumenItem';
import { TarjetaDireccion } from '@/components/checkout/TarjetaDireccion';
import { EncabezadoPantalla } from '@/components/common/EncabezadoPantalla';
import { EstadoVacio } from '@/components/common/EstadoVacio';
import { PagarPedidoPendiente } from '@/components/pago/PagarPedidoPendiente';
import { AccionesReembolso } from '@/components/admin/AccionesReembolso';
import { nombreEstadoPago } from '@/data/estadosPago';
import type { NombreColor } from '@/constants/colors';
import { useTema } from '@/hooks/useTema';
import { ESPACIO, MEDIDAS, RADIO, TIPOGRAFIA } from '@/constants/theme';
import { useAuth } from '@/context/AuthContext';
import { nombreEstadoPedido, siguientesEstados } from '@/data/estadosPedido';
import { nombreMetodoPago } from '@/data/metodosPago';
import { servicioPedidos } from '@/services/servicioPedidos';
import type { CambioEstado, EstadoPedido, Pedido } from '@/types';

function TituloSeccion({ texto }: { texto: string }) {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  return <Text style={styles.tituloSeccion}>{texto}</Text>;
}

function formatearFecha(fecha: string) {
  return new Date(fecha).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' });
}

function FilaSeguimiento({ texto, fecha }: { texto: string; fecha: string }) {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  return (
    <View style={styles.filaSeguimiento}>
      <View style={styles.punto} />
      <Text style={styles.texto}>{texto}</Text>
      <Text style={styles.fechaSeguimiento}>{formatearFecha(fecha)}</Text>
    </View>
  );
}

export default function PantallaDetallePedido() {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  const { numero } = useLocalSearchParams<{ numero: string }>();
  const { usuario, listo: sesionLista } = useAuth();
  const esAdministrador = usuario?.rol === 'administrador';

  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [historial, setHistorial] = useState<CambioEstado[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cambiandoEstado, setCambiandoEstado] = useState(false);

  const cargarPedido = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      // Al volver de la página de pago la sesión puede tardar en llegar a la base,
      // así que si no aparece se reintenta antes de decir que no existe
      for (let intento = 0; intento < 3; intento++) {
        if (intento > 0) await new Promise((listo) => setTimeout(listo, 1500));
        const [pedidoLeido, historialLeido] = await Promise.all([
          servicioPedidos.obtenerPedido(numero),
          servicioPedidos.obtenerHistorial(numero),
        ]);
        if (pedidoLeido) {
          setPedido(pedidoLeido);
          setHistorial(historialLeido);
          return;
        }
      }
      setPedido(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el pedido.');
    } finally {
      setCargando(false);
    }
  }, [numero]);

  // Espera a que la sesión esté restaurada para que la base reconozca al cliente
  useEffect(() => {
    if (!sesionLista) return;
    void cargarPedido();
  }, [cargarPedido, sesionLista]);

  // Al volver a la app desde la página de pago se relee en silencio para mostrar el pago confirmado
  useEffect(() => {
    const suscripcion = AppState.addEventListener('change', (estado) => {
      if (estado !== 'active') return;
      Promise.all([servicioPedidos.obtenerPedido(numero), servicioPedidos.obtenerHistorial(numero)])
        .then(([pedidoLeido, historialLeido]) => {
          if (pedidoLeido) setPedido(pedidoLeido);
          setHistorial(historialLeido);
        })
        .catch(() => undefined);
    });
    return () => suscripcion.remove();
  }, [numero]);

  if (cargando) {
    return (
      <SafeAreaView style={[styles.pantalla, styles.centrado]}>
        <ActivityIndicator color={colores.tinta} />
      </SafeAreaView>
    );
  }

  if (error) {
    return (
      <SafeAreaView style={styles.pantalla} edges={['top']}>
        <EncabezadoPantalla titulo="Pedido" conBotonVolver />
        <EstadoVacio
          icono="alert-circle-outline"
          titulo="No se pudo cargar el pedido"
          descripcion={error}
          textoBoton="REINTENTAR"
          alPresionarBoton={cargarPedido}
        />
      </SafeAreaView>
    );
  }

  if (!pedido) {
    return (
      <SafeAreaView style={styles.pantalla} edges={['top']}>
        <EncabezadoPantalla titulo="Pedido" conBotonVolver />
        <EstadoVacio
          titulo="No encontramos este pedido"
          textoBoton="VER MIS PEDIDOS"
          alPresionarBoton={() => router.replace('/pedidos')}
        />
      </SafeAreaView>
    );
  }

  async function cambiarEstado(estado: EstadoPedido) {
    if (!pedido || cambiandoEstado) return;
    setCambiandoEstado(true);
    try {
      setPedido(await servicioPedidos.cambiarEstado(pedido.numero, estado));
      setHistorial(await servicioPedidos.obtenerHistorial(pedido.numero));
    } catch (err) {
      Alert.alert('No se pudo cambiar el estado', err instanceof Error ? err.message : '');
      cargarPedido();
    } finally {
      setCambiandoEstado(false);
    }
  }

  // El cliente puede cancelar mientras el pedido no haya salido
  const clientePuedeCancelar =
    !esAdministrador && (pedido.estado === 'pendiente_pago' || pedido.estado === 'preparado');

  function confirmarCancelacion() {
    Alert.alert('Cancelar pedido', `¿Seguro que quieres cancelar el pedido ${pedido?.numero}?`, [
      { text: 'No', style: 'cancel' },
      { text: 'Sí, cancelar', style: 'destructive', onPress: () => cambiarEstado('cancelado') },
    ]);
  }

  // Solo los estados a los que se puede pasar desde el actual
  const estadosPermitidos = siguientesEstados[pedido.estado];

  const fecha = formatearFecha(pedido.fecha);

  return (
    <SafeAreaView style={styles.pantalla} edges={['top']}>
      <EncabezadoPantalla titulo={`Pedido ${pedido.numero}`} subtitulo={fecha} conBotonVolver />

      <ScrollView contentContainerStyle={styles.contenido} showsVerticalScrollIndicator={false}>
        <View style={styles.filaEstado}>
          <TituloSeccion texto="ESTADO" />
          <Text style={styles.estado}>{nombreEstadoPedido[pedido.estado]}</Text>
        </View>

        {esAdministrador && estadosPermitidos.length > 0 ? (
          <View style={styles.seccion}>
            <TituloSeccion texto="CAMBIAR A" />
            <View style={styles.opcionesEstado}>
              {estadosPermitidos.map((estado) => (
                <Pressable
                  key={estado}
                  style={[styles.opcionEstado, cambiandoEstado && styles.opcionDeshabilitada]}
                  onPress={() => cambiarEstado(estado)}
                  disabled={cambiandoEstado}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: cambiandoEstado }}
                >
                  <Text style={styles.textoOpcionEstado}>{nombreEstadoPedido[estado]}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.seccion}>
          <TituloSeccion texto="SEGUIMIENTO" />
          <FilaSeguimiento texto="Pedido realizado" fecha={pedido.fecha} />
          {historial.map((cambio) => (
            <FilaSeguimiento key={cambio.fecha} texto={nombreEstadoPedido[cambio.estado]} fecha={cambio.fecha} />
          ))}
        </View>

        <View style={styles.seccion}>
          <TituloSeccion texto={`PRODUCTOS (${pedido.items.length})`} />
          {pedido.items.map((item) => (
            <FilaResumenItem key={item.varianteId} item={item} />
          ))}
        </View>

        <View style={styles.seccion}>
          <TituloSeccion texto="ENTREGA" />
          <Text style={styles.texto}>{pedido.metodoEntrega.nombre}</Text>
          {pedido.direccion ? <TarjetaDireccion direccion={pedido.direccion} /> : null}
        </View>

        <View style={styles.seccion}>
          <TituloSeccion texto="PAGO" />
          <Text style={styles.texto}>
            {nombreMetodoPago(pedido.metodoPago)} · {nombreEstadoPago[pedido.estadoPago]}
          </Text>
          {esAdministrador && pedido.estadoPago === 'por_reembolsar' ? (
            <AccionesReembolso
              numero={pedido.numero}
              metodoPago={pedido.metodoPago}
              total={pedido.resumen.total}
              alTerminar={cargarPedido}
            />
          ) : null}
          {!esAdministrador && pedido.estado === 'pendiente_pago' ? (
            <PagarPedidoPendiente numero={pedido.numero} metodoPago={pedido.metodoPago} alTerminar={cargarPedido} />
          ) : null}
        </View>

        <ResumenCarrito resumen={pedido.resumen} envio={pedido.resumen.envio} />

        {clientePuedeCancelar ? (
          <BotonPrimario
            texto="CANCELAR PEDIDO"
            variante="contorno"
            onPress={confirmarCancelacion}
            cargando={cambiandoEstado}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const crearEstilos = (colores: Record<NombreColor, string>) => StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colores.papel },
  centrado: { alignItems: 'center', justifyContent: 'center' },
  contenido: {
    paddingHorizontal: MEDIDAS.margenLateral,
    paddingBottom: ESPACIO.xxl,
    gap: MEDIDAS.separacionSecciones,
  },
  seccion: { gap: ESPACIO.md },
  filaEstado: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tituloSeccion: {
    fontFamily: TIPOGRAFIA.monoFuerte,
    fontSize: 11,
    letterSpacing: 1.2,
    color: colores.textoSecundario,
  },
  filaSeguimiento: { flexDirection: 'row', alignItems: 'center', gap: ESPACIO.md },
  punto: { width: 8, height: 8, borderRadius: 4, backgroundColor: colores.tinta },
  fechaSeguimiento: {
    marginLeft: 'auto',
    fontFamily: TIPOGRAFIA.mono,
    fontSize: 11,
    color: colores.textoSecundario,
  },
  texto: { fontFamily: TIPOGRAFIA.titulo, fontSize: 14, color: colores.tinta },
  opcionesEstado: { flexDirection: 'row', flexWrap: 'wrap', gap: ESPACIO.sm },
  opcionEstado: {
    paddingHorizontal: ESPACIO.md,
    paddingVertical: ESPACIO.sm,
    borderWidth: 1,
    borderColor: colores.borde,
    borderRadius: RADIO.chip,
    backgroundColor: colores.blanco,
  },
  opcionDeshabilitada: { opacity: 0.5 },
  textoOpcionEstado: { fontFamily: TIPOGRAFIA.mono, fontSize: 12, color: colores.tinta },
  estado: {
    fontFamily: TIPOGRAFIA.mono,
    fontSize: 11,
    letterSpacing: 0.5,
    color: colores.arcilla,
    backgroundColor: colores.arcilla10,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: RADIO.chip,
    overflow: 'hidden',
  },
});