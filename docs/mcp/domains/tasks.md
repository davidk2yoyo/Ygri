# Tareas, seguimientos, comentarios y agenda

## Tareas (`stage_todos`)
Pendientes concretos del equipo.
- **De proyecto:** cuelgan de la **etapa actual** del proyecto. Al crearla con un proyecto, se pega sola a la etapa en curso.
- **Internas:** sin proyecto (`internal: true`). Son tareas del equipo, no de un cliente.

| Campo | Significado |
|---|---|
| `title` | Qué hay que hacer. Corto y accionable ("Pedir fotos de producción a Ningbo Star"). |
| `due_date` | Fecha límite. **Solo si el usuario dio una fecha.** Fechas relativas ("el viernes") se resuelven contra hoy en America/Bogota. |
| `assignee` | Responsable. Nombre, id o `me`. Sin responsable = nadie la ve como suya. |
| `is_done` / `overdue` | Hecha / vencida (abierta y con fecha pasada). |

Herramientas:
- `list_tasks`: filtros `assignee: "me"`, `overdue: true`, `due_from`/`due_to`, `internal_only`, `search`.
- `get_task`
- `create_task`
- `update_task`: título, fecha, responsable.
- `complete_task`: `done: false` la reabre.

No hay borrado de tareas: si sobra, complétala o cámbiale el título.

**Truco:** si `create_task` falla con "has no current stage", el proyecto no tiene etapa en curso. Pregunta al usuario si avanzar o saltar a una etapa (área projects) o crearla como tarea interna.

## Seguimientos / fechas clave (`project_milestones`)
Fechas comprometidas de un proyecto. Son el calendario de Ygri.

| `type` | Qué es |
|---|---|
| `production_ready` | El proveedor termina la producción (se puede ligar a un proveedor). |
| `inspection` | Visita de inspección. |
| `shipping_departure` | Zarpe o salida del envío. |
| `estimated_arrival` | Llegada estimada (ETA). |
| `payment_balance` | Fecha de pago del saldo. |
| `client_delivery` | Entrega al cliente. |
| `custom` | Cualquier otra; requiere `label`. |

- `reminder_days`: Ygri avisa al equipo N días antes.
- Una fecha clave **no tiene "hecho"**. Si ya pasó, confirma con el proyecto (producción, envíos) si ocurrió.
- **Cambiar la fecha → siempre `reschedule_milestone`** con motivo. Queda en el historial (`get_milestone_history`), que sirve para ver qué proveedor atrasa siempre.
- `update_milestone` solo cambia etiqueta, notas, recordatorio o proveedor.
- `delete_milestone` es sensible.

## Conversación del proyecto (`project_messages`)
El chat **interno** del equipo en cada proyecto. **El cliente no lo ve.** Mezcla comentarios y eventos automáticos: etapa cambiada, documento creado, tarea creada…

- `list_project_activity`: lo más reciente primero. Para ver más atrás, usa `before`.
- `add_project_comment`:
  - Úsalo para dejar constancia: resumen de una llamada o correo, una decisión, un acuerdo con el proveedor.
  - `mention` notifica a compañeros en Ygri.
  - `document_id` etiqueta el comentario a una cotización o factura.
- `list_my_mentions`: lo que le preguntan al usuario.

## Agenda
`get_agenda` junta, en una ventana de fechas (por defecto hoy + 7 días), lo siguiente:
- tareas abiertas con fecha y tareas vencidas
- fechas clave
- vencimientos de la etapa actual de proyectos activos (`stage_deadlines`; `late: true` si ya pasó)

## Recetas
- **"Recuérdame llamar a X el jueves":** `create_task` (title "Llamar a X…", `due_date` el jueves, `assignee: "me"`, con proyecto si aplica).
- **"El proveedor dice que la producción se atrasa 10 días":**
  1. `list_milestones` del proyecto con `type: production_ready`.
  2. `reschedule_milestone` con motivo.
  3. `add_project_comment` con el resumen.
  4. Si cambia la ETA, reprograma también `estimated_arrival` y `client_delivery`, y pregunta si avisar al cliente (eso es otra área y es sensible).
- **"¿Qué tenemos esta semana?":** `get_agenda`.
- **"¿Qué tengo pendiente?":** `list_tasks` con `assignee: "me"`, luego `list_my_mentions`.
