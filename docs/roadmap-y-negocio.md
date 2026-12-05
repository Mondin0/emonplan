# Cuenta Propia — Roadmap de producto y modelo de negocio

*De ahora en más, trabajá por cuenta propia.*

Documento vivo con la propuesta de valor central, las próximas etapas del producto y las vías de monetización.

## 1. Propuesta de valor clave (electricista que hoy trabaja por WhatsApp)

Un electricista independiente no busca un ERP complejo; si presupuestar tarda más de un minuto, vuelve a mandar un mensaje suelto por WhatsApp. El valor real está en cuatro puntos:

1. **Imagen profesional que defiende el precio:** enviar un enlace limpio (`/p/<token>`) con nombre/matrícula, código de validación y PDF descargable genera confianza y reduce el regateo.
2. **Protección contra inflación y olvidos:** catálogo propio (**Mis precios**) y plantillas/combos de trabajos frecuentes para no perder margen ni omitir materiales.
3. **Cero fricción con WhatsApp:** el producto se monta sobre WhatsApp (armar en 4 pasos desde el celular y salir directo al chat del cliente) en lugar de intentar reemplazarlo.
4. **Control comercial mínimo:** ver en una pantalla qué presupuestos están enviados, aprobados, en obra o pendientes de cobro.

## 2. Siguiente camino del roadmap

Estado actual: monolito Go + PostgreSQL + React mobile-first, single-tenant local, flujo guiado de 4 pasos, **Studio avanzado** (gabinetes 12/18/24 con 2 rieles, catálogo DIN ampliado con especificación de compra, recorridos ortogonales manuales táctiles y por teclado, escala física DIN + margen de reserva con estimación de metros de cable, sincronización sumar/reemplazar con obras y exportación JSON/PNG/PDF A4 offline con marca del instalador), PDF de presupuesto con snapshot histórico, envío por WhatsApp con enlace temporal (`/p/<token>`) protegido por código revocable y control UX automatizado en 4 viewports (`make audit-ux`).

### Paquetes funcionales técnicos (entorno local)
- [x] **Studio Paquete 1** ([ficha](../agents/plans/studio-paquete-1.html)): gabinetes DIN 12/18/24 (2 rieles), catálogo ampliado con especificación de compra, exportar/importar JSON, integración bidireccional Obra ↔ Studio, edición inline de precios en Paso 2 y pantalla completa con `Escape`.
- [x] **Studio Paquete 2** ([ficha](../agents/plans/studio-paquete-2.html)): recorridos ortogonales editables (tiradores `44×44 px` con `↕`/`↔`, barra rápida móvil y teclado), escala física DIN (`18 mm/módulo`) y margen de reserva (`20%`) para estimar metros de cable (envío a obra en unidad `m` múltiplos de `0,5 m` con modo sumar/reemplazar), exportación offline PNG y ficha PDF A4 (marca del instalador, tema claro imprimible, A4 apaisado en 18 mód.) y gate UX multi-viewport (`scripts/audit-ux.mjs`).
- [ ] **Planos** *(próximo)*: soporte PDF para planos de obra, escala y colocación de símbolos eléctricos.
- [ ] **Normativa**: registro de jurisdicción y checklist de revisión pendiente (sin reglas automáticas ni fórmulas inventadas hasta contar con cláusulas oficiales AEA 90364).
- [ ] **Consolidación de Studio** *(retención SaaS, posterior)*: persistir tableros de Studio en PostgreSQL por `project_id`, unificar con el tablero rápido de `QuoteWizard` y agregar rótulos de circuito por térmica (`Luces`, `Tomas`, `Aire`) para que el PDF/PNG funcione como rotulado final de tablero en obra.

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
- **Plan Gratis (siempre):** uso básico gratuito (p. ej. hasta 5 presupuestos/mes o ilimitados) con marca discreta *"Hecho con Cuenta Propia"* al pie del PDF y de `/p/<token>`. Cada presupuesto enviado funciona como canal de adquisición viral.
- **Plan Pro (electricista independiente, ~USD 5–10/mes en ARS por Mercado Pago o anual con descuento):**
  - Sin marca de Cuenta Propia + logo propio.
  - Presupuestos, plantillas y clientes ilimitados.
  - Actualización masiva de precios, lista de compras a proveedores y control de señas/cobros.
  - Anexo visual de tablero DIN / planos en el presupuesto.
- **Plan Cuadrilla / Empresa chica (~USD 20–30/mes):** 3–5 usuarios compartiendo catálogo de precios y obras.

### Fase 2 — B2B2C (con masa crítica de electricistas activos)
- **Casas de electricidad y distribuidoras:** catálogos de precios actualizados en tiempo real dentro de Cuenta Propia y recepción directa de pedidos de materiales desde la app.
- **Escuelas y cursos de oficios:** licencias educativas sobre los módulos de **Capacitación** y **Studio** para formar alumnos directamente en la plataforma.

## 4. Validación inmediata antes de la Etapa 1

Mostrar la versión actual (flujo de 4 pasos + link `/p/<token>` con código + PDF) a 3–5 electricistas reales para validar en campo si el primer bloque a priorizar es **multi-tenant + HTTPS** o **logo/alias/aprobación del cliente**.
