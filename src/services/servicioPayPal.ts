import { supabase } from '@/lib/supabase';

// PayPal no cobra en soles y crear-pago usa el mismo valor
export const SOLES_POR_DOLAR = 3.75;

// PayPal vuelve a esta dirección al terminar y HojaPayPal la detecta antes de abrirla
export const URL_RETORNO_PAYPAL = 'https://github.com/yeiner1234/ATRIO?pago=paypal';

function requerirSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase no está configurado en este entorno (faltan EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).',
    );
  }
  return supabase;
}

export const servicioPayPal = {
  // Devuelve el link de la página de PayPal o null si el pedido ya estaba pagado
  // Con tarjeta PayPal abre directo el formulario de tarjeta
  async pedirPagina(numero: string, conTarjeta: boolean): Promise<string | null> {
    const { data, error } = await requerirSupabase().functions.invoke('crear-pago', {
      body: { numero, metodo: 'paypal', conTarjeta, urlRetorno: URL_RETORNO_PAYPAL },
    });
    if (error || !data) {
      throw new Error('No se pudo abrir PayPal.');
    }
    if (data.aprobado) {
      return null;
    }
    if (!data.urlPago) {
      throw new Error('No se pudo abrir PayPal.');
    }
    return data.urlPago;
  },

  // Pregunta si el cliente terminó de pagar y lanza un error si no
  async revisarPago(numero: string): Promise<void> {
    const { data, error } = await requerirSupabase().functions.invoke('crear-pago', {
      body: { numero, metodo: 'paypal', revisar: true },
    });
    if (error || !data || !data.aprobado) {
      throw new Error('El pago en PayPal no se completó.');
    }
  },
};
