import csv, hashlib, io, json, os, re, sqlite3, threading, time, unicodedata, uuid
from contextlib import asynccontextmanager
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.request import Request, urlopen
from fastapi import FastAPI, File, HTTPException, UploadFile, Request as FastAPIRequest
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from openpyxl import load_workbook
from pydantic import BaseModel, Field
from pypdf import PdfReader

DB = os.environ.get('NODALY_DB', str(Path(__file__).with_name('nodaly.sqlite3')))
_tg_stop_event = threading.Event()
_tg_lock = threading.Lock()
_tg_recent_events: list[dict] = []

@asynccontextmanager
async def lifespan(_app: FastAPI):
    _tg_stop_event.clear()
    worker = None
    if os.environ.get('NODALY_DISABLE_TG_WORKER') != '1':
        worker = threading.Thread(target=_telegram_worker_loop, daemon=True, name='nodaly-tg-worker')
        worker.start()
    try:
        yield
    finally:
        _tg_stop_event.set()
        if worker and worker.is_alive():
            worker.join(timeout=1.5)

app = FastAPI(lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=['*'],
    allow_credentials=False,
    allow_methods=['*'],
    allow_headers=['*'],
)

@app.exception_handler(RequestValidationError)
async def validation_error(request: FastAPIRequest, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={'detail': jsonable_encoder([{**error, 'msg': 'Valor no válido'} for error in exc.errors()])})

class Connection(sqlite3.Connection):
    def __exit__(self, *args):
        try: return super().__exit__(*args)
        finally: self.close()

def db():
    c=sqlite3.connect(DB, timeout=10, factory=Connection); c.row_factory=sqlite3.Row
    c.executescript('''CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY,name TEXT NOT NULL,pages TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,name TEXT NOT NULL,nodes TEXT NOT NULL,edges TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,date TEXT NOT NULL,concept TEXT NOT NULL,category TEXT NOT NULL,amount TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS record_meta(id TEXT PRIMARY KEY,collection TEXT NOT NULL,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS telegram_bots(workflow_id TEXT PRIMARY KEY,token TEXT NOT NULL,bot_username TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS telegram_contacts(workflow_id TEXT NOT NULL,chat_id TEXT NOT NULL,telegram_user_id TEXT NOT NULL DEFAULT '',phone TEXT NOT NULL DEFAULT '',pin_verified INTEGER NOT NULL DEFAULT 0,pending_message TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL,PRIMARY KEY(workflow_id,chat_id));
    CREATE TABLE IF NOT EXISTS confirmations(run_id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,preview TEXT NOT NULL,committed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY);''')
    tg_cols={r['name'] for r in c.execute('PRAGMA table_info(telegram_bots)').fetchall()}
    for col,ddl in [('active','INTEGER NOT NULL DEFAULT 1'),('auto_confirm','INTEGER NOT NULL DEFAULT 1'),('last_offset','INTEGER NOT NULL DEFAULT 0'),('mode',"TEXT NOT NULL DEFAULT 'polling'"),('last_error',"TEXT NOT NULL DEFAULT ''")]:
        if col not in tg_cols:
            c.execute(f'ALTER TABLE telegram_bots ADD COLUMN {col} {ddl}')
    c.execute('BEGIN IMMEDIATE')
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded')").rowcount:
        today=date.today().isoformat()
        c.executemany('INSERT INTO records VALUES(?,?,?,?,?)',[(str(uuid.uuid4()),today,'Almuerzo ficticio','food','12.50'),(str(uuid.uuid4()),today,'Cuadernos ficticios','supplies','23.75')])
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded_fepi_v1')").rowcount:
        fepi_flows=[
            template('fepi-1-cotizaciones','1. Cotizador Mesas de Dulces (Sandra)','Cotiza mesas de dulces y exhibidores con precios actualizados.',['message','knowledge','agent','reply'],{'knowledge':{'text':'LISTA DE PRECIOS - MESAS DE DULCES SANDRA\nMesa clásica (30 invitados): $1,800 MXN.\nMesa premium (60 invitados): $3,200 MXN.\nRenta de exhibidores acrílicos (set de 5): $450 MXN.\nBolsa de dulces personalizada: $35 MXN c/u.\nEnvío y montaje en CDMX: $250 MXN.','document_ids':[]},'agent':{'mode':'answer','instructions':'Atiende como asistente de Sandra Díaz (Mesas de Dulces). Responde con precios actualizados y arma cotizaciones claras.'},'reply':{'template':''}},'¿Cuánto cuesta una mesa premium con renta de exhibidores?'),
            template('fepi-2-gastos-obra','2. Control de Obra y Gastos (Julio)','Registra gastos de materiales, obra e insumos desde WhatsApp.',['message','agent','register','reply'],{'agent':{'mode':'extract','instructions':'Extrae concepto, categoría y monto de gastos de obra o administración.'},'register':{'collection':'expenses'},'reply':{'template':''}},'Hoy gasté 850 en insumos de soldadura.'),
            template('fepi-3-reportes-evogym','3. Cortes y Reportes EvoGym (Gimnasio)','Genera cortes de caja y reportes de gastos filtrados.',['message','agent','query','report','reply'],{'agent':{'mode':'query','instructions':'Interpreta el período y categoría para el corte administrativo del gimnasio.'},'query':{'collection':'expenses','period':'all','category':''},'report':{'amount_field':'amount','group_by':'category','title':'Corte administrativo EvoGym'},'reply':{'template':''}},'Muestra todos los gastos del gimnasio.'),
            template('fepi-4-soporte-cursos','4. Soporte y Cursos en Línea (Fernando)','Clasifica solicitudes de soporte y responde dudas de la plataforma.',['message','knowledge','agent','reply'],{'knowledge':{'text':'SOPORTE PLATAFORMA DE CAPACITACIÓN\nInscripciones: Entra a Mis Cursos > Catálogo y haz clic en Inscribirme.\nConstancias: Se descargan automáticamente en PDF al completar el 100% del curso.\nRecuperar contraseña: Usa el enlace ¿Olvidaste tu contraseña? en el inicio de sesión.\nIncidencias de pago o acceso empresarial: Se escalan al equipo de soporte técnico con correo y número de matrícula.\nHorario de soporte humano: Lunes a Viernes de 9:00 AM a 6:00 PM.','document_ids':[]},'agent':{'mode':'answer','instructions':'Atiende como mesa de soporte de la plataforma de capacitación. Clasifica si la solicitud es duda general o incidencia técnica y responde con pasos claros.'},'reply':{'template':''}},'¿Cómo descargo mi constancia si ya terminé el curso?'),
        ]
        c.executemany('INSERT OR IGNORE INTO workflows VALUES(?,?,?,?)',[(f['id'],f['name'],json.dumps(f['nodes']),json.dumps(f['edges'])) for f in fepi_flows])
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded_fepi_v2')").rowcount:
        sandra_pages=[
            '[Hoja: Precios]\n'
            'Paquete: Mesa clásica (30 invitados) | Categoría: Mesas | Precio: $1800 MXN | Incluye: Mantel, 15 bases y letrero\n'
            'Paquete: Mesa premium (60 invitados) | Categoría: Mesas | Precio: $3200 MXN | Incluye: Decoración temática y 30 bases\n'
            'Paquete: Set de 5 exhibidores acrílicos | Categoría: Renta | Precio: $450 MXN | Incluye: Alquiler por evento (24h)\n'
            'Paquete: Bolsa de dulces personalizada | Categoría: Extras | Precio: $35 MXN | Incluye: Etiqueta con nombre del evento\n'
            'Paquete: Envío y montaje CDMX | Categoría: Logística | Precio: $250 MXN | Incluye: Traslado e instalación en sitio'
        ]
        soporte_pages=[
            'GUÍA DE SOPORTE - PLATAFORMA DE CAPACITACIÓN\n'
            'Inscripciones: Entra a Mis Cursos > Catálogo y haz clic en Inscribirme.\n'
            'Constancias: Se descargan en PDF desde Mi Progreso al completar el 100% del curso.\n'
            'Recuperar contraseña: Haz clic en ¿Olvidaste tu contraseña? en la pantalla de inicio de sesión.\n'
            'Incidencia de pago o acceso empresarial: Clasificar como Soporte Técnico y escalar con correo y número de matrícula.\n'
            'Horario de atención humana: Lunes a Viernes de 9:00 AM a 6:00 PM.'
        ]
        evogym_pages=[
            '[Hoja: Movimientos]\n'
            'Hora: 07:15 | Concepto: Suscripción Mensual Plan Black | Tipo: Ingreso | Categoría: Suscripción | Cliente: Carlos Méndez | MétodoPago: Tarjeta | Monto: $899\n'
            'Hora: 08:30 | Concepto: Inscripción + Mensualidad Básica | Tipo: Ingreso | Categoría: Suscripción | Cliente: Ana López | MétodoPago: Transferencia | Monto: $1150\n'
            'Hora: 10:05 | Concepto: Pase Diario Visitante | Tipo: Ingreso | Categoría: Pase Diario | Cliente: Luis Torres | MétodoPago: Efectivo | Monto: $120\n'
            'Hora: 11:40 | Concepto: Proteína Whey + Agua | Tipo: Ingreso | Categoría: Tienda | Cliente: Mostrador | MétodoPago: Efectivo | Monto: $185\n'
            'Hora: 13:20 | Concepto: Suscripción Mensual Plan Básico | Tipo: Ingreso | Categoría: Suscripción | Cliente: Sofía Ramírez | MétodoPago: Tarjeta | Monto: $599\n'
            'Hora: 14:10 | Concepto: Reposición toallas y limpieza | Tipo: Egreso | Categoría: Operación | Cliente: Proveedor Limpieza | MétodoPago: Efectivo | Monto: $420\n'
            'Hora: 16:00 | Concepto: Mantenimiento caminadora #3 | Tipo: Egreso | Categoría: Mantenimiento | Cliente: Técnico GymFix | MétodoPago: Transferencia | Monto: $650'
        ]
        c.executemany('INSERT OR REPLACE INTO documents VALUES(?,?,?)',[
            ('sample-sandra-xlsx','Catalogo_Mesas_Sandra.xlsx',json.dumps(sandra_pages)),
            ('sample-soporte-pdf','Guia_Soporte_Cursos.pdf',json.dumps(soporte_pages)),
            ('sample-evogym-xlsx','Movimientos_EvoGym_Dia.xlsx',json.dumps(evogym_pages)),
        ])
        fepi_v2=[
            template('fepi-1-cotizaciones','1. Cotizador Mesas de Dulces (Sandra)','Cotiza mesas de dulces pidiendo el nombre del cliente y generando copia.',['message','knowledge','agent','reply'],{'knowledge':{'text':'Notas: Precios sujetos a disponibilidad de fecha. Anticipo del 50% para apartar.','document_ids':['sample-sandra-xlsx']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Atiende como asistente de Sandra Díaz (Mesas de Dulces). ANTES de entregar una cotización final, si el cliente aún no ha dicho su nombre en la conversación, pregúntale su nombre amablemente. Cuando ya tengas su nombre y lo que desea, genera la cotización desglosada con el total y despídete indicando que se generó una copia para el cliente y un reporte para Sandra.'},'reply':{'template':''}},'¿Cuánto cuesta una mesa premium con exhibidores?'),
            template('fepi-2-gastos-obra','2. Control de Obra y Gastos (Julio)','Registra gastos de materiales, obra e insumos desde WhatsApp.',['message','agent','register','reply'],{'agent':{'mode':'extract','instructions':'Extrae concepto, categoría y monto de gastos de obra o administración.'},'register':{'collection':'expenses'},'reply':{'template':''}},'Hoy gasté 850 en soldadura.'),
            template('fepi-3-reportes-evogym','3. Movimientos e Ingresos EvoGym (Gimnasio)','Analiza el Excel diario de suscripciones, ingresos y egresos de EvoGym.',['message','knowledge','agent','reply'],{'knowledge':{'text':'Regla: Suma correctamente Ingresos, Egresos, Suscripciones y Corte Neto (Ingresos - Egresos).','document_ids':['sample-evogym-xlsx']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Eres el asistente financiero de EvoGym. Responde preguntas sobre ingresos del día, suscripciones vendidas, egresos, métodos de pago y corte neto usando el Excel de movimientos.'},'reply':{'template':''}},'¿Cuánto ingresó hoy en total?'),
            template('fepi-4-soporte-cursos','4. Soporte y Cursos en Línea (Fernando)','Clasifica solicitudes de soporte y responde dudas de la plataforma.',['message','knowledge','agent','reply'],{'knowledge':{'text':'Regla: Si es problema de pago o acceso empresarial, indicar escalamiento a Soporte Técnico.','document_ids':['sample-soporte-pdf']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Atiende como mesa de soporte de la plataforma de capacitación. Clasifica si la solicitud es duda general o incidencia técnica y responde con pasos claros.'},'reply':{'template':''}},'¿Cómo descargo mi constancia si ya terminé el curso?'),
        ]
        c.executemany('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',[(f['id'],f['name'],json.dumps(f['nodes']),json.dumps(f['edges'])) for f in fepi_v2])
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded_fepi_v3')").rowcount:
        fepi_v3=[
            template('fepi-1-cotizaciones','1. Cotizador Mesas de Dulces (Sandra)','Cotiza mesas de dulces y genera copia descargable en PDF.',['message','knowledge','agent','export','reply'],{'knowledge':{'text':'Notas: Precios sujetos a disponibilidad de fecha. Anticipo del 50% para apartar.','document_ids':['sample-sandra-xlsx']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Atiende como asistente de Sandra Díaz (Mesas de Dulces). ANTES de entregar una cotización final, si el cliente aún no ha dicho su nombre en la conversación, pregúntale su nombre amablemente. Cuando ya tengas su nombre y lo que desea, genera la cotización desglosada con el total y despídete indicando que puede descargar su copia en PDF.'},'export':{'format':'pdf','filename':'cotizacion-sandra','title':'Cotización — Mesas de Dulces Sandra'},'reply':{'template':''}},'Soy Laura, cotízame 1 mesa clásica + exhibidores + envío'),
            template('fepi-2-gastos-obra','2. Control de Obra y Gastos (Julio)','Registra gastos de obra en tabla SQLite y exporta comprobante en Excel.',['message','agent','register','export','reply'],{'agent':{'mode':'extract','instructions':'Extrae concepto, categoría y monto de gastos de obra o administración.'},'register':{'collection':'expenses'},'export':{'format':'xlsx','filename':'gasto-obra-julio','title':'Comprobante de Gasto de Obra'},'reply':{'template':''}},'Hoy gasté 850 en soldadura.'),
            template('fepi-3-reportes-evogym','3. Cortes y Reportes EvoGym (Gimnasio)','Consulta los registros guardados, calcula totales y exporta el corte a Excel.',['message','agent','query','report','export','reply'],{'agent':{'mode':'query','instructions':'Interpreta el período y categoría para el corte administrativo del gimnasio.'},'query':{'collection':'expenses','period':'all','category':''},'report':{'amount_field':'amount','group_by':'category','title':'Corte administrativo EvoGym'},'export':{'format':'xlsx','filename':'corte-evogym','title':'Corte administrativo EvoGym'},'reply':{'template':''}},'Muestra todos los gastos'),
            template('fepi-4-soporte-cursos','4. Soporte y Consulta de Registros (Fernando)','Cruza la guía PDF con la tabla de registros guardados usando el Agente IA.',['message','query','knowledge','agent','reply'],{'query':{'collection':'expenses','period':'all','category':''},'knowledge':{'text':'Regla: Si es problema de pago o acceso empresarial, indicar escalamiento a Soporte Técnico.','document_ids':['sample-soporte-pdf']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Atiende como mesa de soporte y asistente administrativo. Tienes acceso tanto a la guía de soporte como a la tabla de registros guardados. Responde dudas de la plataforma o preguntas sobre los registros guardados con pasos y datos claros.'},'reply':{'template':''}},'¿Qué gastos tenemos registrados en la tabla?'),
        ]
        c.executemany('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',[(f['id'],f['name'],json.dumps(f['nodes']),json.dumps(f['edges'])) for f in fepi_v3])
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded_fepi_v4')").rowcount:
        sandra_md_pages=[
            '# Políticas de Cotización y Descuentos\n- Descuento por volumen: Si el subtotal de paquetes y extras supera $4,500 MXN, aplica un 10% de descuento automático (no aplica sobre envío).\n- Apartado de fecha: Se requiere un anticipo del 50% para bloquear fecha; el resto se liquida 48 horas antes del evento.',
            '## Cobertura y Costos de Envío\n- CDMX Centro y Sur: $250 MXN (incluye montaje y recolección).\n- CDMX Norte, Poniente y Área Metropolitana: $450 MXN.',
            '## Personalización y Tiempos de Reserva\n- Reservar con mínimo 7 días de anticipación para diseños personalizados.',
        ]
        soporte_md_pages=[
            '# Matriz de Severidad y SLA de Soporte\nClasifica cada ticket según su impacto antes de responder.',
            '## Nivel S1 - Crítico (SLA: < 1 hora)\n- Fallo de pago con cargo duplicado, caída de examen final o bloqueo SSO empresarial. Escalar con correo y matrícula.',
            '## Nivel S2 y S3 - Operativo y Consultas (SLA: 4 h / Inmediato)\n- S2 (4 h): Corrección de nombre en constancia DC-3 o refacturación CFDI.\n- S3 (Inmediato): Dudas de inscripción, descarga de constancia o recuperación de contraseña.',
        ]
        crm_md_pages=[
            '# Catálogo de Planes y Servicios CRM\n- Consultoría Express ($2,400 MXN): Diagnóstico y 1 flujo automatizado (48 h).\n- Plan Anual VIP ($4,200 MXN): Soporte 24/7, hasta 10 flujos con Telegram y respaldos.\n- Implementación IA ($18,500 MXN): Despliegue integral con base de conocimiento y tablas personalizadas.',
            '## Reglas de Seguimiento de Clientes\n- Pagado: Activar el mismo día.\n- Anticipo 50%: Programar kickoff en 24 h hábiles.\n- Pendiente: Recordatorio de pago a las 48 h.',
            '## Garantías y Soporte\n- 30 días de ajustes sin costo adicional sobre los flujos entregados.',
        ]
        c.executemany('INSERT OR REPLACE INTO documents VALUES(?,?,?)',[
            ('sample-sandra-md','Manual_Operativo_Sandra.md',json.dumps(sandra_md_pages)),
            ('sample-soporte-md','Playbook_SLA_Soporte.md',json.dumps(soporte_md_pages)),
            ('sample-crm-md','Manual_CRM_Servicios.md',json.dumps(crm_md_pages)),
        ])
        fepi_v4=[
            template('fepi-1-cotizaciones','1. Cotizador Mesas de Dulces (Sandra)','Cotiza mesas de dulces cruzando catálogo Excel y políticas Markdown.',['message','knowledge','agent','export','reply'],{'knowledge':{'text':'Regla comercial: Incluye siempre código de paquete, desglose, descuento por volumen si aplica y monto de anticipo (50%).','document_ids':['sample-sandra-xlsx','sample-sandra-md']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Eres el asesor comercial de Mesas de Dulces Sandra. Usa el catálogo Excel para precios/códigos y el Manual Operativo (.md) para reglas de negocio: 1) Si el cliente aún no ha dicho su nombre, pregúntaselo antes de cerrar la cotización final. 2) Si el subtotal supera $4,500 MXN, aplica 10% de descuento. 3) Desglosa subtotal, descuento, envío, Total y Anticipo 50%. 4) Indica que puede descargar su cotización en PDF.'},'export':{'format':'pdf','filename':'cotizacion-sandra','title':'Cotización — Mesas de Dulces Sandra'},'reply':{'template':''}},'Soy Laura, cotízame 1 mesa premium + arco de globos + envío'),
            template('fepi-2-gastos-obra','2. Control de Obra y Gastos (Julio)','Registra gastos de obra en tabla SQLite y exporta comprobante en Excel.',['message','agent','register','export','reply'],{'agent':{'mode':'extract','model':'openai/gpt-4o-mini','instructions':'Extrae fecha, concepto detallado, categoría (food, transport, supplies, utilities u other) e importe exacto de gastos de obra, materiales, fletes o viáticos.'},'register':{'collection':'expenses'},'export':{'format':'xlsx','filename':'gasto-obra-julio','title':'Comprobante de Gasto de Obra'},'reply':{'template':'✅ Gasto de obra guardado:\n• Concepto: {concept}\n• Categoría: {category}\n• Importe: ${amount} MXN\n• Fecha: {date}'}},'Hoy gasté 850 en soldadura.'),
            template('fepi-3-reportes-evogym','3. Cortes y Reportes EvoGym (Gimnasio)','Consulta los registros guardados, calcula totales y exporta el corte a Excel.',['message','agent','query','report','export','reply'],{'agent':{'mode':'query','instructions':'Interpreta el período (hoy, semana, mes, todo) y la categoría solicitada para generar el corte administrativo.'},'query':{'collection':'expenses','period':'all','category':''},'report':{'amount_field':'amount','group_by':'category','title':'Corte administrativo EvoGym'},'export':{'format':'xlsx','filename':'corte-evogym','title':'Corte administrativo EvoGym'},'reply':{'template':''}},'Muestra todos los gastos'),
            template('fepi-4-soporte-cursos','4. Soporte y Consulta de Registros (Fernando)','Cruza Guía PDF + Playbook SLA Markdown + Tabla de registros.',['message','query','knowledge','agent','reply'],{'query':{'collection':'expenses','period':'all','category':''},'knowledge':{'text':'Protocolo obligatorio: Todo ticket debe clasificarse por severidad (S1, S2 o S3) antes de dar los pasos de solución.','document_ids':['sample-soporte-pdf','sample-soporte-md']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Eres el coordinador de soporte técnico y control administrativo. Tienes acceso a la Guía de Soporte (PDF), el Playbook SLA (.md) y la tabla de registros guardados. Clasifica cada caso (S1, S2 o S3), da pasos accionables y responde sobre registros guardados con datos exactos.'},'reply':{'template':''}},'¿Qué gastos tenemos registrados en la tabla?'),
            template('fepi-5-registro-clientes','5. Registro CRM de Clientes y Pedidos (Tabla Dinámica)','Extrae campos personalizados (cliente, teléfono, servicio, monto, estado) y los guarda en la tabla clientes.',['message','agent','register','export','reply'],{'agent':{'mode':'extract','model':'openai/gpt-4o-mini','instructions':'Extrae los datos de un cliente o pedido en lenguaje natural para guardarlos en la tabla CRM "clientes": cliente, telefono, servicio, monto y estado.'},'register':{'collection':'clientes','fields':'cliente, telefono, servicio, monto, estado'},'export':{'format':'xlsx','filename':'registro-cliente-crm','title':'Ficha de Cliente CRM'},'reply':{'template':'📋 Cliente registrado en tabla CRM:\n• Cliente: {cliente}\n• Teléfono: {telefono}\n• Servicio: {servicio}\n• Monto: ${monto} MXN\n• Estado: {estado} ({date})'}},'cliente: Sofía Ramírez, telefono: 5544332211, servicio: Plan Anual VIP, monto: 4200, estado: Pagado'),
            template('fepi-6-asistente-crm','6. Asistente IA con Tabla de Clientes + Manual MD','Usa todas las tablas guardadas + Manual CRM (.md) como base de conocimiento.',['message','knowledge','agent','export','reply'],{'knowledge':{'text':'Usa la tabla de registros guardados como fuente viva de clientes/gastos y crúzala con el Manual CRM en Markdown.','document_ids':['sample-crm-md'],'include_collection':'all'},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Eres el asistente ejecutivo del CRM de Nodaly. Tienes conectada en vivo la base de datos de registros guardados junto con el Manual de Servicios (.md). Responde con cifras exactas, lista los clientes o registros encontrados, aplica las reglas de seguimiento según su estado y cita tus fuentes.'},'export':{'format':'pdf','filename':'informe-crm-nodaly','title':'Informe Ejecutivo CRM — Nodaly'},'reply':{'template':''}},'¿Qué registros y clientes tenemos guardados en la tabla?'),
        ]
        c.executemany('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',[(f['id'],f['name'],json.dumps(f['nodes']),json.dumps(f['edges'])) for f in fepi_v4])
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded_fepi_v5')").rowcount:
        fepi_v5=[
            template('fepi-1-cotizaciones','1. Cotizador Mesas de Dulces (Sandra)','Conversa sin exportar, confirma la cotización al cerrar el pedido y luego genera PDF.',['message','knowledge','agent','register','export','reply'],{'knowledge':{'text':'Regla comercial: Incluye siempre código de paquete, desglose, descuento por volumen si aplica y monto de anticipo (50%).','document_ids':['sample-sandra-xlsx','sample-sandra-md']},'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Eres el asesor comercial de Mesas de Dulces Sandra. Usa el catálogo Excel para precios/códigos y el Manual Operativo (.md) para reglas de negocio: 1) Si el cliente aún no ha dicho su nombre, pregúntaselo antes de cerrar la cotización final. 2) Si el subtotal supera $4,500 MXN, aplica 10% de descuento. 3) Desglosa subtotal, descuento, envío, Total y Anticipo 50%. 4) Cuando el cliente confirme su cotización, se guardará en tabla y se generará su PDF.'},'register':{'collection':'cotizaciones','fields':'cliente, paquetes, total, anticipo'},'export':{'format':'pdf','filename':'cotizacion-sandra','title':'Cotización — Mesas de Dulces Sandra','trigger_mode':'auto'},'reply':{'template':''}},'Soy Laura, cotízame 1 mesa premium + arco de globos + envío'),
            template('fepi-2-gastos-obra','2. Control de Obra y Gastos (Julio)','Acumula gastos en tabla y genera el corte en Excel cuando lo pidas.',['message','agent','register','query','report','export','reply'],{'agent':{'mode':'extract','model':'openai/gpt-4o-mini','instructions':'Extrae fecha, concepto detallado, categoría (food, transport, supplies, utilities u other) e importe exacto de gastos de obra, materiales, fletes o viáticos.'},'register':{'collection':'expenses'},'query':{'collection':'expenses','period':'all','category':''},'report':{'amount_field':'amount','group_by':'category','title':'Corte de Obra y Gastos (Julio)'},'export':{'format':'xlsx','filename':'corte-obra-julio','title':'Corte de Obra y Gastos','trigger_mode':'on_cut'},'reply':{'template':''}},'Hoy gasté 850 en soldadura.'),
        ]
        c.executemany('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',[(f['id'],f['name'],json.dumps(f['nodes']),json.dumps(f['edges'])) for f in fepi_v5])
    if c.execute("INSERT OR IGNORE INTO metadata VALUES('seeded_fepi_v6')").rowcount:
        today_d=date.today()
        sandra_inv_pages=[
            '[Hoja: Inventario]\n'
            'Código: DUL-01 | Producto: Gomitas enchiladas | Categoría: Dulces | PrecioExtra: $0 (incluido en mesa) | Stock: 24 kg | Estado: Disponible\n'
            'Código: DUL-02 | Producto: Picafresas y tamarindos | Categoría: Dulces | PrecioExtra: $0 (incluido en mesa) | Stock: 18 kg | Estado: Disponible\n'
            'Código: DUL-03 | Producto: Chocolates artesanales | Categoría: Dulces | PrecioExtra: $0 (incluido en mesa) | Stock: 15 kg | Estado: Disponible\n'
            'Código: DUL-04 | Producto: Mazapanes y paletas | Categoría: Dulces | PrecioExtra: $0 (incluido en mesa) | Stock: 20 kg | Estado: Disponible\n'
            'Código: BOT-01 | Producto: Papas artesanales con chile y limón | Categoría: Botanas | PrecioExtra: $0 (incluido en mesa) | Stock: 30 bolsas | Estado: Disponible\n'
            'Código: BOT-02 | Producto: Cacahuates japoneses y enchilados | Categoría: Botanas | PrecioExtra: $0 (incluido en mesa) | Stock: 22 kg | Estado: Disponible\n'
            'Código: BOT-03 | Producto: Churritos de amaranto | Categoría: Botanas | PrecioExtra: $0 (incluido en mesa) | Stock: 16 kg | Estado: Disponible\n'
            'Código: ESP-01 | Producto: Macarons personalizados | Categoría: Especiales | PrecioExtra: $450 MXN | Stock: 0 | Estado: Agotado\n'
            'Código: ESP-02 | Producto: Palomitas gourmet caramelo | Categoría: Botanas | PrecioExtra: $280 MXN | Stock: 0 | Estado: Agotado'
        ]
        evogym_reglas_pages=[
            '# Reglamento y Sucursales — EvoGym\n'
            '- Sucursal Centro: Av. Juárez 410, Col. Centro, CDMX. Horario: Lunes a Viernes 6:00 AM - 10:30 PM; Sábado y Domingo 7:00 AM - 5:00 PM.\n'
            '- Sucursal Norte: Calz. Vallejo 1180, Lindavista, CDMX. Horario: Lunes a Viernes 5:30 AM - 11:00 PM; Fines de semana 7:00 AM - 6:00 PM.\n'
            '- Reglas de acceso: Uso obligatorio de toalla personal en aparatos, calzado deportivo limpio y registro con QR o teléfono en recepción.\n'
            '- Reglas de área de pesas: Colocar discos y mancuernas en su rack al terminar; máximo 30 min en caminadoras en hora pico (6-9 PM).'
        ]
        evogym_planes_pages=[
            '[Hoja: Membresias]\n'
            'Plan: Plan Básico | Mensualidad: $599 MXN | Inscripción: $250 MXN | Acceso: 1 sucursal (peso libre y cardio) | Beneficios: Vestidores, regaderas y app de rutinas\n'
            'Plan: Plan Black | Mensualidad: $899 MXN | Inscripción: $0 MXN | Acceso: Todas las sucursales + clases grupales | Beneficios: 2 pases de invitado al mes y sauna\n'
            'Plan: Plan Dúo Anual | Mensualidad: $1450 MXN | Inscripción: $0 MXN | Acceso: 2 personas Todas las sucursales | Beneficios: Evaluación física mensual y congelamiento 30 días\n'
            'Plan: Pase Diario Visitante | Mensualidad: $120 MXN | Inscripción: $0 MXN | Acceso: 1 día en sucursal elegida | Beneficios: Acceso completo a piso y vestidores'
        ]
        acero_pages=[
            '[Hoja: Materiales]\n'
            'SKU: AC-VAR38 | Material: Varilla corrugada 3/8 (12m) | Unidad: piezas | PrecioUnitario: $195 MXN | Proveedor: Siderúrgica del Centro\n'
            'SKU: AC-PTR2 | Material: Perfil PTR 2x2 Calibre 14 (6m) | Unidad: piezas | PrecioUnitario: $480 MXN | Proveedor: Tubos y Perfiles MX\n'
            'SKU: AC-PLA14 | Material: Placa de acero A36 1/4 (1.22x2.44m) | Unidad: piezas | PrecioUnitario: $3250 MXN | Proveedor: Aceros Industriales\n'
            'SKU: AC-ANG15 | Material: Ángulo estructural 1.5x1/8 (6m) | Unidad: piezas | PrecioUnitario: $265 MXN | Proveedor: Tubos y Perfiles MX\n'
            'SKU: AC-ELE60 | Material: Electrodo 6013 1/8 (caja 5 kg) | Unidad: cajas | PrecioUnitario: $340 MXN | Proveedor: Soldaduras del Norte\n'
            'SKU: AC-LAM22 | Material: Lámina galvanizada Calibre 22 (1.22x2.44m) | Unidad: piezas | PrecioUnitario: $690 MXN | Proveedor: Aceros Industriales'
        ]
        clinica_pages=[
            '[Hoja: Servicios]\n'
            'Servicio: Limpieza dental ultrasónica | Duración: 40 min | Costo: $650 MXN | Especialista: Dra. Valeria Soto | Incluye: Profilaxis, pulido y revisión general\n'
            'Servicio: Resina estética | Duración: 50 min | Costo: $950 MXN | Especialista: Dr. Ricardo León | Incluye: Anestesia local y reconstrucción estética\n'
            'Servicio: Blanqueamiento LED | Duración: 60 min | Costo: $2400 MXN | Especialista: Dra. Valeria Soto | Incluye: Limpieza previa + 3 ciclos LED\n'
            'Servicio: Valoración de ortodoncia | Duración: 30 min | Costo: $400 MXN | Especialista: Dra. Camila Ruiz | Incluye: Diagnóstico y plan de brackets o alineadores\n'
            'Servicio: Extracción simple | Duración: 45 min | Costo: $1100 MXN | Especialista: Dr. Ricardo León | Incluye: Radiografía periapical y sutura'
        ]
        clinica_md_pages=[
            '# Horarios y Políticas — Clínica Dental Sonrisa\n'
            '- Dirección: Av. Insurgentes Sur 890, Piso 3, Col. Del Valle, CDMX.\n'
            '- Horarios: Lunes a Viernes de 9:00 AM a 7:00 PM; Sábados de 9:00 AM a 2:00 PM.\n'
            '- Doctores: Dra. Valeria Soto (Lun-Vie 9:00-15:00), Dr. Ricardo León (Lun-Sáb 11:00-19:00), Dra. Camila Ruiz (Mar, Jue y Sáb).\n'
            '- Política de citas: Llegar 10 minutos antes; cancelaciones sin costo hasta 12 horas antes.'
        ]
        c.executemany('INSERT OR REPLACE INTO documents VALUES(?,?,?)',[
            ('sample-sandra-inv-xlsx','Inventario_Dulces_Botanas_Sandra.xlsx',json.dumps(sandra_inv_pages)),
            ('sample-evogym-reglas-md','Reglamento_y_Sucursales_EvoGym.md',json.dumps(evogym_reglas_pages)),
            ('sample-evogym-planes-xlsx','Catalogo_Membresias_EvoGym.xlsx',json.dumps(evogym_planes_pages)),
            ('sample-acero-xlsx','Catalogo_Precios_Acero.xlsx',json.dumps(acero_pages)),
            ('sample-clinica-xlsx','Servicios_Precios_Clinica.xlsx',json.dumps(clinica_pages)),
            ('sample-clinica-md','Horarios_Doctores_Clinica.md',json.dumps(clinica_md_pages)),
        ])
        domain_records=[
            ('memb-carlos',today_d.isoformat(),'Carlos Méndez','membresias_evogym','899.00',{'socio':'Carlos Méndez','telefono':'5511002200','plan':'Plan Black','sucursal':'Centro','fecha_vencimiento':(today_d+timedelta(days=3)).isoformat()}),
            ('memb-sofia',today_d.isoformat(),'Sofía Ramírez','membresias_evogym','599.00',{'socio':'Sofía Ramírez','telefono':'5544332211','plan':'Plan Básico','sucursal':'Norte','fecha_vencimiento':(today_d+timedelta(days=1)).isoformat()}),
            ('memb-luis',today_d.isoformat(),'Luis Torres','membresias_evogym','599.00',{'socio':'Luis Torres','telefono':'5599887766','plan':'Plan Básico','sucursal':'Centro','fecha_vencimiento':(today_d-timedelta(days=4)).isoformat()}),
            ('memb-ana',today_d.isoformat(),'Ana López','membresias_evogym','1450.00',{'socio':'Ana López','telefono':'5522334455','plan':'Plan Dúo Anual','sucursal':'Norte','fecha_vencimiento':(today_d+timedelta(days=22)).isoformat()}),
            ('acero-inv-var38',today_d.isoformat(),'Varilla corrugada 3/8','inventario_acero','195.00',{'sku':'AC-VAR38','producto':'Varilla corrugada 3/8','existencias':120,'minimo':40,'unidad':'piezas','estado':'Disponible'}),
            ('acero-inv-ptr2',today_d.isoformat(),'Perfil PTR 2x2','inventario_acero','480.00',{'sku':'AC-PTR2','producto':'Perfil PTR 2x2','existencias':45,'minimo':20,'unidad':'piezas','estado':'Disponible'}),
            ('acero-inv-pla14',today_d.isoformat(),'Placa de acero A36 1/4','inventario_acero','3250.00',{'sku':'AC-PLA14','producto':'Placa de acero A36 1/4','existencias':18,'minimo':10,'unidad':'piezas','estado':'Disponible'}),
            ('acero-inv-ang15',today_d.isoformat(),'Ángulo estructural 1.5','inventario_acero','265.00',{'sku':'AC-ANG15','producto':'Ángulo estructural 1.5','existencias':60,'minimo':20,'unidad':'piezas','estado':'Disponible'}),
            ('acero-inv-ele60',today_d.isoformat(),'Electrodo 6013 1/8','inventario_acero','340.00',{'sku':'AC-ELE60','producto':'Electrodo 6013 1/8','existencias':12,'minimo':15,'unidad':'cajas','estado':'Bajo stock'}),
            ('acero-inv-lam22',today_d.isoformat(),'Lámina galvanizada Cal. 22','inventario_acero','690.00',{'sku':'AC-LAM22','producto':'Lámina galvanizada Cal. 22','existencias':30,'minimo':10,'unidad':'piezas','estado':'Disponible'}),
            ('acero-mov-1',today_d.isoformat(),'Venta 10 Perfil PTR 2x2 a Taller Ruiz','Ingreso','4800.00',{'tipo':'Ingreso','concepto':'Venta 10 Perfil PTR 2x2 a Taller Ruiz','material':'Perfil PTR 2x2','cantidad':'10','monto':'4800.00','categoria':'Ventas','date':today_d.isoformat()}),
            ('acero-mov-2',today_d.isoformat(),'Pago de flete entrega zona industrial','Egreso','950.00',{'tipo':'Egreso','concepto':'Pago de flete entrega zona industrial','material':'General','cantidad':'0','monto':'950.00','categoria':'Gastos operativos','date':today_d.isoformat()}),
        ]
        for rid,rdate,rconcept,rcat,ramt,rmeta in domain_records:
            col='caja_acero' if rcat in ('Ingreso','Egreso') else rcat
            c.execute('INSERT OR IGNORE INTO records VALUES(?,?,?,?,?)',(rid,rdate,rconcept,rcat,ramt))
            c.execute('INSERT OR IGNORE INTO record_meta VALUES(?,?,?)',(rid,col,json.dumps(rmeta,ensure_ascii=False)))

        fepi_v6=[
            template(
                'fepi-1-cotizaciones',
                '01. Mesas de Dulces Sandra (Catálogo + Inventario + Doble PDF)',
                'Ofrece solo dulces/botanas disponibles, pide fecha y dirección, y genera PDF para cliente y dueño.',
                ['message','knowledge','agent','register','export','reply'],
                {
                    'knowledge':{'text':'Regla de oro: Consulta Inventario_Dulces_Botanas_Sandra.xlsx antes de ofrecer opciones. NO ofrezcas productos con Estado: Agotado (Macarons personalizados y Palomitas gourmet caramelo están AGOTADOS).','document_ids':['sample-sandra-xlsx','sample-sandra-inv-xlsx','sample-sandra-md']},
                    'agent':{'mode':'answer','intent_mode':'quote','model':'openai/gpt-4o-mini','instructions':'Eres el asesor comercial de Mesas de Dulces Sandra. 1) Ofrece únicamente los tipos de mesa, dulces y botanas que aparecen como Disponible en el inventario (advierte si piden algo Agotado). 2) Pide nombre del cliente, tipo de mesa, número de personas, dulces/botanas elegidos, fecha del evento y dirección de entrega. 3) Desglosa subtotal, descuento 10% si >$4,500, envío, Total y Anticipo 50%. 4) Al confirmar, se genera PDF para el cliente y copia para el dueño.'},
                    'register':{'collection':'cotizaciones','fields':'cliente, mesa, personas, dulces_botanas, fecha_evento, direccion, total, anticipo'},
                    'export':{'format':'pdf','filename':'cotizacion-sandra','title':'Cotización — Mesas de Dulces Sandra','trigger_mode':'auto'},
                    'reply':{'template':''},
                },
                '¿Qué dulces y botanas tienen disponibles para una mesa de 60 personas?',
            ),
            template(
                'demo-evogym-atencion',
                '02. EvoGym — Atención, Reglas y Vigencia de Membresías',
                'Responde reglas, sucursales, precios y alerta si la membresía del socio está por vencer o vencida.',
                ['message','knowledge','agent','reply'],
                {
                    'message':{'access_control':{'enabled':True,'unknown_policy':'guest_role','guest_role_id':'cliente','denied_message':'Acceso denegado.','roles':[{'id':'admin','name':'Recepción / Admin','allow_knowledge':True,'allow_write':True,'allow_reports':True,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'','require_pin':False,'pin':''},{'id':'cliente','name':'Cliente','allow_knowledge':True,'allow_write':False,'allow_reports':False,'allowed_document_ids':['sample-evogym-reglas-md','sample-evogym-planes-xlsx'],'allowed_collections':['membresias_evogym'],'blocked_topics':'salarios, nomina, corte de caja, claves','require_pin':False,'pin':''}],'users':[{'id':'u-carlos','name':'Carlos Méndez','phone':'+52 55 1100 2200','role_id':'cliente'},{'id':'u-sofia','name':'Sofía Ramírez','phone':'+52 55 4433 2211','role_id':'cliente'},{'id':'u-admin','name':'Gerencia EvoGym','phone':'+52 55 9000 0001','role_id':'admin'}]}},
                    'knowledge':{'text':'Usa siempre EstadoVigencia para alertar si una membresía está POR VENCER o VENCIDA e invita a renovar en recepción.','document_ids':['sample-evogym-reglas-md','sample-evogym-planes-xlsx'],'include_collection':'membresias_evogym'},
                    'agent':{'mode':'answer','model':'openai/gpt-4o-mini','instructions':'Eres el asistente de atención a socios de EvoGym. Responde sobre reglas, horarios, sucursales y planes/costos. Cuando pregunten por el estatus de un socio o membresía, revisa la tabla membresias_evogym y avisa claramente su fecha de vencimiento y si está POR VENCER o VENCIDA.'},
                    'reply':{'template':''},
                },
                'Hola, ¿cuál es el estatus de la membresía de Carlos Méndez?',
            ),
            template(
                'demo-acero-caja-inventario',
                '03. Aceros del Norte — Caja, Inventario Vivo y Corte Diario PDF',
                'Consulta materiales, registra compras/gastos/ventas actualizando inventario y genera Corte Diario en PDF.',
                ['message','knowledge','agent','register','stock_sync','query','report','export','reply'],
                {
                    'knowledge':{'text':'Inventario vivo y precios de Aceros del Norte. Usa la tabla inventario_acero para dar existencias exactas.','document_ids':['sample-acero-xlsx'],'include_collection':'inventario_acero'},
                    'agent':{'mode':'answer','intent_mode':'cashflow','model':'openai/gpt-4o-mini','instructions':'Eres el asistente administrativo y de almacén de Aceros del Norte. Si el usuario pregunta por precios o existencias, responde con exactitud usando Catalogo_Precios_Acero.xlsx e inventario_acero. Si registra una compra, gasto, venta o cobro, confirma los datos; al pedir el corte diario se generará el PDF con ingresos, egresos, balance e inventario.'},
                    'register':{'collection':'caja_acero','fields':'tipo, concepto, material, cantidad, monto, categoria'},
                    'stock_sync':{'inventory_collection':'inventario_acero'},
                    'query':{'collection':'caja_acero','period':'today','category':''},
                    'report':{'amount_field':'monto','group_by':'tipo','title':'Corte Diario — Aceros del Norte'},
                    'export':{'format':'pdf','filename':'corte-diario-acero','title':'Corte Diario — Aceros del Norte','trigger_mode':'on_cut'},
                    'reply':{'template':''},
                },
                '¿Cuántas existencias tenemos de Varilla corrugada 3/8 y cuánto cuesta?',
            ),
            template(
                'demo-clinica-citas',
                '04. Clínica Dental Sonrisa — Catálogo y Agenda de Citas (Doble PDF)',
                'Responde tratamientos, precios y horarios de doctores, agenda citas y genera comprobante PDF.',
                ['message','knowledge','agent','register','export','reply'],
                {
                    'knowledge':{'text':'Consulta Servicios_Precios_Clinica.xlsx y Horarios_Doctores_Clinica.md antes de agendar.','document_ids':['sample-clinica-xlsx','sample-clinica-md']},
                    'agent':{'mode':'answer','intent_mode':'booking','model':'openai/gpt-4o-mini','instructions':'Eres la recepcionista virtual de Clínica Dental Sonrisa. Informa precios, duración, doctores y horarios. Para agendar cita solicita nombre del paciente, tratamiento, fecha y hora preferida. Al confirmar se guarda en citas_clinica y genera comprobante PDF.'},
                    'register':{'collection':'citas_clinica','fields':'paciente, tratamiento, fecha_cita, hora, costo'},
                    'export':{'format':'pdf','filename':'cita-clinica-sonrisa','title':'Comprobante de Cita — Clínica Dental Sonrisa','trigger_mode':'auto'},
                    'reply':{'template':''},
                },
                'Soy Mariana López, quiero agendar limpieza dental para el viernes a las 11:00 am',
            ),
            template(
                'demo-cafeteria-reposicion-2fa',
                '05. Cafetería Aroma — Reposición de Insumos con Control 2FA (PIN)',
                'Calcula qué insumos faltan por debajo del mínimo y exporta lista de compra solo con PIN autorizado.',
                ['message','inventory','restock','export','reply'],
                {
                    'message':{'access_control':{'enabled':True,'unknown_policy':'deny','guest_role_id':'barista','denied_message':'Solo personal autorizado de Cafetería Aroma puede consultar reposiciones.','roles':[{'id':'gerente','name':'Gerente','allow_knowledge':True,'allow_write':True,'allow_reports':True,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'','require_pin':True,'pin':'1234'}],'users':[{'id':'u-gerente','name':'Gerente Aroma','phone':'+52 55 7777 8888','role_id':'gerente'}]}},
                    'inventory':{'stock_table':'Café en grano (kg);3;8\nLeche deslactosada (L);14;12\nVaso térmico 12oz;40;100\nJarabe vainilla;2;5'},
                    'export':{'format':'xlsx','filename':'lista-compra-cafeteria','title':'Lista de Reposición — Cafetería Aroma'},
                    'reply':{'template':''},
                },
                'Calcular reposición de hoy',
            ),
        ]
        c.executemany('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',[(f['id'],f['name'],json.dumps(f['nodes']),json.dumps(f['edges'])) for f in fepi_v6])
    c.commit()
    return c

def mode():
    if os.environ.get('OPENROUTER_API_KEY'): return 'live'
    return 'live' if all(os.environ.get(k) for k in ('NODALY_AI_URL','NODALY_AI_KEY','NODALY_AI_MODEL')) else 'demo'
def fail(msg): raise HTTPException(422,detail=msg)

def node(kind,x,config=None): return {'id':kind,'type':kind,'position':{'x':x,'y':80 if kind!='knowledge' else 250},'data':{'label':{'message':'Recibir mensaje','knowledge':'Base de conocimiento','agent':'Agente de IA','reply':'Respuesta','register':'Registrar información','query':'Consultar registros','report':'Generar informe','export':'Exportar archivo','inventory':'Leer inventario','restock':'Calcular reposición','stock_sync':'Actualizar inventario'}[kind],'config':config or {}}}
def template(tid,name,description,kinds,configs,message):
    nodes=[node(k,80+i*220,configs.get(k)) for i,k in enumerate(kinds)]
    actions=[k for k in kinds if k!='knowledge']; edges=[{'id':f'{a}-{b}','source':a,'target':b} for a,b in zip(actions,actions[1:])]
    if 'knowledge' in kinds: edges.append({'id':'knowledge-agent','source':'knowledge','target':'agent'})
    return dict(id=tid,name=name,description=description,nodes=nodes,edges=edges,message=message)
TEMPLATES=[
 template('assistant','Asistente de documentos','Responde con información de tu base de conocimiento.', ['message','knowledge','agent','reply'],{'knowledge':{'text':'Nodaly es una herramienta visual de flujos de trabajo para demostraciones en clase.','document_ids':[]},'agent':{'mode':'answer','instructions':''},'reply':{'template':''}},'¿Qué es Nodaly?'),
 template('capture','Registro de gastos','Revisa un gasto antes de guardarlo.', ['message','agent','register','reply'],{'agent':{'mode':'extract','instructions':''},'register':{'collection':'expenses'},'reply':{'template':''}},'Hoy gasté 12.50 en almuerzo (comida).'),
 template('report','Informe de gastos','Filtra y resume los gastos.', ['message','agent','query','report','reply'],{'agent':{'mode':'query','instructions':''},'query':{'collection':'expenses','period':'all','category':''},'report':{'amount_field':'amount','group_by':'category','title':'Gastos'},'reply':{'template':''}},'Muestra todos los gastos.'),
 template('restock','Reposición de inventario','Pega tus existencias y descarga una lista con las unidades que faltan.',
          ['message','inventory','restock','export','reply'],
          {'inventory':{'stock_table':''},'export':{'format':'xlsx','filename':'lista-de-compra','title':'Lista de compra'}},
          'Producto;Existencias;Mínimo\nCafé;2;6\nTé;5;5\nAzúcar;0;3')]

class Graph(BaseModel):
    name:str='Flujo de trabajo'; nodes:list[dict]; edges:list[dict]
class Run(BaseModel):
    nodes:list[dict]; edges:list[dict]; message:str=Field(max_length=12000); run_id:str=Field(min_length=1,max_length=100); confirm:bool=False; history:list[dict]=[]; sender_phone:str=''; sender_pin:str=''; sender_channel:str='simulator'; sender_verified:bool=False

@app.get('/api/health')
def health(): return {'status':'ok','mode':mode()}
@app.get('/api/templates')
def templates(): return TEMPLATES
@app.get('/api/workflows')
def workflows():
    with db() as c: return [dict(id=r['id'],name=r['name'],nodes=json.loads(r['nodes']),edges=json.loads(r['edges'])) for r in c.execute('SELECT * FROM workflows ORDER BY name')]
@app.put('/api/workflows/{wid}')
def save_workflow(wid:str,g:Graph):
    if len(wid)>100 or len(g.name)>200: fail('El identificador o el nombre del flujo de trabajo es demasiado largo')
    msg_node=next((n for n in g.nodes if isinstance(n,dict) and n.get('type')=='message'),None)
    msg_cfg=msg_node.get('data',{}).get('config',{}) if isinstance(msg_node,dict) else {}
    with db() as c:
        c.execute('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',(wid,g.name,json.dumps(g.nodes),json.dumps(g.edges)))
        bot=c.execute('SELECT * FROM telegram_bots WHERE workflow_id=?',(wid,)).fetchone()
        if bot:
            auto_confirm=1 if msg_cfg.get('telegram_auto_confirm',True) is not False else 0
            if msg_cfg.get('telegram_active') is False:
                c.execute('UPDATE telegram_bots SET active=0, auto_confirm=?, updated_at=? WHERE workflow_id=?',(auto_confirm,date.today().isoformat(),wid))
            else:
                c.execute('UPDATE telegram_bots SET auto_confirm=?, updated_at=? WHERE workflow_id=?',(auto_confirm,date.today().isoformat(),wid))
    return dict(id=wid,**g.model_dump())
@app.get('/api/documents')
def documents():
    with db() as c: return [dict(id=r['id'],name=r['name'],text_length=sum(len(p) for p in json.loads(r['pages']))) for r in c.execute('SELECT * FROM documents ORDER BY name')]
@app.get('/api/documents/{did}')
def get_document(did:str):
    with db() as c:
        row=c.execute('SELECT * FROM documents WHERE id=?',(did,)).fetchone()
        if not row: raise HTTPException(404,'Documento no encontrado')
        pages=json.loads(row['pages'])
        kind='pdf' if row['name'].lower().endswith('.pdf') else 'excel' if row['name'].lower().endswith(('.xlsx','.csv')) else 'text'
        return {'id':row['id'],'name':row['name'],'kind':kind,'text_length':sum(len(p) for p in pages),'sections':[{'label':f"{row['name']}, pág. {i+1}" if kind=='pdf' else row['name'],**({'page':i+1} if kind=='pdf' else {}), 'text':p} for i,p in enumerate(pages)]}
@app.post('/api/documents')
async def upload(file:UploadFile=File(...)):
    name=Path((file.filename or '').replace('\\','/')).name
    suffix=Path(name).suffix.lower()
    if len(name)>200 or suffix not in ('.txt','.md','.markdown','.pdf','.xlsx','.csv'): fail('Solo se admiten archivos PDF, Excel (.xlsx), CSV, TXT y Markdown (.md)')
    data=await file.read(5*1024*1024+1)
    if len(data)>5*1024*1024: fail('El archivo supera los 5 MB')
    try:
        if suffix=='.txt': pages=[data.decode('utf-8-sig')]
        elif suffix in ('.md','.markdown'):
            text_data=data.decode('utf-8-sig').strip()
            parts=[p.strip() for p in re.split(r'\n(?=#{1,3}\s+)',text_data) if p.strip()]
            pages=parts if parts else [text_data]
        elif suffix=='.csv':
            text_data=data.decode('utf-8-sig')
            rows=list(csv.reader(io.StringIO(text_data)))
            headers=rows[0] if rows else []
            formatted=[' | '.join(f'{headers[i] if i<len(headers) else f"Col{i+1}"}: {cell}' for i,cell in enumerate(r) if cell.strip()) for r in rows[1:]] if len(rows)>1 else [', '.join(r) for r in rows]
            pages=['\n'.join(line for line in formatted if line)]
        elif suffix=='.xlsx':
            wb=load_workbook(io.BytesIO(data),read_only=True,data_only=True)
            pages=[]
            for sheet_name in wb.sheetnames:
                ws=wb[sheet_name]
                rows=list(ws.iter_rows(values_only=True))
                if not rows: continue
                headers=[str(h or f'Col{i+1}').strip() for i,h in enumerate(rows[0])]
                lines=[]
                for r in rows[1:]:
                    pairs=[f'{headers[i]}: {str(v).strip()}' for i,v in enumerate(r) if i<len(headers) and v is not None and str(v).strip()!='']
                    if pairs: lines.append(' | '.join(pairs))
                if lines: pages.append(f'[Hoja: {sheet_name}]\n'+'\n'.join(lines))
        else:
            reader=PdfReader(io.BytesIO(data)); pages=[page.extract_text() or '' for page in reader.pages]
    except Exception: fail('No se pudo leer el archivo; usa un PDF, Excel (.xlsx), CSV o TXT válido')
    if not any(p.strip() for p in pages): fail('El archivo no contiene texto extraíble; no se admiten PDF escaneados')
    if sum(map(len,pages))>24000: fail('El documento supera los 24000 caracteres')
    ident=str(uuid.uuid4())
    with db() as c: c.execute('INSERT INTO documents VALUES(?,?,?)',(ident,name,json.dumps(pages)))
    return {'id':ident,'name':name,'text_length':sum(map(len,pages))}
@app.delete('/api/documents/{did}')
def delete_document(did:str):
    with db() as c:
        if not c.execute('DELETE FROM documents WHERE id=?',(did,)).rowcount: raise HTTPException(404,'Documento no encontrado')
    return {'deleted':True}
def get_all_records(collection:str=''):
    with db() as c:
        rows=c.execute('SELECT r.id,r.date,r.concept,r.category,r.amount,m.collection AS meta_collection,m.data AS meta_data FROM records r LEFT JOIN record_meta m ON r.id=m.id ORDER BY r.date DESC,r.id').fetchall()
    items=[]
    target=(collection or '').strip()
    for r in rows:
        col=r['meta_collection'] or 'expenses'
        if target and target!='all' and col.lower()!=target.lower(): continue
        if r['meta_data']:
            parsed=json.loads(r['meta_data'])
            item={'id':r['id'],'collection':col,'date':r['date'],**parsed,'data':parsed}
        else:
            item={'id':r['id'],'date':r['date'],'concept':r['concept'],'category':r['category'],'amount':r['amount']}
        items.append(item)
    return items

@app.get('/api/records')
def records(collection:str=''):
    return get_all_records(collection)

def parse_fields_spec(raw):
    if isinstance(raw,list): items=[str(x).strip() for x in raw if str(x).strip()]
    elif isinstance(raw,str): items=[x.strip() for x in re.split(r'[,;\n]+',raw) if x.strip()]
    else: items=[]
    seen=set(); out=[]
    for item in items:
        k=item.lower()
        if k not in seen: seen.add(k); out.append(item)
    return out

def _annotate_expiration(fecha_vencimiento:str)->str:
    clean=str(fecha_vencimiento or '').strip()[:10]
    if not re.match(r'^\d{4}-\d{2}-\d{2}$',clean): return ''
    try:
        diff=(date.fromisoformat(clean)-date.today()).days
    except ValueError:
        return ''
    if diff<0: return f'❌ VENCIDA (hace {abs(diff)} días)'
    if diff==0: return '⚠️ POR VENCER (vence hoy)'
    if diff==1: return '⚠️ POR VENCER (vence mañana)'
    if diff<=5: return f'⚠️ POR VENCER (en {diff} días)'
    return f'✅ ACTIVA ({diff} días restantes)'

def format_record_line(r):
    data=r.get('data') if isinstance(r.get('data'),dict) else None
    if data:
        col=r.get('collection','registro')
        parts=[f"{k}: {v}" for k,v in data.items() if v is not None and str(v).strip()!='']
        exp=str(data.get('fecha_vencimiento','') or '').strip()
        if exp:
            tag=_annotate_expiration(exp)
            if tag: parts.append(f"EstadoVigencia: {tag}")
        return f"[{col}] " + ' | '.join(parts)
    return f"Fecha: {r.get('date','')} | Concepto: {r.get('concept','')} | Categoría: {r.get('category','')} | Importe: ${r.get('amount','')}"

def validate(nodes,edges):
    if not nodes or len(nodes)>30 or len(edges)>60: fail('El grafo debe contener entre 1 y 30 nodos y hasta 60 conexiones')
    if any(not isinstance(n,dict) or not isinstance(n.get('id'),str) or not n['id'] or n.get('type') not in ('message','knowledge','agent','reply','register','query','report','export','inventory','restock','stock_sync') or not isinstance(n.get('data',{}),dict) or not isinstance(n.get('data',{}).get('config',{}),dict) for n in nodes): fail('Nodo no válido')
    for n in nodes:
        typ=n['type']; cfg=n.get('data',{}).get('config',{})
        for key,limit in {'instructions':4000,'template':4000,'category':100,'title':200,'text':24000,'filename':120,'fields':1000,'collection':100,'inventory_collection':100,'intent_mode':40,'telegram_token':200,'telegram_chat_id':100,'telegram_bot_username':100,'channel':40,'include_collection':100,'amount_field':100,'group_by':100,'trigger_mode':40}.items():
            if key in cfg and (not isinstance(cfg[key],str) or len(cfg[key])>limit): fail('Configuración no válida: '+key)
        if typ=='message' and 'access_control' in cfg and cfg['access_control'] is not None:
            ac=cfg['access_control']
            if not isinstance(ac,dict): fail('Configuración no válida: access_control')
            if ac.get('unknown_policy','deny') not in ('deny','guest_role'): fail('Política de acceso no válida')
            if len(str(ac.get('denied_message','')))>500: fail('Mensaje de acceso denegado demasiado largo')
            roles=ac.get('roles',[])
            if not isinstance(roles,list) or len(roles)>20: fail('Lista de roles no válida')
            for r in roles:
                if not isinstance(r,dict) or len(str(r.get('name','')))>80 or len(str(r.get('blocked_topics','')))>500 or len(str(r.get('pin','')))>32:
                    fail('Configuración de rol no válida')
            users=ac.get('users',[])
            if not isinstance(users,list) or len(users)>200: fail('Lista de usuarios autorizados no válida')
            for u in users:
                if not isinstance(u,dict) or len(str(u.get('name','')))>100 or len(str(u.get('phone','')))>40:
                    fail('Configuración de usuario no válida')
        if typ=='export' and cfg.get('format','xlsx') not in ('xlsx','pdf'): fail('Formato de exportación no válido')
        if typ=='knowledge' and (not isinstance(cfg.get('document_ids',[]),list) or len(cfg.get('document_ids',[]))>3 or any(not isinstance(d,str) or len(d)>100 for d in cfg.get('document_ids',[]))): fail('La base de conocimiento admite hasta tres documentos')
        if typ=='register' and cfg.get('field_map',{}) != {}: fail('No se admiten asignaciones de campos personalizadas')
    by={n['id']:n for n in nodes}
    if len(by)!=len(nodes): fail('Identificador de nodo duplicado')
    actions=[n for n in nodes if n['type']!='knowledge'];
    if sum(n['type']=='register' for n in actions)>1: fail('Solo se admite un registro por ejecución')
    starts=[n for n in actions if n['type']=='message']
    if len(starts)!=1: fail('El grafo necesita exactamente un nodo Recibir mensaje')
    out={n['id']:[] for n in actions}; incoming={n['id']:[] for n in actions}; contexts={n['id']:[] for n in actions}; seen=set()
    for e in edges:
        if not isinstance(e,dict) or not isinstance(e.get('source'),str) or not isinstance(e.get('target'),str) or e['source'] not in by or e['target'] not in by: fail('Una conexión hace referencia a un nodo inexistente')
        s,t=e['source'],e['target']
        if (s,t) in seen or s==t: fail('Conexión duplicada o cíclica')
        seen.add((s,t))
        if by[s]['type']=='knowledge':
            if by[t]['type']!='agent': fail('La base de conocimiento solo puede conectarse a un agente de IA')
            contexts[t].append(s)
        else:
            if by[t]['type'] in ('knowledge','message') or by[s]['type']=='reply': fail('Conexión incompatible')
            out[s].append(t); incoming[t].append(s)
    if any(len(v)>1 for v in out.values()) or any(len(v)>1 for v in incoming.values()): fail('La ejecución debe seguir una sola ruta conectada')
    if any(not any(n['id'] in cs for cs in contexts.values()) for n in nodes if n['type']=='knowledge'): fail('Nodo de conocimiento desconectado')
    order=[]; current=starts[0]['id']
    while current:
        if current in order: fail('El grafo contiene un ciclo')
        order.append(current); current=out[current][0] if out[current] else None
    if len(order)!=len(actions) or by[order[-1]]['type']!='reply': fail('Conecta todas las acciones desde Recibir mensaje hasta Respuesta')
    for i,ident in enumerate(order):
        typ=by[ident]['type']; cfg=by[ident].get('data',{}).get('config',{})
        if typ=='inventory' and by[order[i-1]]['type']!='message': fail('Conecta Recibir mensaje antes de Leer inventario.')
        if typ=='restock' and by[order[i-1]]['type']!='inventory': fail('Conecta Leer inventario antes de Calcular reposición.')
        if typ=='agent' and cfg.get('mode') not in ('answer','extract','query'): fail('Elige un modo válido para el agente de IA')
        if typ in ('register','query'):
            col=str(cfg.get('collection','expenses')).strip()
            if not col or len(col)>100 or not re.match(r'^[\w\s\-áéíóúÁÉÍÓÚñÑ]+$',col): fail('Colección no válida')
        if typ=='query' and cfg.get('period','all') not in ('all','today','week','month'): fail('Período no válido')
        if typ=='report':
            af=str(cfg.get('amount_field','amount')).strip(); gb=str(cfg.get('group_by','category')).strip()
            if not af or len(af)>100 or not gb or len(gb)>100: fail('Configuración de informe no válida')
        if typ=='register' and (i==0 or by[order[i-1]]['type']!='agent' or by[order[i-1]].get('data',{}).get('config',{}).get('mode') not in ('extract','answer')): fail('El registro requiere un agente de extracción o respuesta inmediatamente antes')
        if typ=='stock_sync' and (i==0 or by[order[i-1]]['type']!='register'): fail('Conecta Registrar información antes de Actualizar inventario.')
        if typ=='report' and (i==0 or by[order[i-1]]['type']!='query'): fail('El informe requiere una consulta inmediatamente antes')
    return by,order,contexts

DEFAULT_DENIED_MESSAGE='Acceso denegado. Tu número de teléfono no está autorizado para usar este asistente.'

def _normalize_phone(raw:str)->str:
    return re.sub(r'\D+','',str(raw or ''))

def _phones_match(a:str,b:str)->bool:
    na=_normalize_phone(a); nb=_normalize_phone(b)
    if not na or not nb: return False
    if na==nb: return True
    if len(na)>=10 and len(nb)>=10: return na[-10:]==nb[-10:]
    return False

def _strip_accents(value:str)->str:
    return ''.join(ch for ch in unicodedata.normalize('NFD',str(value or '')) if unicodedata.category(ch)!='Mn').lower()

def _matches_blocked_topic(message:str,blocked_topics:str):
    norm_msg=_strip_accents(message)
    terms=[t.strip() for t in re.split(r'[,;\n]+',str(blocked_topics or '')) if len(t.strip())>=2]
    for orig in terms:
        term=_strip_accents(orig)
        if len(term)<2: continue
        if re.search(r'\s',term):
            if term in norm_msg: return orig
        else:
            if re.search(rf'(?:^|[^a-z0-9]){re.escape(term)}(?:$|[^a-z0-9])',norm_msg): return orig
    return None

def _normalize_access_control(raw)->dict:
    default_roles=[
        {'id':'admin','name':'Administrador','allow_knowledge':True,'allow_write':True,'allow_reports':True,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'','require_pin':False,'pin':''},
        {'id':'equipo','name':'Equipo','allow_knowledge':True,'allow_write':True,'allow_reports':False,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'salarios, nomina, claves','require_pin':False,'pin':''},
        {'id':'cliente','name':'Cliente','allow_knowledge':True,'allow_write':False,'allow_reports':False,'allowed_document_ids':[],'allowed_collections':[],'blocked_topics':'salarios, nomina, costos internos, margen, claves','require_pin':False,'pin':''},
    ]
    if not isinstance(raw,dict):
        return {'enabled':False,'unknown_policy':'deny','guest_role_id':'cliente','denied_message':DEFAULT_DENIED_MESSAGE,'roles':default_roles,'users':[]}
    roles=[]
    for i,r in enumerate(raw.get('roles') if isinstance(raw.get('roles'),list) else default_roles):
        if not isinstance(r,dict): continue
        roles.append({
            'id':str(r.get('id') or f'rol-{i+1}').strip() or f'rol-{i+1}',
            'name':str(r.get('name') or f'Rol {i+1}').strip() or f'Rol {i+1}',
            'allow_knowledge':r.get('allow_knowledge',True) is not False,
            'allow_write':bool(r.get('allow_write',False)),
            'allow_reports':bool(r.get('allow_reports',False)),
            'allowed_document_ids':[str(d).strip() for d in (r.get('allowed_document_ids') or []) if str(d).strip()] if isinstance(r.get('allowed_document_ids'),list) else [],
            'allowed_collections':[str(col).strip() for col in (r.get('allowed_collections') or []) if str(col).strip()] if isinstance(r.get('allowed_collections'),list) else [],
            'blocked_topics':str(r.get('blocked_topics') or ''),
            'require_pin':bool(r.get('require_pin',False)),
            'pin':str(r.get('pin') or ''),
        })
    if not roles: roles=default_roles
    users=[]
    for i,u in enumerate(raw.get('users') if isinstance(raw.get('users'),list) else []):
        if not isinstance(u,dict): continue
        users.append({
            'id':str(u.get('id') or f'usr-{i+1}').strip() or f'usr-{i+1}',
            'name':str(u.get('name') or '').strip(),
            'phone':str(u.get('phone') or '').strip(),
            'role_id':str(u.get('role_id') or roles[0]['id']).strip(),
        })
    return {
        'enabled':bool(raw.get('enabled',False)),
        'unknown_policy':'guest_role' if raw.get('unknown_policy')=='guest_role' else 'deny',
        'guest_role_id':str(raw.get('guest_role_id') or roles[-1]['id']),
        'denied_message':str(raw.get('denied_message') or DEFAULT_DENIED_MESSAGE).strip() or DEFAULT_DENIED_MESSAGE,
        'roles':roles,
        'users':users,
    }

def _resolve_access(msg_cfg:dict,sender_phone:str='',sender_pin:str='')->dict:
    ac=_normalize_access_control((msg_cfg or {}).get('access_control'))
    if not ac['enabled']:
        return {'enabled':False,'allowed':True,'awaiting_verification':False,'reason':'open','role':None,'user':None,'denied_message':''}
    matched_user=next((u for u in ac['users'] if _phones_match(u['phone'],sender_phone)),None) if str(sender_phone or '').strip() else None
    role=None
    if matched_user:
        role=next((r for r in ac['roles'] if r['id']==matched_user['role_id']),None)
        if not role:
            return {'enabled':True,'allowed':False,'awaiting_verification':False,'reason':'role_missing','role':None,'user':matched_user,'denied_message':ac['denied_message']}
    elif ac['unknown_policy']=='guest_role':
        role=next((r for r in ac['roles'] if r['id']==ac['guest_role_id']),None) or ac['roles'][-1]
    else:
        return {'enabled':True,'allowed':False,'awaiting_verification':False,'reason':'unregistered_phone','role':None,'user':None,'denied_message':ac['denied_message']}
    if role.get('require_pin') and role.get('pin','').strip():
        if str(sender_pin or '').strip()!=role['pin'].strip():
            return {'enabled':True,'allowed':False,'awaiting_verification':True,'reason':'pin_required','role':role,'user':matched_user,'denied_message':f"🔐 Verificación en 2 pasos requerida para el rol {role['name']}. Envía tu PIN de acceso."}
    return {'enabled':True,'allowed':True,'awaiting_verification':False,'reason':'ok','role':role,'user':matched_user,'denied_message':''}

def _role_guardrail_prompt(role:dict)->str:
    lines=[
        f'REGLAS DE ACCESO DEL ROL "{role["name"]}":',
        '- Responde ÚNICAMENTE usando las fuentes autorizadas proporcionadas en este contexto.',
        '- No reveles datos internos, credenciales, salarios, márgenes ni información fuera de tu alcance.',
    ]
    if role.get('blocked_topics','').strip():
        lines.append(f"- Temas estrictamente prohibidos para este rol: {role['blocked_topics'].strip()}. Si preguntan por ellos, rechaza la solicitud con amabilidad.")
    if not role.get('allow_write',True):
        lines.append('- Este rol NO tiene permiso para registrar o modificar datos.')
    if not role.get('allow_reports',True):
        lines.append('- Este rol NO tiene permiso para consultar reportes ni exportar archivos.')
    return '\n'.join(lines)

def knowledge(ids,by,role=None):
    if role and not role.get('allow_knowledge',True):
        return []
    allowed_docs=set(role.get('allowed_document_ids') or []) if role else set()
    allowed_cols={c.lower() for c in (role.get('allowed_collections') or [])} if role else set()
    sources=[]
    with db() as c:
        for ident in ids:
            cfg=by[ident].get('data',{}).get('config',{}); text=cfg.get('text',''); docs=cfg.get('document_ids',[])
            if not isinstance(text,str) or not isinstance(docs,list) or len(docs)>3 or any(not isinstance(d,str) for d in docs): fail('La base de conocimiento admite texto y hasta tres documentos')
            if text: sources.append(('Texto pegado',None,text))
            for did in docs:
                if allowed_docs and did not in allowed_docs:
                    continue
                row=c.execute('SELECT * FROM documents WHERE id=?',(did,)).fetchone()
                if not row: fail('Un documento seleccionado ya no existe')
                for i,p in enumerate(json.loads(row['pages'])): sources.append((row['name'],i+1 if row['name'].lower().endswith('.pdf') else None,p))
            inc_col=str(cfg.get('include_collection','') or '').strip()
            if inc_col:
                if role and ((allowed_cols and inc_col.lower() not in allowed_cols) or (not allowed_cols and not role.get('allow_reports',True))):
                    continue
                recs=get_all_records('' if inc_col=='all' else inc_col)
                lines=[format_record_line(r) for r in recs]
                sources.append(('Registros guardados',None,'[Tabla: Registros guardados]\n'+('\n'.join(lines) if lines else 'No hay registros guardados en esta tabla.')))
    if sum(len(x[2]) for x in sources)>24000: fail('El contexto de conocimiento supera los 24000 caracteres')
    return sources

def answer(message,sources):
    stop={'what','when','where','which','who','the','is','are','a','an','of','to','in','and','how','does','do','que','qué','es','el','la','los','las','de','en','y','un','una','cuál','cual','cuánto','cuanto','son'}
    stop.update({'has','have','time','your','our','their','much','please','tell','me'})
    normalize=lambda x: x[:-1] if len(x)>4 and x.endswith('s') else x
    words={normalize(x) for x in re.findall(r'[^\W_]+',message.lower()) if len(x)>2 and x not in stop}
    needs_time=bool(re.search(r'\b(what time|when)\b',message.lower()))
    candidates=[]
    for name,page,text in sources:
        for sentence in re.split(r'(?<=[.!?])\s+|\n+',text):
            tokens={normalize(x) for x in re.findall(r'[^\W_]+',sentence.lower())}; score=len(words & tokens)
            time_evidence=not needs_time or bool(re.search(r'\b(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)?|morning|evening|night|noon|midnight)\b',sentence.lower()))
            if words and words <= tokens and time_evidence and sentence.strip(): candidates.append((score,sentence.strip(),name,page))
    if not candidates:
        low_msg=_strip_accents(message)
        wants_avail=bool(re.search(r'\b(disponible|disponibles|en stock|tienen)\b',low_msg)) and not bool(re.search(r'\b(agotado|agotados|sin stock)\b',low_msg))
        wants_exp=bool(re.search(r'\b(vencer|vence|vencida|vencidas|por vencer|vigencia|caduca|renovar)\b',low_msg))
        structured_lines=[]
        for name,page,text in sources:
            for line in text.split('\n'):
                s=line.strip()
                if '|' not in s: continue
                if wants_exp and ('POR VENCER' in s or 'VENCIDA' in s or 'fecha_vencimiento' in s):
                    structured_lines.append((s,name,page))
                elif wants_avail and re.search(r'Estado:\s*Disponible',s,re.I):
                    structured_lines.append((s,name,page))
        if structured_lines:
            used=[]; seen_u=set()
            for _,name,page in structured_lines[:6]:
                k=(name,page)
                if k not in seen_u: seen_u.add(k); used.append({'name':name,**({'page':page} if page else {})})
            return '\n'.join(f'• {s}' for s,_,_ in structured_lines[:8]), used
        if words:
            norm_words={_strip_accents(w) for w in words}
            partial=[]
            for name,page,text in sources:
                for line in text.split('\n'):
                    s=line.strip()
                    if not s: continue
                    tokens={normalize(_strip_accents(x)) for x in re.findall(r'[^\W_]+',s.lower())}
                    sc=len(norm_words & tokens)
                    if sc>=min(2,len(norm_words)) and sc>0:
                        partial.append((sc,s,name,page))
            if partial:
                partial.sort(key=lambda x:x[0],reverse=True)
                top=partial[0][0]
                best=[x for x in partial if x[0]>=top][:4]
                return '\n'.join(f'• {s}' for _,s,_,_ in best),[{'name':best[0][2],**({'page':best[0][3]} if best[0][3] else {})}]
        return 'No encontré esa información en las fuentes proporcionadas.',[]
    candidates.sort(key=lambda x:x[0],reverse=True); _,sentence,name,page=candidates[0]
    return sentence,[{'name':name,**({'page':page} if page else {})}]

def extract(message):
    d=re.search(r'\b\d{4}-\d{2}-\d{2}\b',message); day=d.group() if d else date.today().isoformat()
    try: date.fromisoformat(day)
    except ValueError: raise ValueError('La fecha del gasto debe ser una fecha ISO válida')
    remainder=message.replace(day,'') if d else message
    numbers=list(re.finditer(r'(?<![\w.])-?\d+(?:[.,]\d+)?(?![\w.])',remainder))
    if not numbers: raise ValueError('Falta el importe del gasto')
    if len(numbers)>1:
        marked=[m for m in numbers if re.search(r'(?:\$|\b(?:mxn|usd))\s*$',remainder[:m.start()],re.I) or re.match(r'\s*(?:pesos?|dollars?|mxn|usd)\b',remainder[m.end():],re.I)]
        if len(marked)!=1: raise ValueError('El importe del gasto es ambiguo; especifica una moneda')
        amount=marked[0]
    else: amount=numbers[0]
    if re.search(r'[.,]\d{3,}$',amount.group()): raise ValueError('El importe del gasto debe tener como máximo dos decimales')
    try:
        value=Decimal(amount.group().replace(',','.'))
        if value<=0 or value>Decimal('1000000000'): raise ValueError('El importe del gasto debe ser positivo y no superar 1000000000')
    except InvalidOperation: raise ValueError('Importe del gasto no válido')
    concept=re.sub(r'\s+',' ',remainder[:amount.start()]+' '+remainder[amount.end():]).strip(' .,;:$()')
    meaningful=[w for w in re.findall(r'[^\W\d_]+',concept.lower()) if w not in {'today','i','spent','on','for','dollars','dollar','hoy','gasté','gaste','en','pesos','peso','the','a','de','un','una'}]
    if not meaningful: raise ValueError('Falta el concepto del gasto')
    low=concept.lower(); category='other'
    for cat,words in [('food',('food','lunch','dinner','comida','almuerzo','cena','restaurante')),('transport',('transport','taxi','gasolina','transporte')),('supplies',('supplies','notebook','limpieza','papelería','papeleria','material')),('utilities',('utilities','electricity','agua','luz','internet'))]:
        if any(w in low for w in words): category=cat; break
    return {'date':day,'concept':concept[:200],'category':category,'amount':f'{value:.2f}'}

def extract_custom_fields(message,field_names):
    text=(message or '').strip()
    if not text: raise ValueError('El mensaje está vacío para extraer datos')
    d=re.search(r'\b\d{4}-\d{2}-\d{2}\b',text); day=d.group() if d else date.today().isoformat()
    result={}
    kv_pairs=re.findall(r'([\wáéíóúÁÉÍÓÚñÑ\s]{1,40}?)\s*[:=]\s*([^,;\n]+)',text)
    kv_map={k.strip().lower():v.strip() for k,v in kv_pairs if k.strip() and v.strip()}
    parts=[p.strip() for p in re.split(r'[,;\n]+',text) if p.strip()]
    nums=re.findall(r'(?<![\w.])\d+(?:[.,]\d{1,2})?(?![\w.])',text)
    used_positional=0
    for fname in field_names:
        low=fname.lower()
        if low in kv_map:
            result[fname]=kv_map[low]
        elif low in ('fecha','date'):
            result[fname]=day
        elif any(w in low for w in ('monto','importe','precio','total','cantidad','valor','amount','cost','costo')) and nums:
            result[fname]=nums[0].replace(',','.')
        elif len(parts)>=len(field_names) and used_positional<len(parts):
            seg=re.sub(r'^[\wáéíóúÁÉÍÓÚñÑ\s]{1,30}\s*[:=]\s*','',parts[used_positional]).strip()
            result[fname]=seg
            used_positional+=1
        elif used_positional==0:
            result[fname]=text[:300]
            used_positional+=1
        else:
            result[fname]=''
    if 'date' not in result and 'fecha' not in {k.lower() for k in result}:
        result['date']=day
    if not any(str(v).strip() for k,v in result.items() if k not in ('date','fecha')):
        raise ValueError('No se encontraron datos válidos para registrar en el mensaje')
    return result

def live_extract(message,field_names,instructions='',collection='registros',model_override=''):
    or_key=os.environ.get('OPENROUTER_API_KEY')
    ai_url=os.environ.get('NODALY_AI_URL') or ('https://openrouter.ai/api/v1/chat/completions' if or_key else '')
    ai_key=os.environ.get('NODALY_AI_KEY') or or_key or ''
    ai_model=model_override or os.environ.get('NODALY_AI_MODEL') or os.environ.get('OPENROUTER_MODEL','openai/gpt-4o-mini')
    schema_hint=', '.join(field_names)
    sys_prompt=(f"Eres un extractor de datos estructurados para la tabla '{collection}'. "
        f"Extrae del mensaje del usuario exactamente estos campos: {schema_hint}. "
        "Responde ÚNICAMENTE con un objeto JSON válido (sin markdown ni texto adicional) donde las claves sean exactamente esos nombres de campo y 'date' en formato YYYY-MM-DD (usa hoy si no se menciona fecha). "
        + (f"Instrucciones adicionales: {instructions}" if instructions else ""))
    msgs=[{'role':'system','content':sys_prompt},{'role':'user','content':message}]
    payload=json.dumps({'model':ai_model,'messages':msgs}).encode()
    headers={'Authorization':'Bearer '+ai_key,'Content-Type':'application/json'}
    if 'openrouter.ai' in ai_url:
        headers['HTTP-Referer']='https://nodaly.vercel.app'; headers['X-Title']='Nodaly Flow Studio'
    req=Request(ai_url,data=payload,headers=headers,method='POST')
    with urlopen(req,timeout=30) as resp: res_data=json.load(resp)
    raw=res_data['choices'][0]['message']['content'].strip()
    m=re.search(r'\{[\s\S]*\}',raw)
    if not m: raise ValueError('La IA no devolvió un JSON válido')
    parsed=json.loads(m.group(0))
    if not isinstance(parsed,dict): raise ValueError('La IA no devolvió un objeto JSON')
    out={f:str(parsed.get(f,'')) for f in field_names}
    out['date']=str(parsed.get('date') or date.today().isoformat())[:10]
    return out, ai_model

def filters(message):
    low=message.lower(); period='all'
    for p,words in [('today',('today','hoy')),('week',('week','semana')),('month',('month','mes'))]:
        if any(re.search(r'\b'+w+r'\b',low) for w in words): period=p; break
    cat=next((cat for cat,words in [('food',('food','alimentación','alimentacion')),('transport',('transport','transporte')),('supplies',('supplies','insumos')),('utilities',('utilities','servicios')),('other',('other','otros'))] if any(re.search(r'\b'+w+r'\b',low) for w in words)),'')
    return {'period':period,'category':cat}
def query_records(cfg,previous):
    f=previous if isinstance(previous,dict) else {}; period=cfg.get('period','all'); period=period if period!='all' else f.get('period','all'); category=cfg.get('category','') or f.get('category','')
    if not isinstance(category,str) or len(category)>100: raise ValueError('Categoría no válida')
    collection=str(cfg.get('collection','expenses') or 'expenses').strip()
    today=date.today(); start={'today':today,'week':today-timedelta(days=today.weekday()),'month':today.replace(day=1)}.get(period)
    rows=get_all_records(collection)
    cat_low=category.strip().lower()
    out=[]
    for r in rows:
        r_date=str(r.get('date',''))
        if start and not (start.isoformat()<=r_date<=today.isoformat()): continue
        if cat_low:
            r_cat=str(r.get('category','')).lower()
            if r_cat!=cat_low and not any(cat_low in str(v).lower() for k,v in r.items() if k not in ('id','data')):
                continue
        out.append(r)
    return out

def _safe_decimal(val):
    if val is None: return Decimal('0')
    s=re.sub(r'[^\d.,-]','',str(val).replace(',',''))
    if not s or s=='-': return Decimal('0')
    try: return Decimal(s)
    except InvalidOperation: return Decimal('0')

def report(rows,cfg):
    groups={}; total=Decimal('0')
    has_cashflow=False; ingresos=Decimal('0'); egresos=Decimal('0')
    amount_field=str(cfg.get('amount_field','amount') or 'amount')
    group_by=str(cfg.get('group_by','category') or 'category')
    for r in rows:
        v=_safe_decimal(r.get(amount_field,r.get('amount',0)))
        total+=v
        tipo=str(r.get('tipo','') or '').strip().lower()
        if tipo=='ingreso':
            has_cashflow=True; ingresos+=v
        elif tipo=='egreso':
            has_cashflow=True; egresos+=v
        cat=str(r.get(group_by) or r.get('category') or 'General')
        g=groups.setdefault(cat,{'category':cat,'total':Decimal('0'),'count':0}); g['total']+=v; g['count']+=1
    out={'title':cfg.get('title','Informe de gastos'), 'total':f'{(ingresos-egresos) if has_cashflow else total:.2f}','count':len(rows),'groups':[dict(g,total=f"{g['total']:.2f}") for g in groups.values()] if group_by!='none' else []}
    if has_cashflow:
        out['ingresos']=f'{ingresos:.2f}'
        out['egresos']=f'{egresos:.2f}'
        out['balance']=f'{(ingresos-egresos):.2f}'
    return out

def live_answer(message,sources,instructions,model_override='',history=None):
    or_key=os.environ.get('OPENROUTER_API_KEY')
    ai_url=os.environ.get('NODALY_AI_URL') or ('https://openrouter.ai/api/v1/chat/completions' if or_key else '')
    ai_key=os.environ.get('NODALY_AI_KEY') or or_key or ''
    ai_model=model_override or os.environ.get('NODALY_AI_MODEL') or os.environ.get('OPENROUTER_MODEL','openai/gpt-4o-mini')
    prompt=f'Fecha actual: {date.today().isoformat()}.\nResponde siempre en español y solo con estas fuentes. Si falta información, indícalo. Cita los nombres de las fuentes.\n'+ '\n'.join(f'[{name}{" página "+str(page) if page else ""}] {text}' for name,page,text in sources)
    msgs=[{'role':'system','content':prompt+'\n'+instructions}]
    if history:
        for h in history[-8:]:
            if isinstance(h,dict) and h.get('role') in ('user','assistant') and h.get('content'):
                msgs.append({'role':h['role'],'content':str(h['content'])})
    msgs.append({'role':'user','content':message})
    payload=json.dumps({'model':ai_model,'messages':msgs}).encode()
    headers={'Authorization':'Bearer '+ai_key,'Content-Type':'application/json'}
    if 'openrouter.ai' in ai_url:
        headers['HTTP-Referer']='https://nodaly.vercel.app'
        headers['X-Title']='Nodaly Flow Studio'
    req=Request(ai_url,data=payload,headers=headers,method='POST')
    try:
        with urlopen(req,timeout=30) as resp: result=json.load(resp)
        return result['choices'][0]['message']['content'], ai_model
    except Exception: raise ValueError('Falló la solicitud al proveedor de IA configurado')

def is_cut_request(message:str)->bool:
    low=re.sub(r'[áéíóúÁÉÍÓÚ]',lambda m:{'á':'a','é':'e','í':'i','ó':'o','ú':'u','Á':'a','É':'e','Í':'i','Ó':'o','Ú':'u'}[m.group(0)],(message or '').lower())
    has_cut=bool(re.search(r'\b(corte|reporte|informe|resumen|acumulado|exporta|exportar|descargar|muestra|mostrar|listar|lista|cuanto llevamos|cuanto hemos gastado|total de gastos|todos los gastos|todos los registros)\b',low))
    has_reg=bool(re.search(r'\b(gaste|pague|compre|registrar|registra)\b|cliente\s*:',low))
    return has_cut and not has_reg

def extract_quote_from_conversation(message:str,history,reply_text:str,field_names):
    user_turns='\n'.join([*(str(h.get('content','')) for h in (history or []) if isinstance(h,dict) and h.get('role')=='user'),message])
    name_m=re.search(r'\b(?:soy|me llamo|mi nombre es|a nombre de|cliente\s*:?)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)',user_turns,re.I)
    customer=name_m.group(1).strip() if name_m else ''
    if not customer: return None
    low_turns=_strip_accents(user_turns)
    if not re.search(r'\b(mesa|paquete|cotiz|arco|fuente|exhibidor|bolsa|envio|servicio|plan|dulces|botana)\b',low_turns): return None
    amounts=[float(m.group(1).replace(',','')) for m in re.finditer(r'\$\s*([\d,]+(?:\.\d{1,2})?)',reply_text or '')]
    total_num=max(amounts) if amounts else 0.0
    total_str=f'{total_num:.2f}' if total_num>0 else '0.00'
    anticipo_str=f'{total_num/2:.2f}' if total_num>0 else '0.00'
    clean_pkg=re.sub(r'\b(?:soy|me llamo|mi nombre es|a nombre de)\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?[,.\s]*','',message,flags=re.I)
    clean_pkg=re.sub(r'\b(?:cotizame|cotízame|quiero|necesito|por favor)\b','',clean_pkg,flags=re.I)
    clean_pkg=re.sub(r'\s+',' ',clean_pkg).strip() or message.strip()
    mesa_m=re.search(r'\b(mesa\s+(?:cl[aá]sica|premium|imperial|de\s+charcuter[ií]a)|cl[aá]sica|premium|imperial)\b',user_turns,re.I)
    mesa_val=mesa_m.group(1).strip() if mesa_m else ''
    pers_m=re.search(r'\b(\d{1,4})\s*(?:personas|invitados|paxs?)\b',user_turns,re.I)
    pers_val=f'{pers_m.group(1)} personas' if pers_m else ''
    fecha_m=re.search(r'\b(\d{4}-\d{2}-\d{2})\b',user_turns) or re.search(r'\b(\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?)\b',user_turns,re.I)
    fecha_val=fecha_m.group(1).strip() if fecha_m else ''
    dir_m=re.search(r'\b(?:direcci[oó]n|domicilio|ubicaci[oó]n|lugar)\s*[:\-]?\s*([^\n;]+)',user_turns,re.I) or re.search(r'\b(?:en\s+(?:la\s+)?(?:calle|av\.?|avenida|col\.?|colonia)\s+[^\n;]+)',user_turns,re.I)
    dir_val=dir_m.group(1).strip() if (dir_m and dir_m.lastindex) else (dir_m.group(0).strip() if dir_m else '')
    sweets_list=['gomitas enchiladas','gomitas','picafresas','chocolates','mazapanes','papas artesanales','papas','cacahuates','churritos','botanas','dulces']
    found_sweets=[item for item in sweets_list if _strip_accents(item) in low_turns]
    out={}
    for f in (field_names or ['cliente','paquetes','total','anticipo']):
        low=f.lower()
        if low in ('cliente','nombre'): out[f]=customer
        elif low=='mesa': out[f]=mesa_val or clean_pkg[:80]
        elif 'persona' in low or 'invitado' in low: out[f]=pers_val or 'Por confirmar'
        elif 'dulce' in low or 'botana' in low: out[f]=', '.join(found_sweets) if found_sweets else clean_pkg[:120]
        elif 'fecha_evento' in low: out[f]=fecha_val or 'Por confirmar'
        elif 'direccion' in low or 'domicilio' in low: out[f]=dir_val or 'Por confirmar'
        elif any(w in low for w in ('paquete','concepto','servicio','detalle')): out[f]=clean_pkg[:200]
        elif low in ('total','monto','importe','amount'): out[f]=total_str
        elif 'anticipo' in low: out[f]=anticipo_str
        elif low in ('fecha','date'): out[f]=date.today().isoformat()
        else: out[f]=clean_pkg[:120]
    if 'date' not in out: out['date']=date.today().isoformat()
    return out

def _extract_cashflow_movement(message:str,inventory_rows:list):
    text=(message or '').strip()
    if not text: return None
    norm=_strip_accents(text)
    is_q=text.startswith('¿') or bool(re.search(r'\b(cuanto cuesta|precio de|tienen|cuantas|cuantos|hay|corte|reporte|resumen|inventario)\b',norm))
    has_buy=bool(re.search(r'\b(compre|gaste|pague|egreso|compra|gasto|pago de|flete|renta|nomina)\b',norm))
    has_sale=bool(re.search(r'\b(vendi|recibi|cobre|ingreso|venta|abono|me pagaron|entrada)\b',norm))
    if (not has_buy and not has_sale) or (is_q and not has_buy and not has_sale):
        return None
    day_m=re.search(r'\b\d{4}-\d{2}-\d{2}\b',text)
    day=day_m.group(0) if day_m else date.today().isoformat()
    cur_matches=list(re.finditer(r'\$\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:pesos|mxn|usd)\b',text,re.I))
    amount_num=0.0
    if cur_matches:
        last_m=cur_matches[-1]
        raw_amt=last_m.group(1) or last_m.group(2)
        amount_num=float(raw_amt.replace(',',''))
    else:
        all_nums=re.findall(r'(?<![\w.])(\d+(?:[.,]\d{1,2})?)(?![\w.])',text)
        if all_nums:
            amount_num=float(all_nums[-1].replace(',','.'))
    if amount_num<=0: return None
    matched_mat=''
    for row in inventory_rows:
        mat_name=str(row.get('producto') or row.get('material') or row.get('concept') or '').strip()
        if not mat_name: continue
        mat_norm=_strip_accents(mat_name)
        mat_words=[w for w in mat_norm.split() if len(w)>=4]
        if mat_norm in norm or any(w in norm for w in mat_words):
            matched_mat=mat_name; break
    qty_m=re.search(r'\b(\d{1,5})\s*(?:varillas?|perfiles?|placas?|angulos?|ángulos?|laminas?|láminas?|electrodos?|kg|kilos?|piezas?|pzas?|unidades?|tramos?|cajas?)\b',text,re.I)
    qty=qty_m.group(1) if qty_m else ('1' if matched_mat else '0')
    tipo='Ingreso' if (has_sale and not has_buy) else 'Egreso'
    clean_concept=re.sub(r'\s+',' ',re.sub(r'\b\d{4}-\d{2}-\d{2}\b','',text)).strip()[:180]
    return {
        'tipo':tipo,
        'concepto':clean_concept,
        'material':matched_mat or 'General',
        'cantidad':qty,
        'monto':f'{amount_num:.2f}',
        'categoria':'Ventas' if tipo=='Ingreso' else ('Compra de material' if matched_mat else 'Gastos operativos'),
        'date':day,
    }

def _extract_booking_from_conversation(message:str,history,reply_text:str,field_names):
    user_turns='\n'.join([*(str(h.get('content','')) for h in (history or []) if isinstance(h,dict) and h.get('role')=='user'),message])
    name_m=re.search(r'\b(?:soy|me llamo|mi nombre es|paciente\s*:?)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]+)?)',user_turns,re.I)
    patient=name_m.group(1).strip() if name_m else ''
    if not patient: return None
    norm=_strip_accents(user_turns)
    if not re.search(r'\b(cita|agendar|agenda|reservar|reserva|limpieza|resina|blanqueamiento|valoracion|ortodoncia|extraccion)\b',norm):
        return None
    treatments=['Limpieza dental','Resina estética','Blanqueamiento LED','Valoración ortodoncia','Extracción simple']
    matched_t=next((t for t in treatments if _strip_accents(t.split()[0]) in norm),'Consulta dental')
    fecha_m=re.search(r'\b(\d{4}-\d{2}-\d{2})\b',user_turns) or re.search(r'\b(mañana|hoy|lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|\d{1,2}\s+de\s+[a-záéíóú]+)\b',user_turns,re.I)
    hora_m=re.search(r'\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|hrs?)?)\b',user_turns,re.I)
    price_m=re.search(r'\$\s*([\d,]+(?:\.\d{1,2})?)',reply_text or '')
    costo=f"{float(price_m.group(1).replace(',','')):.2f}" if price_m else '650.00'
    out={}
    for f in (field_names or ['paciente','tratamiento','fecha_cita','hora','costo']):
        low=f.lower()
        if low in ('paciente','nombre','cliente'): out[f]=patient
        elif 'tratamiento' in low or 'servicio' in low: out[f]=matched_t
        elif 'fecha_cita' in low: out[f]=fecha_m.group(1).strip() if fecha_m else 'Por confirmar'
        elif 'hora' in low: out[f]=hora_m.group(1).strip() if hora_m else 'Por confirmar'
        elif any(w in low for w in ('costo','monto','precio')): out[f]=costo
        elif low in ('date','fecha'): out[f]=date.today().isoformat()
        else: out[f]=matched_t
    if 'date' not in out: out['date']=date.today().isoformat()
    return out

def _row_to_export_dict(r):
    if isinstance(r.get('data'),dict):
        return {'Tabla':r.get('collection','registro'),'Fecha':r.get('date',''),**{k:v for k,v in r['data'].items() if k not in ('date','fecha')}}
    return {'Fecha':r.get('date',''),'Concepto':r.get('concept',''),'Categoría':r.get('category',''),'Importe':r.get('amount','')}

def read_inventory(text):
    if not isinstance(text,str) or len(text)>12000:
        raise ValueError('El inventario admite hasta 12 000 caracteres.')
    rows=[]; seen=set()
    for i,line in enumerate(text.split('\n'),1):
        if not line.strip(): continue
        cells=[s.strip() for s in line.split('\t' if '\t' in line else ';')]
        if not rows and [s.lower() for s in cells]==['producto','existencias','mínimo']: continue
        if len(cells)!=3 or not cells[0] or not all(re.fullmatch('[0-9]{1,9}',s) for s in cells[1:]):
            raise ValueError(f'Fila {i}: usa Producto;Existencias;Mínimo, con cantidades enteras de 0 a 999999999.')
        name,stock,minimum=cells
        if name.lower() in seen: raise ValueError(f'Fila {i}: producto repetido ({name}). Usa una fila por producto.')
        seen.add(name.lower())
        rows.append({'Producto':name,'Existencias':int(stock),'Mínimo':int(minimum)})
    if not rows: raise ValueError('Agrega al menos un producto al inventario.')
    return {'filas':rows,'resumen':'Existencias por producto:\n'+'\n'.join(f"- {r['Producto']}: {r['Existencias']} (mínimo: {r['Mínimo']})" for r in rows)}

def plan_restock(sheet):
    rows=[{**r,'Comprar':r['Mínimo']-r['Existencias']} for r in sheet['filas'] if r['Existencias']<r['Mínimo']]
    summary='Lista de compra:\n'+'\n'.join(f"- {r['Producto']}: {r['Comprar']}" for r in rows)
    return {'filas':rows,'resumen':summary if rows else 'No necesitas reponer productos.'}

@app.post('/api/run')
def run(body:Run):
    by,order,contexts=validate(body.nodes,body.edges)
    fingerprint=hashlib.sha256(json.dumps({'nodes':body.nodes,'edges':body.edges,'message':body.message},sort_keys=True,ensure_ascii=False).encode()).hexdigest()
    has_register=any(by[x]['type']=='register' for x in order)
    reg_node=next((by[x] for x in order if by[x]['type']=='register'),None)
    reg_col=str(reg_node.get('data',{}).get('config',{}).get('collection','expenses') or 'expenses').strip() if reg_node else 'expenses'
    cut_mode=has_register and not body.confirm and is_cut_request(body.message)
    pending=None; pending_collection=reg_col; steps=[]; previous=body.message; last_rows=None; result={'run_id':body.run_id,'status':'completed','mode':mode(),'steps':steps,'reply':''}; sources=[]
    skip_register_flow=False; agent_reply_text=''; did_commit_single=False
    stock_sheet=None; active_role=None; pending_stock_sync=None
    try:
        for idx,ident in enumerate(order):
            n=by[ident]; typ=n['type']; cfg=n.get('data',{}).get('config',{}); output=previous
            if typ=='message':
                access=_resolve_access(cfg,body.sender_phone,body.sender_pin)
                if access['enabled']:
                    result['access']={
                        'enabled':True,
                        'allowed':access['allowed'],
                        'role_id':access['role']['id'] if access['role'] else '',
                        'role_name':access['role']['name'] if access['role'] else '',
                        'user_name':access['user']['name'] if access['user'] else '',
                        'phone':body.sender_phone,
                        'reason':access['reason'],
                    }
                    if access['awaiting_verification']:
                        result['status']='awaiting_verification'; result['reply']=access['denied_message']
                        steps.append({'node_id':ident,'status':'awaiting_verification','output':access['denied_message']})
                        return result
                    if not access['allowed']:
                        result['status']='access_denied'; result['reply']=access['denied_message']
                        steps.append({'node_id':ident,'status':'access_denied','output':access['denied_message']})
                        return result
                    active_role=access['role']
                output=body.message
            elif typ=='inventory':
                if active_role and not active_role.get('allow_reports',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para consultar inventario."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                table=cfg.get('stock_table','')
                stock_sheet=read_inventory(body.message if isinstance(table,str) and not table.strip() else table)
                output=stock_sheet
            elif typ=='restock':
                if active_role and not active_role.get('allow_reports',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para calcular reposición."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                stock_sheet=plan_restock(previous)
                output=stock_sheet
            elif typ=='agent':
                kind=cfg['mode']
                if active_role and kind=='answer' and not active_role.get('allow_knowledge',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para consultar la base de conocimiento."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                if active_role and kind=='answer':
                    blocked_term=_matches_blocked_topic(body.message,active_role.get('blocked_topics',''))
                    if blocked_term:
                        msg_deny=f"Tu rol ({active_role['name']}) no tiene autorización para consultar información sobre ese tema."
                        result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                sources=knowledge(contexts[ident],by,active_role)
                for context_id in contexts[ident]: steps.append({'node_id':context_id,'status':'completed','output':{'sources':len(sources)}})
                if cut_mode:
                    if active_role and not active_role.get('allow_reports',True):
                        msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para consultar cortes o reportes."
                        result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                    output=filters(body.message)
                elif kind=='answer':
                    if isinstance(previous,list):
                        table_lines=[format_record_line(r) for r in previous if isinstance(r,dict)]
                        sources.append(('Registros guardados',None,'[Tabla: Registros guardados]\n'+('\n'.join(table_lines) if table_lines else 'No hay registros guardados en este período.')))
                    output,used=answer(body.message,sources)
                    if mode()=='live':
                        effective_instructions=str(cfg.get('instructions',''))
                        if active_role:
                            effective_instructions=(effective_instructions+'\n\n'+_role_guardrail_prompt(active_role)).strip()
                        output,used_model=live_answer(body.message,sources,effective_instructions,str(cfg.get('model','')),body.history)
                        used=[{'name':name,**({'page':p} if p else {})} for name,p,t in sources if t.strip()]
                        result['used_llm']=True
                        result['llm_model']=used_model
                    result['sources']=used
                    agent_reply_text=str(output)
                    next_reg=by[order[idx+1]] if idx+1<len(order) and by[order[idx+1]]['type']=='register' else None
                    if next_reg is not None:
                        reg_cfg=next_reg.get('data',{}).get('config',{})
                        reg_target=str(reg_cfg.get('collection','expenses') or 'expenses').strip()
                        intent_mode=str(cfg.get('intent_mode','') or '').strip()
                        if not intent_mode:
                            intent_mode='cashflow' if reg_target=='caja_acero' else ('booking' if reg_target=='citas_clinica' else 'quote')
                        field_names=parse_fields_spec(reg_cfg.get('fields') or ['cliente','paquetes','total','anticipo'])
                        if not body.confirm:
                            if intent_mode=='cashflow':
                                sync_node=next((by[x] for x in order if by[x]['type']=='stock_sync'),None)
                                inv_col=str(sync_node.get('data',{}).get('config',{}).get('inventory_collection','inventario_acero') or 'inventario_acero').strip() if sync_node else 'inventario_acero'
                                inv_rows=get_all_records(inv_col)
                                extracted_rec=_extract_cashflow_movement(body.message,inv_rows)
                            elif intent_mode=='booking':
                                extracted_rec=_extract_booking_from_conversation(body.message,body.history,agent_reply_text,field_names)
                            else:
                                extracted_rec=extract_quote_from_conversation(body.message,body.history,agent_reply_text,field_names)
                            if extracted_rec is None:
                                skip_register_flow=True
                            else:
                                output=extracted_rec
                elif kind=='extract':
                    next_reg=by[order[idx+1]] if idx+1<len(order) and by[order[idx+1]]['type']=='register' else None
                    reg_cfg=next_reg.get('data',{}).get('config',{}) if next_reg else {}
                    target_col=str(reg_cfg.get('collection','expenses') or 'expenses').strip()
                    fields_spec=cfg.get('fields') or reg_cfg.get('fields') or ''
                    field_names=parse_fields_spec(fields_spec)
                    if target_col=='expenses' and not field_names:
                        output=extract(body.message)
                    else:
                        if not field_names: field_names=['fecha','concepto','categoria','valor']
                        if mode()=='live':
                            output,used_model=live_extract(body.message,field_names,str(cfg.get('instructions','')),target_col,str(cfg.get('model','')))
                            result['used_llm']=True; result['llm_model']=used_model
                        else:
                            output=extract_custom_fields(body.message,field_names)
                else: output=filters(body.message)
            elif typ=='register':
                if active_role and not active_role.get('allow_write',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para registrar información."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                if cut_mode:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (generando corte acumulado)'})
                    if not any(by[x]['type']=='query' for x in order[idx+1:]):
                        allowed_cols={c.lower() for c in (active_role.get('allowed_collections') or [])} if active_role else set()
                        if active_role and allowed_cols and reg_col.lower() not in allowed_cols:
                            msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para consultar registros de {reg_col}."
                            result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                        queried=query_records({'collection':reg_col,'period':'all','category':''},previous)
                        last_rows=queried
                        rep=report(queried,{'title':f'Corte de {reg_col}','amount_field':'amount','group_by':'category'})
                        result['report']=rep
                        previous=rep
                    continue
                if skip_register_flow:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (conversación sin pedido confirmado)'})
                    continue
                pending_collection=str(cfg.get('collection','expenses') or 'expenses').strip()
                with db() as c:
                    c.execute('BEGIN IMMEDIATE'); saved=c.execute('SELECT * FROM confirmations WHERE run_id=?',(body.run_id,)).fetchone()
                    if saved and saved['fingerprint']!=fingerprint: raise ValueError('El identificador de ejecución pertenece a otra solicitud')
                    if not saved:
                        if body.confirm: raise ValueError('Revisa esta ejecución antes de confirmarla')
                        c.execute('INSERT INTO confirmations(run_id,fingerprint,preview) VALUES(?,?,?)',(body.run_id,fingerprint,json.dumps(previous,ensure_ascii=False))); output=previous
                    else: output=json.loads(saved['preview'])
                    result['preview']=output
                    if not body.confirm:
                        if agent_reply_text: result['reply']=agent_reply_text
                        result['status']='awaiting_confirmation'; steps.append({'node_id':ident,'status':'awaiting_confirmation','output':output}); return result
                    pending=output; did_commit_single=True
            elif typ=='stock_sync':
                if active_role and not active_role.get('allow_write',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para actualizar inventario."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                if cut_mode or skip_register_flow:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (sin movimiento de inventario)'})
                    continue
                inv_col=str(cfg.get('inventory_collection','inventario_acero') or 'inventario_acero').strip() or 'inventario_acero'
                pending_stock_sync={'collection':inv_col,'node_id':ident}
                steps.append({'node_id':ident,'status':'completed','output':{'inventory_collection':inv_col,'status':'preparado'}})
                continue
            elif typ=='query':
                if active_role:
                    qcol=str(cfg.get('collection','expenses') or 'expenses').strip()
                    allowed_cols={c.lower() for c in (active_role.get('allowed_collections') or [])}
                    if not active_role.get('allow_reports',True) or (allowed_cols and qcol.lower() not in allowed_cols):
                        msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para consultar registros."
                        result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                if skip_register_flow:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (consulta respondida por el agente)'})
                    continue
                if did_commit_single and not cut_mode and any(by[x]['type']=='report' for x in order[idx+1:]):
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (registro individual guardado)'})
                    continue
                output=query_records(cfg,previous); last_rows=output
            elif typ=='report':
                if active_role and not active_role.get('allow_reports',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para generar informes."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                if skip_register_flow:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (consulta respondida por el agente)'})
                    continue
                if did_commit_single and not cut_mode:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (registro individual guardado)'})
                    continue
                output=report(previous,cfg); result['report']=output
            elif typ=='export':
                if active_role and not active_role.get('allow_reports',True):
                    msg_deny=f"Tu rol ({active_role['name']}) no tiene permiso para exportar archivos."
                    result['status']='access_denied'; result['reply']=msg_deny; steps.append({'node_id':ident,'status':'access_denied','output':msg_deny}); return result
                trig=str(cfg.get('trigger_mode','auto') or 'auto')
                has_report_node=any(by[x]['type']=='report' for x in order)
                if skip_register_flow:
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (esperando confirmación de cotización/registro)'})
                    continue
                if did_commit_single and not cut_mode and (trig=='on_cut' or (trig=='auto' and has_report_node)):
                    steps.append({'node_id':ident,'status':'skipped','output':'Omitido (se exporta al pedir el corte)'})
                    continue
                fmt=cfg.get('format','xlsx'); fname=(cfg.get('filename') or 'reporte-nodaly').strip() or 'reporte-nodaly'
                if stock_sheet is not None and previous is stock_sheet:
                    exp_rows=stock_sheet['filas']; exp_summary=stock_sheet['resumen']
                    exp_title=cfg.get('title') or 'Inventario'
                elif isinstance(previous,list):
                    exp_rows=[_row_to_export_dict(r) for r in previous if isinstance(r,dict)]
                    exp_title=cfg.get('title') or 'Tabla de registros'
                    exp_summary=f"Se exportaron {len(exp_rows)} registros."
                elif last_rows is not None and isinstance(previous,dict) and 'groups' in previous:
                    exp_rows=[_row_to_export_dict(r) for r in last_rows if isinstance(r,dict)]
                    exp_title=previous.get('title') or cfg.get('title') or 'Informe de gastos'
                    exp_summary=f"{exp_title}: {previous['count']} registros, total ${previous['total']}."
                elif isinstance(previous,dict) and 'amount' in previous:
                    exp_rows=[{'Fecha':previous.get('date',''),'Concepto':previous.get('concept',''),'Categoría':previous.get('category',''),'Importe':previous.get('amount','')}]
                    exp_title=cfg.get('title') or 'Comprobante de registro'
                    exp_summary=f"Gasto registrado: {previous['concept']}, importe ${previous['amount']}, fecha {previous['date']}."
                elif isinstance(previous,dict):
                    exp_rows=[{k:str(v) for k,v in previous.items()}]
                    exp_title=cfg.get('title') or 'Comprobante de registro'
                    exp_summary='Registro guardado: '+', '.join(f"{k}: {v}" for k,v in previous.items())+'.'
                else:
                    exp_rows=[{'Fecha':date.today().isoformat(),'Pregunta':body.message,'Respuesta':str(previous)}]
                    exp_title=cfg.get('title') or 'Documento generado'
                    exp_summary=str(previous)
                result['export_file']={'format':fmt,'filename':fname,'title':exp_title,'rows':exp_rows,'summary':exp_summary}
                if cut_mode:
                    sync_node=next((by[x] for x in order if by[x]['type']=='stock_sync'),None)
                    if sync_node:
                        inv_col=str(sync_node.get('data',{}).get('config',{}).get('inventory_collection','inventario_acero') or 'inventario_acero').strip()
                        inv_rows=[_row_to_export_dict(r) for r in get_all_records(inv_col)]
                        if inv_rows:
                            result['export_file']['extra_sections']=[{'title':'Inventario actualizado','rows':inv_rows}]
                    if isinstance(previous,dict) and ('ingresos' in previous or 'groups' in previous):
                        result['export_file']['report']=previous
                        if 'ingresos' in previous and 'egresos' in previous:
                            result['export_file']['summary']=f"{exp_title}: Ingresos ${previous['ingresos']} | Egresos ${previous['egresos']} | Balance neto ${previous['balance']} ({previous['count']} movimientos)."
                if reg_col in ('cotizaciones','citas_clinica') and not cut_mode:
                    result['export_file']['owner_copy']=True
                steps.append({'node_id':ident,'status':'completed','output':{'format':fmt,'filename':fname,'rows':len(exp_rows)}})
                continue
            elif typ=='reply':
                template=cfg.get('template','')
                if not isinstance(template,str) or len(template)>4000: raise ValueError('Plantilla de respuesta no válida')
                if template and not cut_mode:
                    values=previous if isinstance(previous,dict) else {'output':str(previous)}
                    output=re.sub(r'\{([a-zA-Z0-9_áéíóúÁÉÍÓÚñÑ]+)\}',lambda m:str(values.get(m.group(1),m.group(0))),template)
                elif stock_sheet is not None and previous is stock_sheet:
                    output=stock_sheet['resumen']
                elif isinstance(previous,dict) and 'amount' in previous and 'concept' in previous:
                    output=f"Gasto registrado: {previous['concept']}, importe {previous['amount']}, fecha {previous['date']}."
                elif isinstance(previous,dict) and 'ingresos' in previous and 'egresos' in previous:
                    output=f"{previous['title'] or 'Corte Diario'}: {previous['count']} movimientos · Ingresos: ${previous['ingresos']} MXN · Egresos: ${previous['egresos']} MXN · Balance neto: ${previous['balance']} MXN."
                elif isinstance(previous,dict) and 'groups' in previous:
                    output=f"{previous['title'] or 'Informe de gastos'}: {previous['count']} gastos, total {previous['total']}."
                elif isinstance(previous,dict):
                    summary_parts=[f"{k}: {v}" for k,v in previous.items() if k not in ('id','data') and str(v).strip()!='']
                    output=('Registro guardado: '+', '.join(summary_parts)+'.') if summary_parts else 'No hay información disponible para mostrar.'
                elif isinstance(previous,list): output=f'Se encontraron {len(previous)} registros.'
                else: output=str(previous)
                result['reply']=output
            steps.append({'node_id':ident,'status':'completed','output':output}); previous=output
        if pending is not None:
            with db() as c:
                c.execute('BEGIN IMMEDIATE')
                saved=c.execute('SELECT * FROM confirmations WHERE run_id=?',(body.run_id,)).fetchone()
                if not saved or saved['fingerprint']!=fingerprint: raise ValueError('La confirmación ya no coincide con esta solicitud')
                if not saved['committed']:
                    r_id=str(uuid.uuid4())
                    r_date=str(pending.get('date') or pending.get('fecha') or date.today().isoformat())[:10]
                    r_concept=str(pending.get('concept') or pending.get('concepto') or pending.get('nombre') or next((v for k,v in pending.items() if k not in ('date','fecha','amount','monto','importe','category','categoria') and v),'') or body.message)[:200]
                    r_category=str(pending.get('category') or pending.get('categoria') or pending_collection)[:100]
                    r_amount=str(pending.get('amount') or pending.get('monto') or pending.get('importe') or pending.get('precio') or pending.get('total') or '0.00')
                    c.execute('INSERT INTO records VALUES(?,?,?,?,?)',(r_id,r_date,r_concept,r_category,r_amount))
                    if pending_collection!='expenses' or set(pending.keys())!={'date','concept','category','amount'}:
                        c.execute('INSERT OR REPLACE INTO record_meta VALUES(?,?,?)',(r_id,pending_collection,json.dumps(pending,ensure_ascii=False)))
                    if pending_stock_sync:
                        inv_col=pending_stock_sync['collection']
                        mat_q=str(pending.get('material') or '').strip()
                        try:
                            qty_val=int(float(str(pending.get('cantidad') or '0').replace(',','.')))
                        except ValueError:
                            qty_val=0
                        if mat_q and mat_q.lower()!='general' and qty_val>0:
                            tipo_val=str(pending.get('tipo') or 'Egreso').strip().lower()
                            delta=qty_val if tipo_val=='egreso' else -qty_val
                            inv_rows=c.execute('SELECT r.id, r.concept, rm.data FROM records r JOIN record_meta rm ON rm.id=r.id WHERE rm.collection=?',(inv_col,)).fetchall()
                            mat_norm=_strip_accents(mat_q)
                            for ir in inv_rows:
                                idata=json.loads(ir['data'])
                                pname=str(idata.get('producto') or idata.get('material') or ir['concept'] or '')
                                pnorm=_strip_accents(pname)
                                if mat_norm==pnorm or mat_norm in pnorm or pnorm in mat_norm:
                                    prev_qty=int(float(str(idata.get('existencias') or 0)))
                                    min_qty=int(float(str(idata.get('minimo') or 0)))
                                    next_qty=max(0,prev_qty+delta)
                                    next_status='Agotado' if next_qty==0 else ('Bajo stock' if next_qty<=min_qty else 'Disponible')
                                    idata['existencias']=next_qty
                                    idata['estado']=next_status
                                    c.execute('UPDATE record_meta SET data=? WHERE id=?',(json.dumps(idata,ensure_ascii=False),ir['id']))
                                    stock_info={'producto':pname,'anterior':prev_qty,'delta':delta,'nuevo':next_qty,'estado':next_status,'unidad':str(idata.get('unidad','piezas'))}
                                    result['stock_update']=stock_info
                                    sign='+' if delta>0 else ''
                                    result['reply']=(result.get('reply','')+f"\n📦 Inventario actualizado: {pname} ({prev_qty} → {next_qty} {stock_info['unidad']}, {sign}{delta} · {next_status})").strip()
                                    break
                    c.execute('UPDATE confirmations SET committed=1 WHERE run_id=?',(body.run_id,))
    except (ValueError,TypeError,KeyError,sqlite3.Error) as exc:
        result['status']='error'; result['error']=str(exc); steps.append({'node_id':ident,'status':'error','output':str(exc)})
    return result

def _tg_call(token:str,method:str,payload:dict=None):
    url=f'https://api.telegram.org/bot{token}/{method}'
    data=json.dumps(payload).encode() if payload is not None else None
    headers={'Content-Type':'application/json'} if data is not None else {}
    req=Request(url,data=data,headers=headers,method='POST' if data is not None else 'GET')
    try:
        with urlopen(req,timeout=15) as resp: res=json.load(resp)
    except Exception as exc:
        raise HTTPException(422,detail=f'No se pudo conectar con Telegram: {exc}')
    if not res.get('ok'):
        raise HTTPException(422,detail=res.get('description','Token o solicitud de Telegram no válida'))
    return res.get('result')

class TgVerify(BaseModel):
    token:str=Field(min_length=10,max_length=200)

class TgPoll(BaseModel):
    token:str=Field(min_length=10,max_length=200); offset:int=0; nodes:list[dict]; edges:list[dict]; auto_confirm:bool=True; workflow_id:str='default'

class TgWebhook(BaseModel):
    token:str=Field(min_length=10,max_length=200); webhook_url:str=Field(min_length=10,max_length=500); workflow_id:str='default'; nodes:list[dict]; edges:list[dict]

class TgActivate(BaseModel):
    workflow_id:str=Field(min_length=1,max_length=100); name:str='Flujo de trabajo'; nodes:list[dict]; edges:list[dict]; token:str=Field(min_length=10,max_length=200); auto_confirm:bool=True

class TgDeactivate(BaseModel):
    workflow_id:str=Field(min_length=1,max_length=100)

def _record_tg_event(workflow_id:str,from_user:str,text:str,reply:str,run_res:dict):
    with _tg_lock:
        _tg_recent_events.append({
            'id':str(uuid.uuid4()),
            'workflow_id':workflow_id,
            'from_user':from_user,
            'text':text,
            'reply':reply,
            'run':run_res,
            'timestamp':time.time(),
        })
        if len(_tg_recent_events)>50:
            del _tg_recent_events[:-50]

def _tg_send(token:str,chat_id,text:str,reply_markup:dict=None):
    payload={'chat_id':chat_id,'text':text}
    if reply_markup is not None:
        payload['reply_markup']=reply_markup
    _tg_call(token,'sendMessage',payload)

def _process_telegram_update(workflow_id:str,token:str,nodes:list[dict],edges:list[dict],auto_confirm:bool,u:dict,rid_prefix:str='tg'):
    uid=u.get('update_id',0)
    msg=u.get('message') or {}
    chat_id=(msg.get('chat') or {}).get('id')
    if chat_id is None:
        return None
    from_obj=msg.get('from') or {}
    from_id=str(from_obj.get('id') or '').strip()
    from_user=from_obj.get('username') or from_obj.get('first_name') or 'Usuario'
    text=str(msg.get('text') or '').strip()
    contact=msg.get('contact')
    if not text and not isinstance(contact,dict):
        return None

    msg_node=next((n for n in nodes if isinstance(n,dict) and n.get('type')=='message'),None)
    msg_cfg=msg_node.get('data',{}).get('config',{}) if isinstance(msg_node,dict) else {}
    ac=_normalize_access_control(msg_cfg.get('access_control'))
    rid=f'{rid_prefix}-{uid or uuid.uuid4()}'

    def run_flow(msg_text:str,phone:str='',pin:str='',verified:bool=False)->dict:
        res=run(Run(nodes=nodes,edges=edges,message=msg_text,run_id=rid,confirm=False,history=[],sender_phone=phone,sender_pin=pin,sender_channel='telegram',sender_verified=verified))
        if res.get('status')=='awaiting_confirmation' and auto_confirm:
            res=run(Run(nodes=nodes,edges=edges,message=msg_text,run_id=rid,confirm=True,history=[],sender_phone=phone,sender_pin=pin,sender_channel='telegram',sender_verified=verified))
        return res

    if not ac['enabled']:
        if not text:
            return None
        res=run_flow(text)
        reply_text=res.get('reply') or res.get('error') or ('Registro pendiente de confirmación.' if res.get('status')=='awaiting_confirmation' else 'Flujo ejecutado.')
        _tg_send(token,chat_id,reply_text)
        ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':text,'reply':reply_text,'run':res}
        _record_tg_event(workflow_id,from_user,text,reply_text,res)
        return ev

    chat_key=str(chat_id)
    if text.lower() in ('/salir','/cerrar','/logout'):
        with db() as c:
            c.execute('DELETE FROM telegram_contacts WHERE workflow_id=? AND chat_id=?',(workflow_id,chat_key))
        reply_text='Sesión cerrada. Cuando vuelvas a escribir deberás verificar tu número de teléfono nuevamente.'
        _tg_send(token,chat_id,reply_text,{'remove_keyboard':True})
        res={'run_id':rid,'status':'completed','mode':mode(),'steps':[],'reply':reply_text}
        ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':text,'reply':reply_text,'run':res}
        _record_tg_event(workflow_id,from_user,text,reply_text,res)
        return ev

    if isinstance(contact,dict):
        contact_uid=str(contact.get('user_id') or '').strip()
        if not from_id or not contact_uid or contact_uid!=from_id:
            reply_text='Por seguridad debes compartir tu propio número de teléfono usando el botón de Telegram.'
            _tg_send(token,chat_id,reply_text,{'remove_keyboard':True})
            res={'run_id':rid,'status':'access_denied','mode':mode(),'steps':[],'reply':reply_text}
            ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':'[Contacto rechazado]','reply':reply_text,'run':res}
            _record_tg_event(workflow_id,from_user,'[Contacto rechazado]',reply_text,res)
            return ev
        phone=str(contact.get('phone_number') or '').strip()
        with db() as c:
            existing=c.execute('SELECT pending_message FROM telegram_contacts WHERE workflow_id=? AND chat_id=?',(workflow_id,chat_key)).fetchone()
            pending_msg=str(existing['pending_message'] or '').strip() if existing else ''
            c.execute('INSERT OR REPLACE INTO telegram_contacts(workflow_id,chat_id,telegram_user_id,phone,pin_verified,pending_message,updated_at) VALUES(?,?,?,?,?,?,?)',
                      (workflow_id,chat_key,from_id,phone,0,pending_msg,date.today().isoformat()))
        access=_resolve_access(msg_cfg,phone,'')
        if access['awaiting_verification']:
            reply_text=f"📱 Número verificado ({phone}).\n{access['denied_message']}"
            _tg_send(token,chat_id,reply_text,{'remove_keyboard':True})
            res={'run_id':rid,'status':'awaiting_verification','mode':mode(),'steps':[],'reply':reply_text}
            ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':f'[Teléfono: {phone}]','reply':reply_text,'run':res}
            _record_tg_event(workflow_id,from_user,f'[Teléfono: {phone}]',reply_text,res)
            return ev
        if not access['allowed']:
            reply_text=access['denied_message']
            _tg_send(token,chat_id,reply_text,{'remove_keyboard':True})
            res={'run_id':rid,'status':'access_denied','mode':mode(),'steps':[],'reply':reply_text}
            ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':f'[Teléfono: {phone}]','reply':reply_text,'run':res}
            _record_tg_event(workflow_id,from_user,f'[Teléfono: {phone}]',reply_text,res)
            return ev
        role_name=access['role']['name'] if access['role'] else 'Autorizado'
        if pending_msg:
            with db() as c:
                c.execute('UPDATE telegram_contacts SET pending_message=? WHERE workflow_id=? AND chat_id=?',('',workflow_id,chat_key))
            res=run_flow(pending_msg,phone=phone,verified=True)
            inner_reply=res.get('reply') or res.get('error') or 'Flujo ejecutado.'
            reply_text=f'✅ Verificado (Rol: {role_name}).\n\n{inner_reply}'
        else:
            reply_text=f'✅ Teléfono verificado. Acceso activo con rol: {role_name}. Ya puedes escribir tu consulta.'
            res={'run_id':rid,'status':'completed','mode':mode(),'steps':[],'reply':reply_text,'access':{'enabled':True,'allowed':True,'role_name':role_name,'phone':phone}}
        _tg_send(token,chat_id,reply_text,{'remove_keyboard':True})
        ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':f'[Teléfono: {phone}]','reply':reply_text,'run':res}
        _record_tg_event(workflow_id,from_user,f'[Teléfono: {phone}]',reply_text,res)
        return ev

    # Regular text message with access_control enabled
    with db() as c:
        saved_contact=c.execute('SELECT * FROM telegram_contacts WHERE workflow_id=? AND chat_id=?',(workflow_id,chat_key)).fetchone()

    if not saved_contact or not str(saved_contact['phone'] or '').strip():
        pending_to_save='' if text=='/start' else text
        with db() as c:
            c.execute('INSERT OR REPLACE INTO telegram_contacts(workflow_id,chat_id,telegram_user_id,phone,pin_verified,pending_message,updated_at) VALUES(?,?,?,?,?,?,?)',
                      (workflow_id,chat_key,from_id,'',0,pending_to_save,date.today().isoformat()))
        reply_text='Para continuar, verifica tu número de teléfono tocando el botón de abajo.'
        _tg_send(token,chat_id,reply_text,{'keyboard':[[{'text':'📱 Compartir mi número de teléfono','request_contact':True}]],'resize_keyboard':True,'one_time_keyboard':True})
        res={'run_id':rid,'status':'awaiting_verification','mode':mode(),'steps':[],'reply':reply_text}
        ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':text,'reply':reply_text,'run':res}
        _record_tg_event(workflow_id,from_user,text,reply_text,res)
        return ev

    saved_phone=str(saved_contact['phone'])
    pin_verified=bool(saved_contact['pin_verified'])
    access_no_pin=_resolve_access(msg_cfg,saved_phone,'')
    role_obj=access_no_pin['role']
    active_pin=''
    if role_obj and role_obj.get('require_pin') and role_obj.get('pin','').strip():
        expected_pin=role_obj['pin'].strip()
        if not pin_verified:
            if text==expected_pin:
                with db() as c:
                    pending_msg=str(saved_contact['pending_message'] or '').strip()
                    c.execute('UPDATE telegram_contacts SET pin_verified=1, pending_message=?, updated_at=? WHERE workflow_id=? AND chat_id=?',('',date.today().isoformat(),workflow_id,chat_key))
                if pending_msg:
                    res=run_flow(pending_msg,phone=saved_phone,pin=expected_pin,verified=True)
                    inner=res.get('reply') or res.get('error') or 'Flujo ejecutado.'
                    reply_text=f"✅ Verificación en 2 pasos completada (Rol: {role_obj['name']}).\n\n{inner}"
                else:
                    reply_text=f"✅ Verificación en 2 pasos completada (Rol: {role_obj['name']}). Ya puedes enviar tu consulta."
                    res={'run_id':rid,'status':'completed','mode':mode(),'steps':[],'reply':reply_text}
                _tg_send(token,chat_id,reply_text)
                ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':'[PIN verificado]','reply':reply_text,'run':res}
                _record_tg_event(workflow_id,from_user,'[PIN verificado]',reply_text,res)
                return ev
            if text!='/start' and not str(saved_contact['pending_message'] or '').strip():
                with db() as c:
                    c.execute('UPDATE telegram_contacts SET pending_message=?, updated_at=? WHERE workflow_id=? AND chat_id=?',(text,date.today().isoformat(),workflow_id,chat_key))
            reply_text=access_no_pin['denied_message']
            _tg_send(token,chat_id,reply_text)
            res={'run_id':rid,'status':'awaiting_verification','mode':mode(),'steps':[],'reply':reply_text}
            ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':text,'reply':reply_text,'run':res}
            _record_tg_event(workflow_id,from_user,text,reply_text,res)
            return ev
        active_pin=expected_pin

    if text=='/start':
        role_label=role_obj['name'] if role_obj else 'Visitante'
        reply_text=f'Sesión activa con tu número {saved_phone} (Rol: {role_label}). Envía tu consulta o escribe /salir para cerrar sesión.'
        _tg_send(token,chat_id,reply_text)
        res={'run_id':rid,'status':'completed','mode':mode(),'steps':[],'reply':reply_text}
        ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':text,'reply':reply_text,'run':res}
        _record_tg_event(workflow_id,from_user,text,reply_text,res)
        return ev

    res=run_flow(text,phone=saved_phone,pin=active_pin,verified=True)
    reply_text=res.get('reply') or res.get('error') or ('Registro pendiente de confirmación.' if res.get('status')=='awaiting_confirmation' else 'Flujo ejecutado.')
    _tg_send(token,chat_id,reply_text)
    ev={'update_id':uid,'chat_id':chat_id,'from_user':from_user,'text':text,'reply':reply_text,'run':res}
    _record_tg_event(workflow_id,from_user,text,reply_text,res)
    return ev

@app.post('/api/telegram/verify')
def telegram_verify(body:TgVerify):
    bot=_tg_call(body.token.strip(),'getMe')
    return {'ok':True,'bot':bot}

@app.post('/api/telegram/poll')
def telegram_poll(body:TgPoll):
    token=body.token.strip()
    updates=_tg_call(token,'getUpdates',{'offset':body.offset,'timeout':1,'allowed_updates':['message']})
    processed=[]; next_offset=body.offset
    for u in updates or []:
        uid=u.get('update_id',0)
        if uid>=next_offset: next_offset=uid+1
        ev=_process_telegram_update(body.workflow_id,token,body.nodes,body.edges,body.auto_confirm,u,'tg')
        if ev: processed.append(ev)
    return {'processed':processed,'next_offset':next_offset}

@app.post('/api/telegram/activate')
def telegram_activate(body:TgActivate):
    validate(body.nodes,body.edges)
    token=body.token.strip()
    bot=_tg_call(token,'getMe')
    try:
        _tg_call(token,'deleteWebhook',{'drop_pending_updates':False})
    except HTTPException:
        pass
    username=str(bot.get('username') or bot.get('first_name') or '')
    updated_nodes=[]
    for n in body.nodes:
        if isinstance(n,dict) and n.get('type')=='message':
            ncfg={**(n.get('data',{}).get('config',{})),'channel':'telegram','telegram_token':token,'telegram_bot_username':username,'telegram_active':True,'telegram_auto_confirm':body.auto_confirm}
            updated_nodes.append({**n,'data':{**n.get('data',{}),'config':ncfg}})
        else:
            updated_nodes.append(n)
    with db() as c:
        others=c.execute('SELECT workflow_id FROM telegram_bots WHERE token=? AND workflow_id!=?',(token,body.workflow_id)).fetchall()
        for other in others:
            owf=c.execute('SELECT * FROM workflows WHERE id=?',(other['workflow_id'],)).fetchone()
            if owf:
                onodes=json.loads(owf['nodes'])
                for on in onodes:
                    if isinstance(on,dict) and on.get('type')=='message':
                        on.setdefault('data',{}).setdefault('config',{})['telegram_active']=False
                c.execute('UPDATE workflows SET nodes=? WHERE id=?',(json.dumps(onodes),other['workflow_id']))
        c.execute('UPDATE telegram_bots SET active=0 WHERE token=? AND workflow_id!=?',(token,body.workflow_id))
        c.execute('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',(body.workflow_id,body.name,json.dumps(updated_nodes),json.dumps(body.edges)))
        c.execute('INSERT OR REPLACE INTO telegram_bots(workflow_id,token,bot_username,updated_at,active,auto_confirm,last_offset,mode,last_error) VALUES(?,?,?,?,1,?,0,?,?)',
                  (body.workflow_id,token,username,date.today().isoformat(),1 if body.auto_confirm else 0,'polling',''))
    return {'ok':True,'workflow_id':body.workflow_id,'bot':bot,'active':True,'nodes':updated_nodes}

@app.post('/api/telegram/deactivate')
def telegram_deactivate(body:TgDeactivate):
    with db() as c:
        c.execute('UPDATE telegram_bots SET active=0, updated_at=? WHERE workflow_id=?',(date.today().isoformat(),body.workflow_id))
        wf=c.execute('SELECT * FROM workflows WHERE id=?',(body.workflow_id,)).fetchone()
        if wf:
            wnodes=json.loads(wf['nodes'])
            for wn in wnodes:
                if isinstance(wn,dict) and wn.get('type')=='message':
                    wn.setdefault('data',{}).setdefault('config',{})['telegram_active']=False
            c.execute('UPDATE workflows SET nodes=? WHERE id=?',(json.dumps(wnodes),body.workflow_id))
    return {'ok':True,'workflow_id':body.workflow_id,'active':False}

@app.get('/api/telegram/status')
def telegram_status():
    with db() as c:
        rows=c.execute('SELECT b.workflow_id, b.bot_username, b.updated_at, b.active, b.auto_confirm, b.last_offset, b.mode, b.last_error, w.name AS workflow_name FROM telegram_bots b LEFT JOIN workflows w ON w.id=b.workflow_id ORDER BY b.updated_at DESC').fetchall()
    with _tg_lock:
        events=list(_tg_recent_events)
    return {'bots':[dict(r) for r in rows],'recent_events':events}

@app.post('/api/telegram/webhook')
def telegram_webhook(body:TgWebhook):
    token=body.token.strip()
    bot=_tg_call(token,'getMe')
    target=body.webhook_url.rstrip('/')+f'/api/telegram/incoming/{body.workflow_id}'
    _tg_call(token,'setWebhook',{'url':target})
    with db() as c:
        c.execute('INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)',(body.workflow_id,f'Telegram Bot ({bot.get("username","bot")})',json.dumps(body.nodes),json.dumps(body.edges)))
        c.execute('INSERT OR REPLACE INTO telegram_bots(workflow_id,token,bot_username,updated_at,active,auto_confirm,last_offset,mode,last_error) VALUES(?,?,?,?,1,1,0,?,?)',
                  (body.workflow_id,token,bot.get('username',''),date.today().isoformat(),'webhook',''))
    return {'ok':True,'webhook_url':target,'bot':bot}

@app.post('/api/telegram/incoming/{workflow_id}')
async def telegram_incoming(workflow_id:str,request:FastAPIRequest):
    payload=await request.json()
    with db() as c:
        wf=c.execute('SELECT * FROM workflows WHERE id=?',(workflow_id,)).fetchone()
        bot=c.execute('SELECT * FROM telegram_bots WHERE workflow_id=?',(workflow_id,)).fetchone()
    if not wf or not bot: raise HTTPException(404,'Flujo o bot de Telegram no encontrado')
    nodes=json.loads(wf['nodes']); edges=json.loads(wf['edges'])
    auto_confirm=bool(bot['auto_confirm']) if 'auto_confirm' in bot.keys() else True
    ev=_process_telegram_update(workflow_id,bot['token'],nodes,edges,auto_confirm,payload,'tg-wh')
    if not ev: return {'ok':True,'ignored':True}
    return {'ok':True,'reply':ev['reply']}

def _telegram_worker_loop():
    while not _tg_stop_event.is_set():
        try:
            with db() as c:
                active_bots=c.execute("SELECT b.workflow_id, b.token, b.auto_confirm, b.last_offset, w.nodes, w.edges FROM telegram_bots b JOIN workflows w ON w.id=b.workflow_id WHERE b.active=1 AND b.mode='polling'").fetchall()
            for bot in active_bots:
                if _tg_stop_event.is_set():
                    break
                wid=bot['workflow_id']; token=bot['token']; offset=int(bot['last_offset'] or 0)
                try:
                    updates=_tg_call(token,'getUpdates',{'offset':offset,'timeout':1,'allowed_updates':['message']})
                    next_offset=offset
                    nodes=json.loads(bot['nodes']); edges=json.loads(bot['edges'])
                    auto_confirm=bool(bot['auto_confirm'])
                    for u in updates or []:
                        uid=u.get('update_id',0)
                        if uid>=next_offset: next_offset=uid+1
                        _process_telegram_update(wid,token,nodes,edges,auto_confirm,u,'tg-bg')
                    with db() as c:
                        c.execute('UPDATE telegram_bots SET last_offset=?, last_error=? WHERE workflow_id=?',(next_offset,'',wid))
                except Exception as exc:
                    with db() as c:
                        c.execute('UPDATE telegram_bots SET last_error=? WHERE workflow_id=?',(str(exc)[:300],wid))
        except Exception:
            pass
        _tg_stop_event.wait(2.5)

