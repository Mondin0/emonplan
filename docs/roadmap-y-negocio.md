# EmonPlan — Roadmap de producto y modelo de negocio

Documento vivo con la propuesta de valor central, las próximas etapas del producto y las vías de monetización.

## 1. Propuesta de valor clave (electricista que hoy trabaja por WhatsApp)

Un electricista independiente no busca un ERP complejo; si presupuestar tarda más de un minuto, vuelve a mandar un mensaje suelto por WhatsApp. El valor real está en cuatro puntos:

1. **Imagen profesional que defiende el precio:** enviar un enlace limpio (`/p/<token>`) con nombre/matrícula, código de validación y PDF descargable genera confianza y reduce el regateo.
2. **Protección contra inflación y olvidos:** catálogo propio (**Mis precios**) y plantillas/combos de trabajos frecuentes para no perder margen ni omitir materiales.
3. **Cero fricción con WhatsApp:** el producto se monta sobre WhatsApp (armar en 4 pasos desde el celular y salir directo al chat del cliente) en lugar de intentar reemplazarlo.
4. **Control comercial mínimo:** ver en una pantalla qué presupuestos están enviados, aprobados, en obra o pendientes de cobro.

## 2. Siguiente camino del roadmap

Estado actual: monolito Go + PostgreSQL + React mobile-first, single-tenant local, flujo de 4 pasos, tablero visual DIN, PDF con snapshot histórico y envío por WhatsApp con enlace temporal (`/p/<token>`) protegido por código alfanumérico revocable.

### Etapa 1 — Salida a internet y validación con 5–10 electricistas reales
- **Multi-usuario / multi-tenant:** migrar de cuenta única (`owner`) a usuarios aislados (`user_id` en tablas, registro/login y recuperación de contraseña).
- **Despliegue público HTTPS:** habilitar `SESSION_SECURE=true`, `PUBLIC_BASE_URL=https://...` y backups automáticos de PostgreSQL.
- **PWA instalable:** manifest e íconos para instalar directo en iPhone/Android sin pasar por tiendas al inicio.
- **Marca y datos de cobro:** logo propio, matrícula (opcional), condiciones comerciales y Alias/CBU en el PDF y en `/p/<token>`.

### Etapa 2 — Cerrar el ciclo cliente ↔ electricista (retención)
- **Aprobación del cliente en `/p/<token>`:** botón *Aprobar presupuesto* (actualiza el estado del trabajo) y botón *Consultar por WhatsApp* directo al electricista.
- **Plantillas/combos y ajuste masivo de precios:** guardar trabajos repetitivos como plantilla y actualizar precios en lote (+X% o edición rápida) frente a inflación.
- **Seguimiento comercial simple:** estados `Presupuestado` → `Aprobado` → `En obra` → `Cobrado` + registro rápido de seña y saldo.
- **Lista de compras a proveedor:** transformar los materiales de una obra en un mensaje de WhatsApp listo para pedir cotización/stock a la casa de electricidad habitual (`materials.supplier`).

### Etapa 3 — Diferenciadores avanzados
- **Anexo visual de tablero DIN en el PDF:** incluir el esquema del tablero armado en el Paso 2 dentro del presupuesto que recibe el cliente.
- **Capacitación pública como canal de adquisición:** abrir las lecciones educativas para atraer tráfico orgánico (SEO/redes/grupos de oficio) y convertir electricistas a usuarios de presupuestos.

## 3. Modelo de negocio

### Fase 1 — SaaS Freemium (adquisición orgánica por WhatsApp)
- **Plan Gratis (siempre):** uso básico gratuito (p. ej. hasta 5 presupuestos/mes o ilimitados) con marca discreta *"Hecho con EmonPlan"* al pie del PDF y de `/p/<token>`. Cada presupuesto enviado funciona como canal de adquisición viral.
- **Plan Pro (electricista independiente, ~USD 5–10/mes en ARS por Mercado Pago o anual con descuento):**
  - Sin marca de EmonPlan + logo propio.
  - Presupuestos, plantillas y clientes ilimitados.
  - Actualización masiva de precios, lista de compras a proveedores y control de señas/cobros.
  - Anexo visual de tablero DIN / planos en el presupuesto.
- **Plan Cuadrilla / Empresa chica (~USD 20–30/mes):** 3–5 usuarios compartiendo catálogo de precios y obras.

### Fase 2 — B2B2C (con masa crítica de electricistas activos)
- **Casas de electricidad y distribuidoras:** catálogos de precios actualizados en tiempo real dentro de EmonPlan y recepción directa de pedidos de materiales desde la app.
- **Escuelas y cursos de oficios:** licencias educativas sobre los módulos de **Capacitación** y **Studio** para formar alumnos directamente en la plataforma.

## 4. Validación inmediata antes de la Etapa 1

Mostrar la versión actual (flujo de 4 pasos + link `/p/<token>` con código + PDF) a 3–5 electricistas reales para validar en campo si el primer bloque a priorizar es **multi-tenant + HTTPS** o **logo/alias/aprobación del cliente**.
