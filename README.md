# ATRIO

Aplicación móvil de catálogo, compra y administración para una tienda de ropa del Centro Poblado Las Pirias (Chirinos, Cajamarca). Está hecha con React Native, Expo SDK 58 y TypeScript, con Supabase como backend.

Repositorio: https://github.com/yeiner1234/ATRIO

Versión presentada en la Unidad II: etiqueta `entrega-unidad-2`.

Versión final del curso (Unidad III): etiqueta `entrega-final`.

## Requisitos

- Node.js 20 o superior.
- Expo Go para SDK 58 en el celular, o un emulador Android o iOS.
- Las credenciales del proyecto de Supabase, que el equipo entrega por un canal privado.

## Cómo ejecutar la aplicación

```bash
git clone https://github.com/yeiner1234/ATRIO.git
cd ATRIO
npm install
```

Copia el archivo de ejemplo y completa los valores:

```bash
cp .env.example .env
```

En Windows (CMD):

```cmd
copy .env.example .env
```

Luego inicia el proyecto:

```bash
npx expo start
```

Escanea el código QR con Expo Go o abre el proyecto en un emulador.

## Instalar el APK (sin Expo Go)

La versión final se distribuye como APK de Android con la distribución interna de EAS Build.

1. Abre en el celular el enlace del build o escanea su código QR (están en el informe final, apartado X).
2. Descarga el archivo `.apk`. Si Android lo pide, permite que el navegador instale aplicaciones de origen desconocido.
3. Instala y abre ATRIO. No necesita Expo Go ni una computadora encendida.

Requiere Android 7.0 o superior.

## Compilar el APK

```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

El perfil `preview` de `eas.json` genera un APK con distribución interna. Las variables `EXPO_PUBLIC_` se cargan en el entorno `preview` de EAS, no en el repositorio. La clave de firma (keystore) la guarda EAS.

## Variables de entorno

**De la app, en el archivo `.env`.** Nunca se suben al repositorio.

| Variable | Para qué sirve |
| --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | Dirección del proyecto de Supabase |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Clave pública de Supabase. El acceso real lo limitan las políticas RLS. |
| `EXPO_PUBLIC_MP_PUBLIC_KEY` | Clave pública de Mercado Pago. Ya no se usa desde el cambio a PayPal y puede quedar vacía. |

**Secretos de las Edge Functions, en Supabase.** Se configuran con `supabase secrets set` y no van en la app.

| Secreto | Función que lo usa |
| --- | --- |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | `agente-atrio` (asistente Luna) |
| `PAYPAL_CLIENT_ID`, `PAYPAL_SECRET`, `PAYPAL_API_URL` | `crear-pago` y `reembolsar-pago` (pagos y reembolsos con PayPal) |
| `EXPO_ACCESS_TOKEN`, `PUSH_WEBHOOK_SECRET` | `notificar-estado-pedido` (avisos push al cambiar el estado de un pedido) |
| `MP_ACCESS_TOKEN`, `MP_ACCESS_TOKEN_CHECKOUT`, `MP_ACCESS_TOKEN_YAPE`, `MP_WEBHOOK_SECRET` | `webhook-mercadopago` y pedidos anteriores pagados con Mercado Pago |
| `RESEND_API_KEY`, `CORREO_REMITENTE` (opcional) | `enviar-campana` (correos promocionales con Resend) |

## Inicio de sesión con Google

En Supabase, habilita Google en **Authentication → Providers** y configura allí el OAuth Client ID y Client Secret creados en Google Cloud. Registra en Google la URL de callback que muestra Supabase. En **Authentication → URL Configuration**, permite `atrio://auth/callback`; para probar con Expo Go, añade también la URL de retorno que genere ese entorno. Despliega la migración `20261208000000_google_oauth_nombre_perfil.sql` (`supabase db push`) para guardar en el perfil el nombre que entrega Google.

## Scripts

| Comando | Qué hace |
| --- | --- |
| `npm start` | Inicia Expo |
| `npm run web` | Abre la versión web |
| `npm run typecheck` | Verifica los tipos de TypeScript |
| `npm run lint` | Ejecuta ESLint |
| `cd tests/delivery && npm test` | Ejecuta las pruebas automáticas del checkout y del delivery |

## Estructura

```
app/                  pantallas y rutas (Expo Router)
src/components/       componentes reutilizables
src/hooks/            lógica de cada pantalla
src/context/          estado global (sesión, carrito, favoritos, checkout, configuración)
src/services/         acceso a Supabase, a las Edge Functions y al almacenamiento local
src/types/            tipos de las entidades
supabase/functions/   Edge Functions: agente-atrio, crear-pago, reembolsar-pago, eliminar-cuenta,
                      enviar-campana, notificar-estado-pedido, webhook-mercadopago
supabase/migrations/  esquema de la base de datos versionado
tests/delivery/       pruebas automáticas del checkout y del delivery
```

## Acceso de prueba

Las cuentas de prueba (cliente y administrador) se comparten con el docente por un canal privado y no se publican en este repositorio. También se puede registrar una cuenta de cliente nueva desde la aplicación.

## Integrantes

| Integrante | Usuario de GitHub | Participación principal |
| --- | --- | --- |
| Carrión Lalangui, Yeiner Edinson | yeiner1234 | Productos con variantes, stock, catálogo, detalle, carrito, administración del catálogo y asistente Luna |
| Chasquero Castillo, Segundo Norberto | Segchas2004 | Checkout, direcciones, delivery por zonas, cupones y validaciones de la compra |
| Cullampe Mendoza, Alexander | AMCXR | Autenticación, registro, roles, protección del panel administrativo y eliminación de cuenta |
| Molocho Vásquez, Erick Dayan | erickmolocho0-lang | Perfil, configuración, modo oscuro, notificaciones, biometría y reportes |
| Reyes Rojas, Hans Rabbi | Hans-3xR | Pagos con PayPal (antes Mercado Pago), confirmación, pedidos, seguimiento, reembolsos y administración de pedidos |

La participación de cada integrante también se ve en el historial de commits, ramas y pull requests del repositorio.