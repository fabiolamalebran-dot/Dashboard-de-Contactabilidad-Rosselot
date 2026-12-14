// Ingesta de planillas Excel.
// No asume una estructura fija: detecta encabezados por hoja, agrupa hojas con la misma estructura,
// sugiere un mapeo hacia los campos canónicos y deja que el administrador lo confirme antes de importar.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import XLSX from 'xlsx';
import { db, tx, audit, recordSalt, getSetting, setSetting } from './db.js';
import { config } from './config.js';
import { norm, clean, parseDate, parseIntSafe, parseBool, HttpError, CATS } from './util.js';

/** Campos canónicos. `syn` = sinónimos de encabezado (normalizados). `group` agrupa en la interfaz. */
export const FIELDS = {
  lead_id:   { label: 'ID del lead / registro', group: 'Identificación', syn: ['lead', 'id lead', 'n lead', 'numero lead', 'id registro', 'id', 'folio', 'id oportunidad'] },
  record_key:{ label: 'ID del cliente (RUT / correo / teléfono)', group: 'Identificación', syn: ['rut', 'rut cliente', 'id cliente', 'cliente id', 'codigo cliente', 'patente', 'vin', 'correo electronico', 'email', 'correo', 'telefono', 'fono', 'movil', 'celular'] },
  fecha:     { label: 'Fecha (creación / asignación del lead)', group: 'Dimensiones', syn: ['fecha de creacion', 'fecha creacion', 'f crea', 'fecha gestion', 'fecha de gestion', 'fecha asignacion', 'fecha de asignacion', 'fecha', 'fecha carga', 'fecha ingreso', 'fecha registro'] },
  sucursal:  { label: 'Sucursal', group: 'Dimensiones', syn: ['sucursal', 'local', 'sede', 'concesionario', 'tienda', 'agencia', 'sala de ventas', 'punto de venta'] },
  ejecutivo: { label: 'Ejecutivo / responsable', group: 'Dimensiones', syn: ['ejecutivo', 'ejecutiva', 'propietario del candidato', 'propietario', 'vendedor', 'vendedora', 'asesor', 'asesora', 'agente', 'operador', 'gestor', 'responsable'] },
  campana:   { label: 'Campaña (si no se usa el nombre de la hoja)', group: 'Dimensiones', syn: ['campana', 'nombre campana', 'tipo campana', 'campaña'] },
  canal:     { label: 'Canal / origen del lead', group: 'Dimensiones', syn: ['canal', 'origen del candidato', 'origen', 'fuente', 'medio'] },
  modelo:    { label: 'Modelo (solo para identificar el registro)', group: 'Dimensiones', syn: ['modelo', 'version'] },
  estado:    { label: 'Estado de contacto (contact center)', group: 'Gestión', syn: ['estado de contacto', 'estado contacto', 'resultado llamada', 'resultado contacto', 'tipificacion', 'resultado gestion', 'estado gestion', 'estado de gestion'] },
  estado_crm:{ label: 'Estado en CRM (respaldo si falta el de contacto)', group: 'Gestión', syn: ['estado de candidato', 'estado candidato', 'estado', 'estado lead', 'status', 'estatus', 'resultado'] },
  motivo:    { label: 'Motivo (no compra / no contacto)', group: 'Gestión', syn: ['motivo no compra', 'motivo no contacto', 'motivo de no contacto', 'motivo', 'sub estado', 'subestado', 'razon', 'causa'] },
  intentos:  { label: 'N.º de intentos de contacto', group: 'Gestión', syn: ['intentos', 'n intentos', 'numero intentos', 'cantidad intentos', 'cantidad llamadas', 'n llamadas', 'numero llamadas'] },
  convertido:{ label: 'Agenda visita / conversión (Sí/No)', group: 'Proceso comercial', syn: ['agenda visita', 'agendado', 'agendamiento', 'cita agendada', 'venta', 'convertido', 'conversion'] },
  presupuesto:{ label: 'Presupuesto enviado (Sí/No)', group: 'Proceso comercial', syn: ['presupuesto', 'cotizacion', 'cotizacion enviada'] },
  cont_vendedor:{ label: 'Contacto del vendedor (Sí/No)', group: 'Proceso comercial', syn: ['cont vendedor', 'contacto vendedor', 'contactado por vendedor'] },
  primer_contacto:{ label: 'Primer contacto a tiempo (Sí/No)', group: 'Proceso comercial', syn: ['t 1er cont', 't 1er contacto', 'primer contacto', 'tiempo primer contacto'] },
  seguimiento:{ label: 'Seguimiento a tiempo (Sí/No)', group: 'Proceso comercial', syn: ['t seguimiento', 'seguimiento', 'tiempo seguimiento'] },
};
const BOOL_FIELDS = ['convertido', 'presupuesto', 'cont_vendedor', 'primer_contacto', 'seguimiento'];

/**
 * Clasificación inicial de estados. Contacto = lista de valores de la hoja "Lista" de Rosselot.
 * CRM = criterios confirmados por la Jefa de Procesos (Habilitado = contacto efectivo; Cliente Potencial = pendiente)
 * más supuestos provisionales que se revisan en Administración → Clasificación de estados.
 */
export const DEFAULT_ESTADO_MAP = {
  contacto: {
    'interesado': 'EFECTIVO',
    'contactado': 'NO_EFECTIVO',
    'sin interes': 'NO_EFECTIVO',
    'compro a 3 meses': 'NO_EFECTIVO',
    'llamar mas tarde': 'NO_EFECTIVO',
    'no contesta': 'NO_CONTACTADO',
    'cuelga la llamada': 'NO_CONTACTADO',
    'numero erroneo': 'NO_CONTACTADO',
    'sin telefono': 'NO_CONTACTADO',
  },
  crm: {
    'habilitado': 'EFECTIVO',
    'cliente potencial': 'PENDIENTE',
    'pendiente de contacto': 'PENDIENTE',
    'lead no trabajado': 'PENDIENTE',
    'contactado': 'NO_EFECTIVO',
    'no compra': 'NO_EFECTIVO',
    'lead no concretado': 'NO_EFECTIVO',
    'en negociacion': 'EFECTIVO',
    'cliente agenda visita a piso': 'EFECTIVO',
  },
};
export const CONFIRMED_CRM = ['habilitado', 'cliente potencial'];

export function estadoMaps() {
  const saved = getSetting('estado_map_v2', {});
  return {
    contacto: { ...DEFAULT_ESTADO_MAP.contacto, ...(saved.contacto || {}) },
    crm: { ...DEFAULT_ESTADO_MAP.crm, ...(saved.crm || {}) },
  };
}

/** Sugerencia por palabras clave para valores nunca vistos. Siempre requiere confirmación. */
const KEYWORDS = [
  ['NO_CONTACTADO', ['no contesta', 'no responde', 'sin respuesta', 'buzon', 'apagado', 'ocupado', 'erroneo', 'equivocado', 'invalido', 'fuera de servicio', 'inubicable', 'sin telefono', 'no se pudo localizar', 'cuelga']],
  ['NO_EFECTIVO', ['no interesado', 'sin interes', 'rechaza', 'no acepta', 'llamar', 'rellamar', 'ya compro', 'compro', 'no compra', 'no concretado', 'no desea']],
  ['PENDIENTE', ['pendiente', 'no trabajado', 'sin gestion', 'por gestionar', 'nuevo', 'asignado', 'por contactar']],
  ['EFECTIVO', ['agenda', 'cita', 'venta', 'interesado', 'negociacion', 'cotiza', 'habilitado', 'reserva', 'oferta']],
];
export function suggestCategory(source, n) {
  const maps = estadoMaps();
  if (maps[source][n]) return maps[source][n];
  for (const [cat, words] of KEYWORDS) if (words.some((w) => n.includes(w))) return cat;
  return null;
}

// ---------- Lectura del libro ----------
function readWorkbook(file) {
  try {
    return XLSX.readFile(file, { cellDates: true, dense: true });
  } catch {
    throw new HttpError(400, 'No se pudo leer el archivo. Verifica que sea un Excel válido (.xlsx o .xls).');
  }
}
function sheetRows(wb, sheet) {
  const ws = wb.Sheets[sheet];
  if (!ws) throw new HttpError(400, `La hoja "${sheet}" no existe.`);
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
}
const isBlankRow = (r) => !r || r.every((c) => c === null || String(c).trim() === '');

/** Encabezado = fila (entre las 20 primeras) con más textos distintos no numéricos. */
function detectHeader(rows) {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const cells = (rows[i] || []).filter((c) => typeof c === 'string' && c.trim() && isNaN(Number(c)));
    const score = new Set(cells.map(norm)).size;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}
function headersOf(row) {
  const seen = new Map();
  const out = (row || []).map((c, i) => {
    let name = clean(c) || `Columna ${i + 1}`;
    const k = norm(name);
    if (seen.has(k)) { seen.set(k, seen.get(k) + 1); name = `${name} (${seen.get(k)})`; } else seen.set(k, 1);
    return name;
  });
  // Quitar columnas finales sin nombre (Excel suele traer rangos vacíos).
  while (out.length && /^Columna \d+$/.test(out[out.length - 1])) out.pop();
  return out;
}
function guessType(vals) {
  const v = vals.filter((x) => x !== null && x !== '');
  if (!v.length) return 'vacía';
  if (v.filter((x) => x instanceof Date || (typeof x === 'string' && parseDate(x))).length / v.length > 0.8) return 'fecha';
  if (v.filter((x) => typeof x === 'number').length / v.length > 0.8) return 'número';
  return 'texto';
}
// Columnas con datos personales: se perfilan, pero sus valores de muestra no se envían al navegador.
const PII = /\b(rut|nombre|apellidos?|cliente|correo|email|mail|telefono|fono|movil|celular|obs|observacion)\b/;

function profileSheet(wb, name) {
  const rows = sheetRows(wb, name);
  const h = detectHeader(rows);
  const headers = headersOf(rows[h]);
  const body = rows.slice(h + 1).filter((r) => !isBlankRow(r));
  const columns = headers.map((col, i) => {
    const vals = body.map((r) => r[i] ?? null);
    const filled = vals.filter((v) => v !== null && String(v).trim() !== '');
    const distinct = new Set(filled.map((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim())));
    const pii = PII.test(norm(col)) && !/sucursal/.test(norm(col));
    return {
      name: col, type: guessType(vals), filled: filled.length, distinct: distinct.size, pii,
      samples: pii ? [] : [...distinct].slice(0, 6).map((s) => s.slice(0, 40)),
    };
  });
  return { name, headerRow: h + 1, rows: body.length, headers, columns };
}

function suggestMapping(columns) {
  const mapping = {};
  const used = new Set();
  const order = ['estado', 'estado_crm', 'fecha', 'sucursal', 'ejecutivo', 'lead_id', 'record_key', 'campana', 'canal', 'modelo', 'motivo', 'intentos', ...BOOL_FIELDS];
  for (const f of order) {
    let best = null, bestScore = 0;
    columns.forEach((c, i) => {
      if (used.has(i)) return;
      const n = norm(c.name);
      FIELDS[f].syn.forEach((s, rank) => {
        let sc = n === s ? 100 : (n.startsWith(s + ' ') || n.endsWith(' ' + s)) && s.length > 3 ? 60 : 0;
        if (!sc) return;
        sc -= rank * 0.5; // los primeros sinónimos tienen prioridad
        if (f === 'fecha' && c.type !== 'fecha' && c.type !== 'vacía') sc -= 50;
        if (sc > bestScore) { bestScore = sc; best = i; }
      });
    });
    if (best !== null && bestScore >= 50) { mapping[f] = columns[best].name; used.add(best); }
  }
  return mapping;
}

/** Paso 1: estructura del libro, hojas agrupadas por formato y mapeo sugerido por formato. */
export function analyze(tmpId, originalName) {
  const wb = readWorkbook(tmpPath(tmpId));
  const sheets = wb.SheetNames.map((s) => profileSheet(wb, s));
  const layouts = new Map();
  for (const s of sheets) {
    const sig = s.headers.map(norm).join('|');
    if (!layouts.has(sig)) layouts.set(sig, { id: `F${layouts.size + 1}`, sheets: [], columns: s.columns.map((c) => ({ ...c, filled: 0 })), rows: 0 });
    const L = layouts.get(sig);
    L.sheets.push(s.name);
    L.rows += s.rows;
    s.columns.forEach((c, i) => {
      const lc = L.columns[i];
      lc.filled += c.filled;
      if (lc.samples.length < 6) lc.samples = [...new Set([...lc.samples, ...c.samples])].slice(0, 6);
      if (lc.type === 'vacía') lc.type = c.type;
    });
  }
  const out = [...layouts.values()].map((L) => {
    const suggested = suggestMapping(L.columns);
    // Una hoja se propone para importar si tiene algún estado y sucursal (excluye hojas auxiliares como "Lista").
    const include = Boolean((suggested.estado || suggested.estado_crm) && suggested.sucursal) && L.rows > 1;
    return { ...L, suggested, include };
  });
  return {
    tmpId, filename: originalName, fields: FIELDS,
    sheets: sheets.map(({ name, rows, headerRow }) => ({ name, rows, headerRow })),
    layouts: out,
    lastPlan: getSetting('last_plan', null),
  };
}

/**
 * plan = { sheets: { [hoja]: mapping }, campanaFromSheet: boolean }
 * Solo se importan las hojas incluidas en plan.sheets.
 */
function extract(tmpId, plan, maps) {
  if (!plan?.sheets || !Object.keys(plan.sheets).length) throw new HttpError(400, 'Selecciona al menos una hoja para importar.');
  const wb = readWorkbook(tmpPath(tmpId));
  const salt = recordSalt();
  const hmac = (s) => crypto.createHmac('sha256', salt).update(s).digest('hex');
  const records = [];
  const estados = { contacto: new Map(), crm: new Map() };
  const stats = { total: 0, porHoja: {}, sinEstado: 0, badDates: 0, badIntentos: 0, missing: {}, rutRepetidos: 0, clavesRepetidas: 0, fuente: { contacto: 0, crm: 0, sin_dato: 0 } };
  const seenKeys = new Map();
  const rutCount = new Map();

  for (const [sheet, mapping] of Object.entries(plan.sheets)) {
    if (!mapping.estado && !mapping.estado_crm) throw new HttpError(400, `Hoja "${sheet}": indica la columna de estado de contacto o de estado CRM.`);
    const rows = sheetRows(wb, sheet);
    const h = detectHeader(rows);
    const headers = headersOf(rows[h]);
    const idx = {};
    for (const [f, col] of Object.entries(mapping)) {
      if (!col) continue;
      if (!FIELDS[f]) throw new HttpError(400, `Campo desconocido: ${f}`);
      const i = headers.indexOf(col);
      if (i < 0) throw new HttpError(400, `Hoja "${sheet}": la columna "${col}" no existe.`);
      idx[f] = i;
    }
    const get = (r, f) => (idx[f] === undefined ? null : r[idx[f]]);
    let n = 0;
    for (const r of rows.slice(h + 1)) {
      if (isBlankRow(r)) continue;
      n++; stats.total++;
      for (const f of Object.keys(idx)) if (clean(get(r, f)) === null) {
        stats.missing[f] = stats.missing[f] || { n: 0, cols: new Set() };
        stats.missing[f].n++; stats.missing[f].cols.add(mapping[f]);
      }
      const fRaw = get(r, 'fecha');
      const fecha = parseDate(fRaw);
      if (fRaw !== null && fRaw !== '' && !fecha) stats.badDates++;
      const iRaw = get(r, 'intentos');
      const intentos = parseIntSafe(iRaw);
      if (iRaw !== null && iRaw !== '' && intentos === null) stats.badIntentos++;

      const contacto = clean(get(r, 'estado'));
      const crm = clean(get(r, 'estado_crm'));
      let fuente = 'sin_dato', raw = null;
      if (contacto) { fuente = 'contacto'; raw = contacto; } else if (crm) { fuente = 'crm'; raw = crm; }
      stats.fuente[fuente]++;
      if (fuente === 'sin_dato') stats.sinEstado++;
      for (const [src, v] of [['contacto', contacto], ['crm', crm]]) {
        if (!v) continue;
        const k = norm(v);
        const e = estados[src].get(k) || { raw: v, n: 0, usados: 0 };
        e.n++; if (src === fuente) e.usados++;
        estados[src].set(k, e);
      }

      const sucRaw = clean(get(r, 'sucursal'));
      const rut = clean(get(r, 'record_key'));
      const rutKey = rut ? norm(rut).replace(/\s/g, '') : null;
      const campana = plan.campanaFromSheet ? sheet : clean(get(r, 'campana'));
      if (rutKey) {
        const ck = `${rutKey}|${campana}`;
        rutCount.set(ck, (rutCount.get(ck) || 0) + 1);
        if (rutCount.get(ck) > 1) stats.rutRepetidos++;
      }
      // Clave estable para actualizar (no duplicar) al volver a subir la planilla:
      // ID de lead si existe; si no, cliente + campaña + fecha + modelo + n.º de aparición.
      const leadId = clean(get(r, 'lead_id'));
      let base = leadId ? `lead:${norm(leadId)}|${norm(campana)}`
        : `c:${rutKey ?? ''}|${norm(campana)}|${fecha ?? ''}|${norm(get(r, 'modelo'))}|${norm(sucRaw)}`;
      if (!leadId && !rutKey) base += `|row:${norm(JSON.stringify(r))}`;
      const occ = (seenKeys.get(base) || 0) + 1;
      seenKeys.set(base, occ);
      if (leadId && occ > 1) stats.clavesRepetidas++;

      const rec = {
        hoja: sheet, fecha,
        sucursal_raw: sucRaw, sucursal: fixText(sucRaw),
        ejecutivo: fixText(clean(get(r, 'ejecutivo'))),
        campana, canal: clean(get(r, 'canal')),
        estado_raw: raw, estado_fuente: fuente, estado_crm: crm,
        sistema: fuente === 'contacto' ? 'Contact center' : fuente === 'crm' ? `CRM · ${mapping.estado_crm}` : null,
        motivo: clean(get(r, 'motivo')), intentos,
        rut_hash: rutKey ? hmac(`rut:${rutKey}`) : null,
        dedup_key: hmac(`${base}#${occ}`),
      };
      for (const b of BOOL_FIELDS) rec[b] = idx[b] === undefined ? null : parseBool(get(r, b));
      if (maps) rec.estado_cat = fuente === 'sin_dato' ? 'PENDIENTE' : maps[fuente][norm(raw)];
      records.push(rec);
    }
    stats.porHoja[sheet] = n;
  }

  const toList = (m, src) => [...m.entries()].map(([k, e]) => ({
    source: src, norm: k, raw: e.raw, n: e.n, usados: e.usados,
    suggested: suggestCategory(src, k),
    confirmed: src === 'crm' ? CONFIRMED_CRM.includes(k) : Boolean(getSetting('estado_map_v2', {}).contacto?.[k] || DEFAULT_ESTADO_MAP.contacto[k]),
  })).sort((a, b) => b.n - a.n);

  const warnings = [];
  const pct = (x) => `${((x / Math.max(stats.total, 1)) * 100).toFixed(1)}%`;
  if (stats.fuente.contacto === 0) warnings.push('Ningún registro tiene estado de contacto del contact center: la clasificación se basa en el estado del CRM.');
  else if (stats.fuente.crm) warnings.push(`${stats.fuente.crm} registros (${pct(stats.fuente.crm)}) sin estado de contacto: se clasificaron con el estado del CRM.`);
  if (stats.sinEstado) warnings.push(`${stats.sinEstado} registros sin ningún estado: se consideran pendientes de gestión.`);
  if (stats.rutRepetidos) warnings.push(`${stats.rutRepetidos} filas repiten un RUT ya presente en la misma campaña. Se cuentan todas (criterio definido); revisar posibles duplicados.`);
  if (stats.clavesRepetidas) warnings.push(`${stats.clavesRepetidas} filas repiten el mismo ID de lead dentro de la planilla.`);
  for (const [f, m] of Object.entries(stats.missing)) {
    if (f === 'estado' || f === 'estado_crm') continue;
    warnings.push(`${FIELDS[f].label}: ${m.n} filas vacías (${pct(m.n)}) en columna "${[...m.cols].join('", "')}".`);
  }
  if (stats.badDates) warnings.push(`${stats.badDates} fechas con formato no reconocido (se guardan sin fecha).`);
  if (stats.badIntentos) warnings.push(`${stats.badIntentos} valores de intentos no numéricos (se ignoran).`);
  const anyMapped = (f) => Object.values(plan.sheets).some((m) => m[f]);
  if (!anyMapped('fecha')) warnings.push('Sin columna de fecha: no será posible analizar evolución ni comparar períodos.');
  for (const f of ['sucursal', 'ejecutivo']) if (!anyMapped(f)) warnings.push(`Sin columna de ${FIELDS[f].label.toLowerCase()}: ese módulo quedará sin datos.`);

  return { records, estados: [...toList(estados.contacto, 'contacto'), ...toList(estados.crm, 'crm')], stats, warnings };
}

/** Corrige caracteres mal codificados frecuentes en exportaciones de CRM (p. ej. "VICU¥A" → "VICUÑA"). */
function fixText(s) {
  return s ? s.replace(/¥/g, 'Ñ').replace(/\s+/g, ' ').trim() : s;
}

/** Paso 2: vista previa (estados distintos, estadísticas y advertencias) sin importar. */
export function preview(tmpId, plan) {
  const p = extract(tmpId, plan, null);
  const fechas = p.records.map((r) => r.fecha).filter(Boolean).sort();
  return {
    estados: p.estados, warnings: p.warnings,
    stats: { ...p.stats, missing: undefined, desde: fechas[0] ?? null, hasta: fechas.at(-1) ?? null },
  };
}

/** Paso 3: importar. estadoMap = { contacto: {norm: CAT}, crm: {norm: CAT} } */
export function commit({ tmpId, filename, plan, estadoMap, purgeDemo, userId }) {
  const maps = estadoMaps();
  for (const src of ['contacto', 'crm']) for (const [k, v] of Object.entries(estadoMap?.[src] || {})) {
    if (!CATS.includes(v)) throw new HttpError(400, `Categoría inválida para "${k}".`);
    maps[src][k] = v;
  }
  const parsed = extract(tmpId, plan, maps);
  const missing = parsed.records.filter((r) => !r.estado_cat);
  if (missing.length) {
    const vals = [...new Set(missing.map((r) => `${r.estado_raw} (${r.estado_fuente})`))];
    throw new HttpError(400, `Hay estados sin clasificar: ${vals.slice(0, 6).join(', ')}`);
  }
  const aliases = getSetting('sucursal_alias', {});
  const result = tx(() => {
    if (purgeDemo) purgeDemoData();
    const up = db.prepare(`INSERT INTO uploads(filename,sheet,uploaded_by,rows_total,mapping_json,warnings_json) VALUES (?,?,?,?,?,?)`)
      .run(filename, Object.keys(plan.sheets).join(', '), userId, parsed.stats.total, JSON.stringify(plan), JSON.stringify(parsed.warnings));
    const uploadId = Number(up.lastInsertRowid);
    const exists = db.prepare('SELECT 1 FROM records WHERE dedup_key = ?');
    const cols = ['hoja', 'fecha', 'sucursal', 'sucursal_raw', 'ejecutivo', 'campana', 'canal', 'estado_raw', 'estado_fuente', 'estado_crm', 'sistema',
      'estado_cat', 'motivo', 'intentos', 'convertido', 'presupuesto', 'cont_vendedor', 'primer_contacto', 'seguimiento', 'rut_hash'];
    const ins = db.prepare(`INSERT INTO records(upload_id, dedup_key, ${cols.join(',')}) VALUES ($upload_id, $dedup_key, ${cols.map((c) => '$' + c).join(',')})
      ON CONFLICT(dedup_key) DO UPDATE SET upload_id=excluded.upload_id, ${cols.map((c) => `${c}=excluded.${c}`).join(', ')}, updated_at=datetime('now')`);
    let inserted = 0, updated = 0;
    for (const r of parsed.records) {
      if (exists.get(r.dedup_key)) updated++; else inserted++;
      if (r.sucursal_raw && aliases[r.sucursal_raw]) r.sucursal = aliases[r.sucursal_raw];
      const params = { $upload_id: uploadId, $dedup_key: r.dedup_key };
      for (const c of cols) params['$' + c] = r[c] ?? null;
      ins.run(params);
    }
    db.prepare(`UPDATE uploads SET rows_imported=?, rows_inserted=?, rows_updated=?, rows_duplicated=?, rows_invalid=0 WHERE id=?`)
      .run(parsed.records.length, inserted, updated, parsed.stats.rutRepetidos, uploadId);
    const saved = getSetting('estado_map_v2', {});
    for (const src of ['contacto', 'crm']) saved[src] = { ...(saved[src] || {}), ...(estadoMap?.[src] || {}) };
    setSetting('estado_map_v2', saved);
    setSetting('last_plan', plan);
    return { uploadId, inserted, updated, imported: parsed.records.length, total: parsed.stats.total, porHoja: parsed.stats.porHoja, fuente: parsed.stats.fuente, warnings: parsed.warnings };
  });
  discardTmp(tmpId);
  audit(userId, 'upload', { filename, uploadId: result.uploadId, inserted: result.inserted, updated: result.updated });
  return result;
}

/** Reclasificar registros ya cargados (sin volver a subir la planilla). */
export function reclassify(changes, userId) {
  const saved = getSetting('estado_map_v2', {});
  const upd = db.prepare('UPDATE records SET estado_cat = ? WHERE estado_fuente = ? AND estado_raw = ?');
  let n = 0;
  tx(() => {
    for (const { source, norm: k, category } of changes) {
      if (!['contacto', 'crm'].includes(source) || !CATS.includes(category)) throw new HttpError(400, 'Cambio de clasificación inválido.');
      saved[source] = { ...(saved[source] || {}), [k]: category };
      // estado_raw guarda el texto original; se compara normalizado.
      const raws = db.prepare('SELECT DISTINCT estado_raw FROM records WHERE estado_fuente = ?').all(source).map((r) => r.estado_raw).filter((r) => norm(r) === k);
      for (const raw of raws) n += Number(upd.run(category, source, raw).changes);
    }
    setSetting('estado_map_v2', saved);
  });
  audit(userId, 'reclassify', { changes });
  return { updated: n };
}

export function estadoCatalog() {
  const maps = estadoMaps();
  return db.prepare(`SELECT estado_fuente source, estado_raw raw, estado_cat cat, COUNT(*) n FROM records
    WHERE estado_fuente != 'sin_dato' GROUP BY 1,2,3 ORDER BY 1,4 DESC`).all().map((r) => {
    const k = norm(r.raw);
    return { ...r, norm: k, mapped: maps[r.source][k] ?? null,
      confirmed: r.source === 'crm' ? CONFIRMED_CRM.includes(k) || Boolean(getSetting('estado_map_v2', {}).crm?.[k]) : true };
  });
}

/** Homologación de sucursales: distintos sistemas nombran la misma sucursal de forma diferente. */
export function setSucursalAlias(raw, canonical, userId) {
  const aliases = getSetting('sucursal_alias', {});
  if (canonical) aliases[raw] = canonical.trim(); else delete aliases[raw];
  setSetting('sucursal_alias', aliases);
  db.prepare('UPDATE records SET sucursal = ? WHERE sucursal_raw = ?').run(canonical ? canonical.trim() : fixText(raw), raw);
  audit(userId, 'sucursal_alias', { raw, canonical });
}
export function sucursalCatalog() {
  const aliases = getSetting('sucursal_alias', {});
  return db.prepare(`SELECT sucursal_raw raw, sucursal, COUNT(*) n, GROUP_CONCAT(DISTINCT hoja) hojas FROM records
    WHERE sucursal_raw IS NOT NULL GROUP BY 1 ORDER BY 2`).all().map((r) => ({ ...r, alias: aliases[r.raw] ?? null }));
}

export function purgeDemoData() {
  db.prepare('DELETE FROM records WHERE is_demo = 1').run();
  db.prepare('DELETE FROM uploads WHERE is_demo = 1').run();
  db.prepare('DELETE FROM metas WHERE is_demo = 1').run();
}

// ---------- Archivos temporales: fuera de la carpeta pública; se borran al importar o a las 2 h. ----------
export function tmpPath(id) {
  if (!/^[a-f0-9]{32}$/.test(String(id))) throw new HttpError(400, 'Identificador de archivo inválido.');
  const p = path.join(config.dataDir, 'tmp', id);
  if (!fs.existsSync(p)) throw new HttpError(410, 'El archivo temporal expiró. Vuelve a subirlo.');
  return p;
}
export const newTmpId = () => crypto.randomBytes(16).toString('hex');
export function discardTmp(id) { try { fs.unlinkSync(path.join(config.dataDir, 'tmp', id)); } catch { /* ya eliminado */ } }
export function sweepTmp() {
  const dir = path.join(config.dataDir, 'tmp');
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (Date.now() - fs.statSync(p).mtimeMs > 2 * 3600000) fs.unlinkSync(p);
  }
}
