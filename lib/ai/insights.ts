// ---------------------------------------------------------------------------
// Insights por alcance (Módulo 3). Solo server-side.
//
// El alcance puede ser un vendedor, un equipo o toda la empresa (admin). Los
// DATOS se calculan con SQL/algoritmo (actividad, churn, avance vs meta); el
// LLM SOLO los redacta. Nunca inventa números.
// ---------------------------------------------------------------------------
import type { SupabaseClient } from '@supabase/supabase-js';
import { unstable_cache } from 'next/cache';
import { getLLMProvider } from './provider';
import { createServiceClient } from '@/lib/supabase/server';
import { traerTodo } from '@/lib/supabase/paginar';

/**
 * Valor 12m + cadencia de TODOS los PDVs, cacheado.
 *
 * Las dos RPC recorren el año entero de `ventas` (933k filas) y `pdvs_valor_12m`
 * sola tarda ~5 s por el count(DISTINCT mes), que obliga a ordenar. Un índice de
 * cobertura se probó y solo mejoraba un 6% a cambio de 59 MB, así que no va por
 * ahí: lo que hay que evitar es recalcularlas en cada visita.
 *
 * Son globales —no dependen del usuario ni del alcance; el recorte por cartera
 * pasa después, en JS— así que una sola copia sirve para todos. Se invalidan con
 * el tag `kpis`, que ya disparan las cargas de ventas y el recálculo del resumen:
 * es exactamente cuando estos números cambian.
 */
const rpcsGlobalesCacheadas = unstable_cache(
  async () => {
    const svc = createServiceClient();
    const [vd, cd] = await Promise.all([svc.rpc('pdvs_valor_12m'), svc.rpc('pdvs_cadencia')]);
    return { valor: vd.data, cadencia: cd.data };
  },
  ['insights-valor-cadencia'],
  { revalidate: 3600, tags: ['kpis'] },
);

export interface InsightAvance {
  rubro: string; avance_pct: number; acumulado: number; meta: number | null; tendencia: number | null;
}
export interface TendenciaRubro {
  rubro: string; pct: number | null; este: number; aa: number; // vs año pasado, a igual día del mes
}
export interface ChurnCliente {
  pdv_id: number; razon_social: string | null; localidad: string | null; domicilio: string | null; ultima_vta: string;
  valor_mensual: number; // $ que facturaba por mes cuando compraba (últ. 12m)
  kg_mensual?: number;   // kg/mes (solo lo puebla computeEnfriandose)
}
export interface EnfriandoseCliente extends ChurnCliente {
  cadencia_dias: number; // cada cuántos días compra habitualmente
  dias_sin: number;      // días desde la última compra
}
export interface InsightData {
  alcance: string;            // etiqueta legible: nombre del vendedor o "Total Empresa"
  periodo: string;
  actividad: { total: number; activos: number; tibios: number; inactivos: number; pct_comprando: number };
  churn: { count: number; valor_total: number; top: ChurnCliente[] }; // valor_total = $/mes en juego
  // Clientes que rompieron su frecuencia (todavía "activos" pero se enfrían):
  enfriandose: { count: number; valor_total: number; top: EnfriandoseCliente[] };
  // Cross-sell: rubros fuertes que clientes activos no compran (oportunidad).
  cross_sell: { rubro: string; n_no_compran: number; valor_estimado: number; clientes: ChurnCliente[] }[];
  tendencia: TendenciaRubro[]; // vs año pasado, a igual día del mes
  avance: InsightAvance[];
}

function monthsAgoISO(months: number): string {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}

/**
 * Arma los datos del insight para un alcance (todo SQL/algoritmo).
 * `carteras`: lista de carteras a incluir, o null = todas (empresa).
 * `avance`: ya calculado por el llamador (según el rol/alcance).
 */
export async function buildInsightData(
  svc: SupabaseClient,
  opts: { label: string; carteras: string[] | null; avance: InsightAvance[]; today: Date }
): Promise<InsightData> {
  const { label, carteras, avance, today } = opts;
  const m1 = monthsAgoISO(1);
  const m3 = monthsAgoISO(3);
  const diasDesde = (iso: string) => Math.round((today.getTime() - new Date(iso).getTime()) / 86_400_000);

  // Paginado de PDVs del scope (supera el límite de 1000 de PostgREST).
  const fetchPdvs = () =>
    traerTodo<{ id: number; razon_social: string | null; localidad: string | null; domicilio: string | null }>((desde, hasta) => {
      let q = svc.from('pdvs').select('id, razon_social, localidad, domicilio').eq('activo', true).range(desde, hasta);
      if (carteras !== null) q = q.in('cartera', carteras.length ? carteras : ['__none__']);
      return q;
    });

  // Todas las fuentes son independientes → en paralelo (la generación es pesada).
  const [udRes, vdRes, cdRes, csRes, tdRes, pdvs] = await Promise.all([
    svc.rpc('pdvs_ultima_vta'),
    svc.rpc('pdvs_valor_12m'),
    svc.rpc('pdvs_cadencia'),
    svc.rpc('cross_sell', { p_carteras: carteras }),
    svc.rpc('tendencia_anual', { p_carteras: carteras }),
    fetchPdvs(),
  ]);

  // Si la recencia falla (timeout), TODO caería como "en riesgo": abortar para
  // no cachear un insight roto (el endpoint devuelve error y se puede reintentar).
  if (udRes.error) throw new Error(`Recencia no disponible: ${udRes.error.message}`);

  const ult = new Map<number, string>();
  for (const r of (udRes.data as { pdv_id: number; ultima: string }[] | null) ?? []) {
    if (r?.pdv_id != null && r.ultima) ult.set(r.pdv_id, r.ultima);
  }
  const valor = new Map<number, number>();
  for (const r of (vdRes.data as { pdv_id: number; neto_12m: number; meses: number }[] | null) ?? []) {
    if (r?.pdv_id != null) valor.set(r.pdv_id, Math.round(Number(r.neto_12m) / Math.max(1, Number(r.meses))));
  }
  const cad = new Map<number, { cadencia: number; ultima: string }>();
  for (const r of (cdRes.data as { pdv_id: number; cadencia: number; ultima: string }[] | null) ?? []) {
    if (r?.pdv_id != null && r.cadencia) cad.set(r.pdv_id, { cadencia: Number(r.cadencia), ultima: r.ultima });
  }

  let activos = 0, tibios = 0, inactivos = 0;
  const rojos: ChurnCliente[] = [];
  const enfri: EnfriandoseCliente[] = [];
  for (const p of pdvs ?? []) {
    const u = ult.get(p.id) ?? null;
    const d = u?.slice(0, 10);
    if (d && d >= m1) activos++;
    else if (d && d >= m3) tibios++;
    else {
      inactivos++;
      rojos.push({ pdv_id: p.id, razon_social: p.razon_social, localidad: p.localidad, domicilio: p.domicilio, ultima_vta: u ?? 'sin registro', valor_mensual: valor.get(p.id) ?? 0 });
    }
    // Enfriándose: alerta temprana (ver esEnfriandose).
    const c = cad.get(p.id);
    if (c) {
      const ds = diasDesde(c.ultima);
      if (esEnfriandose(c.cadencia, ds)) {
        enfri.push({ pdv_id: p.id, razon_social: p.razon_social, localidad: p.localidad, domicilio: p.domicilio, ultima_vta: c.ultima, valor_mensual: valor.get(p.id) ?? 0, cadencia_dias: c.cadencia, dias_sin: ds });
      }
    }
  }
  const total = (pdvs ?? []).length;
  // Ordenar por PLATA EN JUEGO (valor mensual histórico), no por fecha.
  rojos.sort((a, b) => b.valor_mensual - a.valor_mensual);
  enfri.sort((a, b) => b.valor_mensual - a.valor_mensual);

  // Cross-sell: enriquecer los pdv_ids del RPC con nombre/localidad/valor.
  const nameMap = new Map((pdvs ?? []).map((p) => [p.id, p]));
  const cross_sell = ((csRes.data as { rubro: string; n_no_compran: number; valor_estimado: number; pdv_ids: number[] }[] | null) ?? [])
    .map((o) => ({
      rubro: o.rubro,
      n_no_compran: o.n_no_compran,
      valor_estimado: o.valor_estimado,
      clientes: (o.pdv_ids ?? [])
        .map((id) => {
          const p = nameMap.get(id);
          return p ? { pdv_id: id, razon_social: p.razon_social, localidad: p.localidad, domicilio: p.domicilio, ultima_vta: ult.get(id) ?? 'sin registro', valor_mensual: valor.get(id) ?? 0 } : null;
        })
        .filter((c): c is ChurnCliente => c !== null),
    }));

  const tendencia = ((tdRes.data as { rubro: string; pct: number | null; este: number; aa: number }[] | null) ?? [])
    .map((t) => ({ rubro: t.rubro, pct: t.pct, este: Number(t.este), aa: Number(t.aa) }));

  return {
    alcance: label,
    periodo: today.toISOString().slice(0, 7),
    actividad: { total, activos, tibios, inactivos, pct_comprando: total > 0 ? Math.round(((activos + tibios) / total) * 100) : 0 },
    churn: { count: inactivos, valor_total: rojos.reduce((a, r) => a + r.valor_mensual, 0), top: rojos.slice(0, 15) },
    enfriandose: { count: enfri.length, valor_total: enfri.reduce((a, r) => a + r.valor_mensual, 0), top: enfri.slice(0, 15) },
    cross_sell,
    tendencia,
    avance,
  };
}

// --- Action cards (salida estructurada del LLM) ----------------------------
export type CardTipo = 'RECUPERACIÓN' | 'CRECIMIENTO' | 'COBERTURA' | 'ALERTA';
export interface InsightCard {
  tipo: CardTipo;
  accion: string;       // acción concreta, imperativa, 1 línea
  metrica: string;      // etiqueta corta para el badge
  detalle: string;      // por qué (1-2 oraciones)
  pasos: string[];      // pasos sugeridos
  cta: string;          // "Ver clientes" | "Ver productos" | "Ver ruta" | "Ver detalle"
  pdv_ids: number[];    // PDVs concretos a los que se refiere (del churn.top)
}

const CARD_TIPOS: CardTipo[] = ['RECUPERACIÓN', 'CRECIMIENTO', 'COBERTURA', 'ALERTA'];

// Parseo defensivo: el modelo puede envolver el JSON en ```...``` o agregar texto.
function parseCards(raw: string): InsightCard[] {
  let s = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  let arr: unknown;
  try { arr = JSON.parse(s); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((c): c is Record<string, unknown> => !!c && typeof (c as Record<string, unknown>).accion === 'string')
    .slice(0, 8)
    .map((c) => ({
      tipo: CARD_TIPOS.includes(c.tipo as CardTipo) ? (c.tipo as CardTipo) : 'ALERTA',
      accion: String(c.accion),
      metrica: String(c.metrica ?? ''),
      detalle: String(c.detalle ?? ''),
      pasos: Array.isArray(c.pasos) ? c.pasos.map((p) => String(p)).slice(0, 6) : [],
      cta: String(c.cta ?? 'Ver detalle'),
      pdv_ids: Array.isArray(c.pdv_ids)
        ? (c.pdv_ids as unknown[]).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0).slice(0, 8)
        : [],
    }));
}

/** El LLM genera action cards (JSON) a partir de los datos. No calcula números. */
export async function generateCards(data: InsightData, model?: string): Promise<InsightCard[]> {
  // El modelo lo decide el caller: la app (Vercel free, límite 10s) usa el default
  // Haiku (rápido); el job nocturno de GitHub Actions pasa Sonnet 5 (más profundo,
  // sin límite de tiempo).
  const provider = getLLMProvider(model);
  const system = [
    'Sos un asistente comercial para un equipo de ventas de distribución (Candysur / Mondelez, GBA).',
    `Los datos corresponden a: «${data.alcance}».`,
    'Analizá los datos y generá insights ACCIONABLES en español rioplatense.',
    'Usá SOLO los números del JSON; no inventes ni estimes nada que no esté.',
    'PRIORIZÁ POR PLATA: churn.top viene ordenado por valor_mensual ($/mes que',
    'facturaba cada cliente apagado). Enfocá las acciones en los de mayor valor y',
    'cuantificá en $ (usá valor_mensual y churn.valor_total como "$/mes en juego").',
    'ALERTA TEMPRANA: enfriandose.top son clientes que TODAVÍA compran pero',
    'rompieron su frecuencia (compran cada cadencia_dias y hace dias_sin que no).',
    'Generá una card para contactarlos YA y NO perderlos (es más fácil que recuperar',
    'un apagado); priorizá por valor_mensual y mencioná el $/mes en juego.',
    'CROSS-SELL (CRECIMIENTO): cross_sell lista rubros fuertes que clientes activos',
    'NO compran (n_no_compran clientes, valor_estimado de oportunidad mensual, y',
    'clientes ejemplo). Generá cards de venta nueva: "X clientes no te compran',
    '<rubro> → ~$Y/mes"; poné sus pdv_ids en la card.',
    'TENDENCIA: tendencia[] trae pct (variación vs el año pasado por rubro, a',
    'igual día del mes). Si un rubro cae fuerte (pct muy negativo) generá una',
    'ALERTA; si crece fuerte, una de CRECIMIENTO. Mencioná el % vs año pasado.',
    'REGLAS DURAS (no negociables): NO inventes promociones, combos, descuentos, bonificaciones, precios, condiciones de pago, regalos ni beneficios de ningún tipo: no están autorizados por la empresa. Los pasos solo pueden ser contactar, visitar, ofrecer productos del catálogo a precio de lista, preguntar el motivo, revisar el mix o registrar la gestión. Si no sabés si algo está autorizado, no lo propongas.',
    'Respondé SOLO con un array JSON válido (sin markdown, sin texto extra) con este schema por item:',
    '{ "tipo": "RECUPERACIÓN" | "CRECIMIENTO" | "COBERTURA" | "ALERTA", "accion": string, "metrica": string, "detalle": string, "pasos": string[], "cta": "Ver clientes" | "Ver productos" | "Ver ruta" | "Ver detalle", "pdv_ids": number[] }',
    '- accion: imperativa, 1 línea. metrica: etiqueta corta para un badge (ej: "5 clientes", "28 en riesgo").',
    '- detalle: 1-2 oraciones del porqué (con el número que lo justifica).',
    '- pasos: 3 a 5 pasos MUY concretos y ejecutables — a QUIÉN contactar (nombre), QUÉ ofrecerle/decirle, y CÓMO. Nada genérico tipo "hacer seguimiento": el vendedor tiene que poder hacerlo sin pensar.',
    '- pdv_ids: si la acción se refiere a clientes puntuales, listá los pdv_id EXACTOS tomados del churn.top de los datos (máximo 8). Si no aplica, dejá [].',
    'Generá entre 5 y 8 acciones de ALTA calidad, ordenadas por impacto en plata. Priorizá CALIDAD sobre cantidad: pocas pero buenas y bien explicadas. Nunca inventes ni rellenes para llegar a un número.',
  ].join('\n');
  const res = await provider.chat({
    system,
    messages: [{ role: 'user', content: JSON.stringify(data) }],
    maxTokens: 8000, // hasta 10 cards con pasos + pdv_ids; margen para no truncar el JSON
    temperature: 0.3,
  });
  return parseCards(res.text ?? '');
}

export interface InsightPayload { data: InsightData; cards: InsightCard[] }

/** Lee del cache o regenera (force). */
export async function getOrCreateInsight(
  svc: SupabaseClient,
  opts: { scopeKey: string; label: string; carteras: string[] | null; avance: InsightAvance[]; today: Date; force?: boolean; model?: string }
): Promise<{ payload: InsightPayload; generated_at: string }> {
  // El `periodo` (YYYY-MM-DD) sigue siendo la clave de la fila, pero la VALIDEZ
  // del cache es de 7 DÍAS: el job que genera los insights pasó a ser semanal
  // (lunes), así que un insight del lunes tiene que servir toda la semana.
  const periodo = opts.today.toISOString().slice(0, 10);
  const VALIDEZ_MS = 7 * 24 * 60 * 60 * 1000;

  if (!opts.force) {
    const desde = new Date(opts.today.getTime() - VALIDEZ_MS).toISOString();
    const { data: rows } = await svc
      .from('ai_insights')
      .select('payload, generated_at')
      .eq('scope_key', opts.scopeKey)
      .gte('generated_at', desde)
      .order('generated_at', { ascending: false })
      .limit(5);
    // Sólo servir el cache si tiene cards. Una entrada vieja con cards=[] (p.ej.
    // de cuando el LLM truncaba) se trata como MISS y se regenera, en vez de
    // mostrarle al vendedor "sin acciones" indefinidamente.
    for (const row of (rows ?? []) as { payload: InsightPayload; generated_at: string }[]) {
      if ((row.payload?.cards?.length ?? 0) > 0) {
        return { payload: row.payload, generated_at: row.generated_at };
      }
    }
  }

  const data = await buildInsightData(svc, opts);
  const cards = await generateCards(data, opts.model);
  const payload: InsightPayload = { data, cards };
  const generated_at = new Date().toISOString();
  // Sólo cachear si hubo cards. Si el LLM truncó o devolvió basura (cards=[]),
  // NO persistir: así el próximo view reintenta, en vez de dejar "sin acciones"
  // cacheado todo el período hasta la siguiente carga de ventas.
  if (cards.length > 0) {
    await svc.from('ai_insights').upsert({ scope_key: opts.scopeKey, periodo, payload, generated_at });
    // Dejar 1 sola fila por scope (borrar las corridas anteriores).
    await svc.from('ai_insights').delete().eq('scope_key', opts.scopeKey).neq('periodo', periodo);
  }
  return { payload, generated_at };
}

/**
 * Lee el insight cacheado MÁS RECIENTE del scope (cualquier periodo), sin generar.
 * Es lo que usa la app en Vercel free: generar tarda ~35s y la función se corta a
 * los 10s. La generación la hace el job diario (GitHub Actions) con `getOrCreateInsight`
 * y la app sólo sirve. Devuelve null si no hay nada cacheado con cards (→ la UI
 * muestra "el análisis se prepara de noche" en vez de colgarse generando).
 */
export async function getLatestInsight(
  svc: SupabaseClient,
  scopeKey: string
): Promise<{ payload: InsightPayload; generated_at: string } | null> {
  // La MÁS RECIENTE CON cards. Puede haber filas de 0 cards más nuevas (basura de
  // un intento fallido); las salteamos en vez de mostrar "sin acciones".
  const { data: rows } = await svc
    .from('ai_insights')
    .select('payload, generated_at')
    .eq('scope_key', scopeKey)
    .order('generated_at', { ascending: false })
    .limit(5);
  for (const row of (rows ?? []) as { payload: InsightPayload; generated_at: string }[]) {
    if ((row.payload?.cards?.length ?? 0) > 0) {
      await refrescarUltimasVentas(svc, row.payload);
      return { payload: row.payload, generated_at: row.generated_at };
    }
  }
  return null;
}

// --- Enfriándose: predicado + cómputo de la lista completa (para su página) --
// Compra regular (cadencia 3–35 días), pero hace >2x su cadencia que no compra
// y sigue dentro de 90 días (aún "activo" por el corte plano) → alerta temprana.
export function esEnfriandose(cadencia: number, diasSin: number): boolean {
  return cadencia >= 3 && cadencia <= 35 && diasSin >= 2 * cadencia && diasSin <= 90;
}

export type EnfriandoseConCartera = EnfriandoseCliente & { cartera: string | null };

/** Lista COMPLETA de clientes enfriándose del scope (carteras=null = todas). */
export async function computeEnfriandose(
  svc: SupabaseClient,
  carteras: string[] | null,
  today: Date
): Promise<EnfriandoseConCartera[]> {
  const pdvs = await traerTodo<{ id: number; razon_social: string | null; localidad: string | null; domicilio: string | null; cartera: string | null }>(
    (desde, hasta) => {
      let q = svc.from('pdvs').select('id, razon_social, localidad, domicilio, cartera').eq('activo', true).range(desde, hasta);
      if (carteras !== null) q = q.in('cartera', carteras.length ? carteras : ['__none__']);
      return q;
    },
  );

  const cacheado = await rpcsGlobalesCacheadas();
  const vdRes = { data: cacheado.valor };
  const cdRes = { data: cacheado.cadencia };
  const valor = new Map<number, number>();
  const kilos = new Map<number, number>();
  for (const r of (vdRes.data as { pdv_id: number; neto_12m: number; kilos_12m: number; meses: number }[] | null) ?? []) {
    if (r?.pdv_id != null) {
      const meses = Math.max(1, Number(r.meses));
      valor.set(r.pdv_id, Math.round(Number(r.neto_12m) / meses));
      kilos.set(r.pdv_id, Math.round(Number(r.kilos_12m ?? 0) / meses));
    }
  }
  const cad = new Map<number, { cadencia: number; ultima: string }>();
  for (const r of (cdRes.data as { pdv_id: number; cadencia: number; ultima: string }[] | null) ?? []) {
    if (r?.pdv_id != null && r.cadencia) cad.set(r.pdv_id, { cadencia: Number(r.cadencia), ultima: r.ultima });
  }
  const diasDesde = (iso: string) => Math.round((today.getTime() - new Date(iso).getTime()) / 86_400_000);

  const out: EnfriandoseConCartera[] = [];
  for (const p of pdvs) {
    const c = cad.get(p.id);
    if (!c) continue;
    const ds = diasDesde(c.ultima);
    if (esEnfriandose(c.cadencia, ds)) {
      out.push({ pdv_id: p.id, razon_social: p.razon_social, localidad: p.localidad, domicilio: p.domicilio, cartera: p.cartera, ultima_vta: c.ultima, valor_mensual: valor.get(p.id) ?? 0, kg_mensual: kilos.get(p.id) ?? 0, cadencia_dias: c.cadencia, dias_sin: ds });
    }
  }
  out.sort((a, b) => b.valor_mensual - a.valor_mensual);
  return out;
}

/**
 * El insight se genera de noche y las fechas de "última venta" quedan congeladas
 * (y las cargas de ventas llegan después). Antes de servirlo se pisan con la
 * última compra de HOY de los clientes que aparecen en él.
 */
async function refrescarUltimasVentas(svc: SupabaseClient, payload: InsightPayload) {
  const d = payload.data as unknown as {
    churn?: { top?: ChurnCliente[] };
    enfriandose?: { top?: (ChurnCliente & { dias_sin?: number })[] };
    cross_sell?: { clientes?: ChurnCliente[] }[];
  };
  const clientes = [
    ...(d?.churn?.top ?? []),
    ...(d?.enfriandose?.top ?? []),
    ...(d?.cross_sell ?? []).flatMap((o) => o.clientes ?? []),
  ];
  const ids = [...new Set(clientes.map((c) => c.pdv_id))];
  if (!ids.length) return;
  const { data, error } = await svc.rpc('ultimas_compras', { p_ids: ids });
  if (error) { console.error('[insights] ultimas_compras', error.message); return; }
  const ult = new Map((data as { pdv_id: number; ultima: string }[]).map((r) => [r.pdv_id, r.ultima]));
  const dias = (iso: string) => Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000);
  for (const c of clientes as (ChurnCliente & { dias_sin?: number })[]) {
    const u = ult.get(c.pdv_id);
    if (!u || (c.ultima_vta !== 'sin registro' && u <= c.ultima_vta.slice(0, 10))) continue;
    c.ultima_vta = u;
    if (c.dias_sin != null) c.dias_sin = dias(u);
  }
}
