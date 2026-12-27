# Inspecciones (toolset `inspections`)

**Qué es:** el reporte de una visita de inspección a una fábrica o a la mercancía antes del envío. Lo escribe un inspector en el editor de Ygri: portada, checklist, defectos con fotos, puntajes por categoría y conclusión. Cada reporte tiene un número (`report_number`) y un link público `/r/<número>` que se puede compartir con el cliente.

## Estados (`status`) — la ÚNICA fuente de verdad sobre la inspección
- `draft`: borrador, todavía no hay veredicto.
- `approved`: aprobado.
- `approved_with_observations`: aprobado con observaciones; revisa los riesgos y las recomendaciones.
- `rejected`: rechazado; la mercancía no pasó.

Nunca deduzcas el resultado de la inspección por la etapa del proyecto ("Goods inspection"). Usa siempre estas herramientas.

## Flujos típicos
- **¿Pasó la inspección el proyecto X?** `list_inspection_reports` con el proyecto, y después `get_inspection_report`. Ahí ves la conclusión (summary, positives, risks, recommendations, action), los puntajes y los defectos.
- **Compartir con el cliente:** usa el `public_link` del reporte.
- **Programar una inspección:** `create_inspection_report` crea un borrador vacío (título, proveedor, inspector, fecha de visita, proyecto). El inspector lo llena en Ygri. Un agente no puede escribir el contenido ni aprobarlo.

## Cuidado con
- Los reportes viejos pueden no tener proyecto (`track_id` vacío). Busca también por `supplier_name`.
