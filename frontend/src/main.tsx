/// <reference types="vite/client" />
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, ReactFlowProvider, useReactFlow, useNodesInitialized, Position, Background, Controls, addEdge, applyNodeChanges, applyEdgeChanges, type Node, type Edge, type NodeChange, type EdgeChange, type Connection } from '@xyflow/react';
import { Bell, BookOpen, Check, ChevronDown, CircleHelp, Copy, Database, Download, Eye, EyeOff, FilePlus2, FileText, FolderOpen, Keyboard, Layers, Lock, MessageCircle, Phone, Play, Presentation, Plus, Save, Search, Send, Shield, SlidersHorizontal, Sparkles, Trash2, Upload, X, Zap } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './style.css';
import {
  defaultAccessControl,
  normalizeAccessControl,
  resolveAccess,
  type AccessControlConfig,
  type AccessRole,
  type AccessSummary,
  type AccessUser,
} from './access';
import { createDemo } from './demo';
import { parseDocumentFile, type StoredDocument } from './documents';
import { exportPrintPdf, exportRowsToExcel } from './exports';
import { StreamingMarkdown, renderMarkdownBlocks } from './markdown';
import { defaultConfig, kinds, runPresentation, updateDimensions, displayLabel, displayStatus, displayCategory, displayField, displayOutput, type Kind, type FlowNode, type FlowEdge, type Config } from './model';

type Flow = { id: string; name: string; description?: string; nodes: FlowNode[]; edges: FlowEdge[]; message?: string };
type Doc = { id: string; name: string; kind?: string; text_length: number };
type Step = { node_id: string; status: string; output: unknown };
type Run = {
  run_id: string;
  status: string;
  mode: string;
  used_llm?: boolean;
  llm_model?: string;
  access?: AccessSummary;
  steps: Step[];
  reply: string;
  error?: string;
  preview?: Record<string, unknown>;
  sources?: { name: string; page?: number; sheet?: string }[];
  report?: { title?: string; total: string; count: number; ingresos?: string; egresos?: string; balance?: string; groups: { category: string; total: string; count: number }[] };
  stock_update?: { producto: string; anterior: number; delta: number; nuevo: number; estado: string; unidad?: string };
  export_file?: {
    format: 'xlsx' | 'pdf';
    filename: string;
    title: string;
    rows: Record<string, string | number>[];
    summary: string;
    owner_copy?: boolean;
    extra_sections?: { title: string; rows: Record<string, string | number>[] }[];
  };
};
type TgBotStatus = {
  workflow_id: string;
  workflow_name?: string;
  bot_username: string;
  active: number;
  auto_confirm?: number;
  mode?: string;
  last_error?: string;
};
type TgStatusResponse = {
  bots: TgBotStatus[];
  recent_events: { id: string; workflow_id: string; from_user: string; text: string; reply: string; run: Run }[];
};
type RecordItem = { id: string; date: string; concept: string; category: string; amount: string; collection?: string; data?: Record<string, unknown> };
type ChatEntry = {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  time: string;
  isError?: boolean;
  run?: Run;
  isQuote?: boolean;
  animate?: boolean;
};
type OwnerNotification = {
  id: string;
  kind: 'Cotización' | 'Corte de caja' | 'Cita médica' | 'Movimiento' | 'Gasto de obra';
  flowName: string;
  customerOrCategory: string;
  summary: string;
  amount: string;
  time: string;
  rows?: Record<string, string | number>[];
  extraSections?: { title: string; rows: Record<string, string | number>[] }[];
};

const showcase = import.meta.env.MODE === 'showcase';
const demo = showcase ? createDemo() : null;
const BACKEND_URL_KEY = 'nodaly.backendUrl.v1';
const NOTIFICATIONS_KEY = 'nodaly.notifications.v1';
const TG_OFFSETS_KEY = 'nodaly.tg.offsets.v1';
const TG_CONTACTS_KEY = 'nodaly.tg.contacts.v1';

function getInitialBackendUrl(): string {
  try {
    const param = new URLSearchParams(window.location.search).get('backend');
    if (param) {
      const clean = param.trim().replace(/\/+$/, '');
      window.localStorage.setItem(BACKEND_URL_KEY, clean);
      return clean;
    }
    const envUrl = String(import.meta.env.VITE_BACKEND_URL || '').trim().replace(/\/+$/, '');
    if (envUrl) return envUrl;
    return (window.localStorage.getItem(BACKEND_URL_KEY) || '').trim().replace(/\/+$/, '');
  } catch {
    return String(import.meta.env.VITE_BACKEND_URL || '').trim().replace(/\/+$/, '');
  }
}

async function api<T>(url: string, options?: RequestInit, backendUrl = ''): Promise<T> {
  if (!backendUrl && demo) return await demo(url, options) as T;
  const base = backendUrl ? `${backendUrl}/api` : '/api';
  const headers = new Headers(options?.headers);
  if (backendUrl) headers.set('ngrok-skip-browser-warning', 'true');

  let response: Response;
  try {
    response = await fetch(base + url, { ...options, headers });
  } catch {
    throw new Error(
      backendUrl
        ? `No se pudo conectar con el backend en ${backendUrl}. Verifica que uvicorn y ngrok estén encendidos.`
        : 'No se puede conectar con el servidor local. Inicia el servidor e inténtalo de nuevo.',
    );
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : `La solicitud falló (${response.status}).`);
  return data as T;
}
const json = (data: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
const nowTime = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const ariaLabels = {
  'node.a11yDescription.default': 'Pulsa Intro o Espacio para seleccionar un nodo. Usa las flechas para moverlo.',
  'node.a11yDescription.keyboardDisabled': 'Pulsa Intro o Espacio para seleccionar un nodo.',
  'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }: { direction: string; x: number; y: number }) => `Nodo movido ${({ up: 'arriba', down: 'abajo', left: 'a la izquierda', right: 'a la derecha' } as Record<string, string>)[direction] ?? direction}; posición ${x}, ${y}.`,
  'edge.a11yDescription.default': 'Pulsa Intro o Espacio para seleccionar una conexión.',
  'controls.ariaLabel': 'Controles del lienzo', 'controls.zoomIn.ariaLabel': 'Acercar',
  'controls.zoomOut.ariaLabel': 'Alejar', 'controls.fitView.ariaLabel': 'Ajustar vista',
  'controls.interactive.ariaLabel': 'Alternar interacción', 'minimap.ariaLabel': 'Minimapa',
  'handle.ariaLabel': 'Punto de conexión',
};
const meta = (type: Kind) => kinds.find(k => k.type === type)!;
const AGENT_MODE_LABELS: Record<string, string> = {
  answer: 'Responder',
  extract: 'Extraer datos',
  query: 'Consultar registros',
  route: 'Enrutar / clasificar',
  summarize: 'Resumen',
};
function nodeSubtitle(n: FlowNode, step?: Step): string {
  if (step) return displayStatus(step.status);
  const c = n.data.config || {};
  if (n.type === 'message') {
    const tg = Boolean(c.telegram_active);
    const ac = normalizeAccessControl(c.access_control).enabled;
    if (tg && ac) return 'Telegram activo · Roles';
    if (tg) return 'Telegram activo';
    if (ac) return 'Control de acceso';
  }
  if (n.type === 'knowledge') {
    const count = Array.isArray(c.document_ids) ? c.document_ids.length : 0;
    return count ? `${count} ${count === 1 ? 'doc conectado' : 'docs conectados'}` : 'Sin documentos';
  }
  if (n.type === 'agent') {
    return AGENT_MODE_LABELS[String(c.mode ?? 'answer')] || meta(n.type).description;
  }
  if (n.type === 'register' || n.type === 'query') {
    return `Tabla: ${String(c.collection || 'expenses')}`;
  }
  return meta(n.type).description;
}
function primaryModalForNode(type: Kind): 'telegram' | 'knowledge' | 'agent_instructions' | 'inventory_table' | null {
  if (type === 'message') return 'telegram';
  if (type === 'knowledge') return 'knowledge';
  if (type === 'agent') return 'agent_instructions';
  if (type === 'inventory') return 'inventory_table';
  return null;
}
function closeOnBackdrop(e: React.MouseEvent<HTMLDialogElement>, closeFn: () => void) {
  if (e.target === e.currentTarget) closeFn();
}
function FitCanvas({ version, container }: { version: number; container: React.RefObject<HTMLDivElement> }) {
  const { fitView } = useReactFlow();
  const ready = useNodesInitialized();
  useEffect(() => {
    if (!ready || !container.current) return;
    let frame = 0;
    const fit = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => requestAnimationFrame(() => { void fitView({ padding: 0.2, maxZoom: 1 }); })); };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container.current);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [ready, version, fitView, container]);
  return null;
}

function App() {
  const [templates, setTemplates] = useState<Flow[]>([]); const [flows, setFlows] = useState<Flow[]>([]);
  const [nodes, setNodes] = useState<FlowNode[]>([]); const [measurements, setMeasurements] = useState<Record<string, {width:number; height:number}>>({}); const [edges, setEdges] = useState<FlowEdge[]>([]);
  const [name, setName] = useState('Flujo sin título'); const [flowId, setFlowId] = useState('');
  const canvasRef = useRef<HTMLDivElement>(null); const [fitVersion, setFitVersion] = useState(0);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(''); const [message, setMessage] = useState(''); const [lastSubmittedMessage, setLastSubmittedMessage] = useState('');
  const [docs, setDocs] = useState<Doc[]>([]); const [records, setRecords] = useState<RecordItem[]>([]);
  const [mode, setMode] = useState('connecting'); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [run, setRun] = useState<Run | null>(null); const [busy, setBusy] = useState(false); const [running, setRunning] = useState(false);
  const [tab, setTab] = useState<'chat'|'test'|'records'|'notifications'>('chat');
  const [chatHistory, setChatHistory] = useState<ChatEntry[]>([]);
  const [copiedMsgId, setCopiedMsgId] = useState('');
  const chatInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [notifications, setNotifications] = useState<OwnerNotification[]>(() => {
    try {
      const raw = window.localStorage.getItem(NOTIFICATIONS_KEY);
      return raw ? (JSON.parse(raw) as OwnerNotification[]) : [];
    } catch { return []; }
  });
  const [previewDoc, setPreviewDoc] = useState<StoredDocument | null>(null);
  type ConfigModalKind = null | 'telegram' | 'access' | 'knowledge' | 'agent_instructions' | 'inventory_table';
  const [configModal, setConfigModal] = useState<ConfigModalKind>(null);
  const [showTgToken, setShowTgToken] = useState(false);
  const [flowPickerTab, setFlowPickerTab] = useState<'templates' | 'saved'>('templates');
  const [flowSearch, setFlowSearch] = useState('');
  const [backendUrl, setBackendUrl] = useState<string>(() => getInitialBackendUrl());
  const [backendInput, setBackendInput] = useState<string>(() => getInitialBackendUrl());
  const [recordsFilter, setRecordsFilter] = useState<string>('all');
  const [tgBots, setTgBots] = useState<TgBotStatus[]>([]);
  const [tgStatus, setTgStatus] = useState('');
  const [simIdentity, setSimIdentity] = useState<string>('unregistered');
  const [simCustomPhone, setSimCustomPhone] = useState<string>('');
  const [simPin, setSimPin] = useState<string>('');
  const [simPendingMsg, setSimPendingMsg] = useState<string>('');
  const [simPinInput, setSimPinInput] = useState<string>('');
  const seenTgEventsRef = useRef<Set<string>>(new Set());
  const presentationDialog = useRef<HTMLDialogElement>(null);
  const configDialog = useRef<HTMLDialogElement>(null);
  const docDialog = useRef<HTMLDialogElement>(null);
  const ngrokDialog = useRef<HTMLDialogElement>(null);
  const flowPickerDialog = useRef<HTMLDialogElement>(null);
  const helpDialog = useRef<HTMLDialogElement>(null);
  const saveRef = useRef<() => Promise<void>>(async () => {});
  const [presentationOpen, setPresentationOpen] = useState(false);
  const current = nodes.find(n => n.id === selected);
  const messageNode = nodes.find(n => n.type === 'message');
  const accessConfig = normalizeAccessControl(messageNode?.data.config?.access_control);
  const refreshDocs = (url = backendUrl) => api<Doc[]>('/documents', undefined, url).then(setDocs);
  const refreshRecords = (url = backendUrl) => api<RecordItem[]>('/records?collection=all', undefined, url).then(setRecords);
  const refreshFlows = (url = backendUrl) => api<Flow[]>('/workflows', undefined, url).then(setFlows);
  const refreshTgStatus = useCallback((url = backendUrl) =>
    api<TgStatusResponse>('/telegram/status', undefined, url)
      .then(res => { setTgBots(res.bots || []); return res; })
      .catch(() => null),
  [backendUrl]);

  const activeSimPhone = (() => {
    if (!accessConfig.enabled) return '';
    if (simIdentity === 'unregistered') return '';
    if (simIdentity === 'custom') return simCustomPhone.trim();
    return accessConfig.users.find(u => u.id === simIdentity)?.phone || '';
  })();

  useEffect(() => {
    setMode('connecting');
    Promise.all([
      api<{mode:string}>('/health', undefined, backendUrl),
      api<Flow[]>('/templates', undefined, backendUrl),
      api<Flow[]>('/workflows', undefined, backendUrl),
      api<Doc[]>('/documents', undefined, backendUrl),
      api<RecordItem[]>('/records?collection=all', undefined, backendUrl),
      api<TgStatusResponse>('/telegram/status', undefined, backendUrl).catch(() => ({ bots: [], recent_events: [] })),
    ])
      .then(([health, ts, fs, ds, rs, tg]) => { setMode(health.mode); setTemplates(ts); setFlows(fs); setDocs(ds); setRecords(rs); setTgBots(tg.bots || []); if (ts[0]) load(ts[0], false); })
      .catch(e => { setMode('offline'); setError(e.message); });
  }, [backendUrl]);
  useEffect(() => { document.querySelectorAll('.library, .inspector').forEach(el => { if (busy) el.setAttribute('inert', ''); else el.removeAttribute('inert'); }); }, [busy]);
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatHistory, tab]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!busy && nodes.length > 0) void saveRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, nodes.length]);
  useEffect(() => {
    setConfigModal(null);
    setShowTgToken(false);
  }, [selected]);
  useEffect(() => {
    const dlg = configDialog.current;
    if (!dlg) return;
    if (configModal && current) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [configModal, current]);

  function load(flow: Flow, saved: boolean) {
    setFitVersion(v => v + 1);
    setMeasurements({});
    setNodes(flow.nodes);
    setEdges(flow.edges);
    setName(flow.name);
    setFlowId(saved ? flow.id : '');
    setSelected(flow.nodes[0]?.id || '');
    setMessage(flow.message || '');
    setRun(null);
    setChatHistory([]);
    setSimPin('');
    setSimPendingMsg('');
    setSimPinInput('');
    setTgStatus('');
    setNotice('');
    setError('');
    setDirty(false);
  }
  function createBlankFlow() {
    load({ id: '', name: 'Nuevo flujo', nodes: [], edges: [], message: '' }, false);
    setNotice('Lienzo limpio listo. Agrega nodos desde la biblioteca.');
  }
  function addNode(type: Kind) { const id = `${type}-${crypto.randomUUID()}`; const item = meta(type); setNodes(ns => [...ns, {id, type, position: {x: 100 + (ns.length % 4)*210, y: 100 + Math.floor(ns.length / 4)*150}, data: {label:item.label, config:defaultConfig(type)}}]); setSelected(id); setRun(null); setDirty(true); }
  function duplicateNode(id: string) {
    const src = nodes.find(n => n.id === id);
    if (!src) return;
    const copyId = `${src.type}-${crypto.randomUUID()}`;
    const copyLabel = `${displayLabel(src.data.label)} (copia)`;
    const clonedConfig = JSON.parse(JSON.stringify(src.data.config || {})) as Config;
    setNodes(ns => [...ns, { ...src, id: copyId, position: { x: src.position.x + 36, y: src.position.y + 36 }, data: { label: copyLabel, config: clonedConfig } }]);
    setSelected(copyId);
    setRun(null);
    setDirty(true);
  }
  function updateConfig(key: string, value: unknown) { setNodes(ns => ns.map(n => n.id === selected ? {...n, data: {...n.data, config: {...n.data.config, [key]: value}}} : n)); setRun(null); setDirty(true); }
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setMeasurements(current => updateDimensions(current, changes));
    setNodes(ns => {
      const drawn = ns.map(n => ({...n, type: 'default', data: {...n.data}})) as Node[];
      const updated = applyNodeChanges(changes, drawn);
      return updated.map(n => { const original = ns.find(o => o.id === n.id)!; return {...original, position: n.position}; });
    });
    const removed = changes.filter(c => c.type === 'remove').map(c => c.id);
    if (removed.length) { setEdges(es => es.filter(e => !removed.includes(e.source) && !removed.includes(e.target))); setSelected(s => removed.includes(s) ? '' : s); }
    if (changes.some(c => c.type !== 'select' && c.type !== 'dimensions')) { setRun(null); setDirty(true); }
  }, []);
  const onEdgesChange = useCallback((changes: EdgeChange[]) => { setEdges(es => applyEdgeChanges(changes, es as Edge[]) as FlowEdge[]); if (changes.some(c => c.type === 'remove')) { setRun(null); setDirty(true); } }, []);
  const onConnect = useCallback((connection: Connection) => { setEdges(es => addEdge(connection, es as Edge[]) as FlowEdge[]); setRun(null); setDirty(true); }, []);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const id = flowId || crypto.randomUUID();
      await api<Flow>(`/workflows/${id}`, { ...json({ name, nodes, edges }), method: 'PUT' }, backendUrl);
      setFlowId(id);
      await refreshFlows();
      setDirty(false);
      setNotice(backendUrl ? 'Flujo guardado en tu backend local (SQLite).' : 'Flujo y nodos guardados en este navegador.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  saveRef.current = save;

  function pushNotification(entry: Omit<OwnerNotification, 'id' | 'time'>) {
    const nextItem: OwnerNotification = { ...entry, id: crypto.randomUUID(), time: nowTime() };
    setNotifications(prev => {
      const updated = [nextItem, ...prev].slice(0, 50);
      try { window.localStorage.setItem(NOTIFICATIONS_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
      return updated;
    });
  }

  async function execute(confirm = false, overrideMessage?: string, overridePin?: string) {
    const activeMessage = confirm ? (overrideMessage || lastSubmittedMessage || message) : (overrideMessage ?? message);
    if (!confirm && !activeMessage.trim()) {
      setError('Escribe un mensaje para enviar al flujo.');
      return;
    }
    setRunning(true);
    setBusy(true);
    setError('');
    setNotice('');

    const historyPayload = chatHistory
      .filter(entry => !entry.isError)
      .slice(-8)
      .map(entry => ({
        role: entry.sender === 'user' ? 'user' : 'assistant',
        content: entry.text,
      }));

    if (!confirm && overridePin === undefined) {
      setLastSubmittedMessage(activeMessage);
      setChatHistory(prev => [...prev, { id: crypto.randomUUID(), sender: 'user', text: activeMessage, time: nowTime() }]);
      setMessage('');
    }
    const effectivePin = overridePin !== undefined ? overridePin : simPin;
    try {
      const result = await api<Run>('/run', json({
        nodes,
        edges,
        message: activeMessage,
        run_id: confirm && run ? run.run_id : crypto.randomUUID(),
        confirm,
        history: historyPayload,
        sender_phone: activeSimPhone,
        sender_pin: effectivePin,
        sender_channel: 'simulator',
        sender_verified: true,
      }), backendUrl);
      setRun(result);
      if (result.error) setError(result.error);
      if (result.status === 'awaiting_verification') {
        setSimPendingMsg(activeMessage);
      } else if (overridePin !== undefined && result.status !== 'access_denied') {
        setSimPin(overridePin);
        setSimPendingMsg('');
        setSimPinInput('');
      }
      if (confirm && result.status === 'completed') {
        await refreshRecords();
        if (result.preview) {
          const isQuote = name.toLowerCase().includes('dulces') || name.toLowerCase().includes('sandra') || 'cliente' in result.preview;
          const isBooking = 'paciente' in result.preview || name.toLowerCase().includes('clínica') || name.toLowerCase().includes('clinica');
          const isCashflow = 'tipo' in result.preview && 'monto' in result.preview;
          const kindLabel: OwnerNotification['kind'] = isQuote
            ? 'Cotización'
            : isBooking
              ? 'Cita médica'
              : isCashflow
                ? 'Movimiento'
                : 'Gasto de obra';
          pushNotification({
            kind: kindLabel,
            flowName: name,
            customerOrCategory: String(result.preview.cliente || result.preview.paciente || result.preview.tipo || displayCategory(String(result.preview.category || 'other'))),
            summary: String(result.preview.paquetes || result.preview.tratamiento || result.preview.concepto || result.preview.concept || activeMessage),
            amount: `$${String(result.preview.total || result.preview.costo || result.preview.monto || result.preview.amount || '0.00')}`,
            rows: result.export_file?.rows,
            extraSections: result.export_file?.extra_sections,
          });
        }
      } else if (!confirm && result.status === 'completed' && result.export_file?.format === 'pdf' && result.report) {
        pushNotification({
          kind: 'Corte de caja',
          flowName: name,
          customerOrCategory: result.report.ingresos !== undefined ? `Ingresos $${result.report.ingresos} · Egresos $${result.report.egresos}` : `${result.report.count} registros`,
          summary: result.export_file.summary || result.reply,
          amount: `$${result.report.balance ?? result.report.total}`,
          rows: result.export_file.rows,
          extraSections: result.export_file.extra_sections,
        });
      }

      const botText = result.status === 'error'
        ? (result.error || 'Ocurrió un error al ejecutar el flujo.')
        : result.status === 'awaiting_confirmation'
          ? (result.reply ? `${result.reply}\n\nRevisa la vista previa y confírmala para guardar el registro:` : 'Encontré estos datos. Revisa la vista previa y confírmala para guardar el registro:')
          : (result.reply || 'Flujo ejecutado.');

      const isQuoteFlow = confirm && result.status === 'completed' && (name.toLowerCase().includes('dulces') || name.toLowerCase().includes('sandra'));

      setChatHistory(prev => [
        ...prev,
        {
          id: crypto.randomUUID(),
          sender: 'bot',
          text: botText,
          time: nowTime(),
          isError: result.status === 'error' || result.status === 'access_denied',
          run: result,
          isQuote: isQuoteFlow,
          animate: true,
        },
      ]);
    } catch (e) {
      const errMsg = (e as Error).message;
      setError(errMsg);
      setChatHistory(prev => [...prev, { id: crypto.randomUUID(), sender: 'bot', text: errMsg, time: nowTime(), isError: true }]);
    } finally {
      setRunning(false);
      setBusy(false);
    }
  }

  async function activateTelegramFlow(tokenOverride?: string) {
    const msgNode = nodes.find(n => n.type === 'message');
    const clean = (tokenOverride ?? String(msgNode?.data.config?.telegram_token ?? '')).trim();
    const autoConfirm = msgNode?.data.config?.telegram_auto_confirm !== false;
    if (!clean) { setError('Pega primero el token de tu bot de Telegram.'); return; }
    setBusy(true); setError(''); setTgStatus('Verificando y activando…');
    try {
      let username = '';
      if (backendUrl || !demo) {
        const res = await api<{ ok: boolean; workflow_id: string; bot: { username?: string; first_name?: string }; nodes: FlowNode[] }>(
          '/telegram/activate',
          json({
            workflow_id: flowId || crypto.randomUUID(),
            name,
            nodes,
            edges,
            token: clean,
            auto_confirm: autoConfirm,
          }),
          backendUrl,
        );
        username = res.bot?.username || res.bot?.first_name || 'Bot';
        setFlowId(res.workflow_id);
        setNodes(res.nodes);
      } else {
        const resp = await fetch(`https://api.telegram.org/bot${clean}/getMe`);
        const data = await resp.json() as { ok: boolean; description?: string; result?: { username?: string; first_name?: string } };
        if (!data.ok || !data.result) throw new Error(data.description || 'Token de Telegram no válido.');
        username = data.result.username || data.result.first_name || 'Bot';
        try { await fetch(`https://api.telegram.org/bot${clean}/deleteWebhook`, { method: 'POST' }); } catch { /* ignore */ }
        const wid = flowId || crypto.randomUUID();
        const updatedNodes = nodes.map(n =>
          n.type === 'message'
            ? {
                ...n,
                data: {
                  ...n.data,
                  config: {
                    ...n.data.config,
                    channel: 'telegram',
                    telegram_token: clean,
                    telegram_bot_username: username,
                    telegram_active: true,
                    telegram_auto_confirm: autoConfirm,
                  },
                },
              }
            : n,
        );
        await api('/telegram/activate', json({
          workflow_id: wid,
          name,
          nodes: updatedNodes,
          edges,
          token: clean,
          auto_confirm: autoConfirm,
        }), backendUrl);
        setFlowId(wid);
        setNodes(updatedNodes);
      }
      await refreshFlows();
      await refreshTgStatus();
      setTgStatus(`Activo en @${username}`);
      setNotice(`Flujo guardado y activo en Telegram (@${username}).`);
    } catch (e) {
      setTgStatus('');
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function deactivateTelegramFlow() {
    setBusy(true); setError('');
    try {
      const wid = flowId;
      if (wid) {
        await api('/telegram/deactivate', json({ workflow_id: wid }), backendUrl);
      }
      setNodes(ns => ns.map(n =>
        n.type === 'message'
          ? { ...n, data: { ...n.data, config: { ...n.data.config, telegram_active: false } } }
          : n,
      ));
      await refreshFlows();
      await refreshTgStatus();
      setTgStatus('Inactivo');
      setNotice('Flujo desactivado en Telegram.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Backend mode: mirror active Telegram bot status & events for current workflow
  const hasAnyActiveBackendBot = tgBots.some(b => b.active === 1);
  useEffect(() => {
    if (!backendUrl && demo) return;
    if (!hasAnyActiveBackendBot) return;
    let cancelled = false;
    const sync = async () => {
      const st = await refreshTgStatus();
      if (!st || cancelled) return;
      const fresh = (st.recent_events || []).filter(ev => (!flowId || ev.workflow_id === flowId) && !seenTgEventsRef.current.has(ev.id));
      if (fresh.length) {
        fresh.forEach(ev => seenTgEventsRef.current.add(ev.id));
        await refreshRecords();
        setChatHistory(prev => [
          ...prev,
          ...fresh.flatMap(p => ([
            { id: crypto.randomUUID(), sender: 'user' as const, text: `[Telegram @${p.from_user}]: ${p.text}`, time: nowTime() },
            { id: crypto.randomUUID(), sender: 'bot' as const, text: p.reply, time: nowTime(), run: p.run, animate: true },
          ])),
        ]);
      }
    };
    const timer = window.setInterval(() => { void sync(); }, 4000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [backendUrl, hasAnyActiveBackendBot, flowId, refreshTgStatus]);

  // Showcase mode: persistent multi-workflow Telegram polling across all active saved flows
  useEffect(() => {
    if (backendUrl || !demo) return;
    type ActiveTarget = { workflow_id: string; name: string; nodes: FlowNode[]; edges: FlowEdge[]; token: string; autoConfirm: boolean };
    const byToken = new Map<string, ActiveTarget>();
    const addTarget = (wfId: string, wfName: string, wfNodes: FlowNode[], wfEdges: FlowEdge[]) => {
      const msg = wfNodes.find(n => n.type === 'message');
      const cfg = msg?.data.config ?? {};
      const token = String(cfg.telegram_token ?? '').trim();
      const active = Boolean(cfg.telegram_active && token);
      if (active && token) {
        byToken.set(token, {
          workflow_id: wfId,
          name: wfName,
          nodes: wfNodes,
          edges: wfEdges,
          token,
          autoConfirm: cfg.telegram_auto_confirm !== false,
        });
      }
    };
    for (const f of flows) addTarget(f.id, f.name, f.nodes, f.edges);
    if (flowId) addTarget(flowId, name, nodes, edges);
    const targets = Array.from(byToken.values());
    if (!targets.length) return;

    let cancelled = false;
    const readMap = <T,>(k: string): Record<string, T> => {
      try { const raw = window.localStorage.getItem(k); return raw ? (JSON.parse(raw) as Record<string, T>) : {}; } catch { return {}; }
    };
    const writeMap = (k: string, val: unknown) => {
      try { window.localStorage.setItem(k, JSON.stringify(val)); } catch { /* ignore */ }
    };
    const sendTg = (token: string, chatId: number, text: string, replyMarkup?: Record<string, unknown>) =>
      fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) }),
      });

    const pollAll = async () => {
      const offsets = readMap<number>(TG_OFFSETS_KEY);
      const contacts = readMap<{ phone: string; pinVerified: boolean; pendingMessage: string }>(TG_CONTACTS_KEY);

      for (const target of targets) {
        if (cancelled) return;
        const offset = offsets[target.token] ?? 0;
        try {
          const resp = await fetch(`https://api.telegram.org/bot${target.token}/getUpdates?offset=${offset}&timeout=1`);
          const data = await resp.json() as {
            ok: boolean;
            result?: {
              update_id: number;
              message?: {
                text?: string;
                chat?: { id: number };
                from?: { id?: number; username?: string; first_name?: string };
                contact?: { phone_number?: string; user_id?: number };
              };
            }[];
          };
          if (!data.ok || !Array.isArray(data.result) || cancelled) continue;

          for (const u of data.result) {
            if (u.update_id >= (offsets[target.token] ?? 0)) {
              offsets[target.token] = u.update_id + 1;
              writeMap(TG_OFFSETS_KEY, offsets);
            }
            const msg = u.message;
            const chatId = msg?.chat?.id;
            if (chatId === undefined) continue;
            const text = String(msg?.text ?? '').trim();
            const contact = msg?.contact;
            if (!text && !contact) continue;
            const fromId = msg?.from?.id !== undefined ? String(msg.from.id) : '';
            const fromUser = msg?.from?.username || msg?.from?.first_name || 'Usuario';
            const msgNode = target.nodes.find(n => n.type === 'message');
            const ac = normalizeAccessControl(msgNode?.data.config?.access_control);
            const contactKey = `${target.workflow_id}:${chatId}`;
            const rid = `tg-${u.update_id}`;

            const runTarget = async (msgText: string, phone = '', pin = ''): Promise<Run> => {
              let r = await api<Run>('/run', json({
                nodes: target.nodes,
                edges: target.edges,
                message: msgText,
                run_id: rid,
                confirm: false,
                history: [],
                sender_phone: phone,
                sender_pin: pin,
                sender_channel: 'telegram',
                sender_verified: true,
              }), backendUrl);
              if (r.status === 'awaiting_confirmation' && target.autoConfirm) {
                r = await api<Run>('/run', json({
                  nodes: target.nodes,
                  edges: target.edges,
                  message: msgText,
                  run_id: rid,
                  confirm: true,
                  history: [],
                  sender_phone: phone,
                  sender_pin: pin,
                  sender_channel: 'telegram',
                  sender_verified: true,
                }), backendUrl);
              }
              return r;
            };

            let userLabel = text;
            let replyText = '';
            let runRes: Run;

            if (!ac.enabled) {
              runRes = await runTarget(text);
              replyText = runRes.reply || runRes.error || 'Flujo ejecutado.';
              await sendTg(target.token, chatId, replyText);
            } else if (['/salir', '/cerrar', '/logout'].includes(text.toLowerCase())) {
              delete contacts[contactKey];
              writeMap(TG_CONTACTS_KEY, contacts);
              replyText = 'Sesión cerrada. Cuando vuelvas a escribir deberás verificar tu número de teléfono nuevamente.';
              await sendTg(target.token, chatId, replyText, { remove_keyboard: true });
              runRes = { run_id: rid, status: 'completed', mode: 'showcase', steps: [], reply: replyText };
            } else if (contact) {
              const contactUid = contact.user_id !== undefined ? String(contact.user_id) : '';
              if (!fromId || !contactUid || contactUid !== fromId) {
                userLabel = '[Contacto rechazado]';
                replyText = 'Por seguridad debes compartir tu propio número de teléfono usando el botón de Telegram.';
                await sendTg(target.token, chatId, replyText, { remove_keyboard: true });
                runRes = { run_id: rid, status: 'access_denied', mode: 'showcase', steps: [], reply: replyText };
              } else {
                const phone = String(contact.phone_number ?? '').trim();
                userLabel = `[Teléfono: ${phone}]`;
                const prevPending = contacts[contactKey]?.pendingMessage || '';
                contacts[contactKey] = { phone, pinVerified: false, pendingMessage: prevPending };
                writeMap(TG_CONTACTS_KEY, contacts);
                const access = resolveAccess(ac, phone, '');
                if (access.awaiting_verification) {
                  replyText = `📱 Número verificado (${phone}).\n${access.denied_message}`;
                  await sendTg(target.token, chatId, replyText, { remove_keyboard: true });
                  runRes = { run_id: rid, status: 'awaiting_verification', mode: 'showcase', steps: [], reply: replyText };
                } else if (!access.allowed) {
                  replyText = access.denied_message;
                  await sendTg(target.token, chatId, replyText, { remove_keyboard: true });
                  runRes = { run_id: rid, status: 'access_denied', mode: 'showcase', steps: [], reply: replyText };
                } else {
                  const roleName = access.role?.name || 'Autorizado';
                  if (prevPending) {
                    contacts[contactKey] = { phone, pinVerified: false, pendingMessage: '' };
                    writeMap(TG_CONTACTS_KEY, contacts);
                    runRes = await runTarget(prevPending, phone, '');
                    replyText = `✅ Verificado (Rol: ${roleName}).\n\n${runRes.reply || runRes.error || 'Flujo ejecutado.'}`;
                  } else {
                    replyText = `✅ Teléfono verificado. Acceso activo con rol: ${roleName}. Ya puedes escribir tu consulta.`;
                    runRes = { run_id: rid, status: 'completed', mode: 'showcase', steps: [], reply: replyText };
                  }
                  await sendTg(target.token, chatId, replyText, { remove_keyboard: true });
                }
              }
            } else {
              const saved = contacts[contactKey];
              if (!saved || !saved.phone) {
                contacts[contactKey] = { phone: '', pinVerified: false, pendingMessage: text === '/start' ? '' : text };
                writeMap(TG_CONTACTS_KEY, contacts);
                replyText = 'Para continuar, verifica tu número de teléfono tocando el botón de abajo.';
                await sendTg(target.token, chatId, replyText, {
                  keyboard: [[{ text: '📱 Compartir mi número de teléfono', request_contact: true }]],
                  resize_keyboard: true,
                  one_time_keyboard: true,
                });
                runRes = { run_id: rid, status: 'awaiting_verification', mode: 'showcase', steps: [], reply: replyText };
              } else {
                const accessNoPin = resolveAccess(ac, saved.phone, '');
                const roleObj = accessNoPin.role;
                let activePin = '';
                if (roleObj && roleObj.require_pin && roleObj.pin.trim() && !saved.pinVerified) {
                  if (text === roleObj.pin.trim()) {
                    const prevPending = saved.pendingMessage || '';
                    contacts[contactKey] = { phone: saved.phone, pinVerified: true, pendingMessage: '' };
                    writeMap(TG_CONTACTS_KEY, contacts);
                    if (prevPending) {
                      runRes = await runTarget(prevPending, saved.phone, roleObj.pin.trim());
                      replyText = `✅ Verificación en 2 pasos completada (Rol: ${roleObj.name}).\n\n${runRes.reply || runRes.error || 'Flujo ejecutado.'}`;
                    } else {
                      replyText = `✅ Verificación en 2 pasos completada (Rol: ${roleObj.name}). Ya puedes enviar tu consulta.`;
                      runRes = { run_id: rid, status: 'completed', mode: 'showcase', steps: [], reply: replyText };
                    }
                    await sendTg(target.token, chatId, replyText);
                  } else {
                    if (text !== '/start' && !saved.pendingMessage) {
                      contacts[contactKey] = { ...saved, pendingMessage: text };
                      writeMap(TG_CONTACTS_KEY, contacts);
                    }
                    replyText = accessNoPin.denied_message;
                    await sendTg(target.token, chatId, replyText);
                    runRes = { run_id: rid, status: 'awaiting_verification', mode: 'showcase', steps: [], reply: replyText };
                  }
                } else {
                  if (roleObj && roleObj.require_pin) activePin = roleObj.pin.trim();
                  if (text === '/start') {
                    replyText = `Sesión activa con tu número ${saved.phone} (Rol: ${roleObj?.name || 'Visitante'}). Envía tu consulta o escribe /salir para cerrar sesión.`;
                    runRes = { run_id: rid, status: 'completed', mode: 'showcase', steps: [], reply: replyText };
                  } else {
                    runRes = await runTarget(text, saved.phone, activePin);
                    replyText = runRes.reply || runRes.error || 'Flujo ejecutado.';
                  }
                  await sendTg(target.token, chatId, replyText);
                }
              }
            }

            if (cancelled) return;
            await refreshRecords();
            if (!flowId || target.workflow_id === flowId) {
              setChatHistory(prev => [
                ...prev,
                { id: crypto.randomUUID(), sender: 'user', text: `[Telegram @${fromUser}]: ${userLabel}`, time: nowTime() },
                { id: crypto.randomUUID(), sender: 'bot', text: replyText, time: nowTime(), run: runRes, animate: true },
              ]);
            }
          }
        } catch {
          // Keep polling silently on transient network hiccups.
        }
      }
    };

    void pollAll();
    const timer = window.setInterval(() => { void pollAll(); }, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [flows, flowId, name, nodes, edges, backendUrl]);

  async function upload(file?: File) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024 || !/\.(pdf|txt|md|markdown|xlsx|xls|csv)$/i.test(file.name)) {
      setError('Selecciona un archivo PDF, Excel (.xlsx, .xls), CSV, TXT o Markdown (.md) de hasta 5 MB.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      let created: Doc;
      if (!backendUrl && demo) {
        const parsed = await parseDocumentFile(file);
        created = await api<Doc>('/documents', json(parsed), backendUrl);
      } else {
        const body = new FormData();
        body.append('file', file);
        created = await api<Doc>('/documents', { method: 'POST', body }, backendUrl);
      }
      await refreshDocs();
      // Auto-select the newly uploaded document if the active knowledge node has room.
      if (current?.type === 'knowledge') {
        const currentIds = (current.data.config.document_ids as string[]) || [];
        if (currentIds.length < 3 && !currentIds.includes(created.id)) {
          updateConfig('document_ids', [...currentIds, created.id]);
        }
      }
      setNotice('Documento cargado y listo para usar en el flujo.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function inspectDoc(id: string) {
    try {
      const full = await api<StoredDocument>(`/documents/${id}`, undefined, backendUrl);
      setPreviewDoc(full);
      docDialog.current?.showModal();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function removeDoc(id: string) {
    setBusy(true);
    setError('');
    try {
      await api(`/documents/${id}`, { method: 'DELETE' }, backendUrl);
      setNodes(ns => ns.map(n => n.type === 'knowledge' ? { ...n, data: { ...n.data, config: { ...n.data.config, document_ids: ((n.data.config.document_ids as string[]) || []).filter(x => x !== id) } } } : n));
      await refreshDocs();
      setRun(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const activeAgentMode = String(nodes.find(n => n.type === 'agent')?.data.config?.mode ?? 'answer');
  const lowerFlowName = name.toLowerCase();
  const inventoryNode = nodes.find(n => n.type === 'inventory');
  const useStockMessage = inventoryNode && !String(inventoryNode.data.config.stock_table ?? '').trim();
  const stockExample = templates.find(t => t.id === 'restock')?.message;
  const quickPrompts = inventoryNode
    ? (useStockMessage ? (stockExample ? [stockExample] : []) : ['Calcular reposición de hoy'])
    : lowerFlowName.includes('dulces') || lowerFlowName.includes('sandra')
      ? [
          '¿Qué dulces y botanas tienen disponibles para una mesa de 60 personas?',
          '¿Tienen macarons personalizados?',
          'Soy Laura, cotízame Mesa Premium para 60 personas con gomitas enchiladas y papas artesanales para el 2026-12-20, dirección: Av. Insurgentes Sur 850, CDMX',
        ]
      : lowerFlowName.includes('evogym') || lowerFlowName.includes('gimnasio')
        ? (lowerFlowName.includes('corte')
            ? ['Muestra todos los gastos', 'Gastos de hoy en insumos', 'Corte de alimentación']
            : [
                '¿Cuáles son las direcciones, horarios y reglas de EvoGym?',
                '¿Qué planes de membresía tienen y cuánto cuestan?',
                '¿Cuál es el estatus de la membresía de Carlos Méndez y qué membresías están por vencer?',
              ])
        : lowerFlowName.includes('acero')
          ? [
              '¿Cuántas existencias tenemos de Perfil PTR 2x2 y cuánto cuesta?',
              'Compré 15 piezas de Perfil PTR 2x2 por $6000 MXN',
              'Vendí 5 piezas de Perfil PTR 2x2 por $2400 MXN',
              'Hazme el corte diario de hoy',
            ]
          : lowerFlowName.includes('clínica') || lowerFlowName.includes('clinica') || lowerFlowName.includes('dental')
            ? [
                '¿Cuánto cuesta una limpieza dental y qué horarios tiene la Dra. Valeria Soto?',
                'Soy Mariana López, quiero agendar limpieza dental para el viernes a las 11:00 am',
              ]
            : lowerFlowName.includes('soporte') || lowerFlowName.includes('fernando') || lowerFlowName.includes('cursos')
              ? ['¿Qué gastos tenemos registrados en la tabla?', 'Tengo un bloqueo masivo de SSO empresarial en mi cuenta', '¿Cómo descargo mi constancia DC-3?']
              : lowerFlowName.includes('registro crm') || lowerFlowName.includes('clientes y pedidos')
                ? ['cliente: Sofía Ramírez, telefono: 5544332211, servicio: Plan Anual VIP, monto: 4200, estado: Pagado', 'cliente: Constructora Delta, telefono: 5588990011, servicio: Implementación IA, monto: 18500, estado: Anticipo 50%', 'cliente: Marco Polo, telefono: 5511223344, servicio: Consultoría Express, monto: 2400, estado: Pendiente']
                : lowerFlowName.includes('asistente ia con tabla') || lowerFlowName.includes('asistente crm')
                  ? ['¿Qué registros y clientes tenemos guardados en la tabla?', '¿Qué incluye el Plan Anual VIP y cuál es su garantía según el manual?', 'Haz un resumen de los registros guardados con sus montos']
                  : activeAgentMode === 'extract'
                    ? ['Hoy gasté 850 en soldadura', 'Ayer pagué $320 de transporte de acero', 'Hazme el corte de todos los gastos y exporta el Excel']
                    : activeAgentMode === 'query'
                      ? ['Muestra todos los gastos', 'Gastos de hoy en alimentación', 'Corte de insumos']
                      : ['¿Qué tacos tienen y cuánto cuestan?', '¿Hay refresco en inventario?', '¿Qué promociones tienen y qué productos están agotados?'];

  const displayed: Node[] = nodes.map(n => { const m = meta(n.type); const step = run?.steps.find(s => s.node_id === n.id); return {id:n.id, type:'default', position:n.position, measured:measurements[n.id], sourcePosition:Position.Right, targetPosition:Position.Left, data:{label:<div className="flow-node"><span className={`node-icon ${m.color}`}>{m.icon}</span><span className="node-copy"><strong>{displayLabel(n.data.label)}</strong><small>{nodeSubtitle(n, step)}</small></span><span className={`node-status ${step?.status || ''}`}>{step ? (step.status === 'completed' ? '✓' : '!') : '·'}</span></div>}, className:`canvas-node ${selected === n.id ? 'is-selected' : ''} ${running ? 'is-running' : ''}`}; });
  const openFlowPicker = (initialTab: 'templates' | 'saved' = 'templates') => {
    setFlowPickerTab(initialTab);
    setFlowSearch('');
    flowPickerDialog.current?.showModal();
  };
  return <div className="app-shell">
    <header className="topbar">
      <img className="studio-logo" src="/brand/nodaly.webp" alt="Nodaly" width="149" height="40"/>
      <div className="top-divider"/>
      <div className="top-title"><span>Espacio de trabajo</span><strong>Editor visual de flujos</strong></div>
      <div className="top-actions">
        <button className="button secondary" onClick={() => { setBackendInput(backendUrl); ngrokDialog.current?.showModal(); }}><Database size={15} aria-hidden="true"/> {backendUrl ? 'Backend conectado' : 'Conectar ngrok'}</button>
        <button className="button secondary" onClick={() => { presentationDialog.current?.showModal(); setPresentationOpen(true); }}><Presentation size={16} aria-hidden="true"/> Presentación</button>
        <span className={`mode ${mode}`}><i/> {backendUrl ? (mode === 'live' ? 'Backend local + IA' : mode === 'offline' ? 'Backend desconectado' : 'Backend local (ngrok)') : mode === 'showcase' ? (run?.used_llm ? 'OpenRouter conectado' : 'En navegador (Vercel)') : mode === 'demo' ? 'Modo de demostración local' : mode === 'live' ? 'Modo de IA en vivo' : mode === 'offline' ? 'Servidor desconectado' : 'Conectando'}</span>
        <button className="icon-button help" title="Guía rápida y atajos" aria-label="Guía rápida y atajos" onClick={() => helpDialog.current?.showModal()}><CircleHelp size={19}/></button>
      </div>
    </header>

    <dialog ref={ngrokDialog} className="doc-dialog" aria-labelledby="ngrok-title" onClick={e => closeOnBackdrop(e, () => ngrokDialog.current?.close())}>
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">BACKEND LOCAL</span>
            <h2 id="ngrok-title">Conectar backend por ngrok</h2>
          </div>
          <button className="icon-button" aria-label="Cerrar" onClick={() => ngrokDialog.current?.close()}><X size={20}/></button>
        </header>
        <form
          className="doc-dialog-content"
          onSubmit={e => {
            e.preventDefault();
            const clean = backendInput.trim().replace(/\/+$/, '');
            try {
              if (clean) window.localStorage.setItem(BACKEND_URL_KEY, clean);
              else window.localStorage.removeItem(BACKEND_URL_KEY);
            } catch { /* ignore */ }
            setBackendUrl(clean);
            ngrokDialog.current?.close();
            setNotice(clean ? `Conectando con ${clean}…` : 'Volviste al modo navegador.');
          }}
        >
          <p className="field-help" style={{ margin: 0, fontSize: '12px' }}>
            Pega la URL HTTPS que te da ngrok (ejemplo: <code>https://abc123.ngrok-free.app</code>) mientras corres el backend local en el puerto 8000. Déjalo vacío para volver al modo navegador.
          </p>
          <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
            URL del backend (ngrok o localhost)
            <input
              type="url"
              value={backendInput}
              onChange={e => setBackendInput(e.target.value)}
              placeholder="https://tu-tunel.ngrok-free.app"
              style={{ width: '100%', marginTop: '8px', padding: '10px 12px', borderRadius: '10px', border: '1px solid #dce3ec' }}
            />
          </label>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
            {backendUrl && (
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  setBackendInput('');
                  try { window.localStorage.removeItem(BACKEND_URL_KEY); } catch { /* ignore */ }
                  setBackendUrl('');
                  ngrokDialog.current?.close();
                  setNotice('Desconectado del backend; usando modo navegador.');
                }}
              >
                Usar modo navegador
              </button>
            )}
            <button type="submit" className="button primary">Guardar y conectar</button>
          </div>
        </form>
      </div>
    </dialog>

    <dialog ref={presentationDialog} className="presentation-dialog" aria-labelledby="presentation-title" onClose={() => setPresentationOpen(false)} onClick={e => closeOnBackdrop(e, () => presentationDialog.current?.close())}>
      <div className="presentation-content">
        <header className="presentation-toolbar">
          <h2 id="presentation-title">Presentación de Nodaly</h2>
          <button className="icon-button" aria-label="Cerrar presentación" onClick={() => presentationDialog.current?.close()} autoFocus><X size={20} aria-hidden="true"/></button>
        </header>
        {presentationOpen && <iframe src="./presentaciones/nodaly-fepi.html" title="Diapositivas del proyecto Nodaly" sandbox="allow-scripts" allowFullScreen />}
      </div>
    </dialog>

    <dialog
      ref={configDialog}
      className={`doc-dialog config-dialog ${configModal === 'access' || configModal === 'knowledge' || configModal === 'inventory_table' ? 'wide' : 'medium'}`}
      aria-labelledby="config-modal-title"
      onClose={() => setConfigModal(null)}
      onClick={e => closeOnBackdrop(e, () => setConfigModal(null))}
    >
      {current && configModal && (
        <NodeConfigModal
          kind={configModal}
          node={current}
          docs={docs}
          busy={busy}
          isTgActive={Boolean(tgBots.some(b => b.workflow_id === flowId && b.active === 1) || current.data.config?.telegram_active)}
          tgStatus={tgStatus}
          isShowcase={Boolean(!backendUrl && demo)}
          showTgToken={showTgToken}
          setShowTgToken={setShowTgToken}
          update={updateConfig}
          upload={upload}
          inspectDoc={inspectDoc}
          removeDoc={removeDoc}
          activateTelegramFlow={activateTelegramFlow}
          deactivateTelegramFlow={deactivateTelegramFlow}
          onClose={() => setConfigModal(null)}
        />
      )}
    </dialog>

    <dialog ref={docDialog} className="doc-dialog" aria-labelledby="doc-preview-title" onClose={() => setPreviewDoc(null)} onClick={e => closeOnBackdrop(e, () => docDialog.current?.close())}>
      {previewDoc && (
        <div className="doc-dialog-body">
          <header className="doc-dialog-head">
            <div>
              <span className="section-kicker">{previewDoc.kind.toUpperCase()}</span>
              <h2 id="doc-preview-title">{previewDoc.name}</h2>
            </div>
            <button className="icon-button" aria-label="Cerrar vista previa" onClick={() => docDialog.current?.close()} autoFocus><X size={20}/></button>
          </header>
          <div className="doc-dialog-content">
            {previewDoc.sections.map((sec, idx) => (
              <section key={idx} className="doc-section">
                <h3>{sec.label}</h3>
                {sec.rows?.length ? (
                  <div className="doc-table-wrap">
                    <table className="doc-table">
                      <thead>
                        <tr>{Object.keys(sec.rows[0]).map(col => <th key={col}>{col}</th>)}</tr>
                      </thead>
                      <tbody>
                        {sec.rows.map((row, rIdx) => (
                          <tr key={rIdx}>{Object.keys(sec.rows![0]).map(col => <td key={col}>{row[col] ?? ''}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <pre className="doc-pre">{sec.text}</pre>
                )}
              </section>
            ))}
          </div>
        </div>
      )}
    </dialog>

    <dialog ref={flowPickerDialog} className="doc-dialog config-dialog wide" aria-labelledby="flow-picker-title" onClick={e => closeOnBackdrop(e, () => flowPickerDialog.current?.close())}>
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">GALERÍA DE FLUJOS</span>
            <h2 id="flow-picker-title">Plantillas y flujos guardados</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              className="button secondary"
              onClick={() => { createBlankFlow(); flowPickerDialog.current?.close(); }}
            >
              <FilePlus2 size={14}/> Nuevo flujo
            </button>
            <button className="icon-button" aria-label="Cerrar" onClick={() => flowPickerDialog.current?.close()}><X size={20}/></button>
          </div>
        </header>
        <div className="doc-dialog-content">
          <div className="kb-toolbar">
            <div className="kb-tabs" role="tablist" aria-label="Tipo de flujos">
              <button type="button" role="tab" aria-selected={flowPickerTab === 'templates'} className={flowPickerTab === 'templates' ? 'active' : ''} onClick={() => setFlowPickerTab('templates')}>
                <Sparkles size={14}/> Plantillas ({templates.length})
              </button>
              <button type="button" role="tab" aria-selected={flowPickerTab === 'saved'} className={flowPickerTab === 'saved' ? 'active' : ''} onClick={() => setFlowPickerTab('saved')}>
                <Layers size={14}/> Guardados ({flows.length})
              </button>
            </div>
            <label className="kb-search" aria-label="Buscar flujos">
              <Search size={14}/>
              <input
                type="search"
                value={flowSearch}
                onChange={e => setFlowSearch(e.target.value)}
                placeholder="Buscar por nombre o descripción…"
              />
              {flowSearch && (
                <button type="button" className="icon-button" style={{ padding: '2px' }} aria-label="Limpiar búsqueda" onClick={() => setFlowSearch('')}>
                  <X size={13}/>
                </button>
              )}
            </label>
          </div>

          {(() => {
            const list = flowPickerTab === 'templates' ? templates : flows;
            const q = flowSearch.trim().toLowerCase();
            const filtered = list.filter(f =>
              !q ||
              displayLabel(f.name).toLowerCase().includes(q) ||
              (f.description || '').toLowerCase().includes(q),
            );
            if (!filtered.length) {
              return (
                <div className="kb-empty">
                  {list.length === 0
                    ? 'Aún no tienes flujos guardados. Edita una plantilla o crea uno nuevo y pulsa Guardar.'
                    : 'Ningún flujo coincide con tu búsqueda.'}
                </div>
              );
            }
            return (
              <div className="doc-grid-scroll" style={{ maxHeight: '360px' }}>
                <div className="flow-grid">
                  {filtered.map(f => {
                    const isSaved = flowPickerTab === 'saved';
                    const isCurrent = isSaved ? flowId === f.id : (!flowId && displayLabel(name) === displayLabel(f.name));
                    const isTgActive = isSaved && (tgBots.some(b => b.workflow_id === f.id && b.active === 1) || Boolean(f.nodes.find(n => n.type === 'message')?.data.config?.telegram_active));
                    return (
                      <button
                        key={f.id}
                        type="button"
                        className={`flow-card ${isCurrent ? 'is-current' : ''}`}
                        onClick={() => { load(f, isSaved); flowPickerDialog.current?.close(); }}
                      >
                        <div className="flow-card-head">
                          <strong>{displayLabel(f.name)}</strong>
                          {isCurrent && <span className="summary-pill">Activo</span>}
                        </div>
                        {f.description && <p className="flow-card-desc">{f.description}</p>}
                        <div className="flow-card-meta">
                          <span className="summary-pill">{f.nodes.length} nodos</span>
                          {isTgActive && <span className="summary-pill is-ok">Telegram activo</span>}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </dialog>

    <dialog ref={helpDialog} className="doc-dialog config-dialog medium" aria-labelledby="help-dialog-title" onClick={e => closeOnBackdrop(e, () => helpDialog.current?.close())}>
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">GUÍA DEL ESTUDIO</span>
            <h2 id="help-dialog-title">Cómo usar Nodaly y atajos</h2>
          </div>
          <button className="icon-button" aria-label="Cerrar" onClick={() => helpDialog.current?.close()}><X size={20}/></button>
        </header>
        <div className="doc-dialog-content">
          <div className="help-steps">
            <div className="help-step">
              <strong>1. Arma o elige tu flujo</strong>
              <p>Abre <b>Flujos</b> para cargar una plantilla de negocio, o agrega nodos desde la biblioteca izquierda y conéctalos en el lienzo.</p>
            </div>
            <div className="help-step">
              <strong>2. Configura cada nodo</strong>
              <p>Haz clic en un nodo para ver sus opciones en el inspector, o <b>doble clic</b> sobre el nodo para abrir su editor amplio.</p>
            </div>
            <div className="help-step">
              <strong>3. Prueba y conecta Telegram</strong>
              <p>Usa el simulador tipo WhatsApp con las sugerencias rápidas, y cuando esté listo activa tu token de Telegram desde el nodo <b>Recibir mensaje</b>.</p>
            </div>
          </div>
          <div>
            <div className="subblock-head"><strong><Keyboard size={14}/> Atajos de teclado</strong></div>
            <div className="kbd-list">
              <div><span>Guardar flujo</span><kbd className="kbd-key">Ctrl + S</kbd></div>
              <div><span>Abrir editor del nodo</span><kbd className="kbd-key">Doble clic</kbd></div>
              <div><span>Eliminar nodo o conexión</span><kbd className="kbd-key">Supr / Backspace</kbd></div>
              <div><span>Cerrar ventana modal</span><kbd className="kbd-key">Esc</kbd></div>
            </div>
          </div>
        </div>
      </div>
    </dialog>

    <nav className="studio-shortcuts" aria-label="Secciones del estudio"><a href="#lienzo">Lienzo</a><a href="#biblioteca">Nodos</a><a href="#inspector">Inspector</a><a href="#pruebas">Pruebas</a></nav>
    <main className="workspace">
      <aside id="biblioteca" className={`library panel ${busy ? 'editing-disabled' : ''}`} aria-disabled={busy}>
        <div className="sidebar-heading"><div><h2>Biblioteca de nodos</h2></div><span className="count">{kinds.length}</span></div>
        <p className="muted">Selecciona un nodo para añadirlo al lienzo.</p>
        <div className="library-list">{kinds.map(k => <button key={k.type} className="library-item" onClick={() => addNode(k.type)}><span className={`node-icon ${k.color}`}>{k.icon}</span><span><strong>{k.label}</strong><small>{k.description}</small></span><Plus className="add-icon" size={17}/></button>)}</div>
        <div className="library-tip"><Save size={18} aria-hidden="true"/><div><strong>Personaliza y guarda</strong><p>Conecta tus nodos, configura cada paso y pulsa Guardar para conservar tu flujo.</p></div></div>
      </aside>

      <section className="center">
        <div id="lienzo" className="canvas-toolbar">
          <div>
            <div className="breadcrumb">
              <label htmlFor="flow-name">Nombre del flujo</label>
              {dirty && <span className="unsaved-badge">Sin guardar</span>}
            </div>
            <input id="flow-name" aria-label="Nombre del flujo" className="workflow-name" disabled={busy} value={displayLabel(name)} onChange={e=>{ setName(e.target.value); setDirty(true); }} />
          </div>
          <div className="toolbar-actions">
            <button type="button" className="button secondary" disabled={busy} onClick={() => openFlowPicker('templates')}><FolderOpen size={15}/> Flujos</button>
            <button className="button secondary" onClick={save} disabled={busy || !nodes.length}><Save size={16}/> Guardar{dirty && <span className="save-dot" aria-hidden="true"/>}</button>
            <button
              className="button primary"
              disabled={busy || !nodes.length}
              onClick={() => {
                if (message.trim()) {
                  void execute();
                } else {
                  setTab('chat');
                  setNotice('Escribe un mensaje o elige una sugerencia para probar tu flujo.');
                  document.getElementById('pruebas')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  requestAnimationFrame(() => chatInputRef.current?.focus());
                }
              }}
            >
              <Play size={15} fill="currentColor"/> {running ? 'Ejecutando…' : 'Probar'}
            </button>
          </div>
        </div>

        <div className="canvas-wrap" ref={canvasRef}>
          <div className="canvas-caption"><span className="live-dot"/> Tu lienzo <span className="caption-detail">· Arrastra para mover, conecta puntos o haz doble clic para editar</span></div>
          {nodes.length === 0 && (
            <div className="canvas-empty">
              <Sparkles size={26}/>
              <strong>Tu lienzo está vacío</strong>
              <p>Elige una plantilla lista para usar o agrega tu primer nodo desde la biblioteca izquierda.</p>
              <div className="canvas-empty-actions">
                <button type="button" className="button primary" onClick={() => openFlowPicker('templates')}><FolderOpen size={14}/> Explorar plantillas</button>
                <button type="button" className="button secondary" onClick={() => addNode('message')}><Plus size={14}/> Agregar Recibir mensaje</button>
              </div>
            </div>
          )}
          <ReactFlow
            ariaLabelConfig={ariaLabels}
            nodes={displayed}
            edges={edges.map(edge => ({...edge, animated: running, ariaLabel: `Conexión de ${displayLabel(nodes.find(n => n.id === edge.source)?.data.label || edge.source)} a ${displayLabel(nodes.find(n => n.id === edge.target)?.data.label || edge.target)}`})) as Edge[]}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_,n)=>setSelected(n.id)}
            onNodeDoubleClick={(_, n) => {
              setSelected(n.id);
              const target = nodes.find(item => item.id === n.id);
              if (target) {
                const modal = primaryModalForNode(target.type);
                if (modal) setConfigModal(modal);
              }
            }}
            onPaneClick={()=>setSelected('')}
            nodesDraggable={!busy}
            nodesConnectable={!busy}
            elementsSelectable={!busy}
            deleteKeyCode={busy ? null : ['Backspace','Delete']}
            minZoom={0.2}
          >
            <FitCanvas version={fitVersion} container={canvasRef}/><Background gap={24} size={1.3} color="#c7c2d8"/><Controls showInteractive={false}/>
          </ReactFlow>
          <div className="canvas-footer"><span><span className="live-dot"/> {nodes.length} nodos</span><span>{edges.length} conexiones</span></div>
        </div>

        <div id="pruebas" className="test-panel panel">
          <div className="test-heading">
            <div>
              <span className="test-symbol">{tab === 'chat' ? <MessageCircle size={17}/> : tab === 'records' ? <Database size={17}/> : tab === 'notifications' ? <Bell size={17}/> : <Zap size={17}/>}</span>
              <div>
                <h2>{tab === 'chat' ? 'Simulador de chat (WhatsApp)' : tab === 'records' ? 'Registros guardados' : tab === 'notifications' ? 'Notificaciones y reportes del dueño' : 'Detalle técnico del flujo'}</h2>
                <p>{tab === 'chat' ? 'Habla con el bot conectado a tus nodos y documentos.' : tab === 'notifications' ? 'Cotizaciones y gastos confirmados listos para exportar a Excel o PDF.' : 'Inspecciona el estado paso a paso o revisa los registros.'}</p>
              </div>
            </div>
            <div className="tabs">
              <button aria-pressed={tab==='chat'} className={tab==='chat'?'active':''} onClick={()=>setTab('chat')}>Chat WhatsApp</button>
              <button aria-pressed={tab==='notifications'} className={tab==='notifications'?'active':''} onClick={()=>setTab('notifications')}>Notificaciones{notifications.length ? ` (${notifications.length})` : ''}</button>
              <button aria-pressed={tab==='records'} className={tab==='records'?'active':''} onClick={()=>{setTab('records'); refreshRecords().catch(e=>setError(e.message));}}>Registros</button>
              <button aria-pressed={tab==='test'} className={tab==='test'?'active':''} onClick={()=>setTab('test')}>Detalle</button>
            </div>
          </div>

          {tab === 'chat' ? (
            <div className="wa-shell">
              <div className="wa-topbar">
                <img className="wa-avatar" src="/brand/nodaly-icon.png" width="32" height="32" alt=""/>
                <div className="wa-peer">
                  <strong>{displayLabel(name)} · Bot</strong>
                  <small>{running ? 'escribiendo…' : run?.used_llm ? `en línea · OpenRouter (${run.llm_model})` : 'en línea · conectado al flujo'}</small>
                </div>
                {chatHistory.length > 0 && (
                  <button className="wa-clear" style={{ marginLeft: 'auto' }} onClick={() => { setChatHistory([]); setSimPin(''); setSimPendingMsg(''); setSimPinInput(''); }} title="Limpiar chat">Limpiar</button>
                )}
              </div>

              {quickPrompts.length > 0 && (
                <div className="wa-suggestions" aria-label="Sugerencias rápidas">
                  <span className="wa-suggestions-label">Sugerencias:</span>
                  {quickPrompts.map(q => (
                    <button key={q} type="button" className="wa-suggestion-chip" title={q} disabled={busy || !nodes.length} onClick={() => execute(false, q)}>
                      {useStockMessage ? 'Probar con datos de ejemplo' : q}
                    </button>
                  ))}
                </div>
              )}

              {accessConfig.enabled && (
                <div className="wa-identity-bar">
                  <span className="wa-identity-label"><Shield size={13}/> Simular usuario:</span>
                  <select
                    aria-label="Usuario simulado"
                    value={simIdentity}
                    onChange={e => { setSimIdentity(e.target.value); setSimPin(''); setSimPendingMsg(''); setSimPinInput(''); }}
                  >
                    <option value="unregistered">Número no registrado</option>
                    {accessConfig.users.map(u => {
                      const roleName = accessConfig.roles.find(r => r.id === u.role_id)?.name || u.role_id;
                      return <option key={u.id} value={u.id}>{u.name || 'Usuario'} · {roleName} ({u.phone || 'sin tel.'})</option>;
                    })}
                    <option value="custom">Otro número…</option>
                  </select>
                  {simIdentity === 'custom' && (
                    <input
                      type="text"
                      className="wa-identity-phone"
                      value={simCustomPhone}
                      onChange={e => { setSimCustomPhone(e.target.value); setSimPin(''); setSimPendingMsg(''); }}
                      placeholder="+52 55 1234 5678"
                    />
                  )}
                  {simPin && <span className="wa-pin-ok">PIN verificado</span>}
                </div>
              )}

              <div className="wa-messages" ref={chatScrollRef}>
                {!chatHistory.length ? (
                  <div className="wa-empty">
                    <MessageCircle size={22}/>
                    <p>{useStockMessage ? 'Pega tres columnas desde Excel: Producto, Existencias y Mínimo. También puedes separar los valores con punto y coma.' : 'Envía un mensaje o haz clic en una sugerencia para conversar con el bot usando tus nodos conectados.'}</p>
                  </div>
                ) : (
                  chatHistory.map(item => (
                    <div key={item.id} className={`wa-row ${item.sender}`}>
                      <div className={`wa-bubble ${item.sender} ${item.isError ? 'is-error' : ''}`}>
                        {item.sender === 'bot' ? (
                          <StreamingMarkdown
                            text={item.text}
                            animate={item.animate}
                            onStreamTick={() => {
                              if (chatScrollRef.current) {
                                chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
                              }
                            }}
                          />
                        ) : (
                          <p>{item.text}</p>
                        )}
                        {item.run?.preview && item.run.status !== 'error' && (
                          <div className="wa-card">
                            {Object.entries(item.run.preview).map(([k, v]) => (
                              <div key={k}><span>{displayField(k)}</span><b>{k === 'category' ? displayCategory(String(v)) : String(v)}</b></div>
                            ))}
                            {item.run.status === 'awaiting_confirmation' && run?.run_id === item.run.run_id && (
                              <button className="button primary wa-confirm" disabled={busy} onClick={() => execute(true)}>Confirmar registro</button>
                            )}
                          </div>
                        )}
                        {item.run?.stock_update && (
                          <div className="wa-card">
                            <div><span>Inventario actualizado</span><b>{item.run.stock_update.producto}</b></div>
                            <div>
                              <span>Existencias</span>
                              <b>{item.run.stock_update.anterior} → {item.run.stock_update.nuevo} {item.run.stock_update.unidad || 'piezas'} ({item.run.stock_update.estado})</b>
                            </div>
                          </div>
                        )}
                        {item.run?.report && (
                          <div className="wa-card">
                            <div><span>Movimientos</span><b>{item.run.report.count}</b></div>
                            {item.run.report.ingresos !== undefined && item.run.report.egresos !== undefined ? (
                              <>
                                <div><span>Ingresos</span><b>+${item.run.report.ingresos}</b></div>
                                <div><span>Egresos</span><b>-${item.run.report.egresos}</b></div>
                                <div><span>Balance neto</span><b>${item.run.report.balance}</b></div>
                              </>
                            ) : (
                              <div><span>Total</span><b>${item.run.report.total}</b></div>
                            )}
                            {item.run.report.groups.map(g => (
                              <div key={g.category}><span>{displayCategory(g.category)} ({g.count})</span><b>${g.total}</b></div>
                            ))}
                          </div>
                        )}
                        {item.run?.status === 'awaiting_verification' && run?.run_id === item.run.run_id && (
                          <form
                            className="wa-pin-form"
                            onSubmit={e => {
                              e.preventDefault();
                              if (!simPinInput.trim()) return;
                              void execute(false, simPendingMsg || lastSubmittedMessage || 'Hola', simPinInput.trim());
                            }}
                          >
                            <input
                              type="password"
                              value={simPinInput}
                              onChange={e => setSimPinInput(e.target.value)}
                              placeholder="Ingresa tu PIN de acceso"
                              aria-label="PIN de verificación"
                            />
                            <button type="submit" className="button primary" disabled={busy || !simPinInput.trim()}>Verificar PIN</button>
                          </form>
                        )}
                        {item.sender === 'bot' && item.run && (
                          <div className="wa-badges">
                            {item.run.access?.enabled && (
                              <span className={`wa-role-badge ${item.run.access.allowed ? 'ok' : 'deny'}`}>
                                {item.run.access.allowed ? <Shield size={10}/> : <Lock size={10}/>}
                                {item.run.access.allowed
                                  ? `Rol: ${item.run.access.role_name || 'Autorizado'}`
                                  : item.run.status === 'awaiting_verification'
                                    ? 'Verificación 2 pasos'
                                    : 'Acceso restringido'}
                              </span>
                            )}
                            {!item.isError && item.run.used_llm && <span className="wa-llm-badge"><Sparkles size={10}/> OpenRouter</span>}
                            {item.run.export_file && (
                              <>
                                <button
                                  type="button"
                                  className="wa-doc-btn"
                                  onClick={() => {
                                    const ef = item.run!.export_file!;
                                    if (ef.format === 'xlsx') {
                                      exportRowsToExcel(ef.rows, ef.filename, 'Datos');
                                    } else {
                                      exportPrintPdf(
                                        ef.title || name,
                                        `Generado a las ${item.time} desde ${name}`,
                                        [{ label: 'Flujo', value: name }, { label: 'Archivo', value: `${ef.filename}.pdf` }],
                                        ef.summary || item.text,
                                        {
                                          badge: ef.owner_copy ? 'COPIA CLIENTE' : 'REPORTE OFICIAL',
                                          rows: ef.rows,
                                          extraSections: ef.extra_sections,
                                        },
                                      );
                                    }
                                  }}
                                >
                                  <Download size={11}/> {item.run.export_file.format === 'xlsx' ? `Descargar Excel (${item.run.export_file.filename}.xlsx)` : item.run.export_file.owner_copy ? 'Descargar PDF (Cliente)' : `Descargar PDF (${item.run.export_file.filename}.pdf)`}
                                </button>
                                {item.run.export_file.format === 'pdf' && item.run.export_file.owner_copy && (
                                  <button
                                    type="button"
                                    className="wa-doc-btn"
                                    onClick={() => {
                                      const ef = item.run!.export_file!;
                                      exportPrintPdf(
                                        `${ef.title || name} (Copia Dueño)`,
                                        `Respaldo interno · ${item.time}`,
                                        [{ label: 'Flujo', value: name }, { label: 'Uso', value: 'Archivo del dueño' }],
                                        ef.summary || item.text,
                                        {
                                          badge: 'COPIA DUEÑO · ARCHIVO INTERNO',
                                          rows: ef.rows,
                                          extraSections: ef.extra_sections,
                                        },
                                      );
                                    }}
                                  >
                                    <FileText size={11}/> PDF Dueño
                                  </button>
                                )}
                              </>
                            )}
                            {!!item.run.sources?.length && (
                              <span className="wa-sources">
                                Fuentes: {item.run.sources.map(s => `${displayLabel(s.name)}${s.page ? ` (pág. ${s.page})` : s.sheet ? ` (${s.sheet})` : ''}`).join(' · ')}
                              </span>
                            )}
                          </div>
                        )}
                        <span className="wa-meta">
                          {item.sender === 'bot' && (
                            <button
                              type="button"
                              className="wa-copy-btn"
                              title="Copiar respuesta"
                              aria-label="Copiar respuesta"
                              onClick={() => {
                                void navigator.clipboard?.writeText(item.text).then(() => {
                                  setCopiedMsgId(item.id);
                                  window.setTimeout(() => setCopiedMsgId(cur => (cur === item.id ? '' : cur)), 1800);
                                }).catch(() => {});
                              }}
                            >
                              {copiedMsgId === item.id ? <><Check size={10}/> Copiado</> : <><Copy size={10}/> Copiar</>}
                            </button>
                          )}
                          <span>{item.time}{item.sender === 'user' ? ' ✓✓' : ''}</span>
                        </span>
                      </div>
                    </div>
                  ))
                )}
                {running && (
                  <div className="wa-row bot">
                    <div className="wa-bubble bot wa-typing" aria-label="El bot está escribiendo">
                      <span className="wa-dot"/><span className="wa-dot"/><span className="wa-dot"/>
                    </div>
                  </div>
                )}
              </div>

              <form className="wa-composer" onSubmit={e => { e.preventDefault(); execute(); }}>
                {useStockMessage ? <textarea
                  ref={el => { chatInputRef.current = el; }}
                  aria-label="Tabla de inventario" rows={3} maxLength={12000} disabled={busy}
                  value={message} onChange={e => setMessage(e.target.value)}
                  placeholder={'Producto;Existencias;Mínimo\nCafé;2;6'}
                /> : <input
                  ref={el => { chatInputRef.current = el; }}
                  aria-label="Mensaje de chat"
                  disabled={busy || !nodes.length}
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  placeholder={inventoryNode ? 'Escribe «Revisar inventario»' : 'Escribe un mensaje como en WhatsApp…'}
                />}
                <button type="submit" className="button primary" disabled={busy || !nodes.length || !message.trim()}>
                  <Send size={14}/> Enviar
                </button>
              </form>
            </div>
          ) : tab === 'test' ? (
            <div className="test-content">
              <div className="message-input">
                <label htmlFor="message">Tu mensaje</label>
                <textarea id="message" disabled={busy} value={message} onChange={e=>{setMessage(e.target.value); setRun(null);}} placeholder="Escribe un mensaje para probar tu flujo…" rows={2}/>
                <button className="button primary" onClick={()=>execute()} disabled={busy || !nodes.length || !message.trim()}><Play size={14} fill="currentColor"/> {running ? 'Ejecutando…' : 'Ejecutar prueba'}</button>
              </div>
              <div className="result">
                {run ? (
                  <>
                    <div className="result-title">
                      <span className={`result-badge ${runPresentation(run.status).tone}`}>{run.status === 'completed' ? <Check size={14}/> : run.status === 'error' ? <X size={14}/> : '!'}</span>
                      <strong>{displayStatus(run.status)}</strong>
                      <span>{run.used_llm ? `OpenRouter (${run.llm_model})` : run.mode === 'showcase' ? 'Motor local' : run.mode === 'demo' ? 'Demostración local' : 'IA en vivo'}</span>
                    </div>
                    {run.reply && renderMarkdownBlocks(run.reply)}
                    {run.preview && run.status !== 'error' && (
                      <div className="preview">
                        <strong>{runPresentation(run.status).confirm ? 'Revisar antes de guardar' : 'Registro completado'}</strong>
                        {Object.entries(run.preview).map(([k,v])=><div key={k}><span>{displayField(k)}</span><b>{k === 'category' ? displayCategory(String(v)) : String(v)}</b></div>)}
                        {runPresentation(run.status).confirm && <button className="button primary" disabled={busy} onClick={()=>execute(true)}>Confirmar registro</button>}
                      </div>
                    )}
                    {run.report && (
                      <div className="preview">
                        <strong>{displayLabel(String(nodes.find(n=>n.type==='report')?.data.config.title || 'Informe'))} · {run.report.count} registros</strong>
                        <div><span>Total</span><b>{run.report.total}</b></div>
                        {run.report.groups.map(g=><div key={g.category}><span>{displayCategory(g.category)} ({g.count})</span><b>{g.total}</b></div>)}
                      </div>
                    )}
                    {!!run.sources?.length && <p className="sources">Fuentes: {run.sources.map(s=>`${displayLabel(s.name)}${s.page ? `, página ${s.page}` : s.sheet ? `, hoja ${s.sheet}` : ''}`).join(' · ')}</p>}
                    {run.steps.map(s=><details key={s.node_id}><summary>{displayLabel(nodes.find(n=>n.id===s.node_id)?.data.label || s.node_id)} · {displayStatus(s.status)}</summary><pre>{typeof s.output === 'string' ? s.output : JSON.stringify(displayOutput(s.output),null,2)}</pre></details>)}
                  </>
                ) : (
                  <div className="empty-result"><span>✦</span><div><strong>Todo listo</strong><p>Ejecuta una prueba para ver el resultado aquí.</p></div></div>
                )}
              </div>
            </div>
          ) : tab === 'notifications' ? (
            <div className="records">
              <div className="export-bar">
                <button
                  className="button secondary"
                  disabled={!notifications.length}
                  onClick={() => exportRowsToExcel(
                    notifications.map(n => ({ Hora: n.time, Tipo: n.kind, Flujo: n.flowName, Detalle: n.summary, 'Cliente/Categoría': n.customerOrCategory, Monto: n.amount })),
                    'notificaciones_nodaly.xlsx',
                    'Notificaciones',
                  )}
                >
                  <Download size={14}/> Exportar Excel (.xlsx)
                </button>
                <button
                  className="button secondary"
                  disabled={!notifications.length}
                  onClick={() => exportPrintPdf(
                    'Reporte de Notificaciones — Nodaly',
                    `Total de eventos: ${notifications.length}`,
                    [{ label: 'Fecha', value: new Date().toLocaleDateString() }],
                    notifications.map(n => `[${n.time}] ${n.kind} (${n.amount}) — ${n.customerOrCategory}\n${n.summary}`).join('\n\n---\n\n'),
                  )}
                >
                  <FileText size={14}/> Exportar PDF
                </button>
                {notifications.length > 0 && (
                  <button
                    className="button secondary"
                    onClick={() => { setNotifications([]); try { window.localStorage.removeItem(NOTIFICATIONS_KEY); } catch { /* ignore */ } }}
                  >
                    Limpiar
                  </button>
                )}
              </div>
              {notifications.length ? (
                <table>
                  <thead><tr><th>Hora</th><th>Tipo</th><th>Detalle</th><th>Monto</th><th>Copia</th></tr></thead>
                  <tbody>
                    {notifications.map(n => (
                      <tr key={n.id}>
                        <td>{n.time}</td>
                        <td><strong>{n.kind}</strong><br/><small>{n.customerOrCategory}</small></td>
                        <td>{n.summary}</td>
                        <td><b>{n.amount}</b></td>
                        <td>
                          <button
                            className="wa-doc-btn"
                            onClick={() => exportPrintPdf(
                              `${n.kind} — ${n.flowName}`,
                              `Registrado a las ${n.time}`,
                              [{ label: 'Cliente / Categoría', value: n.customerOrCategory }, { label: 'Monto', value: n.amount }],
                              n.summary,
                              {
                                badge: 'COPIA DUEÑO · ARCHIVO INTERNO',
                                rows: n.rows,
                                extraSections: n.extraSections,
                              },
                            )}
                          >
                            <Download size={11}/> PDF Dueño
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>Aún no hay notificaciones. Genera una cotización en Mesa de Dulces o confirma un gasto de obra para verlos aquí.</p>
              )}
            </div>
          ) : (
            <div className="records">
              {(() => {
                const colsList = [...new Set(['expenses', ...records.map(r => r.collection || 'expenses'), ...nodes.filter(n => n.type === 'register' || n.type === 'query').map(n => String(n.data.config?.collection || 'expenses')).filter(c => c && c !== 'all')])];
                const filteredRecords = recordsFilter === 'all'
                  ? records
                  : records.filter(r => (r.collection || 'expenses').toLowerCase() === recordsFilter.toLowerCase());
                const dynamicKeys = [...new Set(filteredRecords.flatMap(r => r.data ? Object.keys(r.data) : ['concept', 'category', 'amount']))];
                const exportable = filteredRecords.map((r): Record<string, string | number> => {
                  if (r.data) {
                    const row: Record<string, string | number> = { Tabla: r.collection || 'registro', Fecha: r.date };
                    for (const [k, v] of Object.entries(r.data)) row[k] = String(v ?? '');
                    return row;
                  }
                  return { Tabla: r.collection || 'expenses', Fecha: r.date, Concepto: r.concept, Categoría: displayCategory(r.category), Importe: Number(r.amount) };
                });
                return <>
                  <div className="export-bar">
                    <select aria-label="Filtrar tabla" value={recordsFilter} onChange={e => setRecordsFilter(e.target.value)} style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #dce3ec', fontSize: '12px' }}>
                      <option value="all">Todas las tablas ({records.length})</option>
                      {colsList.map(col => <option key={col} value={col}>{col === 'expenses' ? 'Gastos (expenses)' : col}</option>)}
                    </select>
                    <button
                      className="button secondary"
                      disabled={!filteredRecords.length}
                      onClick={() => exportRowsToExcel(exportable, `registros_${recordsFilter}_nodaly.xlsx`, 'Registros')}
                    >
                      <Download size={14}/> Exportar Excel (.xlsx)
                    </button>
                    <button
                      className="button secondary"
                      disabled={!filteredRecords.length}
                      onClick={() => exportPrintPdf(
                        `Registros (${recordsFilter}) — Nodaly`,
                        `${filteredRecords.length} registros guardados`,
                        [{ label: 'Tabla', value: recordsFilter }],
                        filteredRecords.map(r => r.data ? `• [${r.collection || 'registro'}] ${Object.entries(r.data).map(([k, v]) => `${k}: ${String(v ?? '')}`).join(' | ')}` : `• ${r.date} | ${r.concept} (${displayCategory(r.category)}) — $${r.amount}`).join('\n'),
                      )}
                    >
                      <FileText size={14}/> Exportar PDF
                    </button>
                  </div>
                  {filteredRecords.length ? (
                    <table>
                      <thead>
                        <tr>
                          <th>Tabla</th>
                          <th>Fecha</th>
                          {dynamicKeys.filter(k => k !== 'date' && k !== 'fecha').map(k => <th key={k}>{displayField(k)}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRecords.map(r => (
                          <tr key={r.id}>
                            <td><small>{r.collection || 'expenses'}</small></td>
                            <td>{r.date}</td>
                            {dynamicKeys.filter(k => k !== 'date' && k !== 'fecha').map(k => {
                              const raw = r.data ? r.data[k] : (r as Record<string, unknown>)[k];
                              return <td key={k}>{k === 'category' ? displayCategory(String(raw ?? '')) : String(raw ?? '—')}</td>;
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : <p>Aún no hay registros en esta tabla.</p>}
                </>;
              })()}
            </div>
          )}
        </div>
      </section>

      <aside id="inspector" className={`inspector panel ${busy ? 'editing-disabled' : ''}`} aria-disabled={busy}>
        <div className="inspector-head"><div><span className="section-kicker">CONFIGURACIÓN DEL NODO</span><h2>{current ? 'Configurar nodo' : 'Selecciona un nodo'}</h2></div>{current && <button className="icon-button" aria-label="Cerrar configuración del nodo" onClick={()=>setSelected('')}><X size={18}/></button>}</div>
        {current ? <>
          <div className="selected-card"><span className={`node-icon ${meta(current.type).color}`}>{meta(current.type).icon}</span><div><strong>{displayLabel(current.data.label)}</strong><small>{meta(current.type).description}</small></div><span className="selected-dot"/></div>
          <div className="settings">
            <label>Nombre del nodo<input value={displayLabel(current.data.label)} onChange={e=>{ setNodes(ns=>ns.map(n=>n.id===selected?{...n,data:{...n.data,label:e.target.value}}:n)); setDirty(true); }}/></label>
            <p className="settings-intro">{current.type === 'knowledge' ? 'Sube un PDF, Excel, Markdown (.md) o vincula registros guardados.' : current.type === 'agent' ? 'Elige la tarea, el modelo de OpenRouter y las instrucciones del agente.' : 'Personaliza cómo funciona este paso en tu flujo.'}</p>
            <Settings
              node={current}
              docs={docs}
              records={records}
              nodes={nodes}
              update={updateConfig}
              busy={busy}
              isTgActive={Boolean(tgBots.some(b => b.workflow_id === flowId && b.active === 1) || current.data.config?.telegram_active)}
              tgStatus={tgStatus}
              onOpenModal={setConfigModal}
            />
            <div className="inspector-actions">
              <button type="button" className="duplicate-button" onClick={() => duplicateNode(selected)}><Copy size={14}/> Duplicar nodo</button>
              <button className="delete-button" onClick={()=>{setNodes(ns=>ns.filter(n=>n.id!==selected));setEdges(es=>es.filter(e=>e.source!==selected&&e.target!==selected));setSelected('');setRun(null);setDirty(true);}}><Trash2 size={15}/> Eliminar nodo</button>
            </div>
          </div>
        </> : <div className="empty-inspector"><span>✧</span><p>Selecciona un nodo en el lienzo para ver su configuración.</p></div>}
        <div className="inspector-foot"><BookOpen size={16}/><span>{showcase ? 'Tus flujos y archivos se guardan automáticamente en este navegador al pulsar Guardar.' : <>Los cambios se guardan al seleccionar <strong>Guardar</strong>.</>}</span></div>
      </aside>
    </main>
    {(error || notice) && <div role="status" className={`toast ${error?'error':''}`}><span>{error || notice}</span><button aria-label="Cerrar mensaje" onClick={()=>{setError('');setNotice('');}}><X size={16}/></button></div>}
  </div>;
}

function NodeConfigModal({
  kind,
  node,
  docs,
  busy,
  isTgActive,
  tgStatus,
  isShowcase,
  showTgToken,
  setShowTgToken,
  update,
  upload,
  inspectDoc,
  removeDoc,
  activateTelegramFlow,
  deactivateTelegramFlow,
  onClose,
}: {
  kind: 'telegram' | 'access' | 'knowledge' | 'agent_instructions' | 'inventory_table';
  node: FlowNode;
  docs: Doc[];
  busy: boolean;
  isTgActive: boolean;
  tgStatus: string;
  isShowcase: boolean;
  showTgToken: boolean;
  setShowTgToken: React.Dispatch<React.SetStateAction<boolean>>;
  update: (k: string, v: unknown) => void;
  upload: (f?: File) => void;
  inspectDoc: (id: string) => void;
  removeDoc: (id: string) => void;
  activateTelegramFlow: (t?: string) => void;
  deactivateTelegramFlow: () => void;
  onClose: () => void;
}) {
  const c: Config = node.data.config;
  const value = (k: string) => String(c[k] ?? '');
  const [kbTab, setKbTab] = useState<'docs' | 'text'>('docs');
  const [docSearch, setDocSearch] = useState('');
  const [docFilter, setDocFilter] = useState<'all' | 'excel' | 'pdf' | 'text' | 'selected'>('all');

  if (kind === 'telegram') {
    const token = value('telegram_token');
    const botUsername = value('telegram_bot_username');
    return (
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">CANAL EN VIVO (USO REAL)</span>
            <h2 id="config-modal-title">Configurar Bot de Telegram</h2>
          </div>
          <button className="icon-button" aria-label="Cerrar" onClick={onClose}><X size={20}/></button>
        </header>
        <div className="doc-dialog-content">
          <div className="channel-tabs" role="group" aria-label="Canal en vivo">
            <button type="button" className="active" onClick={() => update('channel', 'telegram')}>
              <Send size={14}/> Telegram {isTgActive ? '· Activo' : ''}
            </button>
            <button type="button" disabled title="Próximamente">
              <MessageCircle size={14}/> WhatsApp (Pronto)
            </button>
          </div>
          <label>Token del Bot (@BotFather)
            <div className="token-input-row">
              <input
                type={showTgToken ? 'text' : 'password'}
                value={token}
                onChange={e => update('telegram_token', e.target.value)}
                placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
              />
              <button
                type="button"
                className="icon-button"
                aria-label={showTgToken ? 'Ocultar token' : 'Mostrar token'}
                onClick={() => setShowTgToken(s => !s)}
              >
                {showTgToken ? <EyeOff size={16}/> : <Eye size={16}/>}
              </button>
            </div>
            <span className="field-help">Al activar, Nodaly guarda el token con este flujo y lo mantiene activo en Telegram sin desactivar el simulador web.</span>
          </label>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={c.telegram_auto_confirm !== false}
              onChange={e => update('telegram_auto_confirm', e.target.checked)}
            />
            <span>Confirmar registros automáticamente desde Telegram</span>
          </label>
          {(isTgActive || botUsername || tgStatus) && (
            <div className={`tg-status-pill ${isTgActive ? 'is-live' : ''}`}>
              <span className="live-dot"/>
              <div>
                <strong>{tgStatus || (isTgActive ? `Activo en @${botUsername || 'bot'}` : `Vinculado: @${botUsername}`)}</strong>
                <small>{isTgActive ? (isShowcase ? 'Escuchando en vivo desde este navegador mientras la pestaña esté abierta.' : 'Activo en segundo plano en tu servidor local aunque cambies de flujo o cierres la pestaña.') : 'Pulsa Guardar y activar para encender este flujo en Telegram.'}</small>
              </div>
            </div>
          )}
          <div className="modal-foot">
            <div className="tg-actions">
              <button type="button" className="button primary" disabled={busy || !token.trim()} onClick={() => activateTelegramFlow(token)}>
                {isTgActive ? 'Actualizar en Telegram' : 'Guardar y activar en Telegram'}
              </button>
              {isTgActive && (
                <button type="button" className="button secondary" disabled={busy} onClick={() => deactivateTelegramFlow()}>
                  Desactivar
                </button>
              )}
            </div>
            <button type="button" className="button secondary" onClick={onClose}>Listo</button>
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'access') {
    const ac: AccessControlConfig = normalizeAccessControl(c.access_control);
    const updateAccess = (next: AccessControlConfig) => update('access_control', next);
    const updateRole = (roleId: string, patch: Partial<AccessRole>) => {
      updateAccess({ ...ac, roles: ac.roles.map(r => r.id === roleId ? { ...r, ...patch } : r) });
    };
    const toggleRoleDoc = (role: AccessRole, docId: string) => {
      const exists = role.allowed_document_ids.includes(docId);
      const nextDocs = exists ? role.allowed_document_ids.filter(d => d !== docId) : [...role.allowed_document_ids, docId];
      updateRole(role.id, { allowed_document_ids: nextDocs });
    };
    const addRole = () => {
      const id = `rol-${crypto.randomUUID().slice(0, 6)}`;
      updateAccess({
        ...ac,
        roles: [
          ...ac.roles,
          { id, name: `Rol ${ac.roles.length + 1}`, allow_knowledge: true, allow_write: false, allow_reports: false, allowed_document_ids: [], allowed_collections: [], blocked_topics: '', require_pin: false, pin: '' },
        ],
      });
    };
    const removeRole = (roleId: string) => {
      if (ac.roles.length <= 1) return;
      const nextRoles = ac.roles.filter(r => r.id !== roleId);
      const fallbackRoleId = nextRoles[0].id;
      updateAccess({
        ...ac,
        roles: nextRoles,
        guest_role_id: ac.guest_role_id === roleId ? fallbackRoleId : ac.guest_role_id,
        users: ac.users.map(u => u.role_id === roleId ? { ...u, role_id: fallbackRoleId } : u),
      });
    };
    const addUser = () => {
      updateAccess({
        ...ac,
        users: [...ac.users, { id: `usr-${crypto.randomUUID().slice(0, 6)}`, name: '', phone: '', role_id: ac.roles[0]?.id || 'cliente' }],
      });
    };
    const updateUser = (userId: string, patch: Partial<AccessUser>) => {
      updateAccess({ ...ac, users: ac.users.map(u => u.id === userId ? { ...u, ...patch } : u) });
    };
    const removeUser = (userId: string) => {
      updateAccess({ ...ac, users: ac.users.filter(u => u.id !== userId) });
    };

    return (
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">SEGURIDAD Y PERMISOS</span>
            <h2 id="config-modal-title">Control de acceso, roles y teléfonos</h2>
          </div>
          <button className="icon-button" aria-label="Cerrar" onClick={onClose}><X size={20}/></button>
        </header>
        <div className="doc-dialog-content">
          <div className="modal-top-bar">
            <label className="check-inline">
              <input
                type="checkbox"
                checked={ac.enabled}
                onChange={e => updateAccess({ ...ac, enabled: e.target.checked })}
              />
              <span>Activar restricción por roles y teléfono</span>
            </label>
            <label>Si escribe un número no registrado
              <select
                value={ac.unknown_policy}
                onChange={e => updateAccess({ ...ac, unknown_policy: e.target.value === 'guest_role' ? 'guest_role' : 'deny' })}
              >
                <option value="deny">Bloquear acceso</option>
                <option value="guest_role">Asignar rol limitado</option>
              </select>
            </label>
            {ac.unknown_policy === 'deny' ? (
              <label>Mensaje de acceso denegado
                <input
                  type="text"
                  maxLength={500}
                  value={ac.denied_message}
                  onChange={e => updateAccess({ ...ac, denied_message: e.target.value })}
                />
              </label>
            ) : (
              <label>Rol para usuarios no registrados
                <select value={ac.guest_role_id} onChange={e => updateAccess({ ...ac, guest_role_id: e.target.value })}>
                  {ac.roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
            )}
          </div>

          <div className="modal-grid-2">
            <section className="modal-col">
              <div className="subblock-head">
                <strong><Shield size={13}/> Roles ({ac.roles.length})</strong>
                <button type="button" className="mini-btn" onClick={addRole}><Plus size={12}/> Agregar rol</button>
              </div>
              <div className="roles-list">
                {ac.roles.map(role => (
                  <div key={role.id} className="role-card">
                    <div className="role-card-top">
                      <input type="text" value={role.name} maxLength={80} onChange={e => updateRole(role.id, { name: e.target.value })} aria-label="Nombre del rol"/>
                      {ac.roles.length > 1 && (
                        <button type="button" className="icon-button" title="Eliminar rol" onClick={() => removeRole(role.id)}><Trash2 size={14}/></button>
                      )}
                    </div>
                    <div className="role-perms">
                      <label className="check-inline"><input type="checkbox" checked={role.allow_knowledge} onChange={e => updateRole(role.id, { allow_knowledge: e.target.checked })}/><span>Conocimiento</span></label>
                      <label className="check-inline"><input type="checkbox" checked={role.allow_write} onChange={e => updateRole(role.id, { allow_write: e.target.checked })}/><span>Registrar</span></label>
                      <label className="check-inline"><input type="checkbox" checked={role.allow_reports} onChange={e => updateRole(role.id, { allow_reports: e.target.checked })}/><span>Reportes</span></label>
                    </div>
                    {docs.length > 0 && (
                      <div className="doc-scope">
                        <small>Documentos autorizados ({role.allowed_document_ids.length ? `${role.allowed_document_ids.length} seleccionados` : 'todos'}):</small>
                        <div className="doc-chips">
                          {docs.map(d => {
                            const checked = role.allowed_document_ids.includes(d.id);
                            return (
                              <label key={d.id} className={`doc-chip ${checked ? 'is-on' : ''}`}>
                                <input type="checkbox" checked={checked} onChange={() => toggleRoleDoc(role, d.id)}/>
                                <span>{d.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <label>Temas prohibidos (separados por coma)
                      <input type="text" maxLength={500} value={role.blocked_topics} onChange={e => updateRole(role.id, { blocked_topics: e.target.value })} placeholder="salarios, nomina, claves"/>
                    </label>
                    <div className="pin-row">
                      <label className="check-inline">
                        <input type="checkbox" checked={role.require_pin} onChange={e => updateRole(role.id, { require_pin: e.target.checked })}/>
                        <span><Lock size={12}/> Pedir PIN (2 pasos)</span>
                      </label>
                      {role.require_pin && (
                        <input type="password" className="pin-input" maxLength={32} value={role.pin} onChange={e => updateRole(role.id, { pin: e.target.value })} placeholder="PIN (ej. 4820)"/>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="modal-col">
              <div className="subblock-head">
                <strong><Phone size={13}/> Usuarios autorizados ({ac.users.length})</strong>
                <button type="button" className="mini-btn" onClick={addUser}><Plus size={12}/> Agregar usuario</button>
              </div>
              <div className="users-list">
                {ac.users.length === 0 ? (
                  <p className="field-help">Agrega teléfonos autorizados (ej. +52 55 1234 5678) y asígnales un rol.</p>
                ) : (
                  ac.users.map(u => (
                    <div key={u.id} className="user-row">
                      <input type="text" value={u.name} maxLength={100} onChange={e => updateUser(u.id, { name: e.target.value })} placeholder="Nombre" aria-label="Nombre de usuario"/>
                      <input type="text" value={u.phone} maxLength={40} onChange={e => updateUser(u.id, { phone: e.target.value })} placeholder="+52 55 1234 5678" aria-label="Teléfono"/>
                      <select value={u.role_id} onChange={e => updateUser(u.id, { role_id: e.target.value })} aria-label="Rol del usuario">
                        {ac.roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                      <button type="button" className="icon-button" title="Quitar usuario" onClick={() => removeUser(u.id)}><Trash2 size={14}/></button>
                    </div>
                  ))
                )}
              </div>
              <div className="hint">
                <strong>Verificación automática en Telegram</strong>
                <p>Al escribir por primera vez en Telegram, el bot pedirá tocar el botón nativo <em>"Compartir mi número de teléfono"</em> (anti-suplantación). Quien quiera cambiar de cuenta puede enviar <code>/salir</code>.</p>
              </div>
            </section>
          </div>

          <div className="modal-foot">
            <span className="field-help">Los cambios se aplican al instante en el simulador. Pulsa Guardar en el lienzo para persistirlos.</span>
            <button type="button" className="button primary" onClick={onClose}>Listo</button>
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'knowledge') {
    const ids = (c.document_ids as string[]) || [];
    const selectedDocs = ids.map(id => docs.find(d => d.id === id)).filter((d): d is Doc => Boolean(d));
    const getExt = (dname: string) => {
      const m = dname.toLowerCase().match(/\.([a-z0-9]+)$/);
      return m ? m[1] : 'txt';
    };
    const getKindGroup = (dname: string): 'excel' | 'pdf' | 'text' => {
      const ext = getExt(dname);
      if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return 'excel';
      if (ext === 'pdf') return 'pdf';
      return 'text';
    };
    const formatSize = (chars: number) => (chars >= 1000 ? `${(chars / 1000).toFixed(1)}k car.` : `${chars} car.`);
    const q = docSearch.trim().toLowerCase();
    const filteredDocs = docs.filter(d => {
      if (q && !d.name.toLowerCase().includes(q)) return false;
      if (docFilter === 'selected') return ids.includes(d.id);
      if (docFilter !== 'all') return getKindGroup(d.name) === docFilter;
      return true;
    });
    const toggleDoc = (docId: string) => {
      if (ids.includes(docId)) {
        update('document_ids', ids.filter(id => id !== docId));
      } else if (ids.length < 3) {
        update('document_ids', [...ids, docId]);
      }
    };
    const hasCustomText = Boolean(value('text').trim());

    return (
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">BASE DE CONOCIMIENTO</span>
            <h2 id="config-modal-title">Fuentes, documentos y texto</h2>
          </div>
          <button className="icon-button" aria-label="Cerrar" onClick={onClose}><X size={20}/></button>
        </header>
        <div className="doc-dialog-content">
          <div className="kb-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={kbTab === 'docs'} className={kbTab === 'docs' ? 'active' : ''} onClick={() => setKbTab('docs')}>
              <FileText size={14}/> Documentos ({ids.length}/3)
            </button>
            <button type="button" role="tab" aria-selected={kbTab === 'text'} className={kbTab === 'text' ? 'active' : ''} onClick={() => setKbTab('text')}>
              <BookOpen size={14}/> Texto adicional {hasCustomText ? '· Activo' : ''}
            </button>
          </div>

          {kbTab === 'docs' ? (
            <>
              <div className="kb-selected-bar">
                <span className="kb-selected-label">Conectados ({ids.length}/3):</span>
                {selectedDocs.length ? (
                  <div className="kb-selected-pills">
                    {selectedDocs.map(d => (
                      <span key={d.id} className="kb-sel-pill">
                        <span className="kb-sel-name" title={d.name}>{d.name}</span>
                        <button type="button" title="Ver contenido" aria-label={`Ver ${d.name}`} onClick={() => inspectDoc(d.id)}><Eye size={12}/></button>
                        <button type="button" title="Quitar de este nodo" aria-label={`Quitar ${d.name}`} onClick={() => toggleDoc(d.id)}><X size={12}/></button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="field-help">Selecciona hasta 3 archivos abajo para conectarlos.</span>
                )}
              </div>

              <div className="kb-toolbar">
                <div className="kb-search">
                  <Search size={14}/>
                  <input
                    type="text"
                    value={docSearch}
                    onChange={e => setDocSearch(e.target.value)}
                    placeholder="Buscar documento por nombre…"
                    aria-label="Buscar documento"
                  />
                  {docSearch && (
                    <button type="button" className="icon-button" aria-label="Limpiar búsqueda" onClick={() => setDocSearch('')}><X size={13}/></button>
                  )}
                </div>
                <div className="kb-filters">
                  {([
                    ['all', `Todos (${docs.length})`],
                    ['excel', 'Excel/CSV'],
                    ['pdf', 'PDF'],
                    ['text', 'MD/TXT'],
                    ['selected', `Activos (${ids.length})`],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`kb-filter-pill ${docFilter === key ? 'active' : ''}`}
                      onClick={() => setDocFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="button secondary kb-upload-btn">
                  <Upload size={14}/> Subir archivo
                  <input type="file" accept=".pdf,.txt,.md,.markdown,.xlsx,.xls,.csv,application/pdf,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" disabled={busy} onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }}/>
                </label>
              </div>

              <div className="doc-grid-scroll">
                {filteredDocs.length ? (
                  <div className="doc-grid">
                    {filteredDocs.map(d => {
                      const isSel = ids.includes(d.id);
                      const isLocked = !isSel && ids.length >= 3;
                      const ext = getExt(d.name);
                      const grp = getKindGroup(d.name);
                      return (
                        <div
                          key={d.id}
                          role="button"
                          tabIndex={0}
                          aria-pressed={isSel}
                          aria-disabled={isLocked}
                          className={`doc-card ${isSel ? 'is-selected' : ''} ${isLocked ? 'is-locked' : ''}`}
                          onClick={() => !isLocked && toggleDoc(d.id)}
                          onKeyDown={e => {
                            if ((e.key === 'Enter' || e.key === ' ') && !isLocked) {
                              e.preventDefault();
                              toggleDoc(d.id);
                            }
                          }}
                        >
                          <span className={`doc-ext ${grp}`}>{ext.toUpperCase()}</span>
                          <div className="doc-card-info">
                            <strong title={d.name}>{d.name}</strong>
                            <small>{formatSize(d.text_length)}</small>
                          </div>
                          <div className="doc-card-actions" onClick={e => e.stopPropagation()}>
                            <button type="button" className="icon-button" title="Ver contenido extraído" aria-label={`Ver ${d.name}`} onClick={() => inspectDoc(d.id)} disabled={busy}><Eye size={14}/></button>
                            <button type="button" className="icon-button" title="Eliminar documento" aria-label={`Eliminar ${d.name}`} onClick={() => removeDoc(d.id)} disabled={busy}><Trash2 size={14}/></button>
                          </div>
                          <span className={`doc-check ${isSel ? 'is-on' : ''}`}>{isSel ? <Check size={13}/> : ''}</span>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="kb-empty">
                    <p>{docs.length ? 'No hay documentos que coincidan con tu búsqueda o filtro.' : 'Aún no se han cargado documentos.'}</p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <label>Texto adicional y reglas de negocio
              <textarea rows={11} value={value('text')} onChange={e => update('text', e.target.value)} placeholder="Pega aquí políticas, horarios, reglas o notas extra para tu asistente…"/>
              <span className="field-help">Este texto se combina con los documentos conectados y la tabla de registros seleccionada.</span>
            </label>
          )}

          <div className="modal-foot">
            <span className="field-help">Máximo 3 documentos por nodo · Puedes previsualizar cualquiera con el ícono del ojo.</span>
            <button type="button" className="button primary" onClick={onClose}>Listo</button>
          </div>
        </div>
      </div>
    );
  }

  if (kind === 'agent_instructions') {
    return (
      <div className="doc-dialog-body">
        <header className="doc-dialog-head">
          <div>
            <span className="section-kicker">AGENTE DE IA</span>
            <h2 id="config-modal-title">Instrucciones y comportamiento</h2>
          </div>
          <button className="icon-button" aria-label="Cerrar" onClick={onClose}><X size={20}/></button>
        </header>
        <div className="doc-dialog-content">
          <label>Prompt / instrucciones del agente
            <textarea rows={11} value={value('instructions')} onChange={e => update('instructions', e.target.value)} placeholder="Ej. Responde como asesor amable, desglosa precios, pide fecha y dirección antes de confirmar…"/>
          </label>
          <div className="hint">
            <strong>Consejo</strong>
            <p>Describe el tono de voz, los datos que debe pedir antes de confirmar un registro y qué reglas debe respetar de tus documentos.</p>
          </div>
          <div className="modal-foot">
            <span className="field-help">Compatible con OpenRouter y el motor local de respaldo.</span>
            <button type="button" className="button primary" onClick={onClose}>Listo</button>
          </div>
        </div>
      </div>
    );
  }

  // inventory_table
  const rawTable = value('stock_table');
  const parsedRows = rawTable
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => l.split(/\t|;/).map(s => s.trim()))
    .filter(cells => cells.length === 3 && cells[0].toLowerCase() !== 'producto');

  return (
    <div className="doc-dialog-body">
      <header className="doc-dialog-head">
        <div>
          <span className="section-kicker">LEER INVENTARIO</span>
          <h2 id="config-modal-title">Tabla de existencias y mínimos</h2>
        </div>
        <button className="icon-button" aria-label="Cerrar" onClick={onClose}><X size={20}/></button>
      </header>
      <div className="doc-dialog-content">
        <div className="modal-grid-2">
          <section className="modal-col">
            <label>Datos (Producto;Existencias;Mínimo)
              <textarea
                className="mono-textarea"
                rows={11}
                maxLength={12000}
                value={rawTable}
                onChange={e => update('stock_table', e.target.value)}
                placeholder={'Producto;Existencias;Mínimo\nCafé en grano;3;8\nLeche;14;12'}
              />
              <span className="field-help">Pega 3 columnas desde Excel o separa con punto y coma. Si queda vacío, leerá la tabla desde el mensaje del chat.</span>
            </label>
          </section>
          <section className="modal-col">
            <div className="subblock-head"><strong>Vista previa ({parsedRows.length} productos)</strong></div>
            {parsedRows.length ? (
              <div className="doc-table-wrap">
                <table className="doc-table inv-preview-table">
                  <thead><tr><th>Producto</th><th>Stock</th><th>Mínimo</th><th>Estado</th></tr></thead>
                  <tbody>
                    {parsedRows.map(([prod, stock, min], idx) => {
                      const s = Number(stock);
                      const m = Number(min);
                      const low = Number.isFinite(s) && Number.isFinite(m) && s < m;
                      return (
                        <tr key={idx} className={low ? 'is-low' : ''}>
                          <td>{prod}</td>
                          <td>{stock}</td>
                          <td>{min}</td>
                          <td>{low ? `Reponer (${m - s})` : 'OK'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="field-help">Aún no hay filas fijas; el flujo usará la tabla que envíes en el chat.</p>
            )}
          </section>
        </div>
        <div className="modal-foot">
          <span className="field-help">Guarda el flujo para conservar esta tabla entre sesiones.</span>
          <button type="button" className="button primary" onClick={onClose}>Listo</button>
        </div>
      </div>
    </div>
  );
}

function Settings({node, docs, records, nodes, update, busy, isTgActive, tgStatus, onOpenModal}: {node:FlowNode; docs:Doc[]; records:RecordItem[]; nodes:FlowNode[]; update:(k:string,v:unknown)=>void; busy:boolean; isTgActive:boolean; tgStatus:string; onOpenModal:(kind: 'telegram' | 'access' | 'knowledge' | 'agent_instructions' | 'inventory_table')=>void}) {
  const c: Config = node.data.config; const value = (k:string) => String(c[k] ?? '');
  const knownCollections = [...new Set(['expenses', ...records.map(r => r.collection || 'expenses'), ...nodes.filter(n => n.type === 'register' || n.type === 'query').map(n => String(n.data.config?.collection || 'expenses')).filter(col => col && col !== 'all')])];

  if (node.type === 'inventory') {
    const rawTable = value('stock_table').trim();
    const rowCount = rawTable ? rawTable.split('\n').map(l => l.trim()).filter(l => l && !l.toLowerCase().startsWith('producto')).length : 0;
    return (
      <div className="summary-card">
        <div className="summary-card-head">
          <strong>Tabla de existencias</strong>
          <span className="summary-pill">{rowCount ? `${rowCount} productos` : 'Desde mensaje'}</span>
        </div>
        <p className="summary-card-meta">
          {rowCount ? 'Conteo fijo guardado en este nodo para calcular reposición.' : 'Si está vacía, leerá las filas directamente del chat.'}
        </p>
        <button type="button" className="button secondary" disabled={busy} onClick={() => onOpenModal('inventory_table')}>
          <SlidersHorizontal size={14}/> Editar tabla de existencias
        </button>
      </div>
    );
  }
  if (node.type === 'restock') return <div className="hint"><strong>Lista de compra</strong><p>Conecta Leer inventario antes de este nodo. Para cada producto por debajo del mínimo, calcula las unidades que faltan. Conecta Exportar archivo para descargar la lista.</p></div>;
  if (node.type === 'stock_sync') return <>
    <label>Tabla de inventario a actualizar
      <input
        value={value('inventory_collection') || 'inventario_acero'}
        onChange={e => update('inventory_collection', e.target.value)}
        placeholder="inventario_acero"
      />
      <span className="field-help">Conecta Registrar información antes de este nodo. Las compras (Egreso) suman existencias y las ventas (Ingreso) las descuentan al confirmar.</span>
    </label>
    <div className="hint"><strong>Sincronización atómica</strong><p>El inventario solo se modifica cuando confirmas el movimiento. En cortes diarios se omite automáticamente para generar el PDF.</p></div>
  </>;
  if (node.type === 'message') {
    const token = value('telegram_token');
    const botUsername = value('telegram_bot_username');
    const ac: AccessControlConfig = normalizeAccessControl(c.access_control);

    return <>
      <div className="sim-always-on">
        <span className="live-dot"/>
        <div>
          <strong>Simulador web siempre activo</strong>
          <small>Prueba aquí en cualquier momento sin desconectar Telegram.</small>
        </div>
      </div>

      <div className="summary-card">
        <div className="summary-card-head">
          <strong><Send size={13}/> Telegram en vivo</strong>
          <span className={`summary-pill ${isTgActive ? 'is-ok' : ''}`}>{isTgActive ? 'Activo' : token.trim() ? 'Configurado' : 'Sin conectar'}</span>
        </div>
        <p className="summary-card-meta">
          {tgStatus || (isTgActive ? `Bot activo: @${botUsername || 'telegram'}` : botUsername ? `Bot vinculado: @${botUsername}` : 'Conecta tu bot de @BotFather para recibir mensajes reales.')}
        </p>
        <button type="button" className="button secondary" disabled={busy} onClick={() => onOpenModal('telegram')}>
          <SlidersHorizontal size={14}/> Configurar Telegram
        </button>
      </div>

      <div className="summary-card">
        <div className="summary-card-head">
          <strong><Shield size={13}/> Control de acceso y roles</strong>
          <span className={`summary-pill ${ac.enabled ? 'is-ok' : ''}`}>{ac.enabled ? 'Activo' : 'Abierto'}</span>
        </div>
        <label className="check-inline">
          <input
            type="checkbox"
            checked={ac.enabled}
            onChange={e => {
              if (e.target.checked && !c.access_control) {
                update('access_control', { ...defaultAccessControl(), enabled: true });
              } else {
                update('access_control', { ...ac, enabled: e.target.checked });
              }
            }}
          />
          <span>Restringir por roles y teléfono</span>
        </label>
        {ac.enabled && (
          <>
            <p className="summary-card-meta">
              {ac.roles.length} roles · {ac.users.length} teléfonos · {ac.unknown_policy === 'guest_role' ? 'Invitado limitado' : 'Bloquear desconocidos'}
            </p>
            <button type="button" className="button secondary" disabled={busy} onClick={() => onOpenModal('access')}>
              <SlidersHorizontal size={14}/> Gestionar roles y usuarios
            </button>
          </>
        )}
      </div>
    </>;
  }

  if (node.type === 'knowledge') {
    const ids = (c.document_ids as string[]) || [];
    const activeDocNames = ids.map(id => docs.find(d => d.id === id)?.name).filter(Boolean) as string[];
    const hasText = Boolean(value('text').trim());
    return <>
      <label>Tabla de registros conectada
        <select value={value('include_collection')} onChange={e => update('include_collection', e.target.value)}>
          <option value="">Ninguna tabla</option>
          <option value="all">Todas las tablas guardadas</option>
          {knownCollections.map(col => <option key={col} value={col}>{col === 'expenses' ? 'Gastos (expenses)' : col}</option>)}
        </select>
      </label>
      <div className="summary-card">
        <div className="summary-card-head">
          <strong><FileText size={13}/> Fuentes y documentos</strong>
          <span className="summary-pill">{ids.length}/3 activos</span>
        </div>
        {activeDocNames.length > 0 ? (
          <div className="summary-pills">
            {activeDocNames.map(dname => <span key={dname} className="summary-pill">{dname}</span>)}
          </div>
        ) : (
          <p className="summary-card-meta">Ningún documento seleccionado.</p>
        )}
        {hasText && <p className="summary-card-meta">+ Incluye texto adicional de contexto.</p>}
        <button type="button" className="button secondary" disabled={busy} onClick={() => onOpenModal('knowledge')}>
          <Upload size={14}/> Gestionar fuentes y documentos
        </button>
      </div>
    </>;
  }
  if (node.type === 'agent') {
    const instr = value('instructions').trim();
    return <>
      <label>Tarea del agente
        <select value={value('mode')} onChange={e=>update('mode',e.target.value)}>
          <option value="answer">Responder con la base de conocimiento</option>
          <option value="extract">Extraer datos para registro</option>
          <option value="query">Extraer filtros de consulta</option>
        </select>
      </label>
      {(value('mode') === 'answer' || value('mode') === 'extract') && (
        <label>Modelo de OpenRouter
          <select value={value('model') || 'openai/gpt-4o-mini'} onChange={e=>update('model',e.target.value)}>
            <option value="openai/gpt-4o-mini">GPT-4o mini (rápido)</option>
            <option value="google/gemini-2.0-flash-001">Gemini 2.0 Flash</option>
            <option value="anthropic/claude-3.5-haiku">Claude 3.5 Haiku</option>
            <option value="meta-llama/llama-3.3-70b-instruct">Llama 3.3 70B</option>
          </select>
        </label>
      )}
      {value('mode') === 'answer' && (
        <label>Especialidad si conecta con Registrar
          <select value={value('intent_mode')} onChange={e=>update('intent_mode',e.target.value)}>
            <option value="">Automático según tabla</option>
            <option value="quote">Cotizaciones (fecha y dirección)</option>
            <option value="cashflow">Caja e inventario (ingresos/egresos)</option>
            <option value="booking">Agenda de citas</option>
          </select>
        </label>
      )}
      <div className="summary-card">
        <div className="summary-card-head">
          <strong><Sparkles size={13}/> Instrucciones del agente</strong>
          <span className="summary-pill">{instr ? `${instr.length} car.` : 'Vacío'}</span>
        </div>
        <p className="summary-preview">{instr || 'Sin instrucciones personalizadas.'}</p>
        <button type="button" className="button secondary" disabled={busy} onClick={() => onOpenModal('agent_instructions')}>
          <SlidersHorizontal size={14}/> Editar instrucciones
        </button>
      </div>
    </>;
  }
  if (node.type === 'reply') {
    const regNode = nodes.find(n => n.type === 'register');
    const regFields = String(regNode?.data.config?.fields ?? '').trim();
    const hints = regFields ? regFields.split(/[,;\n]+/).map(s => `{${s.trim()}}`).filter(s => s !== '{}').join(', ') : '{concept}, {amount}, {date}, {output}';
    return <>
      <label>Plantilla de respuesta<textarea rows={5} value={value('template')} onChange={e=>update('template',e.target.value)} placeholder="Deja este campo vacío para usar el resultado anterior."/><span className="field-help">Variables disponibles: {hints}</span></label>
    </>;
  }
  if (node.type === 'register') return <>
    <label>Nombre de la tabla / colección
      <input list="nodaly-collections" value={value('collection') || 'expenses'} onChange={e=>update('collection',e.target.value)} placeholder="expenses, clientes, pedidos, citas…"/>
      <datalist id="nodaly-collections">
        {knownCollections.map(col => <option key={col} value={col}/>)}
        <option value="clientes"/><option value="pedidos"/><option value="inventario"/><option value="citas"/>
      </datalist>
    </label>
    <label>Campos a registrar (separados por coma)
      <input value={value('fields')} onChange={e=>update('fields',e.target.value)} placeholder="Ej. nombre, telefono, producto, monto"/>
      <span className="field-help">Déjalo vacío en la tabla <code>expenses</code> para usar el formato clásico de gastos (fecha, concepto, categoría, importe).</span>
    </label>
  </>;
  if (node.type === 'query') return <>
    <label>Tabla / colección a consultar
      <input list="nodaly-query-collections" value={value('collection') || 'expenses'} onChange={e=>update('collection',e.target.value)} placeholder="expenses, all, clientes…"/>
      <datalist id="nodaly-query-collections">
        <option value="all"/>
        {knownCollections.map(col => <option key={col} value={col}/>)}
      </datalist>
    </label>
    <label>Período<select value={value('period')} onChange={e=>update('period',e.target.value)}><option value="all">Todo el tiempo</option><option value="today">Hoy</option><option value="week">Esta semana</option><option value="month">Este mes</option></select></label>
    <label>Categoría o filtro de búsqueda
      <input list="nodaly-query-cats" value={value('category')} onChange={e=>update('category',e.target.value)} placeholder="Todas (o escribe un término/categoría)"/>
      <datalist id="nodaly-query-cats">
        {['food','transport','supplies','utilities','other'].map(category=><option key={category} value={category}>{displayCategory(category)}</option>)}
      </datalist>
    </label>
    <p className="field-help">Puedes consultar cualquier tabla y conectarla a un Agente IA para usar sus datos como base de conocimiento.</p>
  </>;
  if (node.type === 'export') return <>
    <label>Formato de exportación<select value={value('format') || 'xlsx'} onChange={e=>update('format',e.target.value)}><option value="xlsx">Excel (.xlsx)</option><option value="pdf">Documento PDF</option></select></label>
    <label>Cuándo generar el archivo
      <select value={value('trigger_mode') || 'auto'} onChange={e=>update('trigger_mode',e.target.value)}>
        <option value="auto">Al confirmar cotización o al pedir el corte</option>
        <option value="on_cut">Solo cuando se pida el corte / reporte</option>
        <option value="always">En cada ejecución confirmada</option>
      </select>
    </label>
    <label>Nombre del archivo<input value={value('filename')} onChange={e=>update('filename',e.target.value)} placeholder="reporte-nodaly"/></label>
    <label>Título del documento<input value={value('title')} onChange={e=>update('title',e.target.value)} placeholder="Reporte Nodaly"/></label>
    <div className="hint"><strong>Exportación controlada</strong><p>El archivo se genera solo cuando se confirma el registro/cotización o cuando pides el corte acumulado.</p></div>
  </>;
  return <>
    <label>Título del informe<input value={displayLabel(value('title'))} onChange={e=>update('title',e.target.value)}/></label>
    <label>Campo numérico a sumar<input value={value('amount_field') || 'amount'} onChange={e=>update('amount_field',e.target.value)} placeholder="amount, monto, total…"/></label>
    <label>Agrupar por campo<input list="nodaly-group-by" value={value('group_by') || 'category'} onChange={e=>update('group_by',e.target.value)} placeholder="category, none, vendedor…"/>
      <datalist id="nodaly-group-by"><option value="category"/><option value="none"/></datalist>
    </label>
  </>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><ReactFlowProvider><App/></ReactFlowProvider></React.StrictMode>);
