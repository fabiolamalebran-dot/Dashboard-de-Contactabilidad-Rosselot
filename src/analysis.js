// Alertas y hallazgos. Todo se calcula a partir de los datos y umbrales configurados;
// no se atribuyen causas: solo se describen magnitudes, diferencias y concentraciones.
import { thresholds, getSetting } from './db.js';
import { summary, breakdown, totals, previousFilters, options } from './metrics.js';
import { CONFIRMED_CRM, estadoMaps } from './ingest.js';
import { norm } from './util.js';

export const pct = (x, d = 1) => (x === null || x === undefined ? 's/d' : `${(x * 100).toFixed(d).replace('.', ',')}%`);
export const num = (x) => (x === null || x === undefined ? 's/d' : Math.round(x).toLocaleString('es-CL'));
const pp = (x) => `${x > 0 ? '+' : ''}${(x * 100).toFixed(1).replace('.', ',')} pp`;
const DIM_LABEL = { sucursal: 'Sucursal', ejecutivo: 'Ejecutivo', campana: 'Campaña', canal: 'Canal' };

export function alerts(f, { includeEjecutivos = true } = {}) {
  const th = thresholds();
  const out = [];
  const push = (a) => out.push({ id: `${a.tipo}|${a.dim || 'global'}|${a.entidad || ''}`, ...a });
  const dims = ['sucursal', 'campana', ...(includeEjecutivos ? ['ejecutivo'] : [])];
  const excluded = {};

  for (const dim of dims) {
    const b = breakdown(f, dim);
    excluded[dim] = b.items.filter((i) => !i.comparable).length;
    for (const it of b.items.filter((i) => i.comparable)) {
      const base = { dim, dimLabel: DIM_LABEL[dim], entidad: it.key, n: it.asignados };
      if (it.contactabilidad !== null && it.contactabilidad < th.contactabilidad_min) push({ ...base, tipo: 'baja_contactabilidad',
        severidad: it.contactabilidad < th.contactabilidad_min * 0.75 ? 'critical' : 'serious', indicador: 'Contactabilidad',
        valor: it.contactabilidad, umbral: th.contactabilidad_min,
        mensaje: `Contactabilidad ${pct(it.contactabilidad)} (umbral ${pct(th.contactabilidad_min, 0)}): ${num(it.contactados)} contactados de ${num(it.gestionados)} gestionados.` });
      if (it.pct_pendientes !== null && it.pct_pendientes > th.pendientes_max) push({ ...base, tipo: 'pendientes',
        severidad: it.pct_pendientes > Math.min(0.95, th.pendientes_max * 1.5) ? 'critical' : 'serious', indicador: 'Pendientes',
        valor: it.pct_pendientes, umbral: th.pendientes_max,
        mensaje: `${num(it.pendientes)} pendientes de gestión (${pct(it.pct_pendientes)} de ${num(it.asignados)} asignados; máximo ${pct(th.pendientes_max, 0)}).` });
      if (it.cobertura !== null && it.cobertura < th.cobertura_min && !(it.pct_pendientes > th.pendientes_max)) push({ ...base, tipo: 'baja_cobertura',
        severidad: 'warning', indicador: 'Cobertura', valor: it.cobertura, umbral: th.cobertura_min,
        mensaje: `Cobertura de gestión ${pct(it.cobertura)} (umbral ${pct(th.cobertura_min, 0)}).` });
      if (dim === 'campana' && it.efectividad !== null && it.efectividad < th.efectividad_min) push({ ...base, tipo: 'baja_efectividad',
        severidad: 'serious', indicador: 'Efectividad', valor: it.efectividad, umbral: th.efectividad_min,
        mensaje: `Efectividad ${pct(it.efectividad)}: ${num(it.efectivos)} contactos efectivos de ${num(it.contactados)} contactados (umbral ${pct(th.efectividad_min, 0)}).` });
      for (const [ind, m] of Object.entries(it.metas || {})) {
        if (m.cumplimiento !== null && m.cumplimiento < 1) push({ ...base, tipo: `meta_${ind}`, severidad: m.cumplimiento < 0.85 ? 'serious' : 'warning',
          indicador: `Meta de ${ind}`, valor: it[ind], umbral: m.objetivo,
          mensaje: `${ind[0].toUpperCase() + ind.slice(1)} ${pct(it[ind])} vs meta ${m.origen} ${pct(m.objetivo, 0)}${m.demo ? ' (meta de demostración)' : ''}: cumplimiento ${pct(m.cumplimiento, 0)}.` });
      }
      if (it.prev && it.prev.asignados >= th.min_muestra && it.contactabilidad !== null && it.prev.contactabilidad !== null) {
        const delta = it.contactabilidad - it.prev.contactabilidad;
        if (delta <= -th.variacion_pp / 100) push({ ...base, tipo: 'variacion', severidad: 'warning', indicador: 'Variación contactabilidad',
          valor: delta, umbral: -th.variacion_pp / 100,
          mensaje: `Contactabilidad bajó ${pp(delta)} respecto del período anterior (${pct(it.prev.contactabilidad)} → ${pct(it.contactabilidad)}).` });
      }
    }
  }

  // Alertas globales
  const t = totals(f);
  const pf = previousFilters(f);
  if (pf) {
    const p = totals(pf);
    if (p.asignados >= th.min_muestra) for (const ind of ['contactabilidad', 'cobertura', 'efectividad']) {
      if (t[ind] === null || p[ind] === null) continue;
      const delta = t[ind] - p[ind];
      if (Math.abs(delta) >= th.variacion_pp / 100) push({ tipo: `var_global_${ind}`, dimLabel: 'Total', entidad: 'Total', n: t.asignados,
        severidad: delta < 0 ? 'serious' : 'info', indicador: `Variación ${ind}`, valor: delta, umbral: th.variacion_pp / 100,
        mensaje: `${ind[0].toUpperCase() + ind.slice(1)} total ${delta < 0 ? 'bajó' : 'subió'} ${pp(delta)} vs período anterior (${pct(p[ind])} → ${pct(t[ind])}).` });
    }
  }
  if (t.pendientes > 0) push({ tipo: 'sin_gestion', dimLabel: 'Total', entidad: 'Total', n: t.asignados,
    severidad: t.pct_pendientes > th.pendientes_max ? 'serious' : 'info', indicador: 'Registros sin gestión', valor: t.pct_pendientes, umbral: th.pendientes_max,
    mensaje: `${num(t.pendientes)} registros sin gestión registrada (${pct(t.pct_pendientes)} del total).` });

  const calidad = dataQuality(f, t);
  const order = { critical: 0, serious: 1, warning: 2, info: 3 };
  out.sort((a, b) => order[a.severidad] - order[b.severidad] || (b.n || 0) - (a.n || 0));
  return { umbrales: th, alertas: out, excluidas: excluded, calidad };
}

/** Advertencias sobre la base de datos (no son alertas de gestión). */
export function dataQuality(f, t = totals(f)) {
  const notas = [];
  if (t.asignados && t.fuente_crm / t.asignados > 0.5) notas.push(`${pct(t.fuente_crm / t.asignados)} de los registros se clasificó con el estado del CRM porque la columna "Estado de Contacto" del contact center está vacía.`);
  const maps = estadoMaps();
  const saved = getSetting('estado_map_v2', {}).crm || {};
  const provisional = Object.keys(maps.crm).filter((k) => !CONFIRMED_CRM.includes(k) && !saved[k]);
  if (provisional.length && t.fuente_crm) notas.push(`Clasificación provisional (pendiente de validar) para estados CRM: ${provisional.join(', ')}.`);
  if (t.sistemas.length > 1) notas.push(`Los datos filtrados combinan ${t.sistemas.length} fuentes de estado con vocabularios distintos (${t.sistemas.join('; ')}). Las comparaciones entre ellas pueden reflejar diferencias de registro y no de gestión; los rankings se calculan dentro de cada fuente.`);
  if (!t.contactabilidad_medible && t.gestionados) notas.push('Contactabilidad no medible: ningún estado disponible distingue "gestionado sin contacto". Se medirá cuando se complete la columna "Estado de Contacto".');
  if (t.con_rut && t.con_rut > t.clientes_unicos) notas.push(`${num(t.con_rut - t.clientes_unicos)} registros comparten RUT con otro registro (mismo cliente en más de un lead).`);
  return notas;
}

/** Respuestas a las preguntas de gestión, cada una con su evidencia numérica. */
export function insights(f, { includeEjecutivos = true } = {}) {
  const th = thresholds();
  const s = summary(f);
  const t = s.actual;
  const out = [];
  if (!t.asignados) return { preguntas: [], hallazgos: ['No hay registros para los filtros seleccionados.'], calidad: [] };
  const suc = breakdown(f, 'sucursal');
  const cam = breakdown(f, 'campana');
  const eje = includeEjecutivos ? breakdown(f, 'ejecutivo') : null;
  const comp = (b) => b.items.filter((i) => i.comparable && i.tasa_efectiva !== null);

  // 1. Oportunidad por sucursal = efectivos adicionales si alcanzara la referencia (meta o promedio global).
  // Referencia = tasa efectiva promedio de las sucursales de la MISMA fuente de estados (comparación homogénea).
  const refBy = {};
  for (const i of suc.items) if (i.sistema && i.sistema !== 'Mixto') { const r = (refBy[i.sistema] ||= { e: 0, a: 0 }); r.e += i.efectivos; r.a += i.asignados; }
  const refOf = (i) => (refBy[i.sistema]?.a ? refBy[i.sistema].e / refBy[i.sistema].a : null);
  const opp = comp(suc).filter((i) => refOf(i) !== null).map((i) => ({ ...i, ref: refOf(i), gap: Math.max(0, (refOf(i) - i.tasa_efectiva) * i.asignados) })).sort((a, b) => b.gap - a.gap);
  out.push({ id: 'oportunidad_sucursal', pregunta: '¿Qué sucursal presenta mayores oportunidades de mejora?',
    respuesta: opp.length && opp[0].gap > 0
      ? `${opp[0].key}: con ${num(opp[0].asignados)} leads y una tasa efectiva de ${pct(opp[0].tasa_efectiva)} (promedio de su fuente de datos ${pct(opp[0].ref)}), alcanzar ese promedio implicaría ≈${num(opp[0].gap)} contactos efectivos adicionales.`
      : 'No hay sucursales con muestra suficiente bajo el promedio.',
    evidencia: opp.slice(0, 5).map((i) => ({ label: i.key, value: `${pct(i.tasa_efectiva)} efectiva · ${num(i.pendientes)} pendientes · brecha ≈${num(i.gap)}` })),
    nota: `Cálculo hipotético: (tasa efectiva promedio de las sucursales con la misma fuente de estados − tasa de la sucursal) × leads asignados. Solo sucursales con ≥${th.min_muestra} gestiones.` });

  // 2. Concentración de pendientes.
  const topPend = (b) => b ? [...b.items].sort((a, c) => c.pendientes - a.pendientes)[0] : null;
  const ps = topPend(suc), pc = topPend(cam), pe = topPend(eje);
  out.push({ id: 'pendientes', pregunta: '¿Dónde se concentra la mayor cantidad de clientes pendientes?',
    respuesta: t.pendientes ? `Hay ${num(t.pendientes)} leads pendientes (${pct(t.pct_pendientes)}). La mayor concentración está en ${ps.key} (${num(ps.pendientes)}; ${pct(ps.share_pendientes)} del total pendiente)${pc ? ` y, por campaña, en ${pc.key} (${num(pc.pendientes)})` : ''}.`
      : 'No hay leads pendientes en el filtro actual.',
    evidencia: [
      ...[...suc.items].sort((a, b) => b.pendientes - a.pendientes).slice(0, 3).map((i) => ({ label: `Sucursal · ${i.key}`, value: `${num(i.pendientes)} (${pct(i.pct_pendientes)} de sus leads)` })),
      ...[...cam.items].sort((a, b) => b.pendientes - a.pendientes).slice(0, 3).map((i) => ({ label: `Campaña · ${i.key}`, value: `${num(i.pendientes)} (${pct(i.pct_pendientes)})` })),
      ...(pe ? [{ label: `Ejecutivo · ${pe.key}`, value: `${num(pe.pendientes)} pendientes` }] : []),
    ] });

  // 3. Deterioro vs período anterior.
  const a = s.anterior;
  const deltas = a ? ['contactabilidad', 'cobertura', 'efectividad', 'tasa_efectiva']
    .filter((k) => t[k] !== null && a[k] !== null).map((k) => ({ k, d: t[k] - a[k], cur: t[k], prev: a[k] })) : [];
  const worse = deltas.filter((x) => x.d < -0.005).sort((x, y) => x.d - y.d);
  out.push({ id: 'deterioro', pregunta: '¿Qué indicadores muestran un deterioro?',
    respuesta: !s.periodoAnterior ? 'Selecciona un rango de fechas para comparar con el período anterior.'
      : !a ? `No hay datos en el período anterior (${s.periodoAnterior.desde} a ${s.periodoAnterior.hasta}); la comparación estará disponible al cargar planillas de ese período.`
      : worse.length ? `Bajan respecto del período anterior: ${worse.map((x) => `${x.k.replace('_', ' ')} (${pp(x.d)})`).join(', ')}.` : 'Ningún indicador principal bajó respecto del período anterior.',
    evidencia: deltas.map((x) => ({ label: x.k.replace('_', ' '), value: `${pct(x.prev)} → ${pct(x.cur)} (${pp(x.d)})` })) });

  // 4. Campañas.
  const cc = comp(cam).sort((x, y) => y.tasa_efectiva - x.tasa_efectiva);
  const bySys = {};
  for (const i of cc) if (i.rank) (bySys[i.sistema] ||= []).push(i);
  const campResp = Object.entries(bySys).map(([sys, g]) => `${sys}: mejor ${g[0].key} (${pct(g[0].tasa_efectiva)}, ${num(g[0].efectivos)} efectivos de ${num(g[0].asignados)})${g.length > 1 ? `, menor ${g.at(-1).key} (${pct(g.at(-1).tasa_efectiva)})` : ''}`);
  out.push({ id: 'campanas', pregunta: '¿Qué campañas presentan mejores resultados?',
    respuesta: campResp.length ? `Comparando solo campañas con la misma fuente de estados — ${campResp.join('. ')}.` : 'No hay campañas con muestra suficiente para comparar.',
    evidencia: cc.map((i) => ({ label: `${i.key}${i.rank ? ` (#${i.rank} de ${i.rankDe})` : ''}`, value: `${pct(i.tasa_efectiva)} efectiva · ${pct(i.efectividad)} efectividad · ${num(i.asignados)} leads · ${i.sistema ?? ''}` })),
    nota: 'Tasa efectiva = contactos efectivos / leads asignados. El ranking se calcula dentro de cada fuente de estados para no comparar vocabularios distintos.' });

  // 5. Prioridades (a partir de alertas, ordenadas por severidad y volumen).
  const al = alerts(f, { includeEjecutivos }).alertas.filter((x) => x.severidad !== 'info');
  const acciones = [];
  const pendAl = al.filter((x) => x.tipo === 'pendientes' && x.dim === 'sucursal').sort((x, y) => y.n * y.valor - x.n * x.valor);
  if (pendAl.length) acciones.push({ label: 'Reducir pendientes', value: pendAl.slice(0, 3).map((x) => `${x.entidad} (${pct(x.valor)})`).join('; ') });
  const contAl = al.filter((x) => x.tipo === 'baja_contactabilidad');
  if (contAl.length) acciones.push({ label: 'Revisar contactabilidad', value: contAl.slice(0, 3).map((x) => `${x.dimLabel} ${x.entidad} (${pct(x.valor)})`).join('; ') });
  const efAl = al.filter((x) => x.tipo === 'baja_efectividad');
  if (efAl.length) acciones.push({ label: 'Campañas de baja efectividad', value: efAl.slice(0, 3).map((x) => `${x.entidad} (${pct(x.valor)})`).join('; ') });
  const metAl = al.filter((x) => x.tipo.startsWith('meta_'));
  if (metAl.length) acciones.push({ label: 'Bajo meta', value: metAl.slice(0, 3).map((x) => `${x.entidad}`).join('; ') });
  if (eje) {
    const ep = [...eje.items].filter((i) => i.asignados >= th.min_muestra).sort((x, y) => y.pct_pendientes - x.pct_pendientes).slice(0, 3);
    if (ep.length && ep[0].pct_pendientes > th.pendientes_max) acciones.push({ label: 'Ejecutivos con más pendientes (%)', value: ep.map((i) => `${i.key} (${pct(i.pct_pendientes)} de ${num(i.asignados)})`).join('; ') });
  }
  out.push({ id: 'prioridades', pregunta: '¿Qué acciones debería priorizar la Jefa de Procesos?',
    respuesta: acciones.length ? `${al.length} alertas activas. Prioridad sugerida según volumen y severidad: ${acciones.map((x) => x.label.toLowerCase()).join(', ')}.` : 'No hay alertas activas con los umbrales actuales.',
    evidencia: acciones, nota: 'Prioridad = severidad del desvío × volumen afectado. No implica causa.' });

  // 6. Hallazgos para Gerencia.
  const hallazgos = [
    `${num(t.asignados)} leads en el período${s.filtros.desde ? ` (${s.filtros.desde} a ${s.filtros.hasta})` : ''}; ${num(t.gestionados)} gestionados (cobertura ${pct(t.cobertura)}).`,
    t.contactabilidad_medible ? `Contactabilidad ${pct(t.contactabilidad)} (${num(t.contactados)} contactados / ${num(t.gestionados)} gestionados); efectividad ${pct(t.efectividad)}.`
      : `Contactabilidad no medible con los estados disponibles; efectividad ${pct(t.efectividad)} (${num(t.efectivos)} efectivos / ${num(t.contactados)} contactados) y tasa efectiva ${pct(t.tasa_efectiva)}.`,
    `${num(t.pendientes)} leads pendientes (${pct(t.pct_pendientes)}); mayor concentración en ${ps?.key ?? 's/d'}.`,
  ];
  for (const [sys, g] of Object.entries(bySys)) if (g.length > 1) hallazgos.push(`Campañas (${sys}): tasa efectiva desde ${pct(g.at(-1).tasa_efectiva)} (${g.at(-1).key}) hasta ${pct(g[0].tasa_efectiva)} (${g[0].key}).`);
  const sBy = {};
  for (const i of comp(suc)) if (i.rank) (sBy[i.sistema] ||= []).push(i);
  for (const [sys, g] of Object.entries(sBy)) { g.sort((x, y) => y.tasa_efectiva - x.tasa_efectiva); if (g.length > 1) hallazgos.push(`Sucursales comparables (${sys}, ${g.length}): tasa efectiva de ${pct(g.at(-1).tasa_efectiva)} (${g.at(-1).key}) a ${pct(g[0].tasa_efectiva)} (${g[0].key}).`); }
  if (t.metas.contactabilidad) hallazgos.push(`Cumplimiento de meta de contactabilidad: ${pct(t.metas.contactabilidad.cumplimiento, 0)} (meta ${pct(t.metas.contactabilidad.objetivo, 0)}${t.metas.contactabilidad.demo ? ', meta de demostración' : ''}).`);
  else hallazgos.push('No hay metas definidas: el cumplimiento de objetivos no puede calcularse (configurar en Metas y umbrales).');
  out.push({ id: 'gerencia', pregunta: '¿Cuáles son los principales hallazgos para Gerencia?', respuesta: hallazgos[0], evidencia: hallazgos.slice(1).map((h) => ({ label: '', value: h })) });

  return { preguntas: out, hallazgos, calidad: dataQuality(f, t), generado: new Date().toISOString() };
}

export { options };
