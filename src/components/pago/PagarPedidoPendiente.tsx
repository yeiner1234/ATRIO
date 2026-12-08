import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { BotonPrimario } from '@/components/common/BotonPrimario';
import { HojaPayPal } from '@/components/pago/HojaPayPal';
import type { NombreColor } from '@/constants/colors';
import { ESPACIO, TIPOGRAFIA } from '@/constants/theme';
import { useTema } from '@/hooks/useTema';
import { servicioPayPal } from '@/services/servicioPayPal';
import type { MetodoPago } from '@/types';

interface PropiedadesPagarPedidoPendiente {
  numero: string;
  metodoPago: MetodoPago;
  alTerminar: () => void;
}

// Reintenta el pago de un pedido pendiente en la hoja de PayPal
export function PagarPedidoPendiente({ numero, metodoPago, alTerminar }: PropiedadesPagarPedidoPendiente) {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  const [pagando, setPagando] = useState(false);
  // Mientras hay un link la hoja de PayPal está abierta
  const [urlPayPal, setUrlPayPal] = useState<string | null>(null);

  async function pagar() {
    setPagando(true);
    try {
      const url = await servicioPayPal.pedirPagina(numero, metodoPago === 'tarjeta');
      if (url) {
        setUrlPayPal(url);
      } else {
        alTerminar();
      }
    } catch (error) {
      Alert.alert('No se pudo pagar', (error as Error).message);
    } finally {
      setPagando(false);
    }
  }

  // Al cerrar la hoja se pregunta si el cliente pagó
  async function alCerrarHojaPayPal() {
    setUrlPayPal(null);
    setPagando(true);
    try {
      await servicioPayPal.revisarPago(numero);
      alTerminar();
    } catch (error) {
      Alert.alert('No se pudo pagar', (error as Error).message);
    } finally {
      setPagando(false);
    }
  }

  return (
    <View style={styles.contenedor}>
      <Text style={styles.aviso}>Este pedido todavía no está pagado. Si no se paga en 30 minutos, se cancela.</Text>
      <BotonPrimario texto="PAGAR AHORA" onPress={pagar} cargando={pagando} />
      <HojaPayPal urlPago={urlPayPal} titulo={`Pagar pedido ${numero}`} alCerrar={alCerrarHojaPayPal} />
    </View>
  );
}

const crearEstilos = (colores: Record<NombreColor, string>) =>
  StyleSheet.create({
    contenedor: { gap: ESPACIO.md },
    aviso: { fontFamily: TIPOGRAFIA.mono, fontSize: 11, color: colores.textoSecundario },
  });
