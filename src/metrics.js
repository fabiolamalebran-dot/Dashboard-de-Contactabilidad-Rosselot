// Cálculo de indicadores. Definiciones (denominadores explícitos):
//   Asignados       = registros (leads) en el filtro
//   Gestionados     = registros cuyo estado no es "Pendiente"
//   Contactados     = contacto efectivo + contacto no efectivo
//   Cobertura       = gestionados / asignados
//   Contactabilidad = contactados / gestionados
//   Efectividad     = contactos efectivos / contactados
//   Tasa efectiva   = contactos efectivos / asignados
//   Conversión      = agenda visita "Sí" / contactados (solo si la columna tiene datos)
import { db, thresholds } from './db.js';
import { ratio, addDays, daysBetween, CATS, HttpError } from './util.js';

export const DIMS = { sucursal: 'sucursal', ejecutivo: 'ejecutivo', campana: 'campana', canal: 'canal' };

const asList = (v) => (v === undefined || v === '' ? [] : (Array.isArray(v) ? v : [v]).map(String).filter(Boolean));
const isoOk = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : null);

export function parseFilters(q) {
  const f = {
    desde: isoOk(q.desde), hasta: isoOk(q.hasta),
    sucursal: asList(q.sucursal), ejecutivo: asList(q.ejecutivo), campana: asList(q.campana), canal: asList(q.canal),
    estado: asList(q.estado).filter((e) => CATS.includes(e)),
  };
  if (f.desde && f.hasta && f.desde > f.hasta) throw new HttpError(400, 'La fecha "desde" es posterior a "hasta".');
  return f;
}

export function where(f, { skipDates = false } = {}) {
  const c = [], p = [];
  if (!skipDates && f.desde) { c.push('fecha >= ?'); p.push(f.desde); }
  if (!skipDates && f.hasta) { c.push('fecha <= ?'); p.push(f.hasta); }
  for (const d of ['sucursal', 'ejecutivo', 'campana', 'canal']) {
    if (f[d].length) { c.push(`${d} IN (${f[d].map(() => '?').join(',')})`); p.push(...f[d]); }
  }
  if (f.estado.length) { c.push(`estado_cat IN (${f.estado.map(() => '?').join(',')})`); p.push(...f.estado); }
  return { sql: c.length ? 'WHERE ' + c.join(' AND ') : '', params: p };
}

const AGG = `COUNT(*) asignados,
  SUM(estado_cat != 'PENDIENTE') gestionados,
  SUM(estado_cat IN ('EFECTIVO','NO_EFECTIVO')) contactados,
  SUM(estado_cat = 'EFECTIVO') efectivos,
  SUM(estado_cat = 'NO_EFECTIVO') no_efectivos,
  SUM(estado_cat = 'NO_CONTACTADO') no_contactados,
  SUM(estado_cat = 'PENDIENTE') pendientes,
  SUM(estado_fuente = 'contacto') fuente_contacto, SUM(estado_fuente = 'crm') fuente_crm,
  SUM(intentos) intentos_sum, COUNT(intentos) intentos_n,
  SUM(convertido) convertidos, COUNT(convertido) convertido_n,
  SUM(presupuesto) presupuesto_si, COUNT(presupuesto) presupuesto_n,
  SUM(cont_vendedor) cont_vendedor_si, COUNT(cont_vendedor) cont_vendedor_n,
  SUM(primer_contacto) primer_contacto_si, COUNT(primer_contacto) primer_contacto_n,
  SUM(seguimiento) seguimiento_si, COUNT(seguimiento) seguimiento_n,
  COUNT(DISTINCT fecha) dias, COUNT(DISTINCT sistema) n_sistemas, GROUP_CONCAT(DISTINCT sistema) sistemas, COUNT(DISTINCT rut_hash) clientes_unicos, COUNT(rut_hash) con_rut`;

/** Deriva tasas a partir de conteos. Las tasas con denominador 0 son null ("sin datos"), nunca 0. */
export function derive(r) {
  const z = (k) => Number(r?.[k] || 0);
  const out = {
    asignados: z('asignados'), gestionados: z('gestionados'), contactados: z('contactados'),
    efectivos: z('efectivos'), no_efectivos: z('no_efectivos'), no_contactados: z('no_contactados'), pendientes: z('pendientes'),
    fuente_contacto: z('fuente_contacto'), fuente_crm: z('fuente_crm'),
    clientes_unicos: z('clientes_unicos'), con_rut: z('con_rut'), dias: z('dias'),
  };
  out.sistemas = r?.sistemas ? String(r.sistemas).split(',') : [];
  out.cobertura = ratio(out.gestionados, out.asignados);
  // Contactabilidad solo es medible si la fuente distingue "gestionado sin contacto": con estados CRM que no
  // tienen esa categoría, contactados = gestionados por construcción (100% artificial).
  out.contactabilidad_medible = out.fuente_contacto > 0 || out.no_contactados > 0;
  out.contactabilidad = out.contactabilidad_medible ? ratio(out.contactados, out.gestionados) : null;
  if (!out.contactabilidad_medible && out.gestionados) out.contactabilidad_nota = 'No medible: los estados disponibles no distinguen gestiones sin contacto.';
  out.efectividad = ratio(out.efectivos, out.contactados);
  out.tasa_efectiva = ratio(out.efectivos, out.asignados);
  out.pct_pendientes = ratio(out.pendientes, out.asignados);
  out.intentos_prom = z('intentos_n') ? z('intentos_sum') / z('intentos_n') : null;
  out.conversion = z('convertido_n') ? ratio(z('convertidos'), out.contactados) : null;
  out.convertidos = z('convertido_n') ? z('convertidos') : null;
  for (const b of ['presupuesto', 'cont_vendedor', 'primer_contacto', 'seguimiento']) {
    out[b] = z(`${b}_n`) ? { si: z(`${b}_si`), n: z(`${b}_n`), pct: ratio(z(`${b}_si`), z(`${b}_n`)) } : null;
  }
  out.gestiones_por_dia = out.dias ? out.gestionados / out.dias : null;
  return out;
}

/** Período anterior de igual duración, inmediatamente previo. */
export function previousFilters(f) {
  if (!f.desde || !f.hasta) return null;
  const len = daysBetween(f.desde, f.hasta) + 1;
  return { ...f, desde: addDays(f.desde, -len), hasta: addDays(f.desde, -1) };
}

export function totals(f) {
  const w = where(f);
  return derive(db.prepare(`SELECT ${AGG} FROM records ${w.sql}`).get(...w.params));
}

/** Metas: específica de la entidad si existe; si no, la global. Siempre etiquetadas como metas. */
export function metasIndex() {
  const idx = {};
  for (const m of db.prepare('SELECT * FROM metas').all()) idx[`${m.dimension}|${m.valor}|${m.indicador}`] = m;
  return {
    get(dim, valor, ind) { return idx[`${dim}|${valor}|${ind}`] || idx[`global||${ind}`] || null; },
    list: Object.values(idx),
  };
}
function withTargets(row, dim, valor, metas) {
  const t = {};
  for (const ind of ['contactabilidad', 'cobertura', 'efectividad']) {
    const m = metas.get(dim, valor, ind);
    if (m) t[ind] = { objetivo: m.objetivo, origen: m.dimension === 'global' ? 'global' : 'específica', demo: !!m.is_demo,
      cumplimiento: row[ind] === null ? null : row[ind] / m.objetivo };
  }
  return { ...row, metas: t };
}

export function summary(f) {
  const metas = metasIndex();
  const cur = withTargets(totals(f), 'global', '', metas);
  const pf = previousFilters(f);
  const prev = pf ? totals(pf) : null;
  return { filtros: f, periodoAnterior: pf ? { desde: pf.desde, hasta: pf.hasta, tieneDatos: prev.asignados > 0 } : null,
    actual: cur, anterior: prev && prev.asignados > 0 ? prev : null,
    distribucion: distribution(f), serie: series(f, 'dia') };
}

export function distribution(f) {
  const w = where(f);
  const rows = db.prepare(`SELECT estado_cat cat, COUNT(*) n FROM records ${w.sql} GROUP BY 1`).all(...w.params);
  return CATS.map((c) => ({ cat: c, n: rows.find((r) => r.cat === c)?.n || 0 }));
}

export function series(f, gran = 'dia') {
  const key = gran === 'mes' ? "substr(fecha,1,7)" : gran === 'semana' ? "date(fecha, '-6 days', 'weekday 1')" : 'fecha';
  const w = where(f);
  const sql = `SELECT ${key} periodo, ${AGG} FROM records ${w.sql ? w.sql + ' AND' : 'WHERE'} fecha IS NOT NULL GROUP BY 1 ORDER BY 1`;
  return db.prepare(sql).all(...w.params).map((r) => ({ periodo: r.periodo, ...derive(r) }));
}

/** Desglose por dimensión, con período anterior y validez estadística para ranking. */
export function breakdown(f, dim) {
  if (!DIMS[dim]) throw new HttpError(400, 'Dimensión inválida.');
  const th = thresholds();
  const metas = metasIndex();
  const w = where(f);
  const rows = db.prepare(`SELECT ${dim} k, ${AGG} FROM records ${w.sql} GROUP BY 1`).all(...w.params);
  const pf = previousFilters(f);
  const prevMap = {};
  if (pf) {
    const pw = where(pf);
    for (const r of db.prepare(`SELECT ${dim} k, ${AGG} FROM records ${pw.sql} GROUP BY 1`).all(...pw.params)) prevMap[r.k ?? ''] = derive(r);
  }
  const metaDim = dim === 'canal' ? 'global' : dim;
  const total = totals(f);
  const items = rows.map((r) => {
    const d = withTargets(derive(r), metaDim, r.k ?? '', metas);
    const prev = prevMap[r.k ?? ''];
    return {
      key: r.k ?? '(sin dato)', ...d,
      share: ratio(d.asignados, total.asignados),
      share_pendientes: ratio(d.pendientes, total.pendientes),
      prev: prev ? { contactabilidad: prev.contactabilidad, cobertura: prev.cobertura, efectividad: prev.efectividad, asignados: prev.asignados } : null,
      comparable: d.gestionados >= th.min_muestra,
    };
  }).sort((a, b) => b.asignados - a.asignados);
  // Ranking solo entre entidades con muestra suficiente, ordenado por tasa efectiva (efectivos/asignados).
  // El ranking solo compara entidades cuyos estados provienen del mismo sistema (mismo vocabulario de estados).
  const groups = {};
  for (const it of items) {
    it.sistema = it.sistemas.length === 1 ? it.sistemas[0] : it.sistemas.length ? 'Mixto' : null;
    if (it.comparable && it.tasa_efectiva !== null && it.sistema && it.sistema !== 'Mixto') (groups[it.sistema] ||= []).push(it);
  }
  for (const g of Object.values(groups)) {
    g.sort((a, b) => b.tasa_efectiva - a.tasa_efectiva).forEach((it, i) => { it.rank = i + 1; it.rankDe = g.length; });
  }
  const sistemas = Object.keys(groups);
  return { dim, minMuestra: th.min_muestra, total, items, periodoAnterior: pf, sistemas, mezclaSistemas: total.sistemas.length > 1 };
}

export function motivos(f, limit = 12) {
  const w = where(f);
  return db.prepare(`SELECT motivo, estado_cat cat, COUNT(*) n FROM records ${w.sql ? w.sql + ' AND' : 'WHERE'} motivo IS NOT NULL
    GROUP BY 1,2 ORDER BY 3 DESC LIMIT ?`).all(...w.params, limit);
}

export function estadosDetalle(f) {
  const w = where(f);
  return db.prepare(`SELECT estado_fuente fuente, estado_raw raw, estado_cat cat, COUNT(*) n FROM records ${w.sql}
    GROUP BY 1,2,3 ORDER BY 4 DESC`).all(...w.params);
}

export function intentosDist(f) {
  const w = where(f);
  return db.prepare(`SELECT intentos, COUNT(*) n FROM records ${w.sql ? w.sql + ' AND' : 'WHERE'} intentos IS NOT NULL
    GROUP BY 1 ORDER BY 1`).all(...w.params);
}

/** Tabla dinámica: filas = dimensión, columnas = categoría de estado. */
export function pivot(f, rowsDim, colsDim = 'estado_cat') {
  const allowed = { ...DIMS, mes: 'substr(fecha,1,7)', semana: "date(fecha, '-6 days', 'weekday 1')", fecha: 'fecha', estado_cat: 'estado_cat', estado_crm: 'estado_crm', hoja: 'hoja' };
  if (!allowed[rowsDim] || !allowed[colsDim]) throw new HttpError(400, 'Dimensión inválida.');
  const w = where(f);
  return db.prepare(`SELECT ${allowed[rowsDim]} r, ${allowed[colsDim]} c, COUNT(*) n FROM records ${w.sql} GROUP BY 1,2`).all(...w.params);
}

export function options() {
  const d = (col) => db.prepare(`SELECT ${col} v, COUNT(*) n FROM records WHERE ${col} IS NOT NULL GROUP BY 1 ORDER BY 1`).all();
  const range = db.prepare('SELECT MIN(fecha) min, MAX(fecha) max, COUNT(*) n, SUM(is_demo) demo FROM records').get();
  const last = db.prepare('SELECT uploaded_at, filename, is_demo FROM uploads ORDER BY id DESC LIMIT 1').get();
  const fuentes = db.prepare('SELECT estado_fuente f, COUNT(*) n FROM records GROUP BY 1').all();
  const has = (col) => db.prepare(`SELECT 1 FROM records WHERE ${col} IS NOT NULL LIMIT 1`).get() !== undefined;
  return {
    sucursal: d('sucursal'), ejecutivo: d('ejecutivo'), campana: d('campana'), canal: d('canal'),
    rango: { min: range.min, max: range.max }, registros: range.n, demo: (range.demo || 0) > 0,
    ultimaCarga: last || null, fuentes,
    disponibles: Object.fromEntries(['fecha', 'sucursal', 'ejecutivo', 'campana', 'canal', 'motivo', 'intentos', 'convertido', 'presupuesto', 'cont_vendedor', 'primer_contacto', 'seguimiento', 'rut_hash']
      .map((c) => [c, has(c)])),
  };
}
