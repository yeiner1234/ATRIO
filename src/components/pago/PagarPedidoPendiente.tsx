import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { BotonPrimario } from '@/components/common/BotonPrimario';
import { CampoTexto } from '@/components/common/CampoTexto';
import { FormularioTarjeta, tarjetaVacia, tarjetaValida } from '@/components/pago/FormularioTarjeta';
import { HuellaDispositivo } from '@/components/pago/HuellaDispositivo';
import type { NombreColor } from '@/constants/colors';
import { ESPACIO, TIPOGRAFIA } from '@/constants/theme';
import { useTema } from '@/hooks/useTema';
import { servicioMercadoPago } from '@/services/servicioMercadoPago';
import type { MetodoPago } from '@/types';

interface PropiedadesPagarPedidoPendiente {
  numero: string;
  metodoPago: MetodoPago;
  alTerminar: () => void;
}

// Reintenta el pago de un pedido pendiente con el mismo método con que se hizo
export function PagarPedidoPendiente({ numero, metodoPago, alTerminar }: PropiedadesPagarPedidoPendiente) {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  const [celular, setCelular] = useState('');
  const [codigo, setCodigo] = useState('');
  const [tarjeta, setTarjeta] = useState(tarjetaVacia);
  const [pagando, setPagando] = useState(false);
  const [dispositivo, setDispositivo] = useState<string | null>(null);

  const esYape = metodoPago === 'yape';
  const esMercadoPago = metodoPago === 'mercado_pago';
  const celularValido = /^\d{9}$/.test(celular);
  const codigoValido = /^\d{6}$/.test(codigo);
  let puedePagar = tarjetaValida(tarjeta);
  if (esYape) puedePagar = celularValido && codigoValido;
  if (esMercadoPago) puedePagar = true;

  async function pagar() {
    if (pagando || !puedePagar) return;
    setPagando(true);
    try {
      if (esYape) {
        await servicioMercadoPago.pagarConYape(numero, celular, codigo, dispositivo);
      } else if (esMercadoPago) {
        await servicioMercadoPago.pagarConMercadoPago(numero);
      } else {
        await servicioMercadoPago.pagarConTarjeta(numero, tarjeta, dispositivo);
      }
      setPagando(false);
      alTerminar();
    } catch (error) {
      setPagando(false);
      // El pedido pudo cancelarse o pagarse mientras tanto, así que se vuelve a leer
      Alert.alert('No se pudo pagar', (error as Error).message, [{ text: 'OK', onPress: alTerminar }]);
    }
  }

  return (
    <View style={styles.contenedor}>
      <HuellaDispositivo alObtener={setDispositivo} />
      <Text style={styles.aviso}>Este pedido todavía no está pagado. Si no se paga en 30 minutos, se cancela.</Text>
      {esYape ? (
        <>
          <CampoTexto
            etiqueta="CELULAR"
            valor={celular}
            alCambiar={setCelular}
            placeholder="987654321"
            maxLength={9}
            keyboardType="number-pad"
            error={celular && !celularValido ? 'El celular tiene 9 dígitos.' : undefined}
          />
          <CampoTexto
            etiqueta="CÓDIGO DE APROBACIÓN"
            valor={codigo}
            alCambiar={setCodigo}
            placeholder="123456"
            maxLength={6}
            keyboardType="number-pad"
            error={codigo && !codigoValido ? 'El código tiene 6 dígitos.' : undefined}
          />
        </>
      ) : null}
      {metodoPago === 'tarjeta' ? <FormularioTarjeta tarjeta={tarjeta} alCambiar={setTarjeta} /> : null}
      <BotonPrimario texto="PAGAR AHORA" onPress={pagar} deshabilitado={!puedePagar} cargando={pagando} />
    </View>
  );
}

const crearEstilos = (colores: Record<NombreColor, string>) =>
  StyleSheet.create({
    contenedor: { gap: ESPACIO.md },
    aviso: { fontFamily: TIPOGRAFIA.mono, fontSize: 11, color: colores.textoSecundario },
  });
