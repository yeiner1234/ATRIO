import type { MetodoPago } from '@/types';

export const metodosPago: { metodo: MetodoPago; nombre: string; descripcion: string }[] = [
  { metodo: 'tarjeta', nombre: 'Tarjeta', descripcion: 'Crédito o débito' },
  { metodo: 'yape', nombre: 'Yape', descripcion: 'Celular y código de aprobación' },
  { metodo: 'mercado_pago', nombre: 'Mercado Pago', descripcion: 'Página de Mercado Pago' },
  { metodo: 'contra_entrega', nombre: 'Contra entrega', descripcion: 'Pagas al recibir tu pedido' },
];

export function nombreMetodoPago(metodo: MetodoPago): string {
  return metodosPago.find((opcion) => opcion.metodo === metodo)?.nombre ?? metodo;
}
