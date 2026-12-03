// Cobra un pedido con tarjeta o Yape usando el token que creó la app
// El monto siempre sale de pedidos.total y nunca de la app
// El resultado se guarda al instante y si queda en proceso lo confirma el webhook
// En modo prueba Mercado Pago pide un token distinto para cada método
// En producción MP_ACCESS_TOKEN y MP_ACCESS_TOKEN_YAPE tienen el mismo valor
// Mercado Pago abre su página y usa MP_ACCESS_TOKEN_CHECKOUT del vendedor de prueba

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CORS_HEADERS } from '../_shared/cors.ts';

interface Solicitud {
  numero: string;
  metodo: 'tarjeta' | 'yape' | 'mercado_pago';
  token?: string;
  urlRetorno?: string;
  revisar?: boolean;
  tipoTarjeta?: string;
  emisor?: string;
  dni?: string;
}

function respuesta(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function cobrarEnMercadoPago(cuerpo: unknown, idempotencia: string, token: string) {
  const res = await fetch('https://api.mercadopago.com/v1/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': idempotencia,
    },
    body: JSON.stringify(cuerpo),
  });
  const datos = await res.json();
  if (!res.ok) throw new Error(datos.message ?? 'Mercado Pago rechazó la solicitud.');
  return datos;
}

// Crea la página de pago de Mercado Pago para el pedido
async function crearPaginaDePago(pedido: { numero: string; total: number; creado_en: string }, urlRetorno: string) {
  const res = await fetch('https://api.mercadopago.com/checkout/preferences', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${Deno.env.get('MP_ACCESS_TOKEN_CHECKOUT')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      items: [{ title: `Pedido ${pedido.numero}`, quantity: 1, unit_price: pedido.total, currency_id: 'PEN' }],
      external_reference: pedido.numero,
      back_urls: { success: urlRetorno, failure: urlRetorno, pending: urlRetorno },
      auto_return: 'approved',
      // Vence junto con el pedido a los 30 minutos
      expires: true,
      expiration_date_to: new Date(Date.parse(pedido.creado_en) + 30 * 60 * 1000).toISOString(),
    }),
  });
  const datos = await res.json();
  if (!res.ok) throw new Error(datos.message ?? 'Mercado Pago no creó la página de pago.');
  return datos.init_point;
}

// Busca un pago aprobado del pedido hecho en la página de Mercado Pago
async function buscarPagoAprobado(pedido: { numero: string; total: number }) {
  const res = await fetch(`https://api.mercadopago.com/v1/payments/search?external_reference=${pedido.numero}`, {
    headers: { Authorization: `Bearer ${Deno.env.get('MP_ACCESS_TOKEN_CHECKOUT')}` },
  });
  const datos = await res.json();
  if (!res.ok) throw new Error(datos.message ?? 'No se pudo consultar el pago.');
  const pagos = datos.results ?? [];
  return pagos.find((pago: { status: string; transaction_amount: number }) => {
    return pago.status === 'approved' && Number(pago.transaction_amount) === Number(pedido.total);
  });
}

// Guarda el resultado de un pago aprobado o rechazado
// Usa la clave de servicio porque el cliente no puede cambiar pagos ni estados
// Si la base falla lanza el error porque el cobro ya se hizo
async function registrarPago(pedido: { id: string; numero: string }, aprobado: boolean, idPago: string) {
  const servidor = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { error } = await servidor
    .from('pagos')
    .update({ estado: aprobado ? 'pagado' : 'fallido', referencia_externa: idPago })
    .eq('pedido_id', pedido.id);
  if (error) throw new Error(`No se pudo guardar el pago ${idPago} del pedido ${pedido.numero}.`);

  if (aprobado) {
    const { error: errorEstado } = await servidor.rpc('cambiar_estado_pedido', {
      p_numero: pedido.numero,
      p_estado_nuevo: 'preparado',
    });
    if (errorEstado) {
      // Si el webhook ya confirmó el pedido no es un error
      const { data: actual } = await servidor.from('pedidos').select('estado').eq('id', pedido.id).single();
      if (actual?.estado !== 'preparado') {
        throw new Error(`El pago ${idPago} se aprobó, pero no se pudo confirmar el pedido ${pedido.numero}.`);
      }
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  const { numero, metodo, token, urlRetorno, revisar, tipoTarjeta, emisor, dni } = (await req.json()) as Solicitud;
  if (metodo !== 'tarjeta' && metodo !== 'yape' && metodo !== 'mercado_pago') {
    return respuesta({ error: 'Método de pago inválido.' }, 400);
  }

  // Se lee el pedido con la sesión del cliente y RLS solo le deja ver los suyos
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization')! } },
  });
  const { data: usuario } = await supabase.auth.getUser();
  const { data: pedido } = await supabase
    .from('pedidos')
    .select('id, numero, total, estado, creado_en')
    .eq('numero', numero)
    .maybeSingle();
  if (!usuario.user || !pedido) return respuesta({ error: 'El pedido no existe.' }, 404);

  // Solo se cobra un pedido que todavía espera su pago
  if (pedido.estado !== 'pendiente_pago') return respuesta({ error: 'Este pedido ya no se puede pagar.' }, 409);

  if (metodo === 'mercado_pago') {
    try {
      // Si el pedido ya se pagó en la página se confirma y no se abre otra
      const pago = await buscarPagoAprobado(pedido);
      if (pago) {
        await registrarPago(pedido, true, String(pago.id));
        return respuesta({ aprobado: true });
      }
      if (revisar) return respuesta({ aprobado: false });
      const urlPago = await crearPaginaDePago(pedido, urlRetorno!);
      return respuesta({ urlPago });
    } catch (error) {
      return respuesta({ error: (error as Error).message }, 502);
    }
  }

  const esYape = metodo === 'yape';
  try {
    const pago = await cobrarEnMercadoPago(
      {
        token,
        payment_method_id: esYape ? 'yape' : tipoTarjeta,
        issuer_id: emisor,
        transaction_amount: pedido.total,
        installments: 1,
        description: `Pedido ${pedido.numero}`,
        statement_descriptor: 'ATRIO',
        external_reference: pedido.numero,
        notification_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/webhook-mercadopago`,
        payer: { email: usuario.user.email, identification: dni ? { type: 'DNI', number: dni } : undefined },
      },
      `${metodo}-${pedido.numero}-${token}`,
      Deno.env.get(esYape ? 'MP_ACCESS_TOKEN_YAPE' : 'MP_ACCESS_TOKEN')!,
    );
    const aprobado = pago.status === 'approved';
    const rechazado = pago.status === 'rejected' || pago.status === 'cancelled';
    if (aprobado || rechazado) {
      await registrarPago(pedido, aprobado, String(pago.id));
    }
    // Si no está aprobado ni rechazado está en proceso y el pedido sigue pendiente
    return respuesta({ aprobado, enProceso: !aprobado && !rechazado });
  } catch (error) {
    return respuesta({ error: (error as Error).message }, 502);
  }
});
