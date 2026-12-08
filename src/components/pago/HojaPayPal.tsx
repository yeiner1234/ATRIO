import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { NombreColor } from '@/constants/colors';
import { ESPACIO, MEDIDAS, TIPOGRAFIA } from '@/constants/theme';
import { useTema } from '@/hooks/useTema';
import { URL_RETORNO_PAYPAL } from '@/services/servicioPayPal';

interface PropiedadesHojaPayPal {
  urlPago: string | null;
  titulo: string;
  alCerrar: () => void;
}

// Muestra la página de PayPal en una hoja que sube desde abajo sin salir de la app
export function HojaPayPal({ urlPago, titulo, alCerrar }: PropiedadesHojaPayPal) {
  const { colores } = useTema();
  const styles = crearEstilos(colores);

  return (
    <Modal visible={urlPago !== null} animationType="slide" transparent statusBarTranslucent onRequestClose={alCerrar}>
      <View style={styles.fondo}>
        <View style={styles.hoja}>
          <View style={styles.barrita} />

          <View style={styles.encabezado}>
            <Text style={styles.titulo}>{titulo}</Text>
            <Pressable onPress={alCerrar} style={styles.botonCerrar} accessibilityLabel="Cerrar">
              <Ionicons name="close" size={24} color={colores.tinta} />
            </Pressable>
          </View>

          {urlPago !== null ? (
            <WebView
              source={{ uri: urlPago }}
              startInLoadingState
              renderLoading={() => <ActivityIndicator style={styles.cargando} color={colores.tinta} />}
              onShouldStartLoadWithRequest={(pedido) => {
                if (pedido.url.startsWith(URL_RETORNO_PAYPAL)) {
                  alCerrar();
                  return false;
                }
                return true;
              }}
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const crearEstilos = (colores: Record<NombreColor, string>) =>
  StyleSheet.create({
    fondo: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.5)' },
    hoja: { height: '90%', backgroundColor: colores.blanco, borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden' },
    barrita: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, marginTop: ESPACIO.sm, backgroundColor: colores.tinta20 },
    encabezado: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingLeft: MEDIDAS.margenLateral,
      paddingRight: ESPACIO.sm,
      borderBottomWidth: 1,
      borderBottomColor: colores.borde,
    },
    titulo: { fontFamily: TIPOGRAFIA.titulo, fontSize: 17, color: colores.tinta },
    botonCerrar: { width: MEDIDAS.areaTactilMinima, height: MEDIDAS.areaTactilMinima, alignItems: 'center', justifyContent: 'center' },
    cargando: { flex: 1 },
  });
