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

function requerirClavePublica(): string {
  if (!CLAVE_PUBLICA) throw new Error('Los pagos no están configurados en esta versión de la app.');
  return CLAVE_PUBLICA;
}

// Mercado Pago respondió que no aprobó el pago, así que no se cobró nada
export class PagoRechazado extends Error {}

// Token de un solo uso que reemplaza los datos de la tarjeta o de Yape
export interface TokenPago {
  metodo: 'tarjeta' | 'yape';
  token: string;
  tipoTarjeta?: string;
  emisor?: string;
  dni?: string;
}

// Pide a crear-pago que cobre con el token y avisa si no se aprobó
async function cobrar(numero: string, pago: TokenPago, mensajeRechazo: string, dispositivo?: string | null) {
  const { data, error } = await requerirSupabase().functions.invoke('crear-pago', {
    body: { numero, ...pago, dispositivo: dispositivo ?? undefined },
  });
  if (error) {
    const detalle = await error.context?.json?.().catch(() => null);
    // Mercado Pago no aceptó la solicitud, así que tampoco se cobró nada
    if (detalle?.sinCobro) throw new PagoRechazado(mensajeRechazo);
    throw new Error(detalle?.error ?? mensajeRechazo);
  }
  if (data?.enProceso) throw new Error('Tu pago está en proceso. Revisa tu pedido en unos minutos.');
  if (!data?.aprobado) throw new PagoRechazado(data?.motivo ?? mensajeRechazo);
}

// La app cambia los datos del cliente por un token de un solo uso y el servidor cobra con ese token
export const servicioMercadoPago = {
  async tokenizarTarjeta(tarjeta: DatosTarjeta): Promise<TokenPago> {
    const clave = requerirClavePublica();
    // Los primeros 6 dígitos dicen si es Visa, Mastercard u otra, y si es crédito o débito
    const busqueda = await fetch(
      `${MERCADO_PAGO}/v1/payment_methods/search?public_key=${clave}&bins=${tarjeta.numero.slice(0, 6)}&marketplace=NONE&status=active`,
    );
    const resultados: { id: string; payment_type_id: string; issuer?: { id: number | string } }[] =
      (await busqueda.json()).results ?? [];
    const tipo = resultados.find((r) => r.payment_type_id === 'credit_card' || r.payment_type_id === 'debit_card');
    if (!tipo) throw new Error('No reconocemos esta tarjeta.');

    const [mes, anio] = tarjeta.vencimiento.split('/');
    const respuesta = await fetch(`${MERCADO_PAGO}/v1/card_tokens?public_key=${clave}`, {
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

    return {
      metodo: 'tarjeta',
      token: token.id,
      tipoTarjeta: tipo.id,
      emisor: tipo.issuer?.id != null ? String(tipo.issuer.id) : undefined,
      dni: tarjeta.dni,
    };
  },

  async tokenizarYape(celular: string, codigo: string): Promise<TokenPago> {
    const clave = requerirClavePublica();
    const idSolicitud = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const respuesta = await fetch(`${MERCADO_PAGO}/platforms/pci/yape/v1/payment?public_key=${clave}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: celular, otp: codigo, requestId: idSolicitud }),
    });
    const token = await respuesta.json();
    if (!respuesta.ok || !token.id) throw new Error('El celular o el código de Yape no son válidos.');
    return { metodo: 'yape', token: token.id };
  },

  async cobrarPedido(numero: string, pago: TokenPago, dispositivo?: string | null): Promise<void> {
    const mensaje = pago.metodo === 'yape' ? 'Yape rechazó el pago.' : 'La tarjeta fue rechazada.';
    await cobrar(numero, pago, mensaje, dispositivo);
  },

  async pagarConTarjeta(numero: string, tarjeta: DatosTarjeta, dispositivo?: string | null): Promise<void> {
    const pago = await servicioMercadoPago.tokenizarTarjeta(tarjeta);
    await servicioMercadoPago.cobrarPedido(numero, pago, dispositivo);
  },

  async pagarConYape(numero: string, celular: string, codigo: string, dispositivo?: string | null): Promise<void> {
    const pago = await servicioMercadoPago.tokenizarYape(celular, codigo);
    await servicioMercadoPago.cobrarPedido(numero, pago, dispositivo);
  },

  // Abre la página de Mercado Pago y al volver revisa si el pedido se pagó
  async pagarConMercadoPago(numero: string): Promise<void> {
    // El retorno abre el detalle del pedido, así la app siempre muestra el pedido correcto
    const urlRetorno = Linking.createURL(`pedido/${numero}`);
    const { data, error } = await requerirSupabase().functions.invoke('crear-pago', {
      body: { numero, metodo: 'mercado_pago', urlRetorno },
    });
    if (data?.aprobado) return;
    if (error || !data?.urlPago) throw new Error('No se pudo abrir Mercado Pago.');

    const resultado = await WebBrowser.openAuthSessionAsync(data.urlPago, urlRetorno);
    // Mercado Pago agrega el estado del pago a la dirección de retorno
    const parametros = resultado.type === 'success' ? Linking.parse(resultado.url).queryParams : null;
    const estadoRetorno = parametros?.collection_status ?? parametros?.status;
    const pagoIniciado = estadoRetorno === 'approved' || estadoRetorno === 'pending' || estadoRetorno === 'in_process';

    // Mercado Pago tarda unos segundos en listar un pago recién hecho, así que se revisa varias veces
    for (let intento = 0; intento < (pagoIniciado ? 4 : 1); intento++) {
      if (intento > 0) await new Promise((listo) => setTimeout(listo, 2500));
      const { data: revision, error: errorRevision } = await requerirSupabase().functions.invoke('crear-pago', {
        body: { numero, metodo: 'mercado_pago', revisar: true },
      });
      if (revision?.aprobado) return;
      if (errorRevision && !pagoIniciado) throw new Error('No se pudo revisar el pago en Mercado Pago.');
    }

    // Si Mercado Pago dijo que pagó, el pedido queda pendiente y el webhook lo confirma
    if (pagoIniciado) throw new Error('Tu pago se está confirmando. Revisa tu pedido en unos minutos.');
    // Se cerró la página sin pagar; si paga después, el webhook deja ese pago por reembolsar
    throw new PagoRechazado('El pago en Mercado Pago no se completó.');
  },
};
