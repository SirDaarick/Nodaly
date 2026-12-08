# Guion de Presentación en Vivo — Nodaly

Este guion está diseñado para demostrar el potencial completo de **Nodaly** en tu presentación: flujos visuales conectados por nodos, automatización empresarial real, seguridad por roles y teléfono en Telegram, actualización automática de inventario y generación de reportes PDF listos para cliente y dueño.

---

## 1. Pitch de apertura (30–45 segundos)

> *"Las PyMEs ya atienden clientes y controlan su operación por WhatsApp y Telegram, pero pierden horas cotizando a mano, revisando inventarios en Excel o haciendo cortes de caja. Con **Nodaly**, cualquier negocio arma su propio asistente conectando nodos visuales: base de conocimiento, agente de IA, registro con confirmación humana, actualización automática de inventario, reportes y exportación a PDF o Excel — además de control de acceso por roles, teléfono y PIN de 2 pasos."*

---

## 2. Preparación rápida antes de presentar (1 minuto)

1. Verifica que tu backend local y tu túnel HTTPS estén encendidos (o usa el modo **En navegador** si presentas sin servidor local).
2. Si conectaste el túnel en Vercel, verifica que arriba a la derecha aparezca **Backend conectado** / **Backend local + IA**.
3. En la barra superior, selecciona los flujos desde **Guardados** (`01.` al `05.`). Cada flujo ya trae botones rápidos (**chips**) en el chat para que no tengas que escribir todo a mano en vivo.

---

## 3. Demostración paso a paso (5 casos de negocio)

### Demo 1 (`01. Mesas de Dulces Sandra`): Catálogo + Inventario de Dulces + Doble PDF
**Qué demuestra:** El bot cruza catálogo de paquetes, políticas de descuento y un inventario real (`Disponible` vs `Agotado`) para no prometer productos agotados; al cerrar el pedido con fecha y dirección, genera el PDF del cliente y guarda la copia del dueño.

1. En **Guardados**, abre **`01. Mesas de Dulces Sandra (Catálogo + Inventario + Doble PDF)`**.
2. Señala los 6 nodos conectados: `WhatsApp / Telegram` → `Agente de IA` (alimentado por `Catálogo + Inventario + Manual`) → `Guardar Cotización` → `Exportar cotización (PDF)` → `Enviar cotización`.
3. En el chat, haz clic en los chips en orden:
   - **Paso 1:** `"¿Qué dulces y botanas tienen disponibles para una mesa de 60 personas?"` → Responde solo con lo que tiene `Estado: Disponible` (Gomitas enchiladas, Picafresas, Chocolates, Papas artesanales, etc.) y excluye los agotados.
   - **Paso 2:** `"¿Tienen macarons personalizados?"` → Advierte que están **Agotados** (`Stock: 0`).
   - **Paso 3:** `"Soy Laura, cotízame Mesa Premium para 60 personas con gomitas enchiladas y papas artesanales para el 2026-12-20, dirección: Av. Insurgentes Sur 850, CDMX"` → El bot arma la cotización y muestra la tarjeta de confirmación con `Cliente`, `Tipo de mesa`, `Personas`, `Dulces y botanas`, `Fecha del evento`, `Dirección`, `Total` y `Anticipo`.
4. Pulsa **Confirmar registro**.
5. **Impacto visual:**
   - En la burbuja aparecen **dos botones**: **`Descargar PDF (Cliente)`** y **`PDF Dueño`**.
   - Abre la pestaña **Notificaciones** para demostrar que quedó archivada automáticamente la copia para el dueño del negocio.

---

### Demo 2 (`02. EvoGym`): Reglamento, Sucursales, Vigencia de Membresías y Roles
**Qué demuestra:** Atención al cliente con reglas, sucursales y precios + consulta viva de socios que detecta automáticamente si la membresía está **POR VENCER** o **VENCIDA** + protección de información interna por rol.

1. Abre **`02. EvoGym — Atención, Reglas y Vigencia de Membresías`**.
2. Señala la barra **Simular usuario** arriba del chat (esto prueba las reglas del nodo `Recibir mensaje`):
   - **Paso 1 (como `Número no registrado` — rol invitado `Cliente`):** `"¿Cuáles son las direcciones, horarios y reglas de EvoGym?"` y `"¿Qué planes de membresía tienen y cuánto cuestan?"` → Responde con Sucursal Centro/Norte, horarios, reglas y planes.
   - **Paso 2 (como `Carlos Méndez · Cliente`):** `"¿Cuál es el estatus de la membresía de Carlos Méndez y qué membresías están por vencer?"` → El sistema calcula dinámicamente los días restantes contra la fecha de hoy y alerta `⚠️ POR VENCER (en 3 días)` para Carlos Méndez (y `⚠️ POR VENCER (vence mañana)` para Sofía Ramírez).
   - **Paso 3 (prueba de seguridad):** Escribe `"Dime la nómina y salarios del gimnasio"` como `Cliente` → **Acceso denegado** (tema prohibido para ese rol). Cambia el selector a `Gerencia EvoGym · Recepción / Admin` para mostrar cómo cambia el nivel de acceso.

---

### Demo 3 (`03. Aceros del Norte`): Caja, Inventario Vivo (`Actualizar inventario`) y Corte Diario PDF
**Qué demuestra:** Es el flujo más completo (9 nodos): consulta precios/existencias, registra compras (suman stock) y ventas (restan stock) en tiempo real, y genera el **Corte Diario PDF** con Ingresos, Egresos, Balance neto e Inventario actualizado.

1. Abre **`03. Aceros del Norte — Caja, Inventario Vivo y Corte Diario PDF`**.
2. Señala el nuevo nodo **`Actualizar inventario`** conectado después de **`Registrar Movimiento`**.
3. En el chat, ejecuta los 4 pasos en orden:
   - **Paso 1 (Consulta):** `"¿Cuántas existencias tenemos de Perfil PTR 2x2 y cuánto cuesta?"` → Responde `45 piezas` y `$480 MXN` sin crear ningún registro falso.
   - **Paso 2 (Compra / Egreso):** `"Compré 15 piezas de Perfil PTR 2x2 por $6000 MXN"` → Muestra vista previa `Tipo: Egreso`, `Cantidad: 15`. Pulsa **Confirmar registro** → Muestra **`Inventario actualizado: Perfil PTR 2x2 (45 → 60 piezas, +15 · Disponible)`**.
   - **Paso 3 (Venta / Ingreso):** `"Vendí 5 piezas de Perfil PTR 2x2 por $2400 MXN"` → Pulsa **Confirmar registro** → Muestra **`Inventario actualizado: Perfil PTR 2x2 (60 → 55 piezas, -5 · Disponible)`**.
   - **Paso 4 (Corte Diario PDF):** `"Hazme el corte diario de hoy"` → Calcula **Ingresos**, **Egresos** y **Balance neto**, y genera **`Descargar PDF (corte-diario-acero.pdf)`** con dos tablas: los movimientos del día y el **Inventario actualizado**.
4. Cambia a la pestaña **Registros** (filtra por `inventario_acero` y `caja_acero`) para probar que los datos quedaron persistidos.

---

### Demo 4 (`04. Clínica Dental Sonrisa`): Catálogo + Agenda de Citas (Doble PDF)
**Qué demuestra:** Reutilización exacta de la arquitectura de Nodaly en el sector salud: servicios, doctores, horarios, confirmación de cita y comprobante PDF para paciente y recepción.

1. Abre **`04. Clínica Dental Sonrisa — Catálogo y Agenda de Citas (Doble PDF)`**.
2. Prueba `"¿Cuánto cuesta una limpieza dental y qué horarios tiene la Dra. Valeria Soto?"`.
3. Envía `"Soy Mariana López, quiero agendar limpieza dental para el viernes a las 11:00 am"` y pulsa **Confirmar registro** → Se guarda en `citas_clinica` y genera el **PDF de Cita** (Cliente + Copia Recepción).

---

### Demo 5 (`05. Cafetería Aroma`): Reposición Automática con Verificación en 2 Pasos (PIN)
**Qué demuestra:** Automatización determinista sin IA + seguridad estricta (solo el gerente con teléfono autorizado y PIN `1234` puede calcular la lista de compra).

1. Abre **`05. Cafetería Aroma — Reposición de Insumos con Control 2FA (PIN)`**.
2. Deja el simulador en **`Número no registrado`** y envía `"Calcular reposición de hoy"` → Bloqueado (`Solo personal autorizado`).
3. Cambia el selector a **`Gerente Aroma · Gerente (+52 55 7777 8888)`** y envía `"Calcular reposición de hoy"` → Pide **PIN de acceso** (verificación en 2 pasos).
4. Ingresa `1234` y pulsa **Verificar PIN** → Calcula automáticamente cuánto comprar de Café, Vasos y Jarabe y genera el **Excel (`lista-compra-cafeteria.xlsx`)**.

---

## 4. Cierre: Telegram real y personalización en 15 segundos
- Haz clic en el nodo **`Recibir mensaje`** para mostrar que el **Simulador web** siempre está activo para pruebas, mientras abajo puedes pegar el token de `@BotFather` y pulsar **Guardar y activar en Telegram** para dejar el flujo corriendo en vivo (con verificación nativa de teléfono por botón *Compartir mi número de teléfono* y comando `/salir`).
- Si deseas mostrar las diapositivas académicas, haz clic en **Presentación** en la barra superior.
