type StockRow = { Producto: string; Existencias: number; Mínimo: number; Comprar?: number };
export type StockSheet = { filas: StockRow[]; resumen: string };

export function readInventory(text: unknown): StockSheet {
  if (typeof text !== 'string' || text.length > 12000) throw new Error('El inventario admite hasta 12 000 caracteres.');
  const filas: StockRow[] = [];
  const seen = new Set<string>();
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const cells = line.split(line.includes('\t') ? '\t' : ';').map(s => s.trim());
    const [name, stock, minimum] = cells;
    if (!filas.length && cells.map(s => s.toLowerCase()).join(';') === 'producto;existencias;mínimo') continue;
    if (cells.length !== 3 || !name || !/^\d{1,9}$/.test(stock) || !/^\d{1,9}$/.test(minimum))
      throw new Error(`Fila ${i + 1}: usa Producto;Existencias;Mínimo, con cantidades enteras de 0 a 999999999.`);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`Fila ${i + 1}: producto repetido (${name}). Usa una fila por producto.`);
    seen.add(key);
    filas.push({ Producto: name, Existencias: Number(stock), Mínimo: Number(minimum) });
  }
  if (!filas.length) throw new Error('Agrega al menos un producto al inventario.');
  return { filas, resumen: 'Existencias por producto:\n' + filas.map(r => `- ${r.Producto}: ${r.Existencias} (mínimo: ${r.Mínimo})`).join('\n') };
}

export function planRestock(stock: StockSheet): StockSheet {
  const filas = stock.filas.filter(r => r.Existencias < r.Mínimo).map(r => ({ ...r, Comprar: r.Mínimo - r.Existencias }));
  return { filas, resumen: filas.length ? 'Lista de compra:\n' + filas.map(r => `- ${r.Producto}: ${r.Comprar}`).join('\n') : 'No necesitas reponer productos.' };
}
