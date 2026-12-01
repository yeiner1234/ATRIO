// Cobra un pedido con tarjeta o Yape usando el token que creó la app
// El monto siempre sale de pedidos.total y nunca de la app
// El resultado se guarda al instante y si queda en proceso lo confirma el webhook
// En modo prueba Mercado Pago pide un token distinto para cada método
// En producción MP_ACCESS_TOKEN y MP_ACCESS_TOKEN_YAPE tienen el mismo valor

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CORS_HEADERS } from '../_shared/cors.ts';

interface Solicitud {
  numero: string;
  metodo: 'tarjeta' | 'yape';
  token: string;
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

  const { numero, metodo, token, tipoTarjeta, emisor, dni } = (await req.json()) as Solicitud;
  if (metodo !== 'tarjeta' && metodo !== 'yape') return respuesta({ error: 'Método de pago inválido.' }, 400);

  // Se lee el pedido con la sesión del cliente y RLS solo le deja ver los suyos
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization')! } },
  });
  const { data: usuario } = await supabase.auth.getUser();
  const { data: pedido } = await supabase
    .from('pedidos')
    .select('id, numero, total, estado')
    .eq('numero', numero)
    .maybeSingle();
  if (!usuario.user || !pedido) return respuesta({ error: 'El pedido no existe.' }, 404);

  // Solo se cobra un pedido que todavía espera su pago
  if (pedido.estado !== 'pendiente_pago') return respuesta({ error: 'Este pedido ya no se puede pagar.' }, 409);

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
