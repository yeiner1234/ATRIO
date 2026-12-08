import type { MetodoPago } from '@/types';

export const metodosPago: { metodo: MetodoPago; nombre: string; descripcion: string }[] = [
  { metodo: 'tarjeta', nombre: 'Tarjeta', descripcion: 'Crédito o débito' },
  { metodo: 'paypal', nombre: 'PayPal', descripcion: 'Tu cuenta PayPal' },
  { metodo: 'contra_entrega', nombre: 'Contra entrega', descripcion: 'Pagas al recibir tu pedido' },
];

// Incluye los métodos que ya no se ofrecen para mostrar bien los pedidos antiguos
const nombres: Record<MetodoPago, string> = {
  tarjeta: 'Tarjeta',
  paypal: 'PayPal',
  yape: 'Yape',
  mercado_pago: 'Mercado Pago',
  contra_entrega: 'Contra entrega',
};

export function nombreMetodoPago(metodo: MetodoPago): string {
  return nombres[metodo] ?? metodo;
}
