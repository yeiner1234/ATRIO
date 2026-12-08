import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BotonPrimario } from '@/components/common/BotonPrimario';
import { EncabezadoPantalla } from '@/components/common/EncabezadoPantalla';
import { EstadoVacio } from '@/components/common/EstadoVacio';
import { IndicadorCarga } from '@/components/common/IndicadorCarga';
import { ResumenCarrito } from '@/components/cart/ResumenCarrito';
import { HojaPayPal } from '@/components/pago/HojaPayPal';
import type { NombreColor } from '@/constants/colors';
import { useTema } from '@/hooks/useTema';
import { ESPACIO, MEDIDAS, RADIO, TIPOGRAFIA } from '@/constants/theme';
import { useAuth } from '@/context/AuthContext';
import { useCarrito } from '@/hooks/useCarrito';
import { useCheckout } from '@/hooks/useCheckout';
import { useConfiguracion } from '@/hooks/useConfiguracion';
import { servicioPedidos } from '@/services/servicioPedidos';
import { SOLES_POR_DOLAR, servicioPayPal } from '@/services/servicioPayPal';
import { formatearSoles } from '@/utils/moneda';
import { metodosPago } from '@/data/metodosPago';
import { servicioNotificaciones } from '@/services/servicioNotificaciones';
import type { MetodoPago } from '@/types';

export default function PantallaPago() {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  const insets = useSafeAreaInsets();
  const { usuario } = useAuth();
  const { limpiarCompraConfirmada: vaciarCarrito } = useCarrito();
  const { datosPago, reiniciarCheckout, error: errorCheckout, validando, reintentarValidacion } = useCheckout();
  const { preferencias } = useConfiguracion();

  // Se preselecciona el método preferido del perfil si sigue en la lista
  const preferido = preferencias.metodoPagoPreferido;
  const [metodoPago, setMetodoPago] = useState<MetodoPago | null>(
    metodosPago.some((opcion) => opcion.metodo === preferido) ? preferido : null,
  );
  const [pagando, setPagando] = useState(false);
  // Mientras hay un link la hoja de PayPal está abierta
  const [urlPayPal, setUrlPayPal] = useState<string | null>(null);
  const [numeroPorPagar, setNumeroPorPagar] = useState('');

  const puedePagar = metodoPago !== null;
  const conPayPal = metodoPago === 'tarjeta' || metodoPago === 'paypal';

  if (!datosPago && validando) {
    return (
      <SafeAreaView style={styles.pantalla} edges={['top']}>
        <EncabezadoPantalla titulo="Pago" conBotonVolver />
        <IndicadorCarga texto="Verificando tu compra…" pantallaCompleta />
      </SafeAreaView>
    );
  }

  if (!datosPago) {
    return (
      <SafeAreaView style={styles.pantalla} edges={['top']}>
        <EncabezadoPantalla titulo="Pago" conBotonVolver />
        <EstadoVacio
          titulo="Revisa tu checkout"
          descripcion={errorCheckout ?? 'Completa el checkout antes de elegir cómo pagar.'}
          textoBoton="IR AL CHECKOUT"
          alPresionarBoton={() => router.replace('/checkout')}
        />
      </SafeAreaView>
    );
  }

  async function pagar() {
    if (pagando || !datosPago || !metodoPago || !puedePagar) return;
    if (!usuario) {
      router.push('/(auth)/login');
      return;
    }

    setPagando(true);
    let numeroCreado: string | null = null;
    try {
      const { numero } = await servicioPedidos.confirmarCompra({
        metodoPago,
        tipoEntrega: datosPago.metodoEntrega.tipo,
        direccionId: datosPago.direccion?.id ?? null,
        metodoEntregaId: datosPago.metodoEntrega.id, codigoCupon: datosPago.codigoCupon ?? null,
        totalEsperado: datosPago.resumen.total,
      });
      numeroCreado = numero;
      if (conPayPal) {
        const url = await servicioPayPal.pedirPagina(numero, metodoPago === 'tarjeta');
        // La compra sigue en alCerrarHojaPayPal cuando el cliente sale de la hoja
        if (url) {
          setNumeroPorPagar(numero);
          setUrlPayPal(url);
          return;
        }
      }
      terminarCompra(numero);
    } catch (error) {
      if (numeroCreado) {
        dejarPendiente(numeroCreado, error as Error);
      } else {
        Alert.alert('Revisa tu compra', (error as Error).message);
        void reintentarValidacion();
      }
    } finally {
      setPagando(false);
    }
  }

  // Al cerrar la hoja se pregunta si el cliente pagó
  async function alCerrarHojaPayPal() {
    setUrlPayPal(null);
    setPagando(true);
    try {
      await servicioPayPal.revisarPago(numeroPorPagar);
      terminarCompra(numeroPorPagar);
    } catch (error) {
      dejarPendiente(numeroPorPagar, error as Error);
    } finally {
      setPagando(false);
    }
  }

  function terminarCompra(numero: string) {
    vaciarCarrito();
    reiniciarCheckout();
    void servicioNotificaciones.notificarPedidoRecibido(numero);
    // Cierra Checkout y Pago para que atrás ya no vuelva a ellos
    router.dismissAll();
    router.push({ pathname: '/confirmacion', params: { numero } });
  }

  // El pedido ya existe pero no se pagó y se puede pagar después desde su detalle
  function dejarPendiente(numero: string, error: Error) {
    vaciarCarrito();
    reiniciarCheckout();
    Alert.alert('Pedido pendiente de pago', error.message);
    router.replace({ pathname: '/pedido/[numero]', params: { numero } });
  }

  return (
    <SafeAreaView style={styles.pantalla} edges={['top']}>
      <EncabezadoPantalla titulo="Pago" conBotonVolver />

      <ScrollView contentContainerStyle={styles.contenido} showsVerticalScrollIndicator={false}>
        <View style={styles.seccion}>
          <Text style={styles.tituloSeccion}>MÉTODO DE PAGO</Text>
          {metodosPago.map((opcion) => {
            const seleccionado = opcion.metodo === metodoPago;
            return (
              <Pressable
                key={opcion.metodo}
                style={[styles.opcion, seleccionado && styles.opcionSeleccionada]}
                onPress={() => setMetodoPago(opcion.metodo)}
                accessibilityRole="radio"
                accessibilityState={{ selected: seleccionado }}
              >
                <Ionicons
                  name={seleccionado ? 'radio-button-on' : 'radio-button-off'}
                  size={20}
                  color={seleccionado ? colores.tinta : colores.tinta40}
                />
                <View style={styles.textosOpcion}>
                  <Text style={styles.nombreOpcion}>{opcion.nombre}</Text>
                  <Text style={styles.descripcionOpcion}>{opcion.descripcion}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.seccion}>
          <ResumenCarrito resumen={datosPago.resumen} envio={datosPago.resumen.envio} />
          {conPayPal ? (
            <Text style={styles.dolares}>≈ USD {(datosPago.resumen.total / SOLES_POR_DOLAR).toFixed(2)}</Text>
          ) : null}
        </View>
      </ScrollView>

      <View style={[styles.barraInferior, { paddingBottom: insets.bottom + ESPACIO.md }]}>
        <BotonPrimario
          texto="CONFIRMAR PEDIDO"
          onPress={pagar}
          deshabilitado={!puedePagar}
          cargando={pagando}
        />
      </View>

      <HojaPayPal
        urlPago={urlPayPal}
        titulo={`Pagar ${formatearSoles(datosPago.resumen.total)}`}
        alCerrar={alCerrarHojaPayPal}
      />
    </SafeAreaView>
  );
}

const crearEstilos = (colores: Record<NombreColor, string>) => StyleSheet.create({
  pantalla: { flex: 1, backgroundColor: colores.papel },
  contenido: {
    paddingHorizontal: MEDIDAS.margenLateral,
    paddingBottom: ESPACIO.xxl,
    gap: MEDIDAS.separacionSecciones,
  },
  seccion: { gap: ESPACIO.sm },
  tituloSeccion: {
    fontFamily: TIPOGRAFIA.monoFuerte,
    fontSize: 11,
    letterSpacing: 1.2,
    color: colores.textoSecundario,
    marginBottom: ESPACIO.xs,
  },
  opcion: {
    minHeight: MEDIDAS.areaTactilMinima + ESPACIO.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: ESPACIO.md,
    paddingHorizontal: ESPACIO.base,
    paddingVertical: ESPACIO.md,
    borderWidth: 1,
    borderColor: colores.borde,
    borderRadius: RADIO.imagen,
    backgroundColor: colores.blanco,
  },
  opcionSeleccionada: { borderColor: colores.tinta },
  textosOpcion: { flex: 1, gap: 2 },
  nombreOpcion: { fontFamily: TIPOGRAFIA.titulo, fontSize: 14, color: colores.tinta },
  descripcionOpcion: { fontFamily: TIPOGRAFIA.mono, fontSize: 11, color: colores.textoSecundario },
  dolares: { alignSelf: 'flex-end', fontFamily: TIPOGRAFIA.mono, fontSize: 12, color: colores.textoSecundario },
  barraInferior: {
    paddingHorizontal: MEDIDAS.margenLateral,
    paddingTop: ESPACIO.md,
    borderTopWidth: 1,
    borderTopColor: colores.borde,
    backgroundColor: colores.papel,
  },
});