# ROSSELOT | Dashboard Ejecutivo de Procesos y Contactabilidad

Aplicación web privada para monitorear la gestión de leads y la contactabilidad. Está pensada para la Jefa de Procesos y Contactabilidad y para Gerencia. Procesa las planillas Excel de Rosselot tal como vienen: varias hojas, con estructuras distintas.

## Módulos

| Módulo | Contenido |
|---|---|
| Resumen ejecutivo | 8 KPI con variación vs período anterior y mini tendencia; evolución diaria; distribución de estados; hallazgos; pendientes por sucursal |
| Contactabilidad | Tasa de contacto, efectivos/no efectivos, sin contacto, pendientes, intentos; evolución diaria/semanal/mensual; estados originales y su clasificación; motivos; canal; indicadores del proceso comercial; **tabla dinámica** |
| Sucursales / Ejecutivos / Campañas | Comparación completa, ranking válido (muestra mínima y misma fuente de estados), variación, cumplimiento de metas |
| Alertas | Basadas en umbrales configurables: baja contactabilidad, cobertura, efectividad, pendientes, metas, variaciones |
| Análisis inteligente | Respuestas a las 6 preguntas de gestión, cada una con su evidencia numérica. Opcional: redacción ejecutiva con Claude |
| Informes | PDF y Excel con los filtros activos |
| Administración | Carga de Excel guiada, sincronización automática con Google Drive, historial, clasificación de estados, homologación de sucursales, metas y umbrales, usuarios, auditoría |

Los filtros globales son período, rango de fechas, sucursal, ejecutivo, campaña y estado. Todas las vistas se recalculan al cambiarlos.

## Estructura esperada de la planilla

- Un libro Excel con **una hoja por marca** (la marca se usa como campaña). Las hojas auxiliares sin sucursal ni estado (p. ej. `Lista`) se excluyen automáticamente.
- **Cada fila = un lead.**
- Se reconocen **dos formatos de CRM** con columnas y estados distintos (p. ej. `Estado de candidato` o `Estado`), además de las columnas de gestión del contact center (`Estado de Contacto`, `T-1er Cont`, `Presupuesto`, `T.Seguimiento`, `Cont. Vendedor`, `Agenda visita`…). Si estas columnas vienen vacías, los indicadores que dependen de ellas se muestran como *No medible*.
- Los RUT repetidos se informan como advertencia y los nombres de sucursal se unifican en *Administración → Sucursales*.
- Este repositorio **no contiene datos reales**: la planilla se sube desde la aplicación ya publicada.

### Criterios confirmados con la Jefa de Procesos

1. **Fuente del estado**: se usa `Estado de Contacto` (contact center) si tiene valor; si está vacío, el estado del CRM. Cada registro guarda qué fuente se usó.
2. **Habilitado** = contacto efectivo; **Cliente Potencial** = pendiente.
3. **Campaña** = marca (nombre de la hoja).
4. **Duplicados**: se cuentan todas las filas y los RUT repetidos se informan como advertencia. Si se vuelve a subir la planilla, cada lead se **actualiza** y no se duplica: la clave es `# Lead`, o bien RUT + marca + fecha + modelo + sucursal.

### Clasificación provisional (pendiente de validar)

| Estado CRM | Categoría provisional |
|---|---|
| Pendiente de Contacto, Lead No Trabajado | Pendiente |
| Contactado, No Compra, Lead no Concretado | Contacto no efectivo |
| En negociación, Cliente agenda visita a piso | Contacto efectivo |

Para el contact center (hoja `Lista`): Interesado = efectivo. Contactado, Sin interés, Compró < 3 meses y Llamar más tarde = no efectivo. No contesta, Cuelga la llamada, Número erróneo y Sin teléfono = gestionado sin contacto.

Todo se puede cambiar en *Administración → Clasificación de estados*. Al cambiarlo se reclasifican los datos ya cargados, sin volver a subir la planilla.

### Salvaguardas analíticas

- **Contactabilidad "No medible"**: ningún estado del CRM significa "gestionado sin contacto", así que contactados/gestionados daría siempre 100%. El dashboard lo muestra como *No medible* hasta que exista `Estado de Contacto`.
- **Ranking homogéneo**: las marcas de los dos CRM no son comparables entre sí, porque usan vocabularios de estado distintos. El ranking se calcula dentro de cada fuente (p. ej. "3/15") y los gráficos colorean por fuente.
- **Muestra mínima** (por defecto 30 gestiones) para comparar y rankear.
- **Metas**: siempre se rotulan como metas. Hoy no hay ninguna definida, así que el cumplimiento aparece como "Sin meta definida".
- Los cálculos hipotéticos (p. ej. "contactos adicionales si alcanzara el promedio") se rotulan como tales.

## Sincronización automática con Google Drive

En *Administración → Google Drive* se indica el enlace de la planilla (Google Sheets, o un Excel guardado en Drive) y cada cuánto revisarla (de cada 15 minutos a una vez al día). El servidor la descarga y, **solo si su contenido cambió**, la importa con el mismo mapeo de columnas de la última carga manual. Los leads existentes se actualizan y no se duplican. El botón *Sincronizar ahora* fuerza una revisión.

- Haz **una carga manual** antes de activarla: así queda definido el mapeo de columnas y la clasificación de estados.
- Las hojas nuevas con la misma estructura que una ya importada se incluyen solas. Las hojas auxiliares (p. ej. `Lista`) se siguen excluyendo.
- Un estado nunca visto se clasifica con la sugerencia por palabras clave y queda avisado en la pestaña. Si no hay sugerencia, la sincronización se detiene y lo indica, sin importar nada, hasta que se clasifique con una carga manual.
- Cada importación automática aparece en *Historial de cargas* como `Google Drive · <nombre>` y en la auditoría.

### Acceso privado (recomendado): cuenta de servicio de Google

1. En [console.cloud.google.com](https://console.cloud.google.com) crea un proyecto (o usa uno existente) y habilita la **Google Drive API** (*APIs y servicios → Biblioteca*).
2. En *IAM y administración → Cuentas de servicio*, crea una cuenta (sin roles). En su pestaña *Claves*, elige *Agregar clave → JSON* y descarga el archivo.
3. En Render, en *Environment* del servicio, crea la variable secreta `GOOGLE_SERVICE_ACCOUNT_JSON` y pega **todo el contenido** del JSON. Guarda: Render vuelve a desplegar.
4. En Google Drive, comparte la planilla con el correo de la cuenta de servicio (`…@….iam.gserviceaccount.com`, aparece en la pestaña *Google Drive* del dashboard) con permiso **Lector**.

La planilla sigue siendo privada y el dashboard solo puede leer los archivos que se compartan con esa cuenta.

### Sin cuenta de servicio

Funciona si la planilla está compartida como *"Cualquier persona con el enlace puede ver"*. No se recomienda: cualquiera que tenga el enlace ve los datos de los clientes.

## Definiciones de indicadores

| Indicador | Fórmula |
|---|---|
| Asignados | Leads en el período y filtros |
| Gestionados | Leads con estado distinto de Pendiente |
| Contactados | Contactos efectivos + no efectivos |
| Cobertura | Gestionados / Asignados |
| Contactabilidad | Contactados / Gestionados (solo si es medible) |
| Efectividad | Efectivos / Contactados |
| Tasa efectiva | Efectivos / Asignados (base del ranking) |
| Conversión | Agenda visita "Sí" / Contactados (solo si la columna tiene datos) |
| Período anterior | Mismo número de días, inmediatamente previo al rango elegido |

## Ejecutar localmente

Requisitos: Node.js 22.13 o superior.

```bash
npm install
```

```bash
cp .env.example .env
```

Edita `.env`: define `ADMIN_EMAIL`, `ADMIN_PASSWORD` (10+ caracteres, con letras y números), `RECORD_KEY_SALT` (`openssl rand -hex 32`), `DATA_DIR=./data` y `COOKIE_SECURE=false`, porque en local no hay HTTPS.

```bash
npm start
```

Abre http://localhost:3000, ingresa con el administrador, cambia la contraseña y sube la planilla en *Administración → Carga de datos*.

Pruebas automatizadas (usan una planilla sintética, sin datos reales):

```bash
npm test
```

## Despliegue en la nube

La app es un contenedor Docker con una base SQLite en un **disco persistente**.

**Render (incluye `render.yaml`)**: sube el código a un repositorio privado. En Render elige *New → Blueprint*, selecciona el repositorio y completa `ADMIN_EMAIL`, `ADMIN_PASSWORD` y, si quieres la redacción con IA, `ANTHROPIC_API_KEY`. Render genera `RECORD_KEY_SALT` y entrega una URL HTTPS privada. Puedes añadir un dominio propio, p. ej. `dashboard.rosselot.cl`.

**Cualquier proveedor con Docker** (Fly.io, Railway, Google Cloud Run con volumen, Azure App Service, AWS):

```bash
docker build -t rosselot-dashboard .
```

```bash
docker run -p 3000:3000 -v rosselot-data:/var/data --env-file .env rosselot-dashboard
```

Respalda periódicamente `DATA_DIR/rosselot.db`.

## Seguridad y privacidad

- Todas las páginas y la API requieren inicio de sesión. Las URL sin sesión redirigen a `/login`, y el sitio envía `noindex`.
- Las contraseñas se guardan con bcrypt (12 rondas). Hay bloqueo de 15 min tras 5 intentos fallidos, sesiones con caducidad (8 h por defecto) en cookie `HttpOnly`, `SameSite=Strict` y `Secure`, cambio obligatorio de contraseña en el primer ingreso y cierre de sesión.
- Roles: **Administrador** (usuarios, carga de datos y todo lo demás), **Jefa de Procesos** (todos los análisis, metas, umbrales y clasificación) y **Gerencia** (indicadores, alertas, análisis e informes, sin detalle individual por ejecutivo). Los permisos se ajustan en `src/auth.js` (`PERMS`).
- **No se almacenan nombres, RUT, correos ni teléfonos de clientes.** El RUT solo se usa para calcular una huella HMAC con sal secreta, que permite detectar duplicados. El Excel subido se borra al importar, o a las 2 h si no se importa.
- Protección CSRF con encabezado propio, cabeceras de seguridad con Helmet (CSP sin scripts externos), registro de auditoría y credenciales solo en variables de entorno.
- IA (opcional): solo se envían cifras agregadas y los nombres de ejecutivos se anonimizan. Usa `claude-opus-5-5` con *fallback* automático del servidor ante rechazos.
- Dependencia `xlsx`: la versión de npm (0.18.5) tiene avisos de seguridad conocidos con archivos maliciosos. Se mitiga porque solo los administradores suben archivos y hay límite de tamaño. Se recomienda instalar la versión corregida desde el CDN oficial de SheetJS: `npm i https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`.

## Estructura del código

```
src/
  server.js     Rutas HTTP, permisos, archivos estáticos
  auth.js       Sesiones, contraseñas, roles y permisos
  db.js         Esquema SQLite, configuración, umbrales
  gdrive.js     Sincronización programada con Google Drive / Google Sheets
  ingest.js     Lectura de Excel, detección de estructuras, mapeo, clasificación, deduplicación
  metrics.js    Indicadores, desgloses, series, tabla dinámica
  analysis.js   Alertas, calidad de datos, respuestas a preguntas de gestión
  reports.js    Informes PDF y Excel
  ai.js         Redacción opcional con Claude
  demo.js       Datos ficticios de demostración (marcados como tales)
public/         Interfaz (HTML/CSS/JS sin framework, Chart.js)
test/           Pruebas de extremo a extremo con planilla sintética
```
