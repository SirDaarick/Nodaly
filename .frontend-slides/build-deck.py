"""Build the same standalone FEPI deck for local use and the frontend."""
from pathlib import Path
from html import escape
import base64
import io
import re
import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'output' / 'presentaciones' / 'nodaly-fepi.html'
WEB_OUT = ROOT / 'frontend' / 'public' / 'presentaciones' / OUT.name
SOURCE = ROOT / 'Proyecto_FEPI (1).pdf'
SKILL = Path.home() / '.codex' / 'skills' / 'frontend-slides'
PDF = pymupdf.open(SOURCE)
slides = []


def panel(title, text, accent=False):
    return f'<div class="panel{" accent" if accent else ""}"><h3>{title}</h3><p>{text}</p></div>'


def grid(*items, cols=3):
    return f'<div class="grid cols-{cols}">' + ''.join(items) + '</div>'


def note(text):
    return '<p class="note">' + text + '</p>'


def flow(*items):
    return '<div class="flow-row">' + '<span class="connector" aria-hidden="true">→</span>'.join(f'<div class="flow-node">{x}</div>' for x in items) + '</div>'


def table(headers, rows):
    return '<table><thead><tr>' + ''.join(f'<th scope="col">{h}</th>' for h in headers) + '</tr></thead><tbody>' + ''.join('<tr>' + ''.join(f'<td>{cell}</td>' for cell in row) + '</tr>' for row in rows) + '</tbody></table>'


def image(page_number, alt, index=0):
    page = PDF[page_number - 1]
    xref = sorted(page.get_images(), key=lambda x: x[2] * x[3], reverse=True)[index][0]
    img = Image.open(io.BytesIO(PDF.extract_image(xref)['image'])).convert('RGB')
    img.thumbnail((1800, 1350), Image.Resampling.LANCZOS)
    data = io.BytesIO()
    img.save(data, format='JPEG', quality=86)
    return f'<img data-pdf-page="{page_number}" src="data:image/jpeg;base64,{base64.b64encode(data.getvalue()).decode()}" alt="{escape(alt)}">'


def figure(page_number, caption, alt):
    return f'<figure>{image(page_number, alt)}<figcaption>{escape(caption)}</figcaption></figure>'


def add(title, body, kind=''):
    slides.append({'title': title, 'body': body, 'kind': kind})


# === COVER AND SPEAKER-LED OUTLINE ===
cover = (ROOT / '.frontend-slides' / 'approved-cover-c.html').read_text(encoding='utf-8')
cover_body = re.search(r'<section[^>]*>(.*?)</section>', cover, re.S).group(1).replace(
    '</header>', '</header><div class="cover-marks">' +
    image(1, 'Escudo del Instituto Politécnico Nacional') +
    image(1, 'Logotipo de la Escuela Superior de Cómputo', 1) + '</div>', 1)
add('Nodaly', cover_body, 'cover')

add('Descripción de la idea',
    '<p class="statement">Una plataforma visual para crear y orquestar agentes de inteligencia artificial.</p>' +
    grid(panel('Público', 'Pequeñas y medianas empresas.'), panel('Interfaz', 'Flujos representados mediante nodos y conexiones.'), panel('Propósito', 'Facilitar la automatización de procesos de negocio.', True)))

add('Planteamiento del problema',
    '<p class="objective">Las PyMEs tienen tareas administrativas y operativas que podrían automatizar, pero no siempre cuentan con los conocimientos técnicos para hacerlo.</p>' +
    note('La barrera principal es la complejidad de programar, configurar e integrar herramientas especializadas.'))

add('Justificación',
    '<p class="statement">Las PyMEs pueden beneficiarse de la automatización aunque no cuenten con personal especializado.</p>' +
    '<p class="intro">Nodaly propone simplificar la configuración de agentes de IA mediante nodos visuales. Así, las personas que conocen el proceso pueden participar en su automatización.</p>' +
    grid(panel('Tiempo', 'Liberar tiempo de tareas repetitivas para otras actividades del negocio.'), panel('Precisión', 'Reducir errores asociados al registro y manejo manual de datos.'), panel('Accesibilidad', 'Disminuir la necesidad de programación avanzada para configurar flujos.')) +
    note('Beneficios esperados; aún deben evaluarse.'))

add('Objetivos',
    '<p class="intro">Desarrollar una plataforma gráfica basada en nodos para crear, configurar y orquestar agentes de IA en PyMEs.</p>' +
    grid(panel('Analizar', 'Necesidades y requerimientos de automatización.'), panel('Diseñar', 'Arquitectura e interfaz gráfica de nodos.'),
         panel('Implementar', 'Creación, conexión y ejecución de agentes.'), panel('Evaluar', 'Funcionamiento y usabilidad mediante casos de prueba.'), cols=2))

add('Problemática',
    '<p class="statement">Cuando automatizar es difícil, el equipo sigue haciendo a mano las tareas repetitivas.</p>' +
    flow('Configuración compleja', 'Trabajo manual', 'Retrasos y riesgo de errores') +
    '<p class="intro">Si la información también está dispersa, consultar, actualizar y dar seguimiento a los datos toma más tiempo.</p>' +
    note('Afecta a propietarios, administradores y personal operativo de las PyMEs.'))

add('Propuesta de valor',
    '<p class="objective">Nodaly ayuda a las pequeñas y medianas empresas a automatizar tareas administrativas repetitivas mediante una interfaz visual de nodos para configurar y conectar agentes de IA, permitiéndoles reducir el trabajo manual sin depender de programación avanzada.</p>')

add('Segmento de mercado',
    '<p class="statement">PyMEs de la Ciudad de México y su zona metropolitana.</p>' +
    grid(panel('Perfil', 'Propietarios, emprendedores, administradores y personal operativo.'),
         panel('Necesidad', 'Reducir la carga de tareas repetitivas y mejorar el acceso a la información.'),
         panel('Qué valoran', 'Facilidad de uso, buena relación costo-beneficio y adaptación a sus procesos.', True)))

add('Antecedentes: Contexto histórico',
    '<p class="intro">La automatización empresarial evolucionó hacia herramientas más visuales y agentes de IA.</p>' +
    '<div class="timeline">' + ''.join(panel(label, desc) for label, desc in [
        ('1980–2000 · ERP y BPM', 'Estandarización y control de procesos.'),
        ('2005–2018 · RPA', 'Automatización de tareas mediante reglas.'),
        ('2018–2022 · No-Code', 'Integración visual de aplicaciones.'),
        ('Desde 2023 · Agentes de IA', 'Modelos de lenguaje conectados con herramientas.')]) + '</div>' +
    note('Periodos orientativos: estos enfoques se superponen y siguen coexistiendo.'))

add('Antecedentes: Situación actual',
    '<p class="statement">La IA amplía las opciones de automatización; integrarlas sigue siendo un reto para las PyMEs.</p>' +
    grid(panel('Posibilidades', 'Consultar información, registrar datos y conectar servicios digitales.'),
         panel('Barreras', 'Configurar integraciones, administrar credenciales y contar con personal capacitado.'),
         panel('Enfoque de Nodaly', 'Representar la configuración y conexión de agentes con nodos visuales.', True)))

add('Antecedentes: Competencia de mercado',
    grid(panel('Zapier', '<strong>Qué es:</strong> Plataforma para automatizar tareas entre aplicaciones.<br><strong>Nodaly:</strong> Parte de tareas administrativas de PyMEs, en lugar de un catálogo general de integraciones.'),
         panel('Make', '<strong>Qué es:</strong> Editor visual para conectar aplicaciones, datos y agentes.<br><strong>Nodaly:</strong> También usa flujos visuales, pero se concentra en configurar agentes para procesos de PyMEs.'),
         panel('CrewAI', '<strong>Qué es:</strong> Framework para coordinar agentes con roles y tareas.<br><strong>Nodaly:</strong> Propone configurar y conectar agentes mediante nodos, sin programación avanzada.'),
         panel('LangChain', '<strong>Qué es:</strong> Biblioteca para construir agentes con modelos, herramientas e instrucciones.<br><strong>Nodaly:</strong> Propone un editor visual dirigido al personal que opera los procesos.'),
         panel('Langflow', '<strong>Qué es:</strong> Editor visual para construir y prototipar aplicaciones de IA.<br><strong>Nodaly:</strong> Comparte el enfoque visual, pero lo aplica al trabajo administrativo de PyMEs.'),
         panel('Flowise', '<strong>Qué es:</strong> Plataforma visual para desarrollar agentes y flujos con modelos de lenguaje.<br><strong>Nodaly:</strong> Acota la propuesta a automatizar procesos de negocio de PyMEs.')),
    'market-comparison')

add('Técnicas de análisis: FODA',
    image(7, 'Esquema del objetivo, la aplicación y los resultados esperados del FODA'), 'analysis-figure')
add('Técnicas de análisis: Entrevista',
    image(8, 'Esquema de aplicación y resultados esperados de la entrevista'), 'analysis-figure')
add('Técnicas de análisis: Requisitos',
    image(9, 'Esquema de aplicación y resultados esperados del análisis de requisitos'), 'analysis-figure')

add('Metodología Design Thinking',
    '<div class="workshop methodology"><div><p class="statement">Del problema observado a las ideas del equipo.</p>' +
    flow('1. Descubrir', '2. Entrevistar', '3. Brainstorming') +
    note('El mapa de empatía sintetiza las respuestas de las entrevistas.') + '</div>' +
    figure(12, 'Registro del ejercicio de Design Thinking', 'Tablero del equipo con notas sobre el descubrimiento y la entrevista') + '</div>')

add('Técnica 1: Descubrir',
    '<div class="workshop discovery">' + table(['¿Qué se observa?', '¿Cómo ocurre?', '¿Por qué importa?'], [
        ['Tareas repetitivas', 'Intervención manual constante.', 'Consumen tiempo operativo.'],
        ['Barreras técnicas', 'Los flujos requieren configuración y personal capacitado.', 'Limitan la adopción de automatización.'],
        ['Herramientas separadas', 'La información pasa por distintas aplicaciones.', 'Dificulta el seguimiento y mantiene el trabajo manual.']]) +
    figure(13, 'Tablero de descubrimiento', 'Notas del equipo organizadas en qué, cómo y por qué') + '</div>')

add('Técnica 2: Entrevista',
    '<div class="workshop"><div><p class="statement">Conocer cómo operan los negocios y qué tareas les quitan tiempo.</p>' +
    '<p class="intro">El guion se organizó en contexto, dificultades, necesidades y prioridades de automatización.</p>' +
    note('Se realizaron cuatro entrevistas cualitativas de carácter exploratorio.') + '</div>' +
    figure(14, 'Tablero con el guion de entrevista', 'Preguntas de la entrevista organizadas en notas adhesivas') + '</div>')

add('Preguntas: contexto y problemas',
    table(['N.º', 'Pregunta del guion (abreviada)'], [
        ['1', '¿Cuál es el giro de tu negocio y qué función desempeñas?'],
        ['2', '¿Cómo es un día típico y qué actividades realizas?'],
        ['3', '¿Qué canales utilizas para comunicarte con clientes?'],
        ['4', '¿Qué tareas repetitivas te quitan más tiempo?'],
        ['5', '¿Qué errores administrativos ocurren y cuál es su impacto?'],
        ['6', '¿Qué información te cuesta registrar o consultar?'],
        ['7', '¿Has usado IA o automatización? ¿Qué resultado obtuviste y qué lo dificultó?']]), 'questions')

add('Preguntas: necesidades y prioridad',
    table(['N.º', 'Pregunta del guion (abreviada)'], [
        ['8', '¿Qué procesos te gustaría automatizar en esos canales?'],
        ['9', '¿Qué funciones consideras indispensables?'],
        ['10', '¿Cuánto estarías dispuesto a invertir en una herramienta de automatización?'],
        ['11', '¿Cuál de los problemas mencionados es el más urgente?'],
        ['12', '¿Qué otro problema o mejora debería considerarse?']]), 'questions')

add('Hallazgos de las entrevistas',
    table(['Negocio', 'Dificultad reportada', 'Necesidad identificada'], [
        ['Mesas de dulces', 'Preparar cotizaciones cuando cambian los precios.', 'Consultar información actualizada al momento.'],
        ['Estructuras de acero', 'Mantener al día estimaciones, gastos y avances.', 'Mejorar el control administrativo y el seguimiento.'],
        ['Gimnasio', 'Cortes de caja y errores de registro.', 'Consolidar reportes, gastos e inventario.'],
        ['Capacitación en línea', 'Información dispersa entre módulos.', 'Integrar datos, reportes y notificaciones.']]) +
    note('Patrón común: trabajo manual, información dispersa y necesidad de herramientas fáciles de usar.'),
    'interview-findings')

add('Mapa de empatía',
    '<div class="workshop empathy">' +
    figure(24, 'Mapa de empatía del equipo', 'Mapa de empatía con seis zonas: piensa y siente, ve, oye, dice y hace, frustraciones y resultados esperados') +
    '<div class="stack">' +
    panel('Qué observa', 'Precios que cambian e información dispersa.') +
    panel('Qué le frustra', 'Tareas lentas, errores y falta de capacitación.') +
    panel('Qué espera', 'Ahorrar tiempo sin perder el control de la información.', True) + '</div></div>')

add('Técnica 3: Brainstorming',
    '<div class="workshop"><figure>' + image(25, 'Registro del ejercicio de brainstorming del equipo') +
    '<figcaption>Registro del ejercicio de ideación del equipo.</figcaption></figure><div class="stack small-panels">' +
    panel('Funcionalidades', 'Tareas y procesos que podrían automatizarse.') +
    panel('Interfaz y experiencia de usuario', 'Facilidad de uso y visualización de flujos.') +
    panel('Inteligencia artificial', 'Capacidades y asistencia de los agentes.') +
    panel('Integración y comunicación', 'Conexión de servicios y canales de trabajo.') + '</div></div>')

add('Síntesis del brainstorming',
    table(['Necesidad identificada', 'Línea de diseño explorada'], [
        ['Disminuir el trabajo repetitivo', 'Automatización de tareas administrativas.'],
        ['Reducir la complejidad técnica', 'Editor visual y asistencia de configuración.'],
        ['Evitar la dispersión de información', 'Centralización e integración de herramientas.']]) +
    note('Son líneas exploradas durante la ideación, no compromisos de implementación.'))

add('Cierre',
    '<p class="statement">Nodaly propone que más PyMEs puedan automatizar procesos sin depender de programación avanzada.</p>' +
    grid(panel('Necesidad', 'Reducir la carga de trabajo manual.'), panel('Propuesta', 'Configurar agentes y flujos mediante nodos.'),
         panel('Evaluar', 'Medir funcionamiento, facilidad de uso y tiempo de ejecución.', True)))

# === EMBED LOCAL FONTS AND ORIGINAL BASE CSS ===
font_css = Path(__file__).with_name('outfit.css').read_text(encoding='utf-8')
base_css = (SKILL / 'viewport-base.css').read_text(encoding='utf-8')
cover_css = re.search(r'/\* === COVER DESIGN === \*/(.*?)</style>', cover, re.S).group(1)

css = r'''
/* === SELECTED C THEME === */
:root { --slide-bg:#172d42; --stage-bg:#0c1c2b; --ink:#f0f5f7; --muted:#c4d8e2; --accent:#a8d8df; --panel:#203c53; }
* {box-sizing:border-box} body {font-family:'Outfit',sans-serif;color:var(--ink)}
.deck-stage,.slide {transition:none!important}
.slide:not(.cover) {padding:0} .slide:not(.cover)::after {content:'';position:absolute;right:100px;bottom:120px;width:70px;height:6px;background:var(--accent);opacity:.4}
.section-label {position:absolute;top:48px;left:100px;right:100px;display:flex;justify-content:space-between;color:var(--muted);font-size:25px}
.slide-heading {position:absolute;top:118px;left:100px;right:100px}
.slide-heading h2 {font-size:68px;line-height:1.15;font-weight:500;letter-spacing:-1.5px;margin:0;max-width:1710px}
.slide-heading h2.long {font-size:61px}
.slide-body {position:absolute;top:225px;left:100px;right:100px;height:735px;display:flex;flex-direction:column;justify-content:center}
.slide-body > * {flex-shrink:0}
.cover-marks {position:absolute;top:65px;left:100px;display:flex;gap:18px}
.cover-marks img {height:118px;width:auto;padding:7px;border-radius:8px;background:#fff}
h3 {font-size:34px;line-height:1.22;font-weight:500;margin:0 0 18px} p {font-size:33px;line-height:1.35;margin:0}
.intro {color:var(--muted);font-size:33px;margin:0 0 32px}.statement {font-size:53px;font-weight:500;line-height:1.2;letter-spacing:-.8px;margin:0 0 42px;max-width:1580px}
.objective {font-size:52px;line-height:1.3;margin:0 0 50px;max-width:1670px}.big-word {font-size:128px;line-height:1.1;letter-spacing:-4px;margin:0 0 25px}
.metric {font-size:85px;font-weight:500;line-height:1.12;color:var(--accent);letter-spacing:-2px;margin:0 0 18px}.total {font-size:126px;line-height:1.1;color:var(--accent);letter-spacing:-5px;margin:0 0 24px}
.grid {display:grid;gap:26px}.cols-3 {grid-template-columns:repeat(3,1fr)}.cols-2 {grid-template-columns:repeat(2,1fr)}
.panel {background:var(--panel);border:1px solid #8ab5c346;border-radius:20px;padding:28px 30px;min-width:0}.panel p {font-size:31px;color:var(--muted);line-height:1.32}.panel h3 {font-size:34px;margin:0 0 15px}.panel.accent {background:var(--accent);color:#172d42;border-color:transparent}.panel.accent p {color:#213e50}
.split {display:grid;grid-template-columns:1fr 1fr;gap:70px;align-items:start}.stack {display:grid;gap:18px}.stack .panel {padding:22px 28px}.stack h3 {margin-bottom:10px}.stack p {font-size:28px}
.bottom-pair {display:grid;grid-template-columns:1fr 1fr;gap:26px;margin-top:26px}.note {font-size:25px;color:var(--muted);line-height:1.35;margin:30px 0 0;max-width:1640px}
.flow-row {display:flex;align-items:center;gap:18px;margin:32px 0 44px}.flow-node {padding:27px 30px;border:2px solid #84c7d1;border-radius:18px;font-size:34px;line-height:1.2;background:#203c53;flex:1;text-align:center;min-width:0}.flow-node:last-child {background:var(--accent);color:#172d42}.connector {font-size:36px;color:var(--accent)}
.value-strip {margin:40px 0 0;border-left:6px solid var(--accent);padding:23px 32px;background:#203c53;font-size:40px;line-height:1.3}
.page-mark {position:absolute;right:100px;bottom:56px;color:#b6ccd7;font-size:22px}
.index-columns {display:grid;grid-template-columns:1fr 1fr;grid-auto-flow:column;grid-template-rows:repeat(7,1fr);column-gap:110px;row-gap:22px}.index-columns p {font-size:33px;line-height:1.3}.index-columns b {color:var(--accent);font-weight:500;display:inline-block;min-width:52px}
.pending {padding:25px 0 0}.pending>p {font-size:64px;line-height:1.25;margin-top:45px}.pending .note {font-size:30px}.status {font-size:29px;color:var(--accent);border:1px solid #84c7d1;padding:15px 25px;border-radius:30px}
.slide-body>[data-outline-id] {font-size:34px;margin:0 0 21px}.slide-body>[data-outline-id]+.intro {font-size:31px;margin-bottom:26px}
table {border-collapse:collapse;width:100%;font-size:30px;line-height:1.25;table-layout:fixed}th {font-weight:500;text-align:left;background:#29495f;color:var(--ink)}th,td {padding:21px 24px;vertical-align:top;border-bottom:1px solid #a8d8df45}td {color:var(--muted)}tbody tr:last-child td {color:var(--accent)}.budget-split {grid-template-columns:1.2fr 1fr}.budget-split th,.budget-split td {padding:17px 23px}
.questions th:first-child {width:100px}.questions th,.questions td {padding:15px 22px}.interview-findings th:first-child {width:280px}
.timeline {display:grid;grid-template-columns:repeat(4,1fr);gap:22px;margin-top:30px}.timeline .panel {border-top:5px solid #84c7d1;padding:25px}.timeline h3 {font-size:32px}.timeline p {font-size:30px}
.workshop {display:grid;grid-template-columns:1fr 1fr;gap:50px;align-items:center}
.slide-body figure {margin:0;min-width:0}
.slide-body figure img {display:block;width:100%;max-height:540px;object-fit:contain}
.slide-body figcaption {font-size:23px;color:var(--muted);margin-top:12px;text-align:center}
.analysis-figure .slide-body img {display:block;width:100%;height:710px;object-fit:contain}
.methodology {grid-template-columns:2fr 3fr}
.methodology .flow-row {flex-direction:column;align-items:stretch;gap:10px;margin:24px 0 0}
.methodology .connector {align-self:center;transform:rotate(90deg);line-height:1}
.methodology .flow-node {padding:14px 22px}
.methodology .statement {margin-bottom:20px}
.discovery th,.discovery td {padding:14px;font-size:28px}
.market-comparison .panel p {font-size:27px}
.empathy {grid-template-columns:minmax(0,1fr) 410px;gap:36px}
.empathy figure img {max-height:670px}
.small-panels {gap:14px}.small-panels .panel {padding:18px 24px}.small-panels h3 {font-size:29px;margin-bottom:9px}.small-panels p {font-size:27px}
.budget-bars {display:grid;gap:45px;padding-top:23px}.budget-bars h3 {font-size:29px;display:flex;justify-content:space-between;gap:15px}.bar {height:35px;border-radius:8px;background:#2c4c61;overflow:hidden}.bar i {display:block;height:100%;background:var(--accent);border-radius:8px}
.discovery .intro {margin-bottom:24px}.workshop+.note {margin-top:24px}.operating-costs th,.operating-costs td {padding:18px 24px}.operating-costs .value-strip {margin-top:24px;padding:18px 28px;font-size:36px}
/* === NAVIGATION, INDEX, AND TEXT EDITING === */
button {font-family:inherit;cursor:pointer}button:focus-visible,a:focus-visible {outline:3px solid #a8d8df;outline-offset:4px}.deck-controls {display:flex;gap:4px;align-items:center;background:#0c1c2bf2;border:1px solid #54798c;border-radius:12px;padding:5px 7px;bottom:10px;white-space:nowrap}.deck-controls button {font-size:15px;color:#f0f5f7;background:none;border:0;border-radius:6px;padding:8px 12px}.deck-controls button:hover {background:#29495f}.deck-controls button:disabled {opacity:.35;cursor:default}.deck-controls output {font-size:14px;min-width:58px;text-align:center}.deck-controls .divider {height:20px;border-left:1px solid #54798c}
.editor-tools {position:fixed;top:8px;left:8px;z-index:2000;display:flex;gap:6px}.editor-tools button {border:1px solid #54798c;background:#0c1c2b;color:white;border-radius:8px;padding:9px 13px;font-size:14px}.editor-tools #edit-toggle {opacity:0;pointer-events:none}.editor-tools #edit-toggle.show,.editing .editor-tools #edit-toggle {opacity:1;pointer-events:auto}.edit-hotzone {position:fixed;top:0;left:0;width:80px;height:60px;z-index:1500}.editor-tools #save-file {display:none}.editing .editor-tools #save-file {display:block}.editing [contenteditable=true] {outline:1px dashed #a8d8df;outline-offset:5px}.editing .slide::before {content:'Edición de texto';position:absolute;right:100px;top:88px;color:#a8d8df;font-size:20px}.editor-status {position:fixed;right:10px;top:9px;max-width:340px;background:#0c1c2b;color:white;padding:8px 12px;font-size:14px;z-index:2100;border-radius:8px}.editor-status:empty {display:none}
dialog {color:#f0f5f7;background:#172d42;border:1px solid #84c7d1;border-radius:18px;width:min(900px,94vw);max-height:86vh;padding:24px}dialog::backdrop {background:#06111dc9}dialog h2 {font-size:28px;margin:0}dialog header {position:static;display:flex;justify-content:space-between;align-items:center;margin-bottom:18px}dialog header button {background:none;border:1px solid #54798c;color:white;border-radius:8px;padding:8px 12px}#index-list {display:grid;gap:5px;overflow:auto;max-height:65vh}#index-list button {color:white;text-align:left;border:0;border-radius:7px;background:#203c53;padding:12px 16px;font-size:17px}#index-list button:hover {background:#31556c}
[data-edit-id] {white-space:pre-line}.slide.active:not(.cover) .flow-node {animation:node-in .35s ease-out both}.slide.active:not(.cover) .flow-node:nth-of-type(2) {animation-delay:.07s}.slide.active:not(.cover) .flow-node:nth-of-type(3) {animation-delay:.14s}@keyframes node-in {from {opacity:0}to {opacity:1}}
@media (max-width:520px) {.deck-controls button {padding:8px 9px}.deck-controls {gap:1px}.deck-controls #fullscreen {display:none}}
@media (prefers-reduced-motion:reduce) {.flow-node,.cover .flow path {animation:none!important}}
@page {size:1920px 1080px;margin:0}
@media print {.editor-tools,.edit-hotzone,.editor-status,dialog {display:none!important}.slide *, .flow-node {animation:none!important;transition:none!important}.slide-body {overflow:visible}.slide {print-color-adjust:exact;-webkit-print-color-adjust:exact}}
'''

# Scope the approved cover styles without changing the selected design.
cover_css = re.sub(r':root\s*\{[^}]+\}', '', cover_css)
cover_css = re.sub(r'\*\s*\{\s*box-sizing:border-box;\s*\}', '', cover_css)
cover_css = cover_css.replace('.slide {', '.cover {')
for selector in ['header', 'h1', '.left', '.subtitle', '.definition', '.flow', '.step', '.people', 'footer']:
    cover_css = re.sub(r'(?<![\w.-])' + re.escape(selector) + r'(?=[\s:.{])', '.cover ' + selector, cover_css)
cover_css += '\n.cover .flow {margin:0}\n'

sections = []
menu = []
editable_count = 0
for i, s in enumerate(slides, 1):
    title = s['title']
    if s['kind'] == 'cover':
        content = s['body']
        plain = 'Portada'
    else:
        title_html = '<h2>' + escape(title) + '</h2>'
        content = '<div class="section-label"><span>Nodaly</span><span>Proyecto FEPI / Equipo 4</span></div><div class="slide-heading">' + title_html + '</div><div class="slide-body">' + s['body'] + '</div>'
        content += f'<span class="page-mark">{i:02d}</span>'
        plain = title
    def editable(m):
        global editable_count
        editable_count += 1
        return '<' + m.group(1) + (m.group(2) or '') + f' data-edit-id="text-{editable_count}">'
    content = re.sub(r'<(h1|h2|h3|p|td|th)(\s[^>]*)?>', editable, content)
    sections.append(f'<section class="slide {s["kind"]} {"active visible" if i == 1 else ""}" id="slide-{i}" aria-label="{escape(plain)}">{content}</section>')
    menu.append(f'<button type="button" data-go="{i - 1}">{i:02d} — {escape(plain)}</button>')

js = r'''
/* === FIXED STAGE, SLIDE NAVIGATION, AND INDEX === */
class SlidePresentation {
  constructor() {
    this.slides = [...document.querySelectorAll('.slide')];
    this.current = 0;
    this.editing = false;
    this.dialog = document.getElementById('index-dialog');
    this.stage = document.getElementById('deckStage');
    this.show(0);
    const fit = () => {
      const scale = Math.min(innerWidth / 1920, innerHeight / 1080);
      this.stage.style.transform = `translate(${(innerWidth - 1920 * scale) / 2}px, ${(innerHeight - 1080 * scale) / 2}px) scale(${scale})`;
    };
    addEventListener('resize', fit); fit();
    document.getElementById('previous').onclick = () => this.show(this.current - 1);
    document.getElementById('next').onclick = () => this.show(this.current + 1);
    document.getElementById('open-index').onclick = () => this.dialog.showModal();
    document.getElementById('close-index').onclick = () => this.dialog.close();
    document.querySelectorAll('[data-go]').forEach(button => button.onclick = () => { this.show(Number(button.dataset.go)); this.dialog.close(); });
    document.getElementById('fullscreen').onclick = async () => {
      try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
      catch { this.status('El navegador no permitió activar la pantalla completa.'); }
    };
    addEventListener('keydown', event => {
      if (event.target.closest('input,textarea,[contenteditable="true"]') || this.dialog.open || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.toLowerCase() === 'e') { event.preventDefault(); this.toggleEdit(); return; }
      if (this.editing) return;
      if (['ArrowRight', 'ArrowDown', ' ', 'PageDown'].includes(event.key)) { event.preventDefault(); this.show(this.current + 1); }
      if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key)) { event.preventDefault(); this.show(this.current - 1); }
      if (event.key === 'Home') { event.preventDefault(); this.show(0); }
      if (event.key === 'End') { event.preventDefault(); this.show(this.slides.length - 1); }
    });
    let lastWheel = 0;
    addEventListener('wheel', event => {
      if (this.editing || this.dialog.open || event.ctrlKey || Math.abs(event.deltaY) < 30 || Date.now() - lastWheel < 450) return;
      event.preventDefault(); lastWheel = Date.now(); this.show(this.current + Math.sign(event.deltaY));
    }, { passive: false });
    let touchStart = null;
    const viewport = document.querySelector('.deck-viewport');
    viewport.addEventListener('touchstart', event => { if (event.touches.length === 1) touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY }; }, { passive: true });
    viewport.addEventListener('touchend', event => {
      if (!touchStart || this.editing || this.dialog.open || !event.changedTouches.length) return;
      const dx = touchStart.x - event.changedTouches[0].clientX;
      const dy = touchStart.y - event.changedTouches[0].clientY;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) this.show(this.current + Math.sign(dx));
      touchStart = null;
    }, { passive: true });
    this.setupEditor();
  }
  show(index) {
    this.current = Math.max(0, Math.min(index, this.slides.length - 1));
    this.slides.forEach((slide, i) => { const active = i === this.current; slide.classList.toggle('active', active); slide.classList.toggle('visible', active); slide.setAttribute('aria-hidden', String(!active)); });
    document.getElementById('counter').textContent = `${this.current + 1} / ${this.slides.length}`;
    document.getElementById('previous').disabled = this.current === 0;
    document.getElementById('next').disabled = this.current === this.slides.length - 1;
  }
  status(text) { document.getElementById('editor-status').textContent = text; }
  /* === LOCAL TEXT EDITING: saved content is restored as text, never HTML === */
  setupEditor() {
    if (window.parent !== window) {
      document.querySelector('.editor-tools').style.display = 'none';
      document.querySelector('.edit-hotzone').style.display = 'none';
      return;
    }
    this.storageKey = 'nodaly-fepi-c-v6:' + location.pathname;
    this.edits = {};
    try {
      const saved = JSON.parse(localStorage.getItem(this.storageKey) || '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.edits = saved;
      document.querySelectorAll('[data-edit-id]').forEach(el => { if (typeof this.edits[el.dataset.editId] === 'string') el.textContent = this.edits[el.dataset.editId]; });
    } catch { this.status('No se pudo recuperar la edición local. El archivo original sigue disponible.'); }
    document.getElementById('edit-toggle').onclick = () => this.toggleEdit();
    document.getElementById('save-file').onclick = () => this.exportFile();
    document.addEventListener('input', event => {
      const el = event.target.closest('[data-edit-id]');
      if (!this.editing || !el) return;
      this.edits[el.dataset.editId] = el.innerText;
      try { localStorage.setItem(this.storageKey, JSON.stringify(this.edits)); }
      catch { this.status('El navegador no permite guardar localmente. Usa «Guardar HTML» para conservar los cambios.'); }
    });
    document.addEventListener('paste', event => {
      if (!this.editing || !event.target.closest('[contenteditable="true"]')) return;
      event.preventDefault();
      const text = event.clipboardData.getData('text/plain');
      const selection = getSelection();
      if (!selection.rangeCount) return;
      const range = selection.getRangeAt(0); range.deleteContents();
      const node = document.createTextNode(text); range.insertNode(node); range.setStartAfter(node); range.collapse(true); selection.removeAllRanges(); selection.addRange(range);
      event.target.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const hotzone = document.querySelector('.edit-hotzone');
    const toggle = document.getElementById('edit-toggle');
    let hideTimer;
    [hotzone, toggle].forEach(el => {
      el.addEventListener('mouseenter', () => { clearTimeout(hideTimer); toggle.classList.add('show'); });
      el.addEventListener('mouseleave', () => { hideTimer = setTimeout(() => { if (!this.editing) toggle.classList.remove('show'); }, 400); });
    });
    hotzone.onclick = () => this.toggleEdit();
  }
  toggleEdit() {
    if (window.parent !== window) return;
    this.editing = !this.editing;
    document.body.classList.toggle('editing', this.editing);
    document.querySelectorAll('[data-edit-id]').forEach(el => el.setAttribute('contenteditable', String(this.editing)));
    document.getElementById('edit-toggle').textContent = this.editing ? 'Terminar edición' : 'Editar texto (E)';
    document.getElementById('edit-toggle').setAttribute('aria-pressed', String(this.editing));
    if (!this.editing) this.status('');
  }
  exportFile() {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelector('body').classList.remove('editing');
    clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
    clone.querySelectorAll('.slide').forEach((slide, i) => { slide.classList.toggle('active', i === 0); slide.classList.toggle('visible', i === 0); slide.setAttribute('aria-hidden', String(i !== 0)); });
    clone.querySelector('#edit-toggle').textContent = 'Editar texto (E)';
    clone.querySelector('#edit-toggle').setAttribute('aria-pressed', 'false');
    clone.querySelector('#editor-status').textContent = '';
    const url = URL.createObjectURL(new Blob(['<!DOCTYPE html>\n' + clone.outerHTML], { type: 'text/html;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'nodaly-fepi.html'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
new SlidePresentation();
'''

html = '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="Nodaly: presentación académica del proyecto FEPI, organizada en veinticuatro diapositivas para exposición."><title>Nodaly · Proyecto FEPI</title><style>/* === EMBEDDED OUTFIT FONT === */\n' + font_css + '\n' + base_css + '\n' + css + '\n/* === APPROVED COVER === */\n' + cover_css + '</style></head><body><div class="deck-viewport"><main class="deck-stage" id="deckStage">' + '\n'.join(sections) + '</main></div><div class="edit-hotzone" aria-hidden="true"></div><div class="editor-tools"><button type="button" id="edit-toggle" aria-pressed="false" title="Activar edición de texto con E">Editar texto (E)</button><button type="button" id="save-file">Guardar HTML</button></div><div class="editor-status" id="editor-status" role="status"></div><nav class="deck-controls" aria-label="Controles de presentación"><button type="button" id="previous" aria-label="Diapositiva anterior">←</button><output id="counter" aria-live="polite"></output><button type="button" id="next" aria-label="Diapositiva siguiente">→</button><span class="divider"></span><button type="button" id="open-index">Índice</button><button type="button" id="fullscreen" title="Pantalla completa">⛶</button></nav><dialog id="index-dialog" aria-labelledby="index-title"><header><h2 id="index-title">Índice de la presentación</h2><button type="button" id="close-index">Cerrar</button></header><nav id="index-list" aria-label="Ir a una diapositiva">' + ''.join(menu) + '</nav></dialog><script>' + js + '</script></body></html>'
assert '<script src=' not in html and '<link ' not in html
assert base_css in html
assert len(slides) == 24
for output in (OUT, WEB_OUT):
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(html, encoding='utf-8')
    print(f'Built {len(slides)} slides: {output} ({output.stat().st_size:,} bytes)')
