import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { supabase } from '@/lib/supabase';
import type { DatosTarjeta } from '@/types';

const MERCADO_PAGO = 'https://api.mercadopago.com';
const CLAVE_PUBLICA = process.env.EXPO_PUBLIC_MP_PUBLIC_KEY;

function requerirSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase no está configurado en este entorno (faltan EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).',
    );
  }
  return supabase;
}

// Pide a crear-pago que cobre con el token y avisa si no se aprobó
async function cobrar(cuerpo: object, mensajeRechazo: string) {
  const { data, error } = await requerirSupabase().functions.invoke('crear-pago', { body: cuerpo });
  if (data?.enProceso) throw new Error('Tu pago está en proceso. Revisa tu pedido en unos minutos.');
  if (error || !data?.aprobado) throw new Error(mensajeRechazo);
}

// La app cambia los datos del cliente por un token de un solo uso y el servidor cobra con ese token
export const servicioMercadoPago = {
  async pagarConTarjeta(numero: string, tarjeta: DatosTarjeta): Promise<void> {
    // Los primeros 6 dígitos dicen si es Visa, Mastercard u otra
    const busqueda = await fetch(
      `${MERCADO_PAGO}/v1/payment_methods/search?public_key=${CLAVE_PUBLICA}&bins=${tarjeta.numero.slice(0, 6)}`,
    );
    const tipo = (await busqueda.json()).results?.[0];
    if (!tipo) throw new Error('No reconocemos esta tarjeta.');

    const [mes, anio] = tarjeta.vencimiento.split('/');
    const respuesta = await fetch(`${MERCADO_PAGO}/v1/card_tokens?public_key=${CLAVE_PUBLICA}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        card_number: tarjeta.numero,
        expiration_month: Number(mes),
        expiration_year: 2000 + Number(anio),
        security_code: tarjeta.cvv,
        cardholder: { name: tarjeta.titular.trim(), identification: { type: 'DNI', number: tarjeta.dni } },
      }),
    });
    const token = await respuesta.json();
    if (!respuesta.ok || !token.id) throw new Error('Revisa los datos de la tarjeta.');

    await cobrar(
      { numero, metodo: 'tarjeta', token: token.id, tipoTarjeta: tipo.id, emisor: tipo.issuer?.id, dni: tarjeta.dni },
      'La tarjeta fue rechazada.',
    );
  },

  async pagarConYape(numero: string, celular: string, codigo: string): Promise<void> {
    const respuesta = await fetch(`${MERCADO_PAGO}/platforms/pci/yape/v1/payment?public_key=${CLAVE_PUBLICA}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: celular, otp: codigo, requestId: `${Date.now()}-${Math.random()}` }),
    });
    const token = await respuesta.json();
    if (!respuesta.ok || !token.id) throw new Error('El celular o el código de Yape no son válidos.');

    await cobrar({ numero, metodo: 'yape', token: token.id }, 'Yape rechazó el pago.');
  },

  // Abre la página de Mercado Pago y al volver revisa si el pedido se pagó
  async pagarConMercadoPago(numero: string): Promise<void> {
    const urlRetorno = Linking.createURL('confirmacion');
    const { data, error } = await requerirSupabase().functions.invoke('crear-pago', {
      body: { numero, metodo: 'mercado_pago', urlRetorno },
    });
    if (data?.aprobado) return;
    if (error || !data?.urlPago) throw new Error('No se pudo abrir Mercado Pago.');

    await WebBrowser.openAuthSessionAsync(data.urlPago, urlRetorno);

    await cobrar({ numero, metodo: 'mercado_pago', revisar: true }, 'El pago en Mercado Pago no se completó.');
  },

  // Devuelve el dinero de un pago por reembolsar y solo lo usa el administrador
  async reembolsar(numero: string): Promise<void> {
    const { data, error } = await requerirSupabase().functions.invoke('reembolsar-pago', { body: { numero } });
    if (error) {
      // Si la función respondió con un mensaje se muestra ese mensaje
      const detalle = await error.context?.json?.().catch(() => null);
      throw new Error(detalle?.error ?? 'No se pudo hacer el reembolso.');
    }
    if (!data?.reembolsado) throw new Error(data?.error ?? 'No se pudo hacer el reembolso.');
  },
};
