import { ActivityIndicator, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { ESPACIO, TIPOGRAFIA } from '@/constants/theme';
import { useTema } from '@/hooks/useTema';

interface PropiedadesIndicadorCarga {
  texto?: string;
  pantallaCompleta?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function IndicadorCarga({ texto, pantallaCompleta = false, style }: PropiedadesIndicadorCarga) {
  const { colores } = useTema();

  return (
    <View
      style={[styles.contenedor, pantallaCompleta && styles.pantallaCompleta, style]}
      accessibilityRole="progressbar"
      accessibilityLabel={texto ?? 'Cargando'}
    >
      <ActivityIndicator color={colores.tinta} />
      {texto ? <Text style={[styles.texto, { color: colores.textoSecundario }]}>{texto}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  contenedor: { alignItems: 'center', justifyContent: 'center', gap: ESPACIO.sm, paddingVertical: ESPACIO.xl },
  pantallaCompleta: { flex: 1 },
  texto: { fontFamily: TIPOGRAFIA.mono, fontSize: 12 },
});
