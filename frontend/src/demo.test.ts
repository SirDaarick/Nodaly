import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { createDemo } from './demo';
import { parseSpreadsheetBuffer } from './documents';
import type { FlowEdge, FlowNode } from './model';
import type fixture from './demo-templates.json';

describe('browser showcase', () => {
  it('keeps the knowledge, extraction, and reporting templates available', async () => {
    const api = createDemo();
    const templates = await api('/templates') as typeof fixture;
    expect(templates.map(({ id }: { id: string }) => id)).toEqual(['assistant', 'capture', 'report', 'restock']);
    const run = (id: string, confirm = false, message?: string) => {
      const template = templates.find((flow: { id: string }) => flow.id === id)!;
      return api('/run', { body: JSON.stringify({ ...template, ...(message ? { message } : {}), run_id: id, confirm }) });
    };

    const assistantRes = await run('assistant') as { status: string; mode: string; reply: string; sources: { name: string }[] };
    expect(assistantRes).toMatchObject({ status: 'completed', mode: 'showcase' });
    expect(assistantRes.reply).toContain('Taco al pastor');
    expect(assistantRes.sources.length).toBeGreaterThan(0);

    expect(await run('capture')).toMatchObject({ status: 'awaiting_confirmation' });
    expect(await run('capture', true)).toMatchObject({ status: 'completed' });
    expect(await run('report')).toMatchObject({ report: { count: 3, total: '48.75' } });
    expect(await createDemo()('/records')).toHaveLength(2);
  });

  it('turns stock counts into a purchase list and rejects invalid sheets', async () => {
    const api = createDemo();
    const templates = await api('/templates') as { id: string; nodes: FlowNode[]; edges: FlowEdge[] }[];
    const flow = templates.find(t => t.id === 'restock')!;
    expect(flow).toBeDefined();
    const run = (message: string) => api('/run', { body: JSON.stringify({ ...flow, message, run_id: 'stock-test' }) });
    const result = await run('Producto\tExistencias\tMínimo\nCafé\t2\t6\nTé\t5\t5\nPan\t8\t4');
    expect(result).toMatchObject({ status: 'completed', reply: expect.stringContaining('Café: 4'), export_file: {
      rows: [{ Producto: 'Café', Existencias: 2, Mínimo: 6, Comprar: 4 }],
    } });
    for (const bad of ['Café;2;6\nTé;-1;4', 'Café;2;6\ncafé;1;3']) {
      const rejected = await run(bad);
      expect(rejected).toMatchObject({ status: 'error', error: expect.stringContaining('2') });
      expect(rejected).not.toHaveProperty('export_file');
    }
    Object.assign(flow.nodes.find(n => n.type === 'inventory')!.data.config, { stock_table: 'Café;6;6' });
    expect(await run('Revisar')).toMatchObject({ reply: 'No necesitas reponer productos.', export_file: { rows: [] } });
    flow.nodes = flow.nodes.filter(n => n.type !== 'inventory');
    flow.edges = flow.edges.filter(e => ![e.source, e.target].includes('inventory'));
    flow.edges.push({ id: 'bad', source: 'message', target: 'restock' });
    expect(await run('Revisar')).toMatchObject({ status: 'error', error: expect.stringContaining('Leer inventario') });
  });

  it('parses an Excel spreadsheet, uploads it, and answers inventory questions', async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      { Producto: 'Café americano', Precio: '$35', Stock: '0', Estado: 'Agotado' },
      { Producto: 'Croissant', Precio: '$40', Stock: '15', Estado: 'Disponible' },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario');
    const buffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const parsed = parseSpreadsheetBuffer(buffer, 'cafeteria.xlsx');
    expect(parsed.kind).toBe('excel');
    expect(parsed.sections[0]?.rows).toHaveLength(2);

    const api = createDemo();
    const uploaded = await api('/documents', { method: 'POST', body: JSON.stringify(parsed) }) as { id: string; name: string };
    expect(uploaded.name).toBe('cafeteria.xlsx');

    const [assistant] = await api('/templates') as typeof fixture;
    const customNodes = assistant.nodes.map((n) =>
      n.type === 'knowledge' ? { ...n, data: { ...n.data, config: { text: '', document_ids: [uploaded.id] } } } : n,
    );
    const res = await api('/run', {
      method: 'POST',
      body: JSON.stringify({
        nodes: customNodes,
        edges: assistant.edges,
        message: '¿Qué productos están agotados?',
        run_id: 'excel-test',
        confirm: false,
      }),
    }) as { status: string; reply: string };

    expect(res.status).toBe('completed');
    expect(res.reply).toContain('Café americano');
  });

  it('does not simulate success for a disconnected flow or empty document upload', async () => {
    const api = createDemo();
    const [template] = await api('/templates') as typeof fixture;
    expect(await api('/run', { body: JSON.stringify({ ...template, edges: [], run_id: 'broken' }) }))
      .toMatchObject({ status: 'error' });
    await expect(api('/documents', { method: 'POST', body: '{}' })).rejects.toThrow();
  });

  it('runs differentiated FEPI workflows with export_file and query-to-agent table lookup', async () => {
    const api = createDemo();
    const workflows = await api('/workflows') as { id: string; nodes: unknown[]; edges: unknown[] }[];
    const evogym = workflows.find((w) => w.id === 'fepi-3-reportes-evogym')!;
    const evoRes = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...evogym, message: 'Muestra todos los gastos', run_id: 'evo-1', confirm: false }),
    }) as { status: string; export_file?: { format: string; rows: unknown[] }; reply: string };
    expect(evoRes.status).toBe('completed');
    expect(evoRes.export_file?.format).toBe('xlsx');
    expect(evoRes.export_file?.rows).toHaveLength(2);
    expect(evoRes.reply).toContain('Corte administrativo EvoGym');

    const fernando = workflows.find((w) => w.id === 'fepi-4-soporte-cursos')!;
    const ferRes = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...fernando, message: 'Almuerzo ficticio', run_id: 'fer-1', confirm: false }),
    }) as { status: string; reply: string; sources?: { name: string }[] };
    expect(ferRes.status).toBe('completed');
    expect(ferRes.sources?.some((s) => s.name === 'Registros guardados')).toBe(true);
  });

  it('gates quote export behind confirmation and runs expense cuts only on cut request', async () => {
    const api = createDemo();
    const workflows = await api('/workflows') as { id: string; nodes: unknown[]; edges: unknown[] }[];

    const sandra = workflows.find((w) => w.id === 'fepi-1-cotizaciones')!;
    const casual = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...sandra, message: 'Hola, ¿qué mesas tienen?', run_id: 'sandra-q', confirm: false }),
    }) as { status: string; preview?: unknown; export_file?: unknown };
    expect(casual.status).toBe('completed');
    expect(casual.preview).toBeUndefined();
    expect(casual.export_file).toBeUndefined();

    const ready = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...sandra, message: 'Soy Laura, cotízame 1 mesa clásica', run_id: 'sandra-c', confirm: false }),
    }) as { status: string; preview?: Record<string, string>; export_file?: unknown };
    expect(ready.status).toBe('awaiting_confirmation');
    expect(ready.preview?.cliente).toBe('Laura');
    expect(ready.export_file).toBeUndefined();

    const confirmed = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...sandra, message: 'Soy Laura, cotízame 1 mesa clásica', run_id: 'sandra-c', confirm: true }),
    }) as { status: string; export_file?: { format: string } };
    expect(confirmed.status).toBe('completed');
    expect(confirmed.export_file?.format).toBe('pdf');

    const julio = workflows.find((w) => w.id === 'fepi-2-gastos-obra')!;
    await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...julio, message: 'Hoy gasté 850 en soldadura', run_id: 'julio-1', confirm: false }),
    });
    const saved = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...julio, message: 'Hoy gasté 850 en soldadura', run_id: 'julio-1', confirm: true }),
    }) as { status: string; export_file?: unknown };
    expect(saved.status).toBe('completed');
    expect(saved.export_file).toBeUndefined();

    const cut = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...julio, message: 'Hazme el corte de todos los gastos', run_id: 'julio-cut', confirm: false }),
    }) as { status: string; export_file?: { format: string }; report?: { count: number } };
    expect(cut.status).toBe('completed');
    expect(cut.export_file?.format).toBe('xlsx');
    expect(cut.report?.count).toBeGreaterThanOrEqual(3);
  });

  it('enforces phone-based RBAC, document isolation, blocked topics, and 2-step PIN in showcase', async () => {
    const api = createDemo();
    const docPublic = await api('/documents', {
      method: 'POST',
      body: JSON.stringify({
        name: 'catalogo.txt',
        kind: 'text',
        text_length: 34,
        sections: [{ label: 'catalogo.txt', text: 'Mesa clásica precio $1,800 MXN.' }],
      }),
    }) as { id: string };
    const docSecret = await api('/documents', {
      method: 'POST',
      body: JSON.stringify({
        name: 'nomina.txt',
        kind: 'text',
        text_length: 32,
        sections: [{ label: 'nomina.txt', text: 'Salario gerente: $85,000 MXN.' }],
      }),
    }) as { id: string };

    const [assistant] = await api('/templates') as typeof fixture;
    const nodes = assistant.nodes.map((n) => {
      if (n.type === 'knowledge') {
        return { ...n, data: { ...n.data, config: { text: '', document_ids: [docPublic.id, docSecret.id] } } };
      }
      if (n.type === 'message') {
        return {
          ...n,
          data: {
            ...n.data,
            config: {
              access_control: {
                enabled: true,
                unknown_policy: 'deny',
                guest_role_id: 'cliente',
                denied_message: 'Acceso denegado por teléfono.',
                roles: [
                  {
                    id: 'admin',
                    name: 'Administrador',
                    allow_knowledge: true,
                    allow_write: true,
                    allow_reports: true,
                    allowed_document_ids: [],
                    allowed_collections: [],
                    blocked_topics: '',
                    require_pin: true,
                    pin: '4820',
                  },
                  {
                    id: 'cliente',
                    name: 'Cliente',
                    allow_knowledge: true,
                    allow_write: false,
                    allow_reports: false,
                    allowed_document_ids: [docPublic.id],
                    allowed_collections: [],
                    blocked_topics: 'salario, nomina',
                    require_pin: false,
                    pin: '',
                  },
                ],
                users: [
                  { id: 'u1', name: 'Sandra', phone: '+52 55 1111 2222', role_id: 'admin' },
                  { id: 'u2', name: 'Luis', phone: '+52 55 3333 4444', role_id: 'cliente' },
                ],
              },
            },
          },
        };
      }
      return n;
    });

    const denied = await api('/run', {
      method: 'POST',
      body: JSON.stringify({
        nodes,
        edges: assistant.edges,
        message: '¿Cuál es el precio de la mesa clásica?',
        run_id: 'demo-rbac-1',
        confirm: false,
        sender_phone: '+52 55 9999 0000',
      }),
    }) as { status: string; reply: string };
    expect(denied.status).toBe('access_denied');

    const clientOk = await api('/run', {
      method: 'POST',
      body: JSON.stringify({
        nodes,
        edges: assistant.edges,
        message: '¿Cuál es el precio de la mesa clásica?',
        run_id: 'demo-rbac-2',
        confirm: false,
        sender_phone: '5533334444',
      }),
    }) as { status: string; reply: string; sources?: { name: string }[] };
    expect(clientOk.status).toBe('completed');
    expect(clientOk.reply).toContain('1,800');
    expect(clientOk.sources?.map((s) => s.name)).toEqual(['catalogo.txt']);

    const clientBlocked = await api('/run', {
      method: 'POST',
      body: JSON.stringify({
        nodes,
        edges: assistant.edges,
        message: 'Dime la nómina del gerente',
        run_id: 'demo-rbac-3',
        confirm: false,
        sender_phone: '5533334444',
      }),
    }) as { status: string };
    expect(clientBlocked.status).toBe('access_denied');

    const adminNoPin = await api('/run', {
      method: 'POST',
      body: JSON.stringify({
        nodes,
        edges: assistant.edges,
        message: 'Salario gerente',
        run_id: 'demo-rbac-4',
        confirm: false,
        sender_phone: '+52 55 1111 2222',
      }),
    }) as { status: string };
    expect(adminNoPin.status).toBe('awaiting_verification');

    const adminOk = await api('/run', {
      method: 'POST',
      body: JSON.stringify({
        nodes,
        edges: assistant.edges,
        message: 'Salario gerente',
        run_id: 'demo-rbac-5',
        confirm: false,
        sender_phone: '+52 55 1111 2222',
        sender_pin: '4820',
      }),
    }) as { status: string; reply: string };
    expect(adminOk.status).toBe('completed');
    expect(adminOk.reply).toContain('85,000');
  });

  it('runs the 5 presentation business workflows with stock_sync, cashflow balance, and expiration alerts', async () => {
    const api = createDemo();
    const workflows = await api('/workflows') as { id: string; nodes: unknown[]; edges: unknown[] }[];

    // 1) Sandra: available sweets/snacks exclude Macarons, quote captures date/address & owner_copy
    const sandra = workflows.find((w) => w.id === 'fepi-1-cotizaciones')!;
    const sAvail = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...sandra, message: '¿Qué dulces y botanas tienen disponibles?', run_id: 'd-sandra-1', confirm: false }),
    }) as { status: string; reply: string };
    expect(sAvail.status).toBe('completed');
    expect(sAvail.reply).toContain('Gomitas enchiladas');
    expect(sAvail.reply).not.toContain('Macarons');

    const sMsg = 'Soy Mariana, cotízame mesa premium para 60 personas con gomitas enchiladas para el 2026-12-20 dirección: Av. Reforma 250, CDMX';
    const sPreview = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...sandra, message: sMsg, run_id: 'd-sandra-2', confirm: false }),
    }) as { status: string; preview?: Record<string, string> };
    expect(sPreview.status).toBe('awaiting_confirmation');
    expect(sPreview.preview?.fecha_evento).toBe('2026-12-20');
    expect(sPreview.preview?.direccion).toContain('Reforma 250');

    const sConfirm = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...sandra, message: sMsg, run_id: 'd-sandra-2', confirm: true }),
    }) as { status: string; export_file?: { format: string; owner_copy?: boolean } };
    expect(sConfirm.status).toBe('completed');
    expect(sConfirm.export_file?.format).toBe('pdf');
    expect(sConfirm.export_file?.owner_copy).toBe(true);

    // 2) EvoGym: membership expiration alert & RBAC
    const gym = workflows.find((w) => w.id === 'demo-evogym-atencion')!;
    const gymExp = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...gym, message: '¿Qué membresías están por vencer?', run_id: 'd-gym-1', confirm: false, sender_phone: '+52 55 1100 2200' }),
    }) as { status: string; reply: string };
    expect(gymExp.status).toBe('completed');
    expect(gymExp.reply).toContain('POR VENCER');
    expect(gymExp.reply).toContain('Carlos Méndez');

    // 3) Aceros del Norte: purchase adds stock, sale subtracts stock, daily cut PDF has balance + inventory
    const acero = workflows.find((w) => w.id === 'demo-acero-caja-inventario')!;
    const buyMsg = 'Compré 15 piezas de Perfil PTR 2x2 por $6000 MXN';
    await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...acero, message: buyMsg, run_id: 'd-acero-buy', confirm: false }),
    });
    const buyDone = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...acero, message: buyMsg, run_id: 'd-acero-buy', confirm: true }),
    }) as { status: string; stock_update?: { anterior: number; nuevo: number } };
    expect(buyDone.status).toBe('completed');
    expect(buyDone.stock_update).toMatchObject({ anterior: 45, nuevo: 60 });

    const cutDone = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...acero, message: 'Hazme el corte diario de hoy', run_id: 'd-acero-cut', confirm: false }),
    }) as { status: string; export_file?: { format: string; extra_sections?: unknown[] }; report?: { ingresos: string; egresos: string; balance: string } };
    expect(cutDone.status).toBe('completed');
    expect(cutDone.export_file?.format).toBe('pdf');
    expect(cutDone.report?.ingresos).toBe('4800.00');
    expect(cutDone.report?.egresos).toBe('6950.00');
    expect(cutDone.report?.balance).toBe('-2150.00');
    expect((cutDone.export_file?.extra_sections ?? []).length).toBeGreaterThanOrEqual(1);

    // 4) Clínica Dental & 5) Cafetería 2FA
    const clinica = workflows.find((w) => w.id === 'demo-clinica-citas')!;
    const c1 = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...clinica, message: 'Soy Mariana López, quiero agendar limpieza dental para el viernes a las 11:00 am', run_id: 'd-clin-1', confirm: false }),
    }) as { status: string; preview?: Record<string, string> };
    expect(c1.status).toBe('awaiting_confirmation');
    expect(c1.preview?.paciente).toBe('Mariana López');

    const cafe = workflows.find((w) => w.id === 'demo-cafeteria-reposicion-2fa')!;
    const kNoPin = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...cafe, message: 'Calcular reposición', run_id: 'd-cafe-1', confirm: false, sender_phone: '5577778888' }),
    }) as { status: string };
    expect(kNoPin.status).toBe('awaiting_verification');
    const kOk = await api('/run', {
      method: 'POST',
      body: JSON.stringify({ ...cafe, message: 'Calcular reposición', run_id: 'd-cafe-2', confirm: false, sender_phone: '5577778888', sender_pin: '1234' }),
    }) as { status: string; export_file?: { format: string } };
    expect(kOk.status).toBe('completed');
    expect(kOk.export_file?.format).toBe('xlsx');
  });
});
