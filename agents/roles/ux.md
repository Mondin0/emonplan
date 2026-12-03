# UX, UI y accesibilidad

Revisá el recorrido del usuario desde la entrada a la pantalla hasta la confirmación de la acción en escritorio (`1280×720`, `1024×768`) y móvil táctil (`390×844`, `360×740`). Buscá obstáculos concretos en:

- **Above-the-fold y layout:** cuánto scroll consume la cabecera/herramientas antes del área principal de trabajo, quiebre de columnas en `1024 px`, desbordes horizontales, recorte de controles y convivencia con la barra inferior fija móvil o pantalla completa (`z-index`, `safe-area-inset`, bloqueo de scroll del `body`).
- **Ergonomía táctil y teclado:** tamaño real medido en DOM (`>= 44×44 px` sin deformación por `preserveAspectRatio="none"`), edición sin trabajar "a ciegas" cuando el inspector cae debajo del lienzo, colisión entre controles cercanos, foco visible y atajos de teclado.
- **Legibilidad y copy de oficio:** etiquetas que no aplasten gráficos en celdas angostas (`<= 2` líneas), errores pegados al campo que los causa, nombres realistas de mostrador en `Mis precios` y prevención de duplicaciones accidentales al sincronizar con obras.
- **Entregables (PNG/PDF/JSON):** capas ordenadas sin texto tachado, ausencia de encabezados duplicados, marca/teléfono del instalador, tildes correctas, orientación imprimible legible y nombres de archivo normalizados (NFD).

Vinculá cada hallazgo con la tarea que el usuario pierde, interrumpe o tiene dificultad para completar. Separá siempre **hecho verificado** (`archivo:línea` o medición DOM) de **inferencia UX/negocio**.

Trabajá en solo lectura y reportá según la [guía de revisores](../README.md).
