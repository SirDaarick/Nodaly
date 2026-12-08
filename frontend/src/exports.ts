import * as XLSX from 'xlsx';

/**
 * Download an array of flat objects as a real .xlsx Excel file in the browser.
 */
export function exportRowsToExcel(rows: Record<string, string | number>[], filename: string, sheetName = 'Reporte'): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Mensaje: 'Sin datos para exportar' }]);
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export type PrintPdfOptions = {
  badge?: string;
  rows?: Record<string, string | number>[];
  extraSections?: { title: string; rows: Record<string, string | number>[] }[];
};

/**
 * Open a clean, print-ready Nodaly-branded PDF view for a quote copy, booking receipt, or owner report.
 */
export function exportPrintPdf(
  title: string,
  subtitle: string,
  lines: { label: string; value: string }[],
  body: string,
  options?: PrintPdfOptions,
): void {
  const win = window.open('', '_blank', 'width=820,height=900');
  if (!win) return;

  const esc = (s: string) =>
    String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const metaHtml = lines
    .map((l) => `<div class="meta-row"><span>${esc(l.label)}</span><strong>${esc(l.value)}</strong></div>`)
    .join('');

  const renderTable = (rows: Record<string, string | number>[], sectionTitle?: string) => {
    if (!rows.length) return '';
    const keys = Object.keys(rows[0]);
    const head = keys.map((k) => `<th>${esc(k)}</th>`).join('');
    const bodyRows = rows
      .map((r) => `<tr>${keys.map((k) => `<td>${esc(String(r[k] ?? ''))}</td>`).join('')}</tr>`)
      .join('');
    return `${sectionTitle ? `<h2 class="sec-title">${esc(sectionTitle)}</h2>` : ''}<table><thead><tr>${head}</tr></thead><tbody>${bodyRows}</tbody></table>`;
  };

  const rowsHtml = options?.rows?.length ? renderTable(options.rows, 'Detalle de registros') : '';
  const extraHtml = (options?.extraSections ?? [])
    .map((sec) => renderTable(sec.rows, sec.title))
    .join('');
  const logoSrc = typeof window !== 'undefined' && window.location?.origin
    ? `${window.location.origin}/brand/nodaly.webp`
    : '/brand/nodaly.webp';

  win.document.write(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>${esc(title)}</title>
  <style>
    body { font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif; color: #190e48; padding: 34px; max-width: 740px; margin: auto; background: #ffffff; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #584292; padding-bottom: 14px; margin-bottom: 20px; }
    .brand-row { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
    .brand-logo { height: 30px; width: auto; object-fit: contain; }
    .kicker { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: #584292; font-weight: 800; }
    .badge { padding: 5px 11px; border-radius: 999px; background: #ebe5fb; color: #190e48; font-size: 11px; font-weight: 800; letter-spacing: .5px; white-space: nowrap; }
    h1 { margin: 4px 0 4px; font-size: 21px; color: #190e48; }
    .sub { color: #5b5575; font-size: 13px; margin: 0; }
    .meta { background: #f5f4fa; border: 1px solid #dfd9f2; border-radius: 10px; padding: 12px 16px; margin-bottom: 18px; display: grid; gap: 6px; }
    .meta-row { display: flex; justify-content: space-between; gap: 12px; font-size: 13px; }
    .body { white-space: pre-wrap; line-height: 1.6; font-size: 13.5px; background: #fff; border: 1px solid #e2ddf3; border-radius: 10px; padding: 16px; margin-bottom: 18px; }
    .sec-title { font-size: 14px; color: #190e48; margin: 18px 0 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 16px; }
    th, td { border: 1px solid #e2ddf3; padding: 7px 9px; text-align: left; }
    th { background: #f5f4fa; color: #190e48; font-weight: 700; }
    .foot { margin-top: 24px; font-size: 11px; color: #6b7280; text-align: center; }
    @media print { body { padding: 12px; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand-row">
        <img class="brand-logo" src="${esc(logoSrc)}" alt="Nodaly" onerror="this.style.display='none'" />
        <span class="kicker">Nodaly · Documento oficial</span>
      </div>
      <h1>${esc(title)}</h1>
      <p class="sub">${esc(subtitle)}</p>
    </div>
    ${options?.badge ? `<span class="badge">${esc(options.badge)}</span>` : ''}
  </div>
  ${metaHtml ? `<div class="meta">${metaHtml}</div>` : ''}
  ${body ? `<div class="body">${esc(body)}</div>` : ''}
  ${rowsHtml}
  ${extraHtml}
  <div class="foot">Generado automáticamente desde Nodaly Flow Studio.</div>
  <script>window.onload = () => { setTimeout(() => window.print(), 250); };</script>
</body>
</html>`);
  win.document.close();
}
