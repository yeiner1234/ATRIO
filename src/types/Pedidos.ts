import type { EstadoPedido } from './Admin';
import type { DatosPago } from './Checkout';

// Tarjeta y PayPal se cobran con PayPal y contra entrega al recibir
// Yape y Mercado Pago quedan para leer pedidos antiguos
export type MetodoPago = 'tarjeta' | 'paypal' | 'yape' | 'mercado_pago' | 'contra_entrega';

// Mismos valores que el CHECK de la tabla pagos
export type EstadoPago = 'pendiente' | 'pagado' | 'fallido' | 'por_reembolsar' | 'reembolsado';

export interface Pedido extends DatosPago {
  numero: string;
  usuarioId: string | null;
  cliente: string;
  fecha: string;
  metodoPago: MetodoPago;
  estadoPago: EstadoPago;
  estado: EstadoPedido;
}

// Lo que escribe el cliente para pagar con tarjeta
export interface DatosTarjeta {
  numero: string;
  titular: string;
  vencimiento: string;
  cvv: string;
  dni: string;
}

// Una fila del seguimiento con el estado al que pasó el pedido y cuándo
export interface CambioEstado {
  estado: EstadoPedido;
  fecha: string;
}
