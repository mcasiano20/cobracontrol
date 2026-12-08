# CobraControl

Plataforma web integral para la gestión de cobranzas, seguimiento de avisos previos, consulta SUNAT y generación de archivos de carga para Central de Riesgo, diseñada para distribuidoras en Perú.

---

## Descripción

CobraControl reemplaza el control manual en múltiples hojas de Excel por una única plataforma con:

- **Autenticación por roles** con cookies `HttpOnly` firmadas (`HMAC-SHA256`), vigencia de 8 horas y bloqueo temporal tras 5 intentos fallidos.
- **Dashboard gerencial** con KPIs de cartera, efectividad de avisos, recuperación mensual y 4 gráficos interactivos (Chart.js).
- **Carga de Excel/CSV multi-hoja (flujo guiado en 3 pasos)**:
  - **Paso 1:** Detección inteligente de encabezados en las primeras 30 filas (incluyendo títulos de 2 filas, celdas combinadas, sinónimos y mapeo manual guardado), validación SUNAT gratuita con padrón (`padron_reducido_ruc.txt` por streaming `latin1`) + consulta en línea en lotes de 10 para los faltantes.
  - **Paso 2:** Edición agrupada por cliente (dirección con botón *"Usar dirección SUNAT"*, ubigeo INEI autocompletado, celular y email) con resaltado de campos faltantes y registro en auditoría.
  - **Paso 3:** Exportación directa al formato oficial de **Equifax**.
- **Gestión de cartera** con búsqueda, filtros, ordenamiento, acciones en bloque, flujo de estados (`PREVENTIVO` → `CARTA PRE AVISO` → `INFOCORP` → `BAJA`), semáforo configurable (72 h por defecto), pagos parciales/totales e historial por cliente.
- **Consulta RUC** integrada con proveedor externo configurable o modo demo automático, con alertas ante contribuyentes que no estén `ACTIVO` / `HABIDO`.
- **Exportación oficial a Equifax / Central de Riesgo** en hoja única `"Datos"` de **31 columnas** exactas, separación de apellidos/nombres con partículas (`DE, LA, DEL, LOS, LAS, Y`) para RUC `10`, fechas `AAAAMMDD` y códigos en formato texto (`t:"s"`).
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

El proyecto incluye los siguientes archivos en `demo/`:
- [demo/cartera_demo.xlsx](demo/cartera_demo.xlsx): **25 registros ficticios** en la hoja `Cartera` (20 válidos por **S/ 63,749.78** y 5 con errores intencionales).
- [demo/cartera_formato_sistema.xlsx](demo/cartera_formato_sistema.xlsx): **10 registros ficticios** con encabezados en la fila 4, columnas desordenadas, 2 columnas extra ignoradas, 2 RUC `10` (incluyendo apellido compuesto `"DE LA CRUZ"`), múltiples formatos de fecha y 2 fechas inválidas (`2026110` y `31/02/2026`).
- [demo/padron_demo.txt](demo/padron_demo.txt): padrón SUNAT de prueba (`latin1`, separado por `|`) con casos `ACTIVO/HABIDO`, `BAJA DEFINITIVA` y `NO HABIDO`.

### Formatos de Excel y Fechas aceptados
- **Encabezados:** búsqueda automática hasta la fila 30 de cada hoja, soporte de títulos en 2 filas y celdas combinadas, tolerancia de tildes/espacios/errores menores y asignación manual recordada si faltan columnas obligatorias (`RUC`, `Cliente`, `Comprobante`, `F. Vencimiento`, `Saldo`).
- **Fechas aceptadas:** serial de Excel (`46325`), `DD/MM/YYYY`, `DD-MM-YYYY`, `DD.MM.YYYY` (formato peruano día/mes/año), `YYYY-MM-DD`, `AAAAMMDD` (8 dígitos), `DD/MM/YY` (`20xx`), meses en español o inglés (`15-nov-2026`, `15/Oct/2026`, `18 nov 2026`) y fechas con hora (se ignora la hora). Números truncados (ej. 7 dígitos) o fechas inexistentes se reportan con su valor original.

### Formato de exportación a Equifax
- Hoja única llamada **`Datos`** con **31 columnas exactas** (`CODIGO ENTIDAD (*)` hasta `RESULTADO CARGA MASIVA`, incluyendo los saltos de línea exactos en `Z` y `AA`).
- Celdas de texto forzadas con tipo texto (`t:"s"`) para conservar ceros a la izquierda (`CODIGO ENTIDAD`, `RUC/DNI`, `CELULAR`, `UBIGEO`, `DOCUMENTO MOROSO` y `FECHA VENCIMIENTO` como `AAAAMMDD`).
- Separación automática de apellidos y nombres para RUC `10` respetando partículas (`DE`, `LA`, `DEL`, `LOS`, `LAS`, `Y`).

### Validación SUNAT (Padrón gratuito + Consulta en línea)
1. **Padrón reducido SUNAT (principal y gratuito):**
   - Descarga el archivo oficial `padron_reducido_ruc.zip` desde el portal de SUNAT (**Consulta RUC → Padrón Reducido SUNAT** en `sunat.gob.pe` o el portal de Datos Abiertos del Perú) y descomprime `padron_reducido_ruc.txt` (separado por `|`, codificación `latin1`, >1 GB).
   - En **Cargar Excel → Paso 2**, pulsa **Subir padrón SUNAT**. La app lo lee por *streaming* (`File.stream()` + `TextDecoder('latin1')`) sin cargarlo en memoria, guarda solo los RUC de tu cartera y convierte el `UBIGEO` INEI a distrito/provincia/departamento.
   - Si el padrón cargado tiene más de 7 días, aparece un aviso para actualizarlo. El archivo `padron_reducido_ruc.txt` está excluido en `.gitignore`.
2. **Consulta en línea (`/api/ruc`):**
   - Para los RUC que no estén en el padrón guardado, se consulta `/api/ruc` en lotes de 10 usando `RUC_API_URL` y `RUC_API_TOKEN`. Si no se configuran, opera en **modo demo** y lo indica en pantalla.
   - Si el proveedor falla o agota límite, los RUC quedan como **Pendiente de validar** sin detener la carga, con botón para reintentar (y botón **Revalidar todo (SUNAT)** en Cartera).

### Flujo guiado en 3 pasos (Cargar Excel)
1. **Paso 1 — Subir Excel:** carga tu archivo, revisa el reporte de filas válidas/errores y el cruce SUNAT inicial, y pulsa **Confirmar y guardar**.
2. **Paso 2 — Validar SUNAT y completar datos por cliente:** sube el padrón SUNAT si aún no lo hiciste, edita Dirección (con botón **"Usar dirección SUNAT"**), Distrito/Provincia/Departamento (autocompletado INEI) y Celular agrupados por cliente; los campos obligatorios faltantes se resaltan en amarillo.
3. **Paso 3 — Exportar a Equifax:** haz clic en **Descargar Excel para Equifax** (solo documentos de la carga actual o todos los nunca exportados). Si faltan datos obligatorios o hay alertas SUNAT (`!ACTIVO` / `!HABIDO`), un modal lista cuáles antes de descargar para volver a completarlos o continuar.

---

## Limitaciones conocidas

- **Bloqueo por intentos fallidos en memoria:** el contador de intentos fallidos (5 intentos / 5 minutos) se almacena en la memoria de la función serverless (`/api/login`), por lo que puede reiniciarse si la instancia serverless entra en suspensión (*cold start*) o si el tráfico se atiende en instancias distintas de Vercel.
- **Almacenamiento local por navegador:** la cartera, pagos, envíos, configuración, caché RUC y bitácora se guardan en el **IndexedDB** del navegador de cada usuario y no se sincronizan automáticamente entre distintos usuarios o equipos. Para compartir o resguardar información entre equipos, utiliza **Descargar respaldo JSON** y **Restaurar desde JSON** en el módulo de Configuración.
