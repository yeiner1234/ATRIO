// Cobra un pedido con tarjeta o Yape usando el token que creó la app
// El monto siempre sale de pedidos.total y nunca de la app
// El resultado se guarda al instante y si queda en proceso lo confirma el webhook
// En modo prueba Mercado Pago pide un token distinto para cada método
// En producción MP_ACCESS_TOKEN y MP_ACCESS_TOKEN_YAPE tienen el mismo valor
// Mercado Pago abre su página y usa MP_ACCESS_TOKEN_CHECKOUT del vendedor de prueba

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CORS_HEADERS } from '../_shared/cors.ts';

const MERCADO_PAGO = 'https://api.mercadopago.com';

interface Solicitud {
  numero: string;
  metodo: 'tarjeta' | 'yape' | 'mercado_pago';
  token?: string;
  urlRetorno?: string;
  revisar?: boolean;
  tipoTarjeta?: string;
  emisor?: string;
  dni?: string;
  dispositivo?: string;
}

interface DireccionEntrega {
  direccion?: string;
  distrito?: string;
  referencia?: string;
  destinatario?: string;
  telefono?: string;
}

// Motivos de rechazo de Mercado Pago que el cliente puede entender
const MOTIVOS_RECHAZO: Record<string, string> = {
  cc_rejected_high_risk: 'Mercado Pago rechazó el pago por seguridad. Prueba con otro medio de pago.',
  rejected_high_risk: 'Mercado Pago rechazó el pago por seguridad. Prueba con otro medio de pago.',
  cc_rejected_insufficient_amount: 'La tarjeta no tiene saldo suficiente.',
  rejected_insufficient_amount: 'Tu Yape no tiene saldo suficiente.',
  cc_rejected_bad_filled_security_code: 'El CVV no es correcto.',
  cc_rejected_bad_filled_date: 'La fecha de vencimiento no es correcta.',
  cc_rejected_bad_filled_card_number: 'El número de la tarjeta no es correcto.',
  cc_rejected_bad_filled_other: 'Revisa los datos de la tarjeta.',
  cc_rejected_call_for_authorize: 'Tu banco pide que autorices el pago. Llámalo e intenta de nuevo.',
  cc_rejected_card_disabled: 'La tarjeta no está activa. Actívala con tu banco.',
  cc_rejected_duplicated_payment: 'Ya hiciste un pago igual hace poco.',
  cc_rejected_max_attempts: 'Llegaste al límite de intentos. Usa otra tarjeta.',
  rejected_by_issuer: 'Tu banco o Yape rechazó el pago.',
  rejected_max_attempts: 'Llegaste al límite de intentos con Yape. Intenta más tarde.',
  rejected_card_type_not_allowed: 'Este medio de pago no está permitido.',
};

function respuesta(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function cobrarEnMercadoPago(cuerpo: unknown, idempotencia: string, token: string, dispositivo?: string) {
  const cabeceras: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Idempotency-Key': idempotencia,
  };
  if (dispositivo) cabeceras['X-meli-session-id'] = dispositivo;

  const res = await fetch(`${MERCADO_PAGO}/v1/payments`, {
    method: 'POST',
    headers: cabeceras,
    body: JSON.stringify(cuerpo),
  });
  const datos = await res.json();
  if (!res.ok) {
    console.error('Mercado Pago no aceptó el pago', res.status, JSON.stringify(datos));
    throw new Error(datos.message ?? 'Mercado Pago rechazó la solicitud.');
  }
  return datos;
}

// Crea la página de pago de Mercado Pago para el pedido
async function crearPaginaDePago(pedido: { numero: string; total: number; creado_en: string }, urlRetorno: string) {
  const res = await fetch(`${MERCADO_PAGO}/checkout/preferences`, {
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
      notification_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/webhook-mercadopago`,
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
  const res = await fetch(`${MERCADO_PAGO}/v1/payments/search?external_reference=${encodeURIComponent(pedido.numero)}`, {
    headers: { Authorization: `Bearer ${Deno.env.get('MP_ACCESS_TOKEN_CHECKOUT')}` },
  });
  const datos = await res.json();
  if (!res.ok) throw new Error(datos.message ?? 'No se pudo consultar el pago.');
  const pagos = datos.results ?? [];
  return pagos.find((pago: { status: string; transaction_amount: number }) => {
    return pago.status === 'approved' && Number(pago.transaction_amount) === Number(pedido.total);
  });
}

// Un pago aprobado o en proceso del mismo pedido impide cobrar otra vez
async function tienePagoVigente(numero: string, token: string): Promise<boolean> {
  const res = await fetch(
    `${MERCADO_PAGO}/v1/payments/search?external_reference=${encodeURIComponent(numero)}&sort=date_created&criteria=desc`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) return false;
  const { results } = await res.json();
  return (results ?? []).some((pago: { status: string }) =>
    ['approved', 'authorized', 'in_process', 'pending'].includes(pago.status),
  );
}

// Guarda el resultado de un pago aprobado o rechazado
// Usa la clave de servicio porque el cliente no puede cambiar pagos ni estados
// Si la base falla lanza el error porque el cobro ya se hizo
async function registrarPago(pedido: { id: string; numero: string }, aprobado: boolean, idPago: string) {
  const servidor = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { error } = await servidor
    .from('pagos')
    .update({ estado: aprobado ? 'pagado' : 'fallido', referencia_externa: idPago })
    .eq('pedido_id', pedido.id)
    .in('estado', ['pendiente', 'fallido']);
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

function separarNombre(nombreCompleto: string | null | undefined) {
  const partes = (nombreCompleto ?? '').trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return { nombre: undefined, apellido: undefined };
  if (partes.length === 1) return { nombre: partes[0], apellido: undefined };
  return { nombre: partes.slice(0, -1).join(' '), apellido: partes[partes.length - 1] };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  const { numero, metodo, token, urlRetorno, revisar, tipoTarjeta, emisor, dni, dispositivo } =
    (await req.json()) as Solicitud;
  if (metodo !== 'tarjeta' && metodo !== 'yape' && metodo !== 'mercado_pago') {
    return respuesta({ error: 'Método de pago inválido.' }, 400);
  }
  if (metodo !== 'mercado_pago' && !token) return respuesta({ error: 'Falta el token de pago.' }, 400);
  if (metodo === 'tarjeta' && !tipoTarjeta) return respuesta({ error: 'Falta el tipo de tarjeta.' }, 400);
  if (metodo === 'mercado_pago' && !revisar && !urlRetorno) {
    return respuesta({ error: 'Falta la dirección de retorno.' }, 400);
  }

  // Se lee el pedido con la sesión del cliente y RLS solo le deja ver los suyos
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization')! } },
  });
  const { data: usuario } = await supabase.auth.getUser();
  const { data: pedido } = await supabase
    .from('pedidos')
    .select(`
      id, numero, total, estado, creado_en, datos_entrega,
      pagos ( metodo, estado ),
      items_pedido ( variante_id, nombre_producto, talla, color_nombre, cantidad, precio_unitario )
    `)
    .eq('numero', numero)
    .maybeSingle();
  if (!usuario.user || !pedido) return respuesta({ error: 'El pedido no existe.' }, 404);

  // Solo se cobra un pedido que todavía espera su pago
  if (pedido.estado !== 'pendiente_pago') return respuesta({ error: 'Este pedido ya no se puede pagar.' }, 409);

  // El pedido se paga con el método que eligió el cliente al comprar
  const pagoPedido = Array.isArray(pedido.pagos) ? pedido.pagos[0] : pedido.pagos;
  if (!pagoPedido || pagoPedido.metodo !== metodo) {
    return respuesta({ error: 'Este pedido se paga con otro método.' }, 409);
  }
  if (pagoPedido.estado !== 'pendiente' && pagoPedido.estado !== 'fallido') {
    return respuesta({ error: 'Este pedido ya no se puede pagar.' }, 409);
  }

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
  const tokenAcceso = Deno.env.get(esYape ? 'MP_ACCESS_TOKEN_YAPE' : 'MP_ACCESS_TOKEN')!;

  if (await tienePagoVigente(pedido.numero, tokenAcceso)) {
    return respuesta({ aprobado: false, enProceso: true });
  }

  const { data: perfil } = await supabase
    .from('perfiles')
    .select('nombre, telefono')
    .eq('id', usuario.user.id)
    .maybeSingle();
  const { nombre, apellido } = separarNombre(perfil?.nombre);
  const direccion = (pedido.datos_entrega?.direccion ?? null) as DireccionEntrega | null;
  const telefono = (direccion?.telefono ?? perfil?.telefono ?? '').replace(/\D/g, '');
  const items = (pedido.items_pedido ?? []) as {
    variante_id: string;
    nombre_producto: string;
    talla: string;
    color_nombre: string | null;
    cantidad: number;
    precio_unitario: number;
  }[];

  // Si Mercado Pago no acepta la solicitud no se cobró nada y la app puede cancelar el pedido
  let pago;
  try {
    pago = await cobrarEnMercadoPago(
      {
        token,
        payment_method_id: esYape ? 'yape' : tipoTarjeta,
        issuer_id: esYape ? undefined : emisor,
        transaction_amount: Number(pedido.total),
        installments: 1,
        description: `Pedido ${pedido.numero}`,
        statement_descriptor: 'ATRIO',
        external_reference: pedido.numero,
        notification_url: `${Deno.env.get('SUPABASE_URL')}/functions/v1/webhook-mercadopago`,
        payer: {
          email: usuario.user.email,
          first_name: nombre,
          last_name: apellido,
          identification: dni ? { type: 'DNI', number: dni } : undefined,
        },
        additional_info: {
          items: items.map((item) => ({
            id: item.variante_id,
            title: item.nombre_producto,
            description: [item.nombre_producto, item.talla, item.color_nombre].filter(Boolean).join(' · '),
            category_id: 'fashion',
            quantity: item.cantidad,
            unit_price: Number(item.precio_unitario),
          })),
          payer: {
            first_name: nombre,
            last_name: apellido,
            phone: telefono ? { area_code: '51', number: telefono } : undefined,
            registration_date: usuario.user.created_at,
          },
          shipments: direccion?.direccion
            ? {
                receiver_address: {
                  street_name: direccion.direccion,
                  city_name: direccion.distrito,
                },
              }
            : undefined,
        },
      },
      `${metodo}-${pedido.numero}-${token}`,
      tokenAcceso,
      dispositivo,
    );
  } catch (error) {
    return respuesta({ error: (error as Error).message, sinCobro: true }, 502);
  }

  try {
    const aprobado = pago.status === 'approved';
    const rechazado = pago.status === 'rejected' || pago.status === 'cancelled';
    if (aprobado || rechazado) {
      await registrarPago(pedido, aprobado, String(pago.id));
    }
    if (rechazado) console.warn('Pago rechazado', pedido.numero, pago.id, pago.status_detail);
    // Si no está aprobado ni rechazado está en proceso y el pedido sigue pendiente
    return respuesta({
      aprobado,
      enProceso: !aprobado && !rechazado,
      motivo: rechazado ? MOTIVOS_RECHAZO[pago.status_detail] ?? null : null,
      detalle: rechazado ? pago.status_detail ?? null : null,
    });
  } catch (error) {
    return respuesta({ error: (error as Error).message }, 502);
  }
});
