import { useEffect, useState } from 'react';
import { servicioProductos } from '@/services/servicioProductos';
import type { Categoria } from '@/types';

export function useEstadoCategorias() {
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [cargando, setCargando] = useState(true);

  useEffect(() => {
    let cancelado = false;
    servicioProductos
      .obtenerCategorias()
      .then((categoriasCargadas) => {
        if (!cancelado) setCategorias(categoriasCargadas);
      })
      .catch((err) => {
        if (!cancelado) {
          console.error('useCategorias: no se pudieron cargar las categorías.', err);
        }
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
  }, []);

  return { categorias, cargando };
}

export function useCategorias() {
  return useEstadoCategorias().categorias;
}
