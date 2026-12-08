// Devuelve el dinero de un pago por reembolsar y al terminar el pago queda reembolsado
// Solo la usa un administrador
// Los pagos de PayPal se devuelven con PayPal y los pedidos antiguos con Mercado Pago
// El efectivo de contra entrega se devuelve en persona

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CORS_HEADERS } from '../_shared/cors.ts';

function respuesta(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Los ids de Mercado Pago son solo números y los de PayPal también tienen letras
function esDeMercadoPago(referencia: string) {
  return /^[0-9]+$/.test(referencia);
}

// Pide a PayPal el permiso para usar su API
async function permisoDePayPal() {
  const credenciales = btoa(`${Deno.env.get('PAYPAL_CLIENT_ID')}:${Deno.env.get('PAYPAL_SECRET')}`);
  const res = await fetch(`${Deno.env.get('PAYPAL_API_URL')}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credenciales}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  const datos = await res.json();
  if (!res.ok) {
    throw new Error('PayPal no aceptó las credenciales.');
  }
  return datos.access_token;
}

// Devuelve todo el cobro de PayPal y responde si quedó devuelto
async function reembolsarEnPayPal(idCobro: string) {
  const token = await permisoDePayPal();
  const res = await fetch(`${Deno.env.get('PAYPAL_API_URL')}/v2/payments/captures/${idCobro}/refund`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': `reembolso-${idCobro}`,
    },
    // Vacío devuelve el monto completo
    body: '{}',
  });
  if (res.ok) {
    return true;
  }
  const detalle = await res.text();
  // Si ya estaba devuelto se toma como hecho
  if (detalle.includes('CAPTURE_FULLY_REFUNDED')) {
    return true;
  }
  console.error('PayPal rechazó el reembolso', idCobro, detalle);
  return false;
}

// Devuelve todo el pago de Mercado Pago y responde si quedó devuelto
async function reembolsarEnMercadoPago(metodo: string, idPago: string) {
  let token = Deno.env.get('MP_ACCESS_TOKEN');
  if (metodo === 'yape') {
    token = Deno.env.get('MP_ACCESS_TOKEN_YAPE');
  }
  if (metodo === 'mercado_pago') {
    token = Deno.env.get('MP_ACCESS_TOKEN_CHECKOUT');
  }
  const res = await fetch(`https://api.mercadopago.com/v1/payments/${idPago}/refunds`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': `reembolso-${idPago}`,
    },
    // Vacío devuelve el monto completo
    body: '{}',
  });
  if (res.ok) {
    return true;
  }
  console.error('Mercado Pago rechazó el reembolso', idPago, await res.text());
  return false;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  const { numero } = (await req.json()) as { numero: string };

  // Con la sesión de quien llama sigue solo si es administrador
  const usuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization')! } },
  });
  const { data: esAdministrador } = await usuario.rpc('es_administrador');
  if (!esAdministrador) {
    return respuesta({ error: 'Solo un administrador puede reembolsar.' }, 403);
  }

  const servidor = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: pedido, error } = await servidor
    .from('pedidos')
    .select('id, pagos ( metodo, estado, referencia_externa )')
    .eq('numero', numero)
    .maybeSingle();
  if (error) {
    return respuesta({ error: 'No se pudo leer el pedido.' }, 500);
  }

  let pago = null;
  if (pedido) {
    pago = Array.isArray(pedido.pagos) ? pedido.pagos[0] : pedido.pagos;
  }
  if (!pedido || !pago || pago.estado !== 'por_reembolsar' || !pago.referencia_externa) {
    return respuesta({ error: 'Este pedido no tiene un pago para reembolsar.' }, 409);
  }
  if (pago.metodo === 'contra_entrega') {
    return respuesta({ error: 'El efectivo se devuelve en persona.' }, 409);
  }

  let panel = 'PayPal';
  let devuelto = false;
  try {
    if (esDeMercadoPago(pago.referencia_externa)) {
      panel = 'Mercado Pago';
      devuelto = await reembolsarEnMercadoPago(pago.metodo, pago.referencia_externa);
    } else {
      devuelto = await reembolsarEnPayPal(pago.referencia_externa);
    }
  } catch (errorReembolso) {
    console.error('No se pudo pedir el reembolso', numero, errorReembolso);
  }
  if (!devuelto) {
    return respuesta({
      error: `${panel} no permitió el reembolso. Devuélvelo desde su panel y usa "Devuelto desde el panel".`,
    }, 502);
  }

  const { error: errorPago } = await servidor
    .from('pagos')
    .update({ estado: 'reembolsado' })
    .eq('pedido_id', pedido.id);
  if (errorPago) {
    console.error('Reembolso hecho, pero no se pudo guardar', numero, errorPago);
    return respuesta({
      error: 'El dinero se devolvió, pero no se pudo actualizar el pago. Usa "Devuelto desde el panel".',
    }, 500);
  }

  return respuesta({ reembolsado: true });
});
