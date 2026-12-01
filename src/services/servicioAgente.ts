import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { OrigenAsistente, ProductoChatResultado } from '@/types';

const TIMEOUT_MS = 20000;

function requerirSupabase() {
  if (!supabase) {
    throw new Error(
      'Supabase no está configurado en este entorno (faltan EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).',
    );
  }
  return supabase;
}

export interface MensajeHistorial {
  rol: 'usuario' | 'asistente';
  texto: string;
}

export interface RespuestaAgente {
  respuesta: string;
  productos?: ProductoChatResultado[];
}

interface RespuestaEdgeFunction {
  respuesta?: string;
  productos?: ProductoChatResultado[];
  error?: string;
}


export const servicioAgente = {
  async enviarMensaje(datos: {
    mensaje: string;
    historial: MensajeHistorial[];
    origen: OrigenAsistente;
  }): Promise<RespuestaAgente> {
    const cliente = requerirSupabase();

    const { data, error } = await cliente.functions.invoke<RespuestaEdgeFunction>('agente-atrio', {
      body: {
        mensaje: datos.mensaje,
        historial: datos.historial,
        origen: datos.origen,
      },
      timeout: TIMEOUT_MS,
    });

    if (error) {
      if (error.message === 'Failed to fetch' || error.name === 'FunctionsFetchError') {
        throw new Error('No se pudo contactar al asistente. Revisa tu conexión a internet.');
      }
      
      if (error instanceof FunctionsHttpError) {
        const respuesta = error.context as Response | undefined;
        const estado = respuesta?.status;
        let mensajeFuncion: string | undefined;
        try {
          mensajeFuncion = ((await respuesta?.json()) as RespuestaEdgeFunction | undefined)?.error;
        } catch {
          
        }
        throw new Error(
          `${mensajeFuncion ?? 'El asistente no pudo responder.'}${estado ? ` (código ${estado})` : ''}`,
        );
      }
      throw new Error(`El asistente no pudo responder: ${error.message}`);
    }

    if (!data || data.error) {
      throw new Error(data?.error ?? 'El asistente no devolvió una respuesta válida.');
    }

    return { respuesta: data.respuesta ?? '', productos: data.productos };
  },
};
