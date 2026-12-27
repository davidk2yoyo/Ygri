# Ygri MCP: conectar agentes externos al CRM

Ygri tiene un servidor **MCP** (Model Context Protocol), el estándar con el que ChatGPT, Claude, Hermes, n8n y otros agentes usan herramientas externas. Con él, un agente puede consultar el CRM y trabajar en él: crear tareas y seguimientos, hacer cotizaciones, proformas y facturas, órdenes de compra, registrar pagos, responder casos de clientes, etc.

- **Dirección:** `https://<tu-dominio-ygri>/api/mcp`
- **Transporte:** Streamable HTTP, sin estado (solo `POST`).
- **Autenticación:** token personal `ygri_…`, creado en **Ygri → Settings → Agentes / MCP**.
- **Para el agente:** [agent-guide.md](agent-guide.md) (la guía que lee el agente), [domains/](domains/) (detalle por área) y [tools.md](tools.md) (catálogo de herramientas, generado).

## 1. Activarlo (una sola vez)

1. **Migración:** corre `supabase-migrations/2026-12-25_supabase-mcp.sql` en el SQL editor de Supabase. Crea `mcp_tokens`, `mcp_pending_actions` y la función `mcp_resolve_token`.
2. **Variables de entorno en Vercel** (Project → Settings → Environment Variables):
   - `SUPABASE_JWT_SECRET`: **recomendada**. Supabase → Project Settings → API → JWT Secret (la clave "legacy" HS256). Con ella el servidor firma una sesión corta del usuario dueño del token, sin llamadas extra.
   - Si no la pones, usa `SUPABASE_SERVICE_ROLE_KEY` (ya existe para inspectores) para abrir una sesión real del usuario por la API de administración. Funciona igual, con una llamada más por cada arranque en frío.
   - `YGRI_APP_URL` (opcional): la URL pública de Ygri, para los enlaces que el agente comparte (cotización pública, reportes). Si falta, se usa el dominio de la petición.
   - `TRACK17_API_KEY` ya existe; las herramientas de rastreo de envíos la usan.
3. **Despliega.** Abrir `https://<dominio>/api/mcp` en el navegador debe mostrar `{"name":"ygri-crm",…}`.

## 2. Crear un token

En **Settings → Agentes / MCP → + Nuevo token**:

| Permiso | Qué puede hacer el agente |
|---|---|
| **Solo lectura** | Consultar todo. No cambia nada. |
| **Escritura con aprobación** (recomendado) | Crear y editar directamente. Las acciones **sensibles** quedan en cola hasta que las apruebes en esa misma pantalla. |
| **Total** | Todo directo, incluidas las sensibles. Solo para agentes de mucha confianza o automatizaciones probadas. |

**Sensible** quiere decir: lo que **ve o recibe el cliente o el proveedor** (publicar un documento, responder un caso, mostrar un proyecto), **dinero** (registrar o borrar pagos, convertir a factura) y **borrados**.

Además:
- Puedes limitar un token a ciertas áreas (por ejemplo, solo Tareas y Clientes) y ponerle fecha de vencimiento.
- El token se muestra **una sola vez**; Ygri solo guarda su huella (SHA-256).
- Cada token actúa **como el usuario que lo creó**, con sus mismos permisos de base de datos (RLS).
- Todo lo que escribe queda registrado en **AI Management → Executions** (modelo `mcp`).

## 3. Conectar cada agente

### ChatGPT
Settings → Apps & Connectors → Advanced → **Developer mode** → Create:
- **MCP Server URL:** `https://<dominio>/api/mcp?key=ygri_…`
- **Authentication:** *No authentication*

ChatGPT no deja poner encabezados sin OAuth, por eso el token va en la URL. **Trata esa URL como una contraseña.** Usa un token propio para ChatGPT, con fecha de vencimiento, y revócalo si se filtra.

### Claude Code
```bash
claude mcp add --transport http ygri https://<dominio>/api/mcp --header "Authorization: Bearer ygri_…"
```

### Claude (claude.ai / app de escritorio)
Settings → Connectors → Add custom connector → URL `https://<dominio>/api/mcp?key=ygri_…`.

### Hermes Agent
En la configuración de Hermes (`~/.hermes/config.yaml`), agrega el servidor MCP por HTTP con el encabezado. Más o menos así (verifica el formato exacto en la documentación de tu versión de Hermes):
```yaml
mcp_servers:
  ygri:
    url: "https://<dominio>/api/mcp"
    headers:
      Authorization: "Bearer ygri_…"
```

### n8n
Usa el nodo **MCP Client Tool** con:
- **Endpoint:** `https://<dominio>/api/mcp`
- **Transporte:** HTTP Streamable
- **Autenticación:** Bearer con el token

Ideal para automatizaciones con horario: revisión diaria, recordatorios a proveedores, etc.

### Cualquier otro cliente MCP
- `POST https://<dominio>/api/mcp`
- Cuerpo: JSON-RPC 2.0
- Encabezado: `Authorization: Bearer ygri_…` (también acepta `X-Ygri-Key` o `?key=`)
- Opcional: `?toolsets=tasks,clients` para ver menos herramientas.

## 4. Qué trae el servidor

- **Herramientas** (tools), agrupadas por área:
  - general (guía, búsqueda, equipo, tablero del día, aprobaciones)
  - tareas y seguimientos
  - clientes, proveedores y catálogo
  - proyectos, envíos, inspecciones y correos
  - cotizaciones, proformas, facturas y pagos
  - órdenes de compra, producción y listas de empaque
  - pedidos de clientes, garantías, atención al cliente y documentos

  La lista completa está en [tools.md](tools.md).
- **Recursos:** `ygri://guide` (la guía del agente) y `ygri://tools` (el catálogo).
- **Prompts:** `revision_diaria`, `seguimiento_proyecto` y `pedido_a_proforma`.

## 5. Límites actuales

- **No envía correos ni WhatsApp.** El correo entra por n8n y se puede consultar, pero el agente no envía. Para enviar, conecta al agente su propia herramienta de correo o arma el flujo en n8n.
- **No genera PDF ni Excel.** Esos se generan en el navegador. El agente comparte el **enlace público** de la cotización (`/q/…`), del anexo (`/a/…`) o del reporte (`/r/…`), o le pide al usuario descargarlo desde Ygri.
- **ChatGPT y claude.ai sin OAuth:** el token va en la URL (ver arriba). Un servidor OAuth propio está pendiente.

## 6. Para desarrolladores

- **Código:**
  - [api/mcp.js](../../api/mcp.js): entrada HTTP
  - [api/mcp-approve.js](../../api/mcp-approve.js): aprobar o rechazar
  - [api/_lib/mcp/](../../api/_lib/mcp/):
    - `protocol.js`: JSON-RPC y MCP
    - `auth.js`: token → sesión del usuario
    - `runTool.js`: permisos, cola y auditoría
    - `registry.js`: registro de herramientas
    - `helpers.js`: resolución de nombres a ids, errores y esquemas
    - `tools/<área>.js`: las herramientas
- **Contrato de una herramienta:** está en el encabezado de `registry.js`. Para agregar una, ponla en el `tools/<área>.js` que corresponda, con `access` correcto (`read` / `write` / `sensitive`). Tiene que reutilizar las mismas tablas, RPC y efectos que la interfaz.
- **Pruebas:** `npm run test:mcp` (protocolo, permisos, cola, definiciones y totales). Algunas áreas tienen sus propias pruebas en `scripts/test-mcp-*.mjs`.
- **Catálogo:** `TRACK17_API_KEY=x node scripts/gen-mcp-docs.mjs` regenera [tools.md](tools.md) desde el registro. Córrelo después de cambiar herramientas.
- **Totales de documentos:** se calculan con [src/lib/quotationTotals.js](../../src/lib/quotationTotals.js), la misma fórmula que usa la interfaz.
