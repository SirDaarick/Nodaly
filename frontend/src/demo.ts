import templates from './demo-templates.json';
import { readInventory, planRestock, type StockSheet } from './inventory';
import type { StoredDocument } from './documents';
import {
  answerFromSources,
  buildExpenseReport,
  createSampleDocuments,
  extractBookingFromConversation,
  extractCustomRecord,
  extractExpense,
  extractCashflowMovement,
  extractFilters,
  extractQuoteFromConversation,
  formatRecordSummaryLine,
  isCutRequest,
  parseFieldsSpec,
  queryExpenseRecords,
  type ExpenseRecord,
  type KnowledgeSource,
  type SourceCitation,
} from './engine';
import type { FlowEdge, FlowNode } from './model';
import {
  buildRoleGuardrailPrompt,
  matchesBlockedTopic,
  resolveAccess,
  type AccessRole,
} from './access';

type ChatTurn = { role: 'user' | 'assistant'; content: string };
type RunRequest = {
  nodes: FlowNode[];
  edges: FlowEdge[];
  message: string;
  run_id: string;
  confirm: boolean;
  history?: ChatTurn[];
  sender_phone?: string;
  sender_pin?: string;
  sender_channel?: string;
  sender_verified?: boolean;
};
type SavedWorkflow = { id: string; name: string; nodes: FlowNode[]; edges: FlowEdge[] };

const WORKFLOWS_KEY = 'nodaly.showcase.workflows.v5';
const DOCUMENTS_KEY = 'nodaly.showcase.documents.v3';
const RECORDS_KEY = 'nodaly.showcase.records.v2';
const today = () => new Date().toISOString().slice(0, 10);
const addDaysIso = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota/storage errors in restricted environments.
  }
}

async function tryOpenRouter(
  message: string,
  instructions: string,
  model: string,
  history: ChatTurn[],
  sources: KnowledgeSource[],
  roleName = '',
  blockedTopics = '',
): Promise<{ reply: string; model: string } | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;

  const flatSources = sources.flatMap((s) =>
    s.sections.map((sec) => ({
      name: s.docName,
      ...(sec.page ? { page: sec.page } : {}),
      ...(sec.sheet ? { sheet: sec.sheet } : {}),
      text: sec.text,
    })),
  );

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        instructions,
        model: model || undefined,
        history,
        sources: flatSources,
        ...(roleName ? { role_name: roleName } : {}),
        ...(blockedTopics ? { blocked_topics: blockedTopics } : {}),
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { reply?: string; model?: string; used_llm?: boolean };
    if (data.used_llm && data.reply) {
      return { reply: data.reply, model: data.model || model || 'openrouter' };
    }
    return null;
  } catch {
    return null;
  }
}

async function tryOpenRouterExtract(
  message: string,
  fields: string[],
  collection: string,
  instructions: string,
  model: string,
): Promise<{ extracted: Record<string, string>; model: string } | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'extract',
        message,
        fields,
        collection,
        instructions,
        model: model || undefined,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { extracted?: Record<string, string>; model?: string; used_llm?: boolean };
    if (data.used_llm && data.extracted) {
      return { extracted: data.extracted, model: data.model || model || 'openrouter' };
    }
    return null;
  } catch {
    return null;
  }
}

function createSampleWorkflows(): SavedWorkflow[] {
  const fepi1: SavedWorkflow = {
    id: 'fepi-1-cotizaciones',
    name: '01. Mesas de Dulces Sandra (Catálogo + Inventario + Doble PDF)',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'WhatsApp / Telegram', config: {} } },
      {
        id: 'knowledge',
        type: 'knowledge',
        position: { x: 300, y: 250 },
        data: {
          label: 'Catálogo + Inventario + Manual',
          config: {
            text: 'Regla de oro: Consulta Inventario_Dulces_Botanas_Sandra.xlsx antes de ofrecer opciones. NO ofrezcas productos con Estado: Agotado (Macarons personalizados y Palomitas gourmet caramelo están AGOTADOS).',
            document_ids: ['sample-sandra-xlsx', 'sample-sandra-inv-xlsx', 'sample-sandra-md'],
          },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Cotizador IA',
          config: {
            mode: 'answer',
            intent_mode: 'quote',
            model: 'openai/gpt-4o-mini',
            instructions: 'Eres el asesor comercial de Mesas de Dulces Sandra. 1) Ofrece únicamente los tipos de mesa, dulces y botanas que aparecen como Disponible en el inventario (advierte si piden algo Agotado). 2) Pide nombre del cliente, tipo de mesa, número de personas, dulces/botanas elegidos, fecha del evento y dirección de entrega. 3) Desglosa subtotal, descuento 10% si >$4,500, envío, Total y Anticipo 50%. 4) Al confirmar, se genera PDF para el cliente y copia para el dueño.',
          },
        },
      },
      {
        id: 'register',
        type: 'register',
        position: { x: 520, y: 80 },
        data: {
          label: 'Guardar Cotización',
          config: { collection: 'cotizaciones', fields: 'cliente, mesa, personas, dulces_botanas, fecha_evento, direccion, total, anticipo' },
        },
      },
      {
        id: 'export',
        type: 'export',
        position: { x: 740, y: 80 },
        data: {
          label: 'Exportar cotización (PDF)',
          config: { format: 'pdf', filename: 'cotizacion-sandra', title: 'Cotización — Mesas de Dulces Sandra', trigger_mode: 'auto' },
        },
      },
      { id: 'reply', type: 'reply', position: { x: 960, y: 80 }, data: { label: 'Enviar cotización', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'knowledge-agent', source: 'knowledge', target: 'agent' },
      { id: 'agent-register', source: 'agent', target: 'register' },
      { id: 'register-export', source: 'register', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const demoEvogym: SavedWorkflow = {
    id: 'demo-evogym-atencion',
    name: '02. EvoGym — Atención, Reglas y Vigencia de Membresías',
    nodes: [
      {
        id: 'message',
        type: 'message',
        position: { x: 80, y: 80 },
        data: {
          label: 'Recibir mensaje',
          config: {
            access_control: {
              enabled: true,
              unknown_policy: 'guest_role',
              guest_role_id: 'cliente',
              denied_message: 'Acceso denegado.',
              roles: [
                { id: 'admin', name: 'Recepción / Admin', allow_knowledge: true, allow_write: true, allow_reports: true, allowed_document_ids: [], allowed_collections: [], blocked_topics: '', require_pin: false, pin: '' },
                { id: 'cliente', name: 'Cliente', allow_knowledge: true, allow_write: false, allow_reports: false, allowed_document_ids: ['sample-evogym-reglas-md', 'sample-evogym-planes-xlsx'], allowed_collections: ['membresias_evogym'], blocked_topics: 'salarios, nomina, corte de caja, claves', require_pin: false, pin: '' },
              ],
              users: [
                { id: 'u-carlos', name: 'Carlos Méndez', phone: '+52 55 1100 2200', role_id: 'cliente' },
                { id: 'u-sofia', name: 'Sofía Ramírez', phone: '+52 55 4433 2211', role_id: 'cliente' },
                { id: 'u-admin', name: 'Gerencia EvoGym', phone: '+52 55 9000 0001', role_id: 'admin' },
              ],
            },
          },
        },
      },
      {
        id: 'knowledge',
        type: 'knowledge',
        position: { x: 300, y: 250 },
        data: {
          label: 'Reglamento + Planes + Socios',
          config: {
            text: 'Usa siempre EstadoVigencia para alertar si una membresía está POR VENCER o VENCIDA e invita a renovar en recepción.',
            document_ids: ['sample-evogym-reglas-md', 'sample-evogym-planes-xlsx'],
            include_collection: 'membresias_evogym',
          },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Asistente EvoGym',
          config: {
            mode: 'answer',
            model: 'openai/gpt-4o-mini',
            instructions: 'Eres el asistente de atención a socios de EvoGym. Responde sobre reglas, horarios, sucursales y planes/costos. Cuando pregunten por el estatus de un socio o membresía, revisa la tabla membresias_evogym y avisa claramente su fecha de vencimiento y si está POR VENCER o VENCIDA.',
          },
        },
      },
      { id: 'reply', type: 'reply', position: { x: 520, y: 80 }, data: { label: 'Responder', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'knowledge-agent', source: 'knowledge', target: 'agent' },
      { id: 'agent-reply', source: 'agent', target: 'reply' },
    ],
  };

  const demoAcero: SavedWorkflow = {
    id: 'demo-acero-caja-inventario',
    name: '03. Aceros del Norte — Caja, Inventario Vivo y Corte Diario PDF',
    nodes: [
      { id: 'message', type: 'message', position: { x: 60, y: 80 }, data: { label: 'Recibir mensaje', config: {} } },
      {
        id: 'knowledge',
        type: 'knowledge',
        position: { x: 260, y: 250 },
        data: {
          label: 'Catálogo + Stock Vivo',
          config: {
            text: 'Inventario vivo y precios de Aceros del Norte. Usa la tabla inventario_acero para dar existencias exactas.',
            document_ids: ['sample-acero-xlsx'],
            include_collection: 'inventario_acero',
          },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 260, y: 80 },
        data: {
          label: 'Asistente Acero IA',
          config: {
            mode: 'answer',
            intent_mode: 'cashflow',
            model: 'openai/gpt-4o-mini',
            instructions: 'Eres el asistente administrativo y de almacén de Aceros del Norte. Si el usuario pregunta por precios o existencias, responde con exactitud usando Catalogo_Precios_Acero.xlsx e inventario_acero. Si registra una compra, gasto, venta o cobro, confirma los datos; al pedir el corte diario se generará el PDF con ingresos, egresos, balance e inventario.',
          },
        },
      },
      {
        id: 'register',
        type: 'register',
        position: { x: 470, y: 80 },
        data: {
          label: 'Registrar Movimiento',
          config: { collection: 'caja_acero', fields: 'tipo, concepto, material, cantidad, monto, categoria' },
        },
      },
      {
        id: 'stock_sync',
        type: 'stock_sync',
        position: { x: 680, y: 80 },
        data: {
          label: 'Actualizar inventario',
          config: { inventory_collection: 'inventario_acero' },
        },
      },
      {
        id: 'query',
        type: 'query',
        position: { x: 890, y: 80 },
        data: { label: 'Movimientos del día', config: { collection: 'caja_acero', period: 'today', category: '' } },
      },
      {
        id: 'report',
        type: 'report',
        position: { x: 1100, y: 80 },
        data: { label: 'Balance Diario', config: { amount_field: 'monto', group_by: 'tipo', title: 'Corte Diario — Aceros del Norte' } },
      },
      {
        id: 'export',
        type: 'export',
        position: { x: 1310, y: 80 },
        data: { label: 'Corte Diario PDF', config: { format: 'pdf', filename: 'corte-diario-acero', title: 'Corte Diario — Aceros del Norte', trigger_mode: 'on_cut' } },
      },
      { id: 'reply', type: 'reply', position: { x: 1520, y: 80 }, data: { label: 'Responder', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'knowledge-agent', source: 'knowledge', target: 'agent' },
      { id: 'agent-register', source: 'agent', target: 'register' },
      { id: 'register-stock_sync', source: 'register', target: 'stock_sync' },
      { id: 'stock_sync-query', source: 'stock_sync', target: 'query' },
      { id: 'query-report', source: 'query', target: 'report' },
      { id: 'report-export', source: 'report', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const demoClinica: SavedWorkflow = {
    id: 'demo-clinica-citas',
    name: '04. Clínica Dental Sonrisa — Catálogo y Agenda de Citas (Doble PDF)',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'Recibir mensaje', config: {} } },
      {
        id: 'knowledge',
        type: 'knowledge',
        position: { x: 300, y: 250 },
        data: {
          label: 'Servicios + Horarios',
          config: {
            text: 'Consulta Servicios_Precios_Clinica.xlsx y Horarios_Doctores_Clinica.md antes de agendar.',
            document_ids: ['sample-clinica-xlsx', 'sample-clinica-md'],
          },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Recepción Dental IA',
          config: {
            mode: 'answer',
            intent_mode: 'booking',
            model: 'openai/gpt-4o-mini',
            instructions: 'Eres la recepcionista virtual de Clínica Dental Sonrisa. Informa precios, duración, doctores y horarios. Para agendar cita solicita nombre del paciente, tratamiento, fecha y hora preferida. Al confirmar se guarda en citas_clinica y genera comprobante PDF.',
          },
        },
      },
      {
        id: 'register',
        type: 'register',
        position: { x: 520, y: 80 },
        data: { label: 'Guardar Cita', config: { collection: 'citas_clinica', fields: 'paciente, tratamiento, fecha_cita, hora, costo' } },
      },
      {
        id: 'export',
        type: 'export',
        position: { x: 740, y: 80 },
        data: { label: 'Comprobante PDF', config: { format: 'pdf', filename: 'cita-clinica-sonrisa', title: 'Comprobante de Cita — Clínica Dental Sonrisa', trigger_mode: 'auto' } },
      },
      { id: 'reply', type: 'reply', position: { x: 960, y: 80 }, data: { label: 'Confirmar cita', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'knowledge-agent', source: 'knowledge', target: 'agent' },
      { id: 'agent-register', source: 'agent', target: 'register' },
      { id: 'register-export', source: 'register', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const demoCafe: SavedWorkflow = {
    id: 'demo-cafeteria-reposicion-2fa',
    name: '05. Cafetería Aroma — Reposición de Insumos con Control 2FA (PIN)',
    nodes: [
      {
        id: 'message',
        type: 'message',
        position: { x: 80, y: 80 },
        data: {
          label: 'Recibir mensaje',
          config: {
            access_control: {
              enabled: true,
              unknown_policy: 'deny',
              guest_role_id: 'barista',
              denied_message: 'Solo personal autorizado de Cafetería Aroma puede consultar reposiciones.',
              roles: [
                { id: 'gerente', name: 'Gerente', allow_knowledge: true, allow_write: true, allow_reports: true, allowed_document_ids: [], allowed_collections: [], blocked_topics: '', require_pin: true, pin: '1234' },
              ],
              users: [
                { id: 'u-gerente', name: 'Gerente Aroma', phone: '+52 55 7777 8888', role_id: 'gerente' },
              ],
            },
          },
        },
      },
      {
        id: 'inventory',
        type: 'inventory',
        position: { x: 300, y: 80 },
        data: {
          label: 'Leer inventario',
          config: { stock_table: 'Café en grano (kg);3;8\nLeche deslactosada (L);14;12\nVaso térmico 12oz;40;100\nJarabe vainilla;2;5' },
        },
      },
      { id: 'restock', type: 'restock', position: { x: 520, y: 80 }, data: { label: 'Calcular reposición', config: {} } },
      { id: 'export', type: 'export', position: { x: 740, y: 80 }, data: { label: 'Lista Excel', config: { format: 'xlsx', filename: 'lista-compra-cafeteria', title: 'Lista de Reposición — Cafetería Aroma' } } },
      { id: 'reply', type: 'reply', position: { x: 960, y: 80 }, data: { label: 'Responder', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-inventory', source: 'message', target: 'inventory' },
      { id: 'inventory-restock', source: 'inventory', target: 'restock' },
      { id: 'restock-export', source: 'restock', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const fepi2: SavedWorkflow = {
    id: 'fepi-2-gastos-obra',
    name: '2. Control de Obra y Gastos (Julio)',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'WhatsApp / Telegram Obra', config: {} } },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Extractor de Gastos',
          config: {
            mode: 'extract',
            model: 'openai/gpt-4o-mini',
            instructions: 'Extrae fecha, concepto detallado, categoría (food, transport, supplies, utilities u other) e importe exacto de gastos de obra, materiales, fletes o viáticos.',
          },
        },
      },
      { id: 'register', type: 'register', position: { x: 520, y: 80 }, data: { label: 'Bitácora de Obra', config: { collection: 'expenses' } } },
      { id: 'query', type: 'query', position: { x: 740, y: 80 }, data: { label: 'Consultar acumulados', config: { collection: 'expenses', period: 'all', category: '' } } },
      { id: 'report', type: 'report', position: { x: 960, y: 80 }, data: { label: 'Corte de Obra', config: { amount_field: 'amount', group_by: 'category', title: 'Corte de Obra y Gastos (Julio)' } } },
      {
        id: 'export',
        type: 'export',
        position: { x: 1180, y: 80 },
        data: {
          label: 'Exportar corte (Excel)',
          config: { format: 'xlsx', filename: 'corte-obra-julio', title: 'Corte de Obra y Gastos', trigger_mode: 'on_cut' },
        },
      },
      { id: 'reply', type: 'reply', position: { x: 1400, y: 80 }, data: { label: 'Confirmar / Reportar', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'agent-register', source: 'agent', target: 'register' },
      { id: 'register-query', source: 'register', target: 'query' },
      { id: 'query-report', source: 'query', target: 'report' },
      { id: 'report-export', source: 'report', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const fepi3: SavedWorkflow = {
    id: 'fepi-3-reportes-evogym',
    name: '3. Cortes y Reportes EvoGym (Gimnasio)',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'Consulta Admin EvoGym', config: {} } },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Intérprete de Filtros',
          config: {
            mode: 'query',
            instructions: 'Interpreta el período (hoy, semana, mes, todo) y la categoría solicitada para generar el corte administrativo y exportarlo a Excel.',
          },
        },
      },
      { id: 'query', type: 'query', position: { x: 520, y: 80 }, data: { label: 'Consultar tabla', config: { collection: 'expenses', period: 'all', category: '' } } },
      { id: 'report', type: 'report', position: { x: 740, y: 80 }, data: { label: 'Corte administrativo', config: { amount_field: 'amount', group_by: 'category', title: 'Corte administrativo EvoGym' } } },
      {
        id: 'export',
        type: 'export',
        position: { x: 960, y: 80 },
        data: {
          label: 'Exportar corte (Excel)',
          config: { format: 'xlsx', filename: 'corte-evogym', title: 'Corte administrativo EvoGym' },
        },
      },
      { id: 'reply', type: 'reply', position: { x: 1180, y: 80 }, data: { label: 'Reporte EvoGym', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'agent-query', source: 'agent', target: 'query' },
      { id: 'query-report', source: 'query', target: 'report' },
      { id: 'report-export', source: 'report', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const fepi4: SavedWorkflow = {
    id: 'fepi-4-soporte-cursos',
    name: '4. Soporte y Consulta de Registros (Fernando)',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'Ticket WhatsApp / Telegram', config: {} } },
      { id: 'query', type: 'query', position: { x: 300, y: 80 }, data: { label: 'Leer tabla guardada', config: { collection: 'expenses', period: 'all', category: '' } } },
      {
        id: 'knowledge',
        type: 'knowledge',
        position: { x: 520, y: 250 },
        data: {
          label: 'Guía PDF + Playbook SLA MD',
          config: {
            text: 'Protocolo obligatorio: Todo ticket debe clasificarse por severidad (S1, S2 o S3) antes de dar los pasos de solución.',
            document_ids: ['sample-soporte-pdf', 'sample-soporte-md'],
          },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 520, y: 80 },
        data: {
          label: 'Asistente IA (Guía + SLA + Tabla)',
          config: {
            mode: 'answer',
            model: 'openai/gpt-4o-mini',
            instructions: 'Eres el coordinador de soporte técnico y control administrativo. Tienes acceso simultáneo a: 1) Guía de Soporte (PDF), 2) Playbook de Severidad y SLA (Markdown) y 3) La tabla de registros guardados en vivo. Clasifica cada caso (S1 Crítico <1h, S2 Operativo <4h, S3 Consulta Inmediata), da pasos accionables y si preguntan por registros o gastos guardados, responde con los datos exactos de la tabla.',
          },
        },
      },
      { id: 'reply', type: 'reply', position: { x: 740, y: 80 }, data: { label: 'Respuesta Soporte', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-query', source: 'message', target: 'query' },
      { id: 'query-agent', source: 'query', target: 'agent' },
      { id: 'knowledge-agent', source: 'knowledge', target: 'agent' },
      { id: 'agent-reply', source: 'agent', target: 'reply' },
    ],
  };

  const fepi5: SavedWorkflow = {
    id: 'fepi-5-registro-clientes',
    name: '5. Registro CRM de Clientes y Pedidos (Tabla Dinámica)',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'Recibir mensaje', config: {} } },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Extractor CRM IA',
          config: {
            mode: 'extract',
            model: 'openai/gpt-4o-mini',
            instructions: 'Extrae con precisión los datos de un cliente o pedido en lenguaje natural para guardarlos en la tabla CRM "clientes": nombre completo del cliente, teléfono, servicio o plan contratado, monto numérico y estado (Pagado, Anticipo 50% o Pendiente).',
          },
        },
      },
      {
        id: 'register',
        type: 'register',
        position: { x: 520, y: 80 },
        data: {
          label: 'Tabla Clientes (CRM)',
          config: { collection: 'clientes', fields: 'cliente, telefono, servicio, monto, estado' },
        },
      },
      {
        id: 'export',
        type: 'export',
        position: { x: 740, y: 80 },
        data: {
          label: 'Exportar Ficha (Excel)',
          config: { format: 'xlsx', filename: 'registro-cliente-crm', title: 'Ficha de Cliente CRM' },
        },
      },
      {
        id: 'reply',
        type: 'reply',
        position: { x: 960, y: 80 },
        data: {
          label: 'Confirmar Registro CRM',
          config: { template: '📋 Cliente registrado en tabla CRM:\n• Cliente: {cliente}\n• Teléfono: {telefono}\n• Servicio: {servicio}\n• Monto: ${monto} MXN\n• Estado: {estado} ({date})' },
        },
      },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'agent-register', source: 'agent', target: 'register' },
      { id: 'register-export', source: 'register', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  const fepi6: SavedWorkflow = {
    id: 'fepi-6-asistente-crm',
    name: '6. Asistente IA con Tabla de Clientes + Manual MD',
    nodes: [
      { id: 'message', type: 'message', position: { x: 80, y: 80 }, data: { label: 'Recibir mensaje', config: {} } },
      {
        id: 'knowledge',
        type: 'knowledge',
        position: { x: 300, y: 250 },
        data: {
          label: 'Registros + Manual CRM (.md)',
          config: {
            text: 'Usa la tabla de registros guardados como fuente viva de clientes/gastos y crúzala con el Manual CRM en Markdown.',
            document_ids: ['sample-crm-md'],
            include_collection: 'all',
          },
        },
      },
      {
        id: 'agent',
        type: 'agent',
        position: { x: 300, y: 80 },
        data: {
          label: 'Analista CRM IA',
          config: {
            mode: 'answer',
            model: 'openai/gpt-4o-mini',
            instructions: 'Eres el asistente ejecutivo del CRM de Nodaly. Tienes conectada en vivo la base de datos de registros guardados (clientes, pedidos, gastos) junto con el Manual de Servicios y Reglas de Seguimiento (.md). Responde con cifras exactas, lista los clientes o registros encontrados, aplica las reglas de seguimiento según su estado (Pagado / Anticipo 50% / Pendiente) y cita tus fuentes.',
          },
        },
      },
      {
        id: 'export',
        type: 'export',
        position: { x: 520, y: 80 },
        data: {
          label: 'Exportar Informe (PDF)',
          config: { format: 'pdf', filename: 'informe-crm-nodaly', title: 'Informe Ejecutivo CRM — Nodaly' },
        },
      },
      { id: 'reply', type: 'reply', position: { x: 740, y: 80 }, data: { label: 'Responder', config: { template: '' } } },
    ],
    edges: [
      { id: 'message-agent', source: 'message', target: 'agent' },
      { id: 'knowledge-agent', source: 'knowledge', target: 'agent' },
      { id: 'agent-export', source: 'agent', target: 'export' },
      { id: 'export-reply', source: 'export', target: 'reply' },
    ],
  };

  return [fepi1, demoEvogym, demoAcero, demoClinica, demoCafe, fepi2, fepi3, fepi4, fepi5, fepi6];
}

export function createDemo() {
  const defaultRecords: ExpenseRecord[] = [
    { id: 'lunch', date: today(), concept: 'Almuerzo ficticio', category: 'food', amount: '12.50', collection: 'expenses' },
    { id: 'notebooks', date: today(), concept: 'Cuadernos ficticios', category: 'supplies', amount: '23.75', collection: 'expenses' },
    { id: 'memb-carlos', date: today(), concept: 'Carlos Méndez', category: 'membresias_evogym', amount: '899.00', collection: 'membresias_evogym', data: { socio: 'Carlos Méndez', telefono: '5511002200', plan: 'Plan Black', sucursal: 'Centro', fecha_vencimiento: addDaysIso(3) } },
    { id: 'memb-sofia', date: today(), concept: 'Sofía Ramírez', category: 'membresias_evogym', amount: '599.00', collection: 'membresias_evogym', data: { socio: 'Sofía Ramírez', telefono: '5544332211', plan: 'Plan Básico', sucursal: 'Norte', fecha_vencimiento: addDaysIso(1) } },
    { id: 'memb-luis', date: today(), concept: 'Luis Torres', category: 'membresias_evogym', amount: '599.00', collection: 'membresias_evogym', data: { socio: 'Luis Torres', telefono: '5599887766', plan: 'Plan Básico', sucursal: 'Centro', fecha_vencimiento: addDaysIso(-4) } },
    { id: 'memb-ana', date: today(), concept: 'Ana López', category: 'membresias_evogym', amount: '1450.00', collection: 'membresias_evogym', data: { socio: 'Ana López', telefono: '5522334455', plan: 'Plan Dúo Anual', sucursal: 'Norte', fecha_vencimiento: addDaysIso(22) } },
    { id: 'acero-inv-var38', date: today(), concept: 'Varilla corrugada 3/8', category: 'inventario_acero', amount: '195.00', collection: 'inventario_acero', data: { sku: 'AC-VAR38', producto: 'Varilla corrugada 3/8', existencias: 120, minimo: 40, unidad: 'piezas', estado: 'Disponible' } },
    { id: 'acero-inv-ptr2', date: today(), concept: 'Perfil PTR 2x2', category: 'inventario_acero', amount: '480.00', collection: 'inventario_acero', data: { sku: 'AC-PTR2', producto: 'Perfil PTR 2x2', existencias: 45, minimo: 20, unidad: 'piezas', estado: 'Disponible' } },
    { id: 'acero-inv-pla14', date: today(), concept: 'Placa de acero A36 1/4', category: 'inventario_acero', amount: '3250.00', collection: 'inventario_acero', data: { sku: 'AC-PLA14', producto: 'Placa de acero A36 1/4', existencias: 18, minimo: 10, unidad: 'piezas', estado: 'Disponible' } },
    { id: 'acero-inv-ang15', date: today(), concept: 'Ángulo estructural 1.5', category: 'inventario_acero', amount: '265.00', collection: 'inventario_acero', data: { sku: 'AC-ANG15', producto: 'Ángulo estructural 1.5', existencias: 60, minimo: 20, unidad: 'piezas', estado: 'Disponible' } },
    { id: 'acero-inv-ele60', date: today(), concept: 'Electrodo 6013 1/8', category: 'inventario_acero', amount: '340.00', collection: 'inventario_acero', data: { sku: 'AC-ELE60', producto: 'Electrodo 6013 1/8', existencias: 12, minimo: 15, unidad: 'cajas', estado: 'Bajo stock' } },
    { id: 'acero-inv-lam22', date: today(), concept: 'Lámina galvanizada Cal. 22', category: 'inventario_acero', amount: '690.00', collection: 'inventario_acero', data: { sku: 'AC-LAM22', producto: 'Lámina galvanizada Cal. 22', existencias: 30, minimo: 10, unidad: 'piezas', estado: 'Disponible' } },
    { id: 'acero-mov-1', date: today(), concept: 'Venta 10 Perfil PTR 2x2 a Taller Ruiz', category: 'Ingreso', amount: '4800.00', collection: 'caja_acero', data: { tipo: 'Ingreso', concepto: 'Venta 10 Perfil PTR 2x2 a Taller Ruiz', material: 'Perfil PTR 2x2', cantidad: '10', monto: '4800.00', categoria: 'Ventas', date: today() } },
    { id: 'acero-mov-2', date: today(), concept: 'Pago de flete entrega zona industrial', category: 'Egreso', amount: '950.00', collection: 'caja_acero', data: { tipo: 'Egreso', concepto: 'Pago de flete entrega zona industrial', material: 'General', cantidad: '0', monto: '950.00', categoria: 'Gastos operativos', date: today() } },
  ];
  const savedRecords = readStorage<ExpenseRecord[]>(RECORDS_KEY, []);
  const records: ExpenseRecord[] = savedRecords.length ? savedRecords : defaultRecords;
  const persistRecords = () => writeStorage(RECORDS_KEY, records);

  const samples = createSampleDocuments();
  const savedDocs = readStorage<StoredDocument[]>(DOCUMENTS_KEY, []);
  const documents: StoredDocument[] = [
    ...samples,
    ...savedDocs.filter((d) => !samples.some((s) => s.id === d.id)),
  ];

  const defaultWorkflows = createSampleWorkflows();
  const savedWorkflows = readStorage<SavedWorkflow[]>(WORKFLOWS_KEY, []);
  const workflows = new Map<string, SavedWorkflow>([
    ...defaultWorkflows.map((w) => [w.id, w] as [string, SavedWorkflow]),
    ...savedWorkflows.map((w) => [w.id, w] as [string, SavedWorkflow]),
  ]);
  const pendingConfirmations = new Map<string, { fingerprint: string; preview: Record<string, unknown>; collection: string; committed: boolean }>();

  const persistDocs = () => {
    const customDocs = documents.filter((d) => !samples.some((s) => s.id === d.id));
    writeStorage(DOCUMENTS_KEY, customDocs);
  };
  const persistWorkflows = () => writeStorage(WORKFLOWS_KEY, [...workflows.values()]);

  return async (path: string, options?: RequestInit) => {
    const method = (options?.method ?? 'GET').toUpperCase();

    if (method === 'GET' && path === '/health') return { mode: 'showcase' };
    if (method === 'GET' && path === '/templates') return structuredClone(templates);
    if (method === 'GET' && path === '/workflows') return [...workflows.values()];
    if (method === 'PUT' && path.startsWith('/workflows/')) {
      const id = path.slice('/workflows/'.length);
      const body = JSON.parse(String(options?.body)) as { name: string; nodes: FlowNode[]; edges: FlowEdge[] };
      const saved: SavedWorkflow = { id, name: body.name, nodes: body.nodes, edges: body.edges };
      workflows.set(id, saved);
      persistWorkflows();
      return saved;
    }

    if (method === 'GET' && path === '/documents') {
      return documents.map(({ id, name, kind, text_length }) => ({ id, name, kind, text_length }));
    }
    if (method === 'GET' && path.startsWith('/documents/')) {
      const id = path.slice('/documents/'.length);
      const doc = documents.find((d) => d.id === id);
      if (!doc) throw new Error('Documento no encontrado.');
      return doc;
    }
    if (method === 'POST' && path === '/documents') {
      const doc = JSON.parse(String(options?.body ?? '{}')) as StoredDocument;
      if (!doc || !doc.name || !Array.isArray(doc.sections) || !doc.sections.length) {
        throw new Error('El documento no contiene datos válidos.');
      }
      const entry: StoredDocument = { ...doc, id: doc.id || crypto.randomUUID() };
      documents.push(entry);
      persistDocs();
      return { id: entry.id, name: entry.name, kind: entry.kind, text_length: entry.text_length };
    }
    if (method === 'DELETE' && path.startsWith('/documents/')) {
      const id = path.slice('/documents/'.length);
      const idx = documents.findIndex((d) => d.id === id);
      if (idx === -1) throw new Error('Documento no encontrado.');
      documents.splice(idx, 1);
      persistDocs();
      return { deleted: true };
    }

    if (method === 'GET' && (path === '/records' || path.startsWith('/records?'))) {
      const colMatch = path.match(/[?&]collection=([^&]+)/);
      const col = colMatch ? decodeURIComponent(colMatch[1]) : 'expenses';
      if (col === 'all') return [...records];
      return records.filter((r) => (r.collection || 'expenses').toLowerCase() === col.toLowerCase());
    }
    if (method === 'GET' && path === '/telegram/status') {
      const bots = Array.from(workflows.values())
        .map((w) => {
          const msg = w.nodes.find((n) => n.type === 'message');
          const cfg = msg?.data.config ?? {};
          const token = String(cfg.telegram_token ?? '').trim();
          const active = Boolean(cfg.telegram_active && token);
          if (!token && !active) return null;
          return {
            workflow_id: w.id,
            workflow_name: w.name,
            bot_username: String(cfg.telegram_bot_username ?? ''),
            active: active ? 1 : 0,
            auto_confirm: cfg.telegram_auto_confirm !== false ? 1 : 0,
            mode: 'polling',
            last_error: '',
          };
        })
        .filter(Boolean);
      return { bots, recent_events: [] };
    }
    if (method === 'POST' && path === '/telegram/activate') {
      const body = JSON.parse(String(options?.body ?? '{}')) as {
        workflow_id: string;
        name: string;
        nodes: FlowNode[];
        edges: FlowEdge[];
        token: string;
        auto_confirm?: boolean;
      };
      const cleanToken = String(body.token ?? '').trim();
      const updatedNodes = body.nodes.map((n) =>
        n.type === 'message'
          ? {
              ...n,
              data: {
                ...n.data,
                config: {
                  ...n.data.config,
                  channel: 'telegram',
                  telegram_token: cleanToken,
                  telegram_active: true,
                  telegram_auto_confirm: body.auto_confirm !== false,
                },
              },
            }
          : n,
      );
      for (const wf of workflows.values()) {
        if (wf.id === body.workflow_id) continue;
        const msg = wf.nodes.find((n) => n.type === 'message');
        if (msg && String(msg.data.config?.telegram_token ?? '').trim() === cleanToken) {
          msg.data.config = { ...msg.data.config, telegram_active: false };
        }
      }
      const entry: SavedWorkflow = { id: body.workflow_id, name: body.name, nodes: updatedNodes, edges: body.edges };
      workflows.set(body.workflow_id, entry);
      persistWorkflows();
      return { ok: true, workflow_id: body.workflow_id, active: true, nodes: updatedNodes };
    }
    if (method === 'POST' && path === '/telegram/deactivate') {
      const body = JSON.parse(String(options?.body ?? '{}')) as { workflow_id: string };
      const wf = workflows.get(body.workflow_id);
      if (wf) {
        const msg = wf.nodes.find((n) => n.type === 'message');
        if (msg) msg.data.config = { ...msg.data.config, telegram_active: false };
        persistWorkflows();
      }
      return { ok: true, workflow_id: body.workflow_id, active: false };
    }

    if (path !== '/run') throw new Error('Esta acción no está disponible en este modo.');

    const {
      nodes,
      edges,
      message,
      run_id,
      confirm,
      history = [],
      sender_phone = '',
      sender_pin = '',
    } = JSON.parse(String(options?.body)) as RunRequest;
    const steps: { node_id: string; status: string; output: unknown }[] = [];
    const result: Record<string, unknown> = { run_id, mode: 'showcase', steps, status: 'completed', reply: '' };
    const failRun = (msg: string) => ({ ...result, status: 'error', error: msg });
    const addStep = (node: FlowNode, output: unknown, status = 'completed') => steps.push({ node_id: node.id, status, output });

    const byId = new Map(nodes.map((n) => [n.id, n]));
    const actions = nodes.filter((node) => node.type !== 'knowledge');
    const starts = actions.filter((node) => node.type === 'message');
    if (starts.length !== 1) return failRun('El grafo necesita exactamente un nodo Recibir mensaje.');

    const out = new Map<string, string[]>();
    const incoming = new Map<string, string[]>();
    const contexts = new Map<string, string[]>();
    for (const n of actions) {
      out.set(n.id, []);
      incoming.set(n.id, []);
      contexts.set(n.id, []);
    }

    const seenEdges = new Set<string>();
    for (const edge of edges) {
      const src = byId.get(edge.source);
      const tgt = byId.get(edge.target);
      if (!src || !tgt) return failRun('Una conexión hace referencia a un nodo inexistente.');
      const key = `${edge.source}->${edge.target}`;
      if (seenEdges.has(key) || edge.source === edge.target) return failRun('Conexión duplicada o cíclica.');
      seenEdges.add(key);

      if (src.type === 'knowledge') {
        if (tgt.type !== 'agent') return failRun('La base de conocimiento solo puede conectarse a un agente de IA.');
        contexts.get(tgt.id)?.push(src.id);
      } else {
        if (tgt.type === 'knowledge' || tgt.type === 'message' || src.type === 'reply') {
          return failRun('Conexión incompatible entre nodos.');
        }
        out.get(src.id)?.push(tgt.id);
        incoming.get(tgt.id)?.push(src.id);
      }
    }

    if ([...out.values()].some((v) => v.length > 1) || [...incoming.values()].some((v) => v.length > 1)) {
      return failRun('La ejecución debe seguir una sola ruta conectada.');
    }

    const knowledgeNodes = nodes.filter((n) => n.type === 'knowledge');
    const connectedKnowledgeIds = new Set([...contexts.values()].flat());
    if (knowledgeNodes.some((n) => !connectedKnowledgeIds.has(n.id))) {
      return failRun('Tienes un nodo de Base de conocimiento desconectado.');
    }

    const order: FlowNode[] = [];
    let currentId: string | undefined = starts[0].id;
    while (currentId) {
      const current = byId.get(currentId);
      if (!current || order.includes(current)) return failRun('El grafo contiene un ciclo.');
      order.push(current);
      const nextIds: string[] = out.get(currentId) ?? [];
      currentId = nextIds[0];
    }

    if (order.length !== actions.length || order[order.length - 1]?.type !== 'reply') {
      return failRun('Conecta todas las acciones desde Recibir mensaje hasta Responder.');
    }

    const fingerprint = JSON.stringify({ nodes, edges, message });
    let previous: unknown = message;
    let stockSheet: StockSheet | undefined;
    let lastRows: ExpenseRecord[] | null = null;
    let pendingToCommit: { preview: Record<string, unknown>; collection: string } | null = null;

    const toExportRow = (r: ExpenseRecord): Record<string, string | number> => {
      if (r.data && Object.keys(r.data).length > 0) {
        const outRow: Record<string, string | number> = { Tabla: r.collection || 'registro', Fecha: r.date };
        for (const [k, v] of Object.entries(r.data)) {
          if (k !== 'date' && k !== 'fecha') outRow[k] = String(v ?? '');
        }
        return outRow;
      }
      return { Fecha: r.date, Concepto: r.concept, Categoría: r.category, Importe: r.amount };
    };

    const hasRegister = order.some((n) => n.type === 'register');
    const regNode = order.find((n) => n.type === 'register');
    const regCol = String(regNode?.data.config?.collection ?? 'expenses').trim() || 'expenses';
    const cutMode = hasRegister && !confirm && isCutRequest(message);
    let skipRegisterFlow = false;
    let agentReplyText = '';
    let didCommitSingle = false;
    let activeRole: AccessRole | null = null;
    let pendingStockSync: { collection: string; nodeId: string } | null = null;

    try {
      for (let i = 0; i < order.length; i++) {
        const node = order[i];
        const cfg = node.data.config ?? {};
        let output: unknown = previous;

        if (node.type === 'message') {
          const access = resolveAccess(cfg.access_control, sender_phone, sender_pin);
          if (access.enabled) {
            result.access = {
              enabled: true,
              allowed: access.allowed,
              role_id: access.role?.id ?? '',
              role_name: access.role?.name ?? '',
              user_name: access.user?.name ?? '',
              phone: sender_phone,
              reason: access.reason,
            };
            if (access.awaiting_verification) {
              result.status = 'awaiting_verification';
              result.reply = access.denied_message;
              addStep(node, access.denied_message, 'awaiting_verification');
              return result;
            }
            if (!access.allowed) {
              result.status = 'access_denied';
              result.reply = access.denied_message;
              addStep(node, access.denied_message, 'access_denied');
              return result;
            }
            activeRole = access.role;
          }
          output = message;
        } else if (node.type === 'inventory') {
          if (activeRole && !activeRole.allow_reports) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para consultar inventario.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          if (order[i - 1]?.type !== 'message') throw new Error('Conecta Recibir mensaje antes de Leer inventario.');
          const table = cfg.stock_table ?? '';
          stockSheet = readInventory(typeof table === 'string' && !table.trim() ? message : table);
          output = stockSheet;
        } else if (node.type === 'restock') {
          if (activeRole && !activeRole.allow_reports) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para calcular reposición.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          if (order[i - 1]?.type !== 'inventory' || !stockSheet) throw new Error('Conecta Leer inventario antes de Calcular reposición.');
          stockSheet = planRestock(stockSheet);
          output = stockSheet;
        } else if (node.type === 'agent') {
          const mode = String(cfg.mode ?? 'answer');
          if (activeRole && mode === 'answer' && !activeRole.allow_knowledge) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para consultar la base de conocimiento.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          if (activeRole && mode === 'answer' && matchesBlockedTopic(message, activeRole.blocked_topics)) {
            const deny = `Tu rol (${activeRole.name}) no tiene autorización para consultar información sobre ese tema.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          const contextIds = contexts.get(node.id) ?? [];
          const sources: KnowledgeSource[] = [];
          const allowedDocSet = activeRole && activeRole.allowed_document_ids.length > 0
            ? new Set(activeRole.allowed_document_ids)
            : null;
          const allowedColSet = activeRole && activeRole.allowed_collections.length > 0
            ? new Set(activeRole.allowed_collections.map((c) => c.toLowerCase()))
            : null;

          if (!activeRole || activeRole.allow_knowledge) {
            for (const cid of contextIds) {
              const kn = byId.get(cid);
              if (!kn) continue;
              const kcfg = kn.data.config ?? {};
              const pasted = String(kcfg.text ?? '').trim();
              const docIds = Array.isArray(kcfg.document_ids) ? (kcfg.document_ids as string[]) : [];
              const incCol = String(kcfg.include_collection ?? '').trim();
              let countForNode = 0;

              if (pasted) {
                sources.push({
                  docName: 'Texto pegado',
                  kind: 'text',
                  sections: [{ label: 'Texto pegado', text: pasted }],
                });
                countForNode += 1;
              }
              for (const did of docIds) {
                if (allowedDocSet && !allowedDocSet.has(did)) continue;
                const doc = documents.find((d) => d.id === did);
                if (doc) {
                  sources.push({ docName: doc.name, kind: doc.kind, sections: doc.sections });
                  countForNode += doc.sections.length;
                }
              }
              if (incCol && (!activeRole || ((allowedColSet && allowedColSet.has(incCol.toLowerCase())) || (!allowedColSet && activeRole.allow_reports)))) {
                const matchedRecs = incCol === 'all'
                  ? records
                  : records.filter((r) => (r.collection || 'expenses').toLowerCase() === incCol.toLowerCase());
                const rowsText = matchedRecs.map(formatRecordSummaryLine).join('\n');
                sources.push({
                  docName: 'Registros guardados',
                  kind: 'excel',
                  sections: [{
                    label: `Tabla (${incCol})`,
                    sheet: 'Registros',
                    text: rowsText || 'No hay registros guardados en esta tabla.',
                  }],
                });
                countForNode += 1;
              }
              addStep(kn, { sources: countForNode });
            }
          }

          if (cutMode) {
            if (activeRole && !activeRole.allow_reports) {
              const deny = `Tu rol (${activeRole.name}) no tiene permiso para consultar cortes o reportes.`;
              result.status = 'access_denied';
              result.reply = deny;
              addStep(node, deny, 'access_denied');
              return result;
            }
            output = extractFilters(message);
          } else if (mode === 'answer') {
            if (Array.isArray(previous)) {
              const recs = previous as ExpenseRecord[];
              const rowsText = recs.map(formatRecordSummaryLine).join('\n');
              const tableRows = recs.map((r) =>
                Object.fromEntries(Object.entries(toExportRow(r)).map(([k, v]) => [k, String(v)])),
              );
              sources.push({
                docName: 'Registros guardados',
                kind: 'excel',
                sections: [{
                  label: 'Tabla de registros',
                  sheet: 'Registros',
                  rows: tableRows,
                  text: rowsText || 'No hay registros guardados en este período.',
                }],
              });
            }
            const baseInstructions = String(cfg.instructions ?? '');
            const instructions = activeRole
              ? [baseInstructions, buildRoleGuardrailPrompt(activeRole)].filter(Boolean).join('\n\n')
              : baseInstructions;
            const model = String(cfg.model ?? '');
            const llm = await tryOpenRouter(
              message,
              instructions,
              model,
              history,
              sources,
              activeRole?.name ?? '',
              activeRole?.blocked_topics ?? '',
            );
            if (llm) {
              output = llm.reply;
              result.used_llm = true;
              result.llm_model = llm.model;
              const citations: SourceCitation[] = sources.map((s) => ({ name: s.docName }));
              result.sources = citations;
            } else {
              const { reply, citations } = answerFromSources(message, sources, instructions);
              output = reply;
              result.used_llm = false;
              result.sources = citations;
            }
            agentReplyText = String(output);
            const nextNode = order[i + 1];
            if (nextNode?.type === 'register') {
              const regCfg = nextNode.data.config ?? {};
              const regTarget = String(regCfg.collection ?? 'expenses').trim() || 'expenses';
              const intentMode = String(cfg.intent_mode ?? '').trim() ||
                (regTarget === 'caja_acero' ? 'cashflow' : regTarget === 'citas_clinica' ? 'booking' : 'quote');
              const fieldNames = parseFieldsSpec(regCfg.fields ?? ['cliente', 'paquetes', 'total', 'anticipo']);
              if (!confirm) {
                let extractedRec: Record<string, string> | null = null;
                if (intentMode === 'cashflow') {
                  const syncNode = order.find((n) => n.type === 'stock_sync');
                  const invCol = String(syncNode?.data.config?.inventory_collection ?? 'inventario_acero').trim() || 'inventario_acero';
                  const invRows = records.filter((r) => (r.collection || 'expenses').toLowerCase() === invCol.toLowerCase());
                  extractedRec = extractCashflowMovement(message, invRows);
                } else if (intentMode === 'booking') {
                  extractedRec = extractBookingFromConversation(message, history, agentReplyText, fieldNames);
                } else {
                  extractedRec = extractQuoteFromConversation(message, history, agentReplyText, fieldNames);
                }
                if (!extractedRec) {
                  skipRegisterFlow = true;
                } else {
                  output = extractedRec;
                }
              }
            }
          } else if (mode === 'extract') {
            const nextNode = order[i + 1];
            const regCfg = nextNode?.type === 'register' ? (nextNode.data.config ?? {}) : {};
            const targetCol = String(regCfg.collection ?? 'expenses').trim() || 'expenses';
            const fieldNames = parseFieldsSpec(cfg.fields ?? regCfg.fields);
            if (targetCol === 'expenses' && fieldNames.length === 0) {
              output = extractExpense(message);
            } else {
              const activeFields = fieldNames.length ? fieldNames : ['fecha', 'concepto', 'categoria', 'valor'];
              const llmExtract = await tryOpenRouterExtract(
                message,
                activeFields,
                targetCol,
                String(cfg.instructions ?? ''),
                String(cfg.model ?? ''),
              );
              if (llmExtract) {
                output = llmExtract.extracted;
                result.used_llm = true;
                result.llm_model = llmExtract.model;
              } else {
                output = extractCustomRecord(message, activeFields);
              }
            }
          } else if (mode === 'query') {
            output = extractFilters(message);
          } else {
            throw new Error('Elige un modo válido para el agente de IA.');
          }
        } else if (node.type === 'register') {
          if (activeRole && !activeRole.allow_write) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para registrar información.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          if (cutMode) {
            addStep(node, 'Omitido (generando corte acumulado)', 'skipped');
            if (!order.slice(i + 1).some((n) => n.type === 'query')) {
              const allowedCols = activeRole && activeRole.allowed_collections.length > 0
                ? new Set(activeRole.allowed_collections.map((c) => c.toLowerCase()))
                : null;
              if (activeRole && allowedCols && !allowedCols.has(regCol.toLowerCase())) {
                const deny = `Tu rol (${activeRole.name}) no tiene permiso para consultar registros de ${regCol}.`;
                result.status = 'access_denied';
                result.reply = deny;
                addStep(node, deny, 'access_denied');
                return result;
              }
              const queried = queryExpenseRecords(records, { collection: regCol, period: 'all', category: '' }, previous);
              lastRows = queried;
              const rep = buildExpenseReport(queried, { title: `Corte de ${regCol}`, amount_field: 'amount', group_by: 'category' });
              result.report = rep;
              previous = rep;
            }
            continue;
          }
          if (skipRegisterFlow) {
            addStep(node, 'Omitido (conversación sin pedido confirmado)', 'skipped');
            continue;
          }
          const prevMode = order[i - 1]?.data.config?.mode;
          if (i === 0 || order[i - 1].type !== 'agent' || (prevMode !== 'extract' && prevMode !== 'answer')) {
            throw new Error('El registro requiere un agente de extracción o respuesta inmediatamente antes.');
          }
          const targetCol = String(cfg.collection ?? 'expenses').trim() || 'expenses';
          const saved = pendingConfirmations.get(run_id);
          if (saved && saved.fingerprint !== fingerprint) {
            throw new Error('El identificador de ejecución pertenece a otra solicitud.');
          }
          let preview: Record<string, unknown>;
          if (!saved) {
            if (confirm) throw new Error('Revisa esta ejecución antes de confirmarla.');
            preview = previous as Record<string, unknown>;
            pendingConfirmations.set(run_id, { fingerprint, preview, collection: targetCol, committed: false });
          } else {
            preview = saved.preview;
          }
          result.preview = preview;
          output = preview;
          if (!confirm) {
            if (agentReplyText) result.reply = agentReplyText;
            result.status = 'awaiting_confirmation';
            addStep(node, preview, 'awaiting_confirmation');
            return result;
          }
          pendingToCommit = { preview, collection: saved?.collection || targetCol };
          didCommitSingle = true;
        } else if (node.type === 'stock_sync') {
          if (activeRole && !activeRole.allow_write) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para actualizar inventario.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          if (cutMode || skipRegisterFlow) {
            addStep(node, 'Omitido (sin movimiento de inventario)', 'skipped');
            continue;
          }
          const invCol = String(cfg.inventory_collection ?? 'inventario_acero').trim() || 'inventario_acero';
          pendingStockSync = { collection: invCol, nodeId: node.id };
          addStep(node, { inventory_collection: invCol, status: 'preparado' });
          continue;
        } else if (node.type === 'query') {
          if (activeRole) {
            const qcol = String(cfg.collection ?? 'expenses').trim() || 'expenses';
            const allowedCols = new Set(activeRole.allowed_collections.map((c) => c.toLowerCase()));
            if (!activeRole.allow_reports || (allowedCols.size > 0 && !allowedCols.has(qcol.toLowerCase()))) {
              const deny = `Tu rol (${activeRole.name}) no tiene permiso para consultar registros.`;
              result.status = 'access_denied';
              result.reply = deny;
              addStep(node, deny, 'access_denied');
              return result;
            }
          }
          if (skipRegisterFlow) {
            addStep(node, 'Omitido (consulta respondida por el agente)', 'skipped');
            continue;
          }
          if (didCommitSingle && !cutMode && order.slice(i + 1).some((n) => n.type === 'report')) {
            addStep(node, 'Omitido (registro individual guardado)', 'skipped');
            continue;
          }
          const queried = queryExpenseRecords(records, cfg, previous);
          output = queried;
          lastRows = queried;
        } else if (node.type === 'report') {
          if (activeRole && !activeRole.allow_reports) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para generar informes.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          if (skipRegisterFlow) {
            addStep(node, 'Omitido (consulta respondida por el agente)', 'skipped');
            continue;
          }
          if (didCommitSingle && !cutMode) {
            addStep(node, 'Omitido (registro individual guardado)', 'skipped');
            continue;
          }
          if (i === 0 || order[i - 1].type !== 'query') {
            throw new Error('El informe requiere una consulta inmediatamente antes.');
          }
          const report = buildExpenseReport(previous as ExpenseRecord[], cfg);
          output = report;
          result.report = report;
        } else if (node.type === 'export') {
          if (activeRole && !activeRole.allow_reports) {
            const deny = `Tu rol (${activeRole.name}) no tiene permiso para exportar archivos.`;
            result.status = 'access_denied';
            result.reply = deny;
            addStep(node, deny, 'access_denied');
            return result;
          }
          const trig = String(cfg.trigger_mode ?? 'auto');
          const hasReportNode = order.some((n) => n.type === 'report');
          if (skipRegisterFlow) {
            addStep(node, 'Omitido (esperando confirmación de cotización/registro)', 'skipped');
            continue;
          }
          if (didCommitSingle && !cutMode && (trig === 'on_cut' || (trig === 'auto' && hasReportNode))) {
            addStep(node, 'Omitido (se exporta al pedir el corte)', 'skipped');
            continue;
          }
          const fmt = String(cfg.format ?? 'xlsx') === 'pdf' ? 'pdf' : 'xlsx';
          const fname = String(cfg.filename ?? 'reporte-nodaly').trim() || 'reporte-nodaly';
          let expRows: Record<string, string | number>[];
          let expTitle = String(cfg.title ?? 'Documento generado');
          let expSummary = String(previous ?? '');

          if (stockSheet && previous === stockSheet) {
            expRows = stockSheet.filas;
            expSummary = stockSheet.resumen;
          } else if (Array.isArray(previous)) {
            expRows = (previous as ExpenseRecord[]).map(toExportRow);
            expTitle = String(cfg.title ?? 'Tabla de registros');
            expSummary = `Se exportaron ${expRows.length} registros.`;
          } else if (lastRows && previous && typeof previous === 'object' && 'groups' in previous) {
            const rep = previous as unknown as { title?: string; count: number; total: string };
            expRows = lastRows.map(toExportRow);
            expTitle = rep.title || String(cfg.title ?? 'Informe de gastos');
            expSummary = `${expTitle}: ${rep.count} registros, total $${rep.total}.`;
          } else if (previous && typeof previous === 'object' && 'amount' in previous && 'concept' in previous) {
            const rec = previous as Omit<ExpenseRecord, 'id'>;
            expRows = [{ Fecha: rec.date, Concepto: rec.concept, Categoría: rec.category, Importe: rec.amount }];
            expTitle = String(cfg.title ?? 'Comprobante de registro');
            expSummary = `Gasto registrado: ${rec.concept}, importe $${rec.amount}, fecha ${rec.date}.`;
          } else if (previous && typeof previous === 'object') {
            const rec = previous as Record<string, unknown>;
            expRows = [Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, String(v ?? '')]))];
            expTitle = String(cfg.title ?? 'Comprobante de registro');
            expSummary = `Registro guardado: ${Object.entries(rec).map(([k, v]) => `${k}: ${String(v ?? '')}`).join(', ')}.`;
          } else {
            expRows = [{ Fecha: today(), Pregunta: message, Respuesta: String(previous ?? '') }];
          }

          const exportObj: Record<string, unknown> = { format: fmt, filename: fname, title: expTitle, rows: expRows, summary: expSummary };
          if (cutMode) {
            const syncNode = order.find((n) => n.type === 'stock_sync');
            if (syncNode) {
              const invCol = String(syncNode.data.config?.inventory_collection ?? 'inventario_acero').trim() || 'inventario_acero';
              const invRows = records
                .filter((r) => (r.collection || 'expenses').toLowerCase() === invCol.toLowerCase())
                .map(toExportRow);
              if (invRows.length > 0) {
                exportObj.extra_sections = [{ title: 'Inventario actualizado', rows: invRows }];
              }
            }
            if (previous && typeof previous === 'object' && ('ingresos' in previous || 'groups' in previous)) {
              const repObj = previous as { ingresos?: string; egresos?: string; balance?: string; count?: number };
              exportObj.report = previous;
              if (repObj.ingresos !== undefined && repObj.egresos !== undefined) {
                exportObj.summary = `${expTitle}: Ingresos $${repObj.ingresos} | Egresos $${repObj.egresos} | Balance neto $${repObj.balance} (${repObj.count ?? 0} movimientos).`;
              }
            }
          }
          if ((regCol === 'cotizaciones' || regCol === 'citas_clinica') && !cutMode) {
            exportObj.owner_copy = true;
          }
          result.export_file = exportObj;
          addStep(node, { format: fmt, filename: fname, rows: expRows.length });
          continue;
        } else if (node.type === 'reply') {
          const template = String(cfg.template ?? '');
          if (template && !cutMode) {
            const values =
              previous && typeof previous === 'object' && !Array.isArray(previous)
                ? (previous as Record<string, unknown>)
                : { output: String(previous) };
            output = template.replace(/\{([a-zA-Z0-9_áéíóúÁÉÍÓÚñÑ]+)\}/g, (match, key) =>
              key in values ? String(values[key]) : match,
            );
          } else if (stockSheet && previous === stockSheet) {
            output = stockSheet.resumen;
          } else if (previous && typeof previous === 'object' && !Array.isArray(previous) && 'amount' in previous && 'concept' in previous) {
            const p = previous as Omit<ExpenseRecord, 'id'>;
            output = `Gasto registrado: ${p.concept}, importe $${p.amount}, fecha ${p.date}.`;
          } else if (previous && typeof previous === 'object' && !Array.isArray(previous) && 'ingresos' in previous && 'egresos' in previous) {
            const r = previous as unknown as { title: string; count: number; ingresos: string; egresos: string; balance: string };
            output = `${r.title || 'Corte Diario'}: ${r.count} movimientos · Ingresos: $${r.ingresos} MXN · Egresos: $${r.egresos} MXN · Balance neto: $${r.balance} MXN.`;
          } else if (previous && typeof previous === 'object' && !Array.isArray(previous) && 'groups' in previous) {
            const r = previous as unknown as { title: string; count: number; total: string };
            output = `${r.title || 'Informe de gastos'}: ${r.count} gastos, total $${r.total}.`;
          } else if (previous && typeof previous === 'object' && !Array.isArray(previous)) {
            const parts = Object.entries(previous as Record<string, unknown>)
              .filter(([k, v]) => k !== 'id' && k !== 'data' && String(v ?? '').trim() !== '')
              .map(([k, v]) => `${k}: ${String(v)}`);
            output = parts.length ? `Registro guardado: ${parts.join(', ')}.` : 'No hay información disponible para mostrar.';
          } else if (Array.isArray(previous)) {
            output = `Se encontraron ${previous.length} registros.`;
          } else {
            output = String(previous ?? '');
          }
          result.reply = output;
        }

        addStep(node, output);
        previous = output;
      }

      if (pendingToCommit) {
        const saved = pendingConfirmations.get(run_id);
        if (saved && !saved.committed) {
          const p = pendingToCommit.preview;
          const col = pendingToCommit.collection;
          const isLegacyExpense = col === 'expenses' && 'concept' in p && 'amount' in p && 'category' in p;
          const rDate = String(p.date ?? p.fecha ?? today()).slice(0, 10);
          const rConcept = String(
            p.concept ?? p.concepto ?? p.nombre ??
            Object.entries(p).find(([k, v]) => !['date', 'fecha', 'amount', 'monto', 'importe', 'category', 'categoria'].includes(k) && v)?.[1] ??
            message,
          ).slice(0, 200);
          const rCat = String(p.category ?? p.categoria ?? col).slice(0, 100);
          const rAmount = String(p.amount ?? p.monto ?? p.importe ?? p.precio ?? p.total ?? '0.00');
          records.push({
            id: run_id,
            date: rDate,
            concept: rConcept,
            category: rCat,
            amount: rAmount,
            collection: col,
            ...(isLegacyExpense ? {} : { data: p }),
          });
          if (pendingStockSync) {
            const matQ = String(p.material ?? '').trim();
            const qtyVal = Math.floor(Number(String(p.cantidad ?? '0').replace(',', '.')) || 0);
            if (matQ && matQ.toLowerCase() !== 'general' && qtyVal > 0) {
              const tipoVal = String(p.tipo ?? 'Egreso').trim().toLowerCase();
              const delta = tipoVal === 'egreso' ? qtyVal : -qtyVal;
              const normMat = matQ.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
              for (const ir of records) {
                if ((ir.collection || '').toLowerCase() !== pendingStockSync.collection.toLowerCase()) continue;
                const pname = String(ir.data?.producto ?? ir.data?.material ?? ir.concept ?? '');
                const pnorm = pname.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
                if (normMat === pnorm || pnorm.includes(normMat) || normMat.includes(pnorm)) {
                  const prevQty = Number(ir.data?.existencias ?? 0);
                  const minQty = Number(ir.data?.minimo ?? 0);
                  const nextQty = Math.max(0, prevQty + delta);
                  const nextStatus = nextQty === 0 ? 'Agotado' : nextQty <= minQty ? 'Bajo stock' : 'Disponible';
                  if (ir.data) {
                    ir.data.existencias = nextQty;
                    ir.data.estado = nextStatus;
                  }
                  const unidad = String(ir.data?.unidad ?? 'piezas');
                  const stockInfo = { producto: pname, anterior: prevQty, delta, nuevo: nextQty, estado: nextStatus, unidad };
                  result.stock_update = stockInfo;
                  const sign = delta > 0 ? '+' : '';
                  result.reply = `${String(result.reply ?? '')}\n📦 Inventario actualizado: ${pname} (${prevQty} → ${nextQty} ${unidad}, ${sign}${delta} · ${nextStatus})`.trim();
                  break;
                }
              }
            }
          }
          persistRecords();
          saved.committed = true;
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Error al ejecutar el flujo.';
      return failRun(errMsg);
    }

    return result;
  };
}
