'use client';

import { useMemo, useState } from 'react';

type Item = { rubro: string; articulo: string };
type Fila = { vendedor: string; equipo: string | null; clientes: number; neto: number; kilos: number; unidades: number };

const hoy = new Date();
const iso = (d: Date) => d.toISOString().slice(0, 10);
const nf = (n: number) => Math.round(n).toLocaleString('es-AR');

export function ConcursosClient({ equipos, todaLaEmpresa, catalogo }: { equipos: string[]; todaLaEmpresa: boolean; catalogo: Item[] }) {
  const [desde, setDesde] = useState(iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)));
  const [hasta, setHasta] = useState(iso(hoy));
  const [equipo, setEquipo] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState('');

  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return catalogo.filter((c) => !t || c.articulo.toLowerCase().includes(t) || c.rubro.toLowerCase().includes(t)).slice(0, 80);
  }, [catalogo, q]);

  const toggle = (a: string) => setSel((s) => (s.includes(a) ? s.filter((x) => x !== a) : [...s, a]));

  async function calcular() {
    setCargando(true); setError('');
    try {
      const r = await fetch('/api/concursos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ desde, hasta, articulos: sel, equipo }), signal: AbortSignal.timeout(58000) });
      const j = await r.json().catch(() => ({ error: 'El servidor tardó demasiado. Probá con menos artículos o un período más corto.' }));
      if (!r.ok) throw new Error(j.error ?? 'Error');
      setFilas(j.filas);
    } catch (e) { setError((e as Error).name === 'TimeoutError' ? 'Tardó demasiado. Probá con menos artículos o un período más corto.' : (e as Error).message); setFilas(null); } finally { setCargando(false); }
  }

  async function exportar() {
    if (!filas) return;
    setError('');
    try {
      // Detalle por artículo: se pide recién al exportar (el cálculo es el mismo, un artículo por vez).
      const r = await fetch('/api/concursos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ desde, hasta, articulos: sel, equipo, detalle: true }), signal: AbortSignal.timeout(58000) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? 'Error');
      const XLSX = await import('xlsx');
      const n = (x: unknown) => Math.round(Number(x));
      const fila = (f: Fila) => [f.vendedor, f.equipo ?? '', Number(f.clientes), n(f.neto), n(f.kilos), n(f.unidades)];
      const cab = ['Vendedor', 'Equipo', 'Clientes con compra', 'Facturación $', 'Kg', 'Unidades'];
      const hoja = (aoa: (string | number)[][], anchos: number[]) => {
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = anchos.map((wch) => ({ wch }));
        for (let r = 1; r < aoa.length; r++) for (let c = 0; c < aoa[r].length; c++) {
          const cell = ws[XLSX.utils.encode_cell({ r, c })];
          if (cell?.t === 'n' && c > 0) cell.z = '#,##0';
        }
        return ws;
      };
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, hoja([['#', ...cab], ...filas.map((f, i) => [i + 1, ...fila(f)]),
        ['', 'TOTAL', '', tot('clientes'), n(tot('neto')), n(tot('kilos')), n(tot('unidades'))]], [4, 28, 22, 20, 16, 10, 10]), 'Resultado');
      if (j.detalle) {
        const det: (string | number)[][] = [['Artículo', ...cab]];
        for (const d of j.detalle as { articulo: string; filas: Fila[] }[]) for (const f of d.filas) det.push([d.articulo, ...fila(f)]);
        XLSX.utils.book_append_sheet(wb, hoja(det, [44, 28, 22, 20, 16, 10, 10]), 'Por artículo');
      }
      XLSX.utils.book_append_sheet(wb, hoja([['Desde', desde], ['Hasta', hasta], ['Equipo', equipo || 'Toda la empresa'], ['Criterio', 'Cliente con compra = PDV con al menos una línea de compra (kilos o $ > 0). Igual que la pantalla Por producto.'], [], ['Artículos'], ...sel.map((x) => [x])], [14, 60]), 'Parámetros');
      XLSX.writeFile(wb, `Concurso_${desde}_${hasta}.xlsx`);
    } catch (e) { setError((e as Error).name === 'TimeoutError' ? 'Tardó demasiado. Probá con menos artículos o un período más corto.' : (e as Error).message); }
  }

  const tot = (k: 'clientes' | 'neto' | 'kilos' | 'unidades') => (filas ?? []).reduce((s, f) => s + Number(f[k]), 0);
  const box = 'bg-white border border-[#e4e4e7] rounded-[16px] p-4';
  const input = 'border border-[#e4e4e7] rounded-[10px] px-3 py-2 text-sm bg-white';

  return (
    <>
      <h1 className="text-3xl font-bold tracking-tight text-[#09090b]">Concursos</h1>
      <p className="mt-1 text-sm text-[#71717a]">Elegí los artículos y el período: ranking de vendedores por clientes con compra, facturación y kg.</p>

      <div className={`${box} mt-5 grid gap-3 sm:grid-cols-3`}>
        <label className="text-xs text-[#71717a]">Desde<input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={`${input} w-full mt-1`} /></label>
        <label className="text-xs text-[#71717a]">Hasta<input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} className={`${input} w-full mt-1`} /></label>
        {todaLaEmpresa && (
          <label className="text-xs text-[#71717a]">Equipo
            <select value={equipo} onChange={(e) => setEquipo(e.target.value)} className={`${input} w-full mt-1`}>
              <option value="">Toda la empresa</option>
              {equipos.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className={`${box} mt-3`}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-[#09090b]">Artículos ({sel.length})</span>
          {sel.length > 0 && <button onClick={() => setSel([])} className="text-xs text-[#71717a] underline">Quitar todos</button>}
        </div>
        {sel.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {sel.map((a) => <button key={a} onClick={() => toggle(a)} className="text-xs bg-[#f4f4f5] border border-[#e4e4e7] rounded-full px-2.5 py-1">{a} ✕</button>)}
          </div>
        )}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar artículo o rubro…" className={`${input} w-full mt-3`} />
        <div className="mt-2 max-h-56 overflow-y-auto divide-y divide-[#f4f4f5]">
          {visibles.map((c) => (
            <label key={c.articulo} className="flex items-center gap-2 py-1.5 text-sm cursor-pointer">
              <input type="checkbox" checked={sel.includes(c.articulo)} onChange={() => toggle(c.articulo)} />
              <span className="flex-1">{c.articulo}</span><span className="text-xs text-[#a1a1aa]">{c.rubro}</span>
            </label>
          ))}
          {visibles.length === 0 && <p className="py-3 text-sm text-[#71717a]">Sin resultados.</p>}
        </div>
      </div>

      <button onClick={calcular} disabled={cargando || sel.length === 0} className="mt-4 bg-[#09090b] text-white text-sm rounded-[10px] px-5 py-2.5 disabled:opacity-40">
        {cargando ? 'Calculando…' : 'Ver resultado'}
      </button>
      <button onClick={exportar} disabled={!filas || filas.length === 0} title={filas ? '' : 'Primero tocá "Ver resultado"'} className="mt-4 ml-2 border border-[#e4e4e7] bg-white text-sm rounded-[10px] px-5 py-2.5 disabled:opacity-40">
        Exportar a Excel
      </button>
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {filas && (
        <div className={`${box} mt-4 overflow-x-auto`}>
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="text-left text-xs text-[#71717a] border-b border-[#e4e4e7]">
              <th className="py-2 pr-2">#</th><th>Vendedor</th><th>Equipo</th>
              <th className="text-right">Clientes</th><th className="text-right">Facturación</th><th className="text-right">Kg</th><th className="text-right">Unidades</th>
            </tr></thead>
            <tbody>
              {filas.map((f, i) => (
                <tr key={f.vendedor} className="border-b border-[#f4f4f5]">
                  <td className="py-2 pr-2 text-[#a1a1aa]">{i + 1}</td><td className="font-medium">{f.vendedor}</td><td className="text-[#71717a]">{f.equipo ?? '—'}</td>
                  <td className="text-right font-semibold">{nf(Number(f.clientes))}</td><td className="text-right">$ {nf(Number(f.neto))}</td><td className="text-right">{nf(Number(f.kilos))}</td><td className="text-right">{nf(Number(f.unidades))}</td>
                </tr>
              ))}
              {filas.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-[#71717a]">Sin ventas de esos artículos en el período.</td></tr>}
            </tbody>
            {filas.length > 0 && <tfoot><tr className="font-semibold">
              <td colSpan={3} className="pt-2">Total</td><td className="text-right pt-2">{nf(tot('clientes'))}</td><td className="text-right pt-2">$ {nf(tot('neto'))}</td><td className="text-right pt-2">{nf(tot('kilos'))}</td><td className="text-right pt-2">{nf(tot('unidades'))}</td>
            </tr></tfoot>}
          </table>
        </div>
      )}
    </>
  );
}
