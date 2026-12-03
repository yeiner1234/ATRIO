// Mercado Pago llama a esta función cada vez que cambia un pago
// Verifica la firma y consulta el pago real en Mercado Pago
// Aprobado con el monto exacto deja el pago pagado y el pedido preparado
// Si el pedido ya estaba cancelado el pago queda por reembolsar
// Rechazado deja el pago fallido y el pedido espera otro intento
// Devuelto deja el pago reembolsado
// En proceso no cambia nada porque llegará otro aviso
// Si la base falla responde 500 y Mercado Pago reenvía el aviso

import { createClient } from 'npm:@supabase/supabase-js@2';

async function firmaValida(req: Request, idPago: string): Promise<boolean> {
  // x-signature llega como ts=1700000000,v1=abc123
  const partes = Object.fromEntries(
    (req.headers.get('x-signature') ?? '').split(',').map((parte) => parte.trim().split('=')),
  );
  const mensaje = `id:${idPago};request-id:${req.headers.get('x-request-id')};ts:${partes.ts};`;

  const clave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(Deno.env.get('MP_WEBHOOK_SECRET')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const firma = await crypto.subtle.sign('HMAC', clave, new TextEncoder().encode(mensaje));
  const firmaHex = [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return firmaHex === partes.v1;
}

// Busca el pago con cada token porque en modo prueba tarjeta, Yape y la página de Mercado Pago usan cuentas distintas
async function consultarPago(idPago: string) {
  const tokens = [
    Deno.env.get('MP_ACCESS_TOKEN'),
    Deno.env.get('MP_ACCESS_TOKEN_YAPE'),
    Deno.env.get('MP_ACCESS_TOKEN_CHECKOUT'),
  ].filter(Boolean);
  for (const token of tokens) {
    const res = await fetch(`https://api.mercadopago.com/v1/payments/${idPago}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) return await res.json();
  }
  return null;
}

function errorBase(mensaje: string, error: unknown) {
  console.error(mensaje, error);
  return new Response(mensaje, { status: 500 });
}

Deno.serve(async (req) => {
  const aviso = await req.json();
  if (aviso.type !== 'payment') return new Response('ignorado');

  const idPago = String(new URL(req.url).searchParams.get('data.id') ?? aviso.data.id).toLowerCase();
  if (!(await firmaValida(req, idPago))) return new Response('firma inválida', { status: 401 });

  const pago = await consultarPago(idPago);
  if (!pago) return new Response('pago no encontrado');

  // Usa la clave de servicio porque el webhook no tiene sesión de usuario
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: pedido, error: errorPedido } = await supabase
    .from('pedidos')
    .select('id, numero, estado, total')
    .eq('numero', pago.external_reference)
    .maybeSingle();
  if (errorPedido) return errorBase('no se pudo leer el pedido', errorPedido);
  if (!pedido) return new Response('pedido no encontrado');

  const aprobado = pago.status === 'approved' && Number(pago.transaction_amount) === Number(pedido.total);
  const rechazado = pago.status === 'rejected' || pago.status === 'cancelled';

  if (aprobado) {
    // Si el pedido ya se canceló el pago llegó tarde y queda por reembolsar
    const estadoPago = pedido.estado === 'cancelado' ? 'por_reembolsar' : 'pagado';
    const { error } = await supabase
      .from('pagos')
      .update({ estado: estadoPago, referencia_externa: idPago })
      .eq('pedido_id', pedido.id)
      .in('estado', ['pendiente', 'fallido', 'pagado']);
    if (error) return errorBase('no se pudo guardar el pago', error);

    if (pedido.estado === 'pendiente_pago') {
      const { error: errorEstado } = await supabase.rpc('cambiar_estado_pedido', {
        p_numero: pedido.numero,
        p_estado_nuevo: 'preparado',
      });
      if (errorEstado) return errorBase('no se pudo confirmar el pedido', errorEstado);
    }
  }

  // El pedido no se cancela aquí para que el cliente pueda reintentar
  // Si nunca paga cancelar_pedidos_sin_pagar lo cancela a los 30 minutos
  // Un aviso de un intento rechazado que llega tarde no pisa un pago ya aprobado
  if (rechazado && pedido.estado === 'pendiente_pago') {
    const { error } = await supabase
      .from('pagos')
      .update({ estado: 'fallido', referencia_externa: idPago })
      .eq('pedido_id', pedido.id)
      .eq('estado', 'pendiente');
    if (error) return errorBase('no se pudo guardar el pago', error);
  }

  // También registra una devolución hecha desde el panel de Mercado Pago
  if (pago.status === 'refunded') {
    const { error } = await supabase
      .from('pagos')
      .update({ estado: 'reembolsado' })
      .eq('pedido_id', pedido.id);
    if (error) return errorBase('no se pudo guardar el reembolso', error);
  }

  return new Response('ok');
});
