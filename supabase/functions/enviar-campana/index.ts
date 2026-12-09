// Envía una campaña por correo a los clientes que aceptaron promociones
// Solo la usa un administrador desde el panel de campañas
// Los correos salen por Resend: secreto RESEND_API_KEY
// CORREO_REMITENTE es opcional, por ejemplo "ATRIO <ofertas@tudominio.com>"
// Sin dominio verificado Resend solo deja enviar a tu propio correo

import { createClient } from 'npm:@supabase/supabase-js@2';
import { CORS_HEADERS } from '../_shared/cors.ts';

const RESEND = 'https://api.resend.com/emails/batch';
// Resend acepta hasta 100 correos por envío en lote
const TAMANO_LOTE = 100;

function respuesta(cuerpo: unknown, estado = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// Evita que el texto de la campaña se interprete como HTML
function escapar(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function armarHtml(campana: { etiqueta: string; titulo: string; texto_boton: string; imagen_url: string | null }, nombre: string | null) {
  const saludo = nombre ? `Hola ${escapar(nombre.split(' ')[0])},` : 'Hola,';
  const imagen = campana.imagen_url
    ? `<img src="${escapar(campana.imagen_url)}" alt="" style="width:100%;max-width:560px;border-radius:8px;display:block;margin:0 0 24px" />`
    : '';
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f5f3ef;font-family:Helvetica,Arial,sans-serif;color:#1c1b19">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;padding:32px;border-radius:12px">
      <p style="font-size:12px;letter-spacing:2px;margin:0 0 24px">ATRIO</p>
      ${imagen}
      <p style="font-size:11px;letter-spacing:1.5px;color:#6b665e;margin:0 0 8px">${escapar(campana.etiqueta)}</p>
      <h1 style="font-size:26px;font-weight:600;margin:0 0 16px">${escapar(campana.titulo)}</h1>
      <p style="font-size:15px;line-height:1.5;margin:0 0 24px">${saludo} tenemos algo nuevo para ti. Entra a la app ATRIO y toca «${escapar(campana.texto_boton)}» en Inicio.</p>
      <p style="font-size:11px;line-height:1.5;color:#6b665e;margin:32px 0 0">Recibes este correo porque activaste los correos promocionales. Puedes desactivarlos en la app, en Configuración › Correos promocionales.</p>
    </div>
  </body>
</html>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return respuesta({ error: 'Método no permitido.' }, 405);

  const claveResend = Deno.env.get('RESEND_API_KEY');
  if (!claveResend) return respuesta({ error: 'El envío de correos no está configurado.' }, 500);
  const remitente = Deno.env.get('CORREO_REMITENTE') ?? 'ATRIO <onboarding@resend.dev>';

  let campanaId: unknown;
  try {
    ({ campanaId } = await req.json());
  } catch {
    return respuesta({ error: 'Cuerpo inválido.' }, 400);
  }
  if (typeof campanaId !== 'string') return respuesta({ error: 'Falta la campaña.' }, 400);

  // Con la sesión de quien llama sigue solo si es administrador
  const usuario = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization')! } },
  });
  const { data: esAdministrador } = await usuario.rpc('es_administrador');
  if (!esAdministrador) return respuesta({ error: 'Solo un administrador puede enviar campañas.' }, 403);

  // Los correos están en auth.users, que solo se lee con la clave de servicio
  const servidor = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: campana, error: errorCampana } = await servidor
    .from('campanas')
    .select('etiqueta, titulo, texto_boton, imagen_url')
    .eq('id', campanaId)
    .maybeSingle();
  if (errorCampana) return respuesta({ error: 'No se pudo leer la campaña.' }, 500);
  if (!campana) return respuesta({ error: 'La campaña no existe.' }, 404);

  const { data: perfiles, error: errorPerfiles } = await servidor
    .from('perfiles')
    .select('id, nombre')
    .eq('acepta_promociones', true);
  if (errorPerfiles) return respuesta({ error: 'No se pudieron leer los clientes.' }, 500);
  if (!perfiles || perfiles.length === 0) return respuesta({ enviados: 0, destinatarios: 0 });

  const destinatarios = (
    await Promise.all(
      perfiles.map(async (perfil) => {
        const { data } = await servidor.auth.admin.getUserById(perfil.id);
        const correo = data?.user?.email;
        return correo ? { correo, nombre: perfil.nombre as string | null } : null;
      }),
    )
  ).filter((d): d is { correo: string; nombre: string | null } => d !== null);

  let enviados = 0;
  for (let i = 0; i < destinatarios.length; i += TAMANO_LOTE) {
    const lote = destinatarios.slice(i, i + TAMANO_LOTE).map((d) => ({
      from: remitente,
      to: [d.correo],
      subject: `${campana.titulo} · ATRIO`,
      html: armarHtml(campana, d.nombre),
    }));
    const res = await fetch(RESEND, {
      method: 'POST',
      headers: { Authorization: `Bearer ${claveResend}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(lote),
    });
    if (!res.ok) {
      console.error('Resend rechazó el envío', res.status, await res.text());
      return respuesta(
        { error: 'El servicio de correo rechazó el envío.', enviados, destinatarios: destinatarios.length },
        502,
      );
    }
    enviados += lote.length;
  }

  return respuesta({ enviados, destinatarios: destinatarios.length });
});
