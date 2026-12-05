# CobraControl

Plataforma web integral para la gestión de cobranzas, seguimiento de avisos previos, consulta SUNAT y generación de archivos de carga para Central de Riesgo, diseñada para distribuidoras en Perú.

---

## Descripción

CobraControl reemplaza el control manual en múltiples hojas de Excel por una única plataforma con:

- **Autenticación por roles** con cookies `HttpOnly` firmadas (`HMAC-SHA256`), vigencia de 8 horas y bloqueo temporal tras 5 intentos fallidos.
- **Dashboard gerencial** con KPIs de cartera, efectividad de avisos, recuperación mensual y 4 gráficos interactivos (Chart.js).
- **Carga de Excel/CSV multi-hoja** con detección flexible de columnas, validación previa (RUC SUNAT módulo 11, fechas, montos positivos y comprobantes duplicados), historial de cargas y alta manual de facturas.
- **Gestión de cartera** con búsqueda, filtros, ordenamiento, acciones en bloque, flujo de estados (`PREVENTIVO` → `CARTA PRE AVISO` → `INFOCORP` → `BAJA`), semáforo configurable (72 h por defecto), pagos parciales/totales e historial por cliente.
- **Consulta RUC** integrada con proveedor externo configurable o modo demo automático, con alertas ante contribuyentes en `BAJA` o `NO HABIDO`.
- **Exportación a Central de Riesgo** con validaciones previas, separación de apellidos/nombres para RUC `10`, fecha `AAAAMMDD` y marcado de exportación para evitar duplicados.
- **Cartas de aviso previo en PDF A4** (sin cortes de texto entre páginas), mensajes listos para WhatsApp/Correo y registro de envíos.
- **Configuración, respaldo/restauración JSON** (con aviso tras 7 días sin respaldo) y **bitácora de auditoría**.

---

## Usuarios y Roles

Los usuarios se configuran mediante la variable de entorno `USERS` (`usuario:clave:rol`, separados por coma).

| Rol | Permisos |
| :--- | :--- |
| **`admin`** | Acceso total: dashboard, cargar Excel, editar cartera, registrar pagos, consultar RUC, exportar a Central de Riesgo, generar cartas/mensajes, configurar empresa/logo/plantillas, respaldos JSON y ver bitácora de auditoría. |
| **`analista`** | Operación diaria: ver dashboard, cargar Excel y facturas manuales, editar estados en cartera, registrar pagos, consultar RUC, exportar a Central de Riesgo y generar/registrar cartas y mensajes. No accede a Configuración ni Restauración. |
| **`consulta`** | Solo lectura: visualizar dashboard, consultar cartera y su historial, consultar RUC, previsualizar Central de Riesgo y descargar cartas/copiar mensajes sin modificar datos ni exportar archivos oficiales. |

---

## Variables de Entorno

Configura las variables en un archivo `.env` para desarrollo local (basándote en `.env.example`) y en **Settings → Environment Variables** en Vercel:

| Variable | Obligatoria | Descripción | Ejemplo |
| :--- | :---: | :--- | :--- |
| `USERS` | Sí | Lista de usuarios en formato `usuario:clave:rol` separados por coma. | `admin:CAMBIAR_CLAVE:admin,analista1:CAMBIAR_CLAVE:analista,gerencia:CAMBIAR_CLAVE:consulta` |
| `SESSION_SECRET` | Sí | Cadena aleatoria larga (mín. 32 caracteres) para firmar las cookies de sesión. | `generar_cadena_aleatoria_segura_de_32_caracteres` |
| `RUC_API_URL` | No | URL del proveedor REST de consulta RUC (soporta `{ruc}` o `?numero=`). | `https://api.apis.net.pe/v2/sunat/ruc` |
| `RUC_API_TOKEN` | No | Token Bearer del proveedor RUC. Si se omite, la app usa **modo demo**. | *(vacío para modo demo)* |

> **Importante:** Nunca subas archivos `.env` ni escribas claves reales en el código fuente.

---

## Cómo ejecutar en local

Requisitos: **Node.js 18 o superior**.

1. Copia `.env.example` a `.env` y define tus usuarios de prueba y un `SESSION_SECRET` seguro:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Ejecuta las pruebas unitarias de la API:
   ```powershell
   npm run test:api
   ```
3. Inicia el entorno local de Vercel:
   ```powershell
   npx vercel dev
   ```
4. Abre en tu navegador `http://localhost:3000`.

---

## Cómo desplegar en Vercel

1. Sube el proyecto a un repositorio Git (GitHub, GitLab o Bitbucket) o despliega directamente con Vercel CLI:
   ```powershell
   npx vercel --prod
   ```
2. En el panel del proyecto en Vercel, ve a **Settings → Environment Variables** y agrega:
   - `USERS`
   - `SESSION_SECRET`
   - `RUC_API_URL` y `RUC_API_TOKEN` (opcionales; sin token funcionará en modo demo).
3. Asegúrate de que el directorio de salida configurado sea `public` (definido en `vercel.json`) y redespliega si añadiste variables después del primer deploy.

---

## Cómo probar con el archivo demo

El proyecto incluye el archivo de prueba [demo/cartera_demo.xlsx](demo/cartera_demo.xlsx) con **25 registros ficticios** en la hoja `Cartera` (20 válidos por **S/ 63,749.78** y 5 con errores intencionales), además de las hojas `Guía de pruebas` y `Vacía`.

1. Inicia sesión con un usuario de rol `admin` o `analista`.
2. Ve a **Cargar Excel**, selecciona `demo/cartera_demo.xlsx` y haz clic en **Analizar y validar**.
3. Verifica el reporte previo:
   - **20 filas válidas** (con saldo total `S/ 63,749.78`).
   - **5 filas con error**: sin RUC (`F001-2001`), RUC de 8 dígitos (`F001-2002`), dígito verificador inválido (`F001-2003`), saldo negativo (`F001-2004`) y fecha inválida `31/02/2026` (`F001-2005`).
4. Haz clic en **Confirmar y guardar 20 válida(s)**.
5. En **Cartera y Pagos**:
   - Filtra por estado, vendedor o semáforo; selecciona comprobantes y cámbialos a `CARTA PRE AVISO` para activar el reloj de 72 h.
   - Registra un **Pago** parcial y luego uno total para ver el cambio automático a `BAJA`.
6. En **Consulta RUC**: sin `RUC_API_TOKEN`, consulta un RUC válido terminado en `999`, `888` o `777` para verificar la alerta de `BAJA` / `NO HABIDO` en modo demo.
7. En **Cartas y Mensajes**: elige un cliente, ajusta la fecha límite, copia el mensaje de WhatsApp/Correo, registra el envío y descarga el PDF A4.
8. En **Central de Riesgo**: revisa las observaciones previas y exporta el archivo Excel oficial.
9. En **Configuración y Seguridad** (solo `admin`): personaliza la empresa/logo, descarga un respaldo JSON y revisa la bitácora de auditoría.

---

## Limitaciones conocidas

- **Bloqueo por intentos fallidos en memoria:** el contador de intentos fallidos (5 intentos / 5 minutos) se almacena en la memoria de la función serverless (`/api/login`), por lo que puede reiniciarse si la instancia serverless entra en suspensión (*cold start*) o si el tráfico se atiende en instancias distintas de Vercel.
- **Almacenamiento local por navegador:** la cartera, pagos, envíos, configuración, caché RUC y bitácora se guardan en el **IndexedDB** del navegador de cada usuario y no se sincronizan automáticamente entre distintos usuarios o equipos. Para compartir o resguardar información entre equipos, utiliza **Descargar respaldo JSON** y **Restaurar desde JSON** en el módulo de Configuración.
