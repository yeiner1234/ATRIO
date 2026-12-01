import { View } from 'react-native';
import { CampoTexto } from '@/components/common/CampoTexto';
import { ESPACIO } from '@/constants/theme';
import type { DatosTarjeta } from '@/types';

export const tarjetaVacia: DatosTarjeta = { numero: '', titular: '', vencimiento: '', cvv: '', dni: '' };

const reglas = {
  numero: /^\d{13,19}$/,
  titular: /^.{3,}$/,
  vencimiento: /^(0[1-9]|1[0-2])\/\d{2}$/,
  cvv: /^\d{3,4}$/,
  dni: /^\d{8}$/,
};

export function tarjetaValida(tarjeta: DatosTarjeta): boolean {
  return (Object.keys(reglas) as (keyof DatosTarjeta)[]).every((campo) => reglas[campo].test(tarjeta[campo].trim()));
}

// Agrega la barra de MM/AA mientras se escribe
function formatearVencimiento(texto: string): string {
  const digitos = texto.replace(/\D/g, '').slice(0, 4);
  return digitos.length > 2 ? `${digitos.slice(0, 2)}/${digitos.slice(2)}` : digitos;
}

interface PropiedadesFormularioTarjeta {
  tarjeta: DatosTarjeta;
  alCambiar: (tarjeta: DatosTarjeta) => void;
}

// Los datos de la tarjeta solo viven en memoria y se cambian por un token de Mercado Pago
export function FormularioTarjeta({ tarjeta, alCambiar }: PropiedadesFormularioTarjeta) {
  function cambiar(campo: keyof DatosTarjeta, valor: string) {
    alCambiar({ ...tarjeta, [campo]: valor });
  }

  function error(campo: keyof DatosTarjeta, mensaje: string) {
    return tarjeta[campo] && !reglas[campo].test(tarjeta[campo].trim()) ? mensaje : undefined;
  }

  return (
    <View style={{ gap: ESPACIO.sm }}>
      <CampoTexto
        etiqueta="NÚMERO DE TARJETA"
        valor={tarjeta.numero}
        alCambiar={(texto) => cambiar('numero', texto.replace(/\D/g, ''))}
        placeholder="4111111111111111"
        maxLength={19}
        keyboardType="number-pad"
        error={error('numero', 'Revisa el número de la tarjeta.')}
      />
      <CampoTexto
        etiqueta="NOMBRE DEL TITULAR"
        valor={tarjeta.titular}
        alCambiar={(texto) => cambiar('titular', texto)}
        placeholder="Como aparece en la tarjeta"
        autoCapitalize="characters"
        error={error('titular', 'Escribe el nombre del titular.')}
      />
      <CampoTexto
        etiqueta="VENCIMIENTO"
        valor={tarjeta.vencimiento}
        alCambiar={(texto) => cambiar('vencimiento', formatearVencimiento(texto))}
        placeholder="MM/AA"
        maxLength={5}
        keyboardType="number-pad"
        error={error('vencimiento', 'Usa el formato MM/AA.')}
      />
      <CampoTexto
        etiqueta="CVV"
        valor={tarjeta.cvv}
        alCambiar={(texto) => cambiar('cvv', texto.replace(/\D/g, ''))}
        placeholder="123"
        maxLength={4}
        keyboardType="number-pad"
        error={error('cvv', 'El CVV tiene 3 o 4 dígitos.')}
      />
      <CampoTexto
        etiqueta="DNI DEL TITULAR"
        valor={tarjeta.dni}
        alCambiar={(texto) => cambiar('dni', texto.replace(/\D/g, ''))}
        placeholder="12345678"
        maxLength={8}
        keyboardType="number-pad"
        error={error('dni', 'El DNI tiene 8 dígitos.')}
      />
    </View>
  );
}
