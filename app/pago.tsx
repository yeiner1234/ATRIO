import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BotonPrimario } from '@/components/common/BotonPrimario';
import { CampoTexto } from '@/components/common/CampoTexto';
import { EncabezadoPantalla } from '@/components/common/EncabezadoPantalla';
import { EstadoVacio } from '@/components/common/EstadoVacio';
import { IndicadorCarga } from '@/components/common/IndicadorCarga';
import { ResumenCarrito } from '@/components/cart/ResumenCarrito';
import { FormularioTarjeta, tarjetaVacia, tarjetaValida } from '@/components/pago/FormularioTarjeta';
import { HuellaDispositivo } from '@/components/pago/HuellaDispositivo';
import type { NombreColor } from '@/constants/colors';
import { useTema } from '@/hooks/useTema';
import { ESPACIO, MEDIDAS, RADIO, TIPOGRAFIA } from '@/constants/theme';
import { useAuth } from '@/context/AuthContext';
import { useCarrito } from '@/hooks/useCarrito';
import { useCheckout } from '@/hooks/useCheckout';
import { useConfiguracion } from '@/hooks/useConfiguracion';
import { servicioPedidos } from '@/services/servicioPedidos';
import { PagoRechazado, servicioMercadoPago } from '@/services/servicioMercadoPago';
import { metodosPago } from '@/data/metodosPago';
import { servicioNotificaciones } from '@/services/servicioNotificaciones';
import type { MetodoPago } from '@/types';

export default function PantallaPago() {
  const { colores } = useTema();
  const styles = crearEstilos(colores);
  const insets = useSafeAreaInsets();
  const { usuario } = useAuth();
  const { limpiarCompraConfirmada: vaciarCarrito, devolverAlCarrito } = useCarrito();
  const { datosPago, reiniciarCheckout, error: errorCheckout, validando, reintentarValidacion } = useCheckout();
  const { preferencias } = useConfiguracion();

  // Se preselecciona el método preferido del perfil si sigue en la lista
  const preferido = preferencias.metodoPagoPreferido;
  const [metodoPago, setMetodoPago] = useState<MetodoPago | null>(
    metodosPago.some((opcion) => opcion.metodo === preferido) ? preferido : null,
  );
  const [pagando, setPagando] = useState(false);
  const [celularYape, setCelularYape] = useState('');
  const [codigoYape, setCodigoYape] = useState('');
  const [tarjeta, setTarjeta] = useState(tarjetaVacia);
  const [dispositivo, setDispositivo] = useState<string | null>(null);

  // Yape pide el celular de 9 dígitos y el código de 6 dígitos de la app Yape
  const pagoConYape = metodoPago === 'yape';
  const celularValido = /^\d{9}$/.test(celularYape);
  const codigoValido = /^\d{6}$/.test(codigoYape);
  const puedePagar =
    (metodoPago === 'yape' && celularValido && codigoValido) ||
    (metodoPago === 'tarjeta' && tarjetaValida(tarjeta)) ||
    metodoPago === 'mercado_pago' ||
    metodoPago === 'contra_entrega';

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
    const lineasCompra = datosPago.items;
    let numeroCreado: string | null = null;
    try {
      // Se valida con Mercado Pago antes de crear el pedido para no reservar stock ni gastar el cupón
      const tokenPago =
        metodoPago === 'tarjeta'
          ? await servicioMercadoPago.tokenizarTarjeta(tarjeta)
          : metodoPago === 'yape'
            ? await servicioMercadoPago.tokenizarYape(celularYape, codigoYape)
            : null;

      const { numero } = await servicioPedidos.confirmarCompra({
        metodoPago,
        tipoEntrega: datosPago.metodoEntrega.tipo,
        direccionId: datosPago.direccion?.id ?? null,
        metodoEntregaId: datosPago.metodoEntrega.id, codigoCupon: datosPago.codigoCupon ?? null,
        totalEsperado: datosPago.resumen.total,
      });
      numeroCreado = numero;
      if (tokenPago) {
        await servicioMercadoPago.cobrarPedido(numero, tokenPago, dispositivo);
      }
      if (metodoPago === 'mercado_pago') {
        await servicioMercadoPago.pagarConMercadoPago(numero);
      }
      vaciarCarrito();
      reiniciarCheckout();
      void servicioNotificaciones.notificarPedidoRecibido(numero);
      // Cierra Checkout y Pago: terminada la compra, "atrás" ya no vuelve a ellos.
      router.dismissAll();
      router.push({ pathname: '/confirmacion', params: { numero } });
    } catch (error) {
      // Si Mercado Pago rechazó el pago no se cobró nada: se cancela el pedido y las prendas vuelven al carrito
      if (numeroCreado && error instanceof PagoRechazado && (await cancelarPedidoRechazado(numeroCreado))) {
        devolverAlCarrito(lineasCompra);
        setCodigoYape('');
        Alert.alert('Pago rechazado', `${error.message} Tus prendas siguen en el carrito, puedes intentar de nuevo.`);
        void reintentarValidacion();
      } else if (numeroCreado) {
        vaciarCarrito(); reiniciarCheckout();
        Alert.alert('Pedido pendiente de pago', (error as Error).message);
        router.replace({ pathname: '/pedido/[numero]', params: { numero: numeroCreado } });
      } else {
        Alert.alert('Revisa tu compra', (error as Error).message);
        void reintentarValidacion();
      }
    } finally {
      setPagando(false);
    }
  }

  async function cancelarPedidoRechazado(numero: string): Promise<boolean> {
    try {
      await servicioPedidos.cambiarEstado(numero, 'cancelado');
      return true;
    } catch {
      return false;
    }
  }

  return (
    <SafeAreaView style={styles.pantalla} edges={['top']}>
      <EncabezadoPantalla titulo="Pago" conBotonVolver />
      <HuellaDispositivo alObtener={setDispositivo} />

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

        {metodoPago === 'tarjeta' ? (
          <View style={styles.seccion}>
            <Text style={styles.tituloSeccion}>TARJETA</Text>
            <FormularioTarjeta tarjeta={tarjeta} alCambiar={setTarjeta} />
          </View>
        ) : null}

        {pagoConYape ? (
          <View style={styles.seccion}>
            <Text style={styles.tituloSeccion}>YAPE</Text>
            <CampoTexto
              etiqueta="CELULAR"
              valor={celularYape}
              alCambiar={setCelularYape}
              placeholder="987654321"
              maxLength={9}
              keyboardType="number-pad"
              error={celularYape && !celularValido ? 'El celular tiene 9 dígitos.' : undefined}
            />
            <CampoTexto
              etiqueta="CÓDIGO DE APROBACIÓN"
              valor={codigoYape}
              alCambiar={setCodigoYape}
              placeholder="123456"
              maxLength={6}
              keyboardType="number-pad"
              error={codigoYape && !codigoValido ? 'El código tiene 6 dígitos.' : undefined}
            />
            <Text style={styles.descripcionOpcion}>Lo encuentras en tu app Yape, en el menú.</Text>
          </View>
        ) : null}

        <ResumenCarrito resumen={datosPago.resumen} envio={datosPago.resumen.envio} />
      </ScrollView>

      <View style={[styles.barraInferior, { paddingBottom: insets.bottom + ESPACIO.md }]}>
        <BotonPrimario
          texto="CONFIRMAR PEDIDO"
          onPress={pagar}
          deshabilitado={!puedePagar}
          cargando={pagando}
        />
      </View>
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
  barraInferior: {
    paddingHorizontal: MEDIDAS.margenLateral,
    paddingTop: ESPACIO.md,
    borderTopWidth: 1,
    borderTopColor: colores.borde,
    backgroundColor: colores.papel,
  },
});