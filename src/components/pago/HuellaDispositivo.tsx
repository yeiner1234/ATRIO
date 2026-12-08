import { Platform, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

// Carga el script de seguridad de Mercado Pago y devuelve el Device ID del teléfono
// Si no se obtiene el pago sigue igual, solo sin ese dato
const HTML = `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <script src="https://www.mercadopago.com/v2/security.js" view="checkout" output="deviceId"></script>
  </head>
  <body>
    <script>
      (function esperar(intento) {
        var id = window.deviceId || window.MP_DEVICE_SESSION_ID;
        if (id) {
          window.ReactNativeWebView.postMessage(String(id));
        } else if (intento < 50) {
          setTimeout(function () { esperar(intento + 1); }, 200);
        }
      })(0);
    </script>
  </body>
</html>`;

interface PropiedadesHuellaDispositivo {
  alObtener: (dispositivo: string) => void;
}

export function HuellaDispositivo({ alObtener }: PropiedadesHuellaDispositivo) {
  if (Platform.OS === 'web') return null;

  function recibir(evento: WebViewMessageEvent) {
    const dispositivo = evento.nativeEvent.data;
    if (dispositivo && dispositivo.length <= 200) alObtener(dispositivo);
  }

  return (
    <View style={styles.oculto} pointerEvents="none" importantForAccessibility="no-hide-descendants">
      <WebView
        source={{ html: HTML }}
        originWhitelist={['*']}
        javaScriptEnabled
        onMessage={recibir}
        style={styles.oculto}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  oculto: { position: 'absolute', width: 1, height: 1, opacity: 0 },
});
