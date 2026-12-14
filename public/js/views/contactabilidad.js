import { api, esc, fmtN, fmtP, fmtD, kpiCard, legend, empty, dataTable, CAT, SYS_HEX } from '../ui.js';
import { stackedCategories, rateLines, hbar } from '../charts.js';
import { query, state } from '../app.js';

let gran = 'dia';
const DIMS = [['sucursal', 'Sucursal'], ['campana', 'Campaña'], ['canal', 'Canal'], ['ejecutivo', 'Ejecutivo'], ['mes', 'Mes'], ['semana', 'Semana'], ['fecha', 'Fecha'], ['estado_crm', 'Estado CRM'], ['hoja', 'Hoja Excel']];
let pivotRows = 'sucursal', pivotCols = 'estado_cat', pivotPct = false;

export async function render(el, ctx) {
  const d = await api('/api/contactability' + query({ gran }));
  const t = d.totales;
  const proc = [['presupuesto', 'Presupuesto enviado'], ['cont_vendedor', 'Contacto del vendedor'], ['primer_contacto', 'Primer contacto a tiempo'], ['seguimiento', 'Seguimiento a tiempo']];
  el.innerHTML = `
    <div class="grid kpis">
      ${kpiCard({ label: 'Tasa de contacto', value: fmtP(t.contactabilidad), na: t.contactabilidad_medible ? null : 'No medible', sub: t.contactabilidad_medible ? `${fmtN(t.contactados)} / ${fmtN(t.gestionados)} gestionados` : esc(t.contactabilidad_nota || ''), help: 'Contactados / gestionados.' })}
      ${kpiCard({ label: 'Contactos efectivos', value: fmtN(t.efectivos), sub: `Efectividad ${fmtP(t.efectividad)}` })}
      ${kpiCard({ label: 'Contactos no efectivos', value: fmtN(t.no_efectivos), sub: `${fmtP(t.contactados ? t.no_efectivos / t.contactados : null)} de los contactados` })}
      ${kpiCard({ label: 'Gestionados sin contacto', value: fmtN(t.no_contactados), sub: 'No contesta, número erróneo, etc.' })}
      ${kpiCard({ label: 'Pendientes de gestión', value: fmtN(t.pendientes), sub: `${fmtP(t.pct_pendientes)} de los asignados` })}
      ${kpiCard({ label: 'Intentos promedio', value: fmtD(t.intentos_prom), na: t.intentos_prom === null ? 'No disponible' : null, sub: t.intentos_prom === null ? 'La planilla no registra intentos' : 'por registro gestionado' })}
    </div>
    <div class="card mt"><div class="card-head"><div><h2>Evolución</h2><p class="card-sub">Volumen por estado y tasas en el tiempo</p></div>
      <div class="seg" role="group" aria-label="Granularidad">${[['dia', 'Diaria'], ['semana', 'Semanal'], ['mes', 'Mensual']].map(([k, l]) => `<button data-g="${k}" class="${gran === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="grid g2">
        <div>${legend(Object.values(CAT).map((c) => [c.label, c.hex]))}<div class="chart-box">${d.serie.length ? '<canvas id="c-vol"></canvas>' : empty('Sin fechas.')}</div></div>
        <div>${legend([['Cobertura', SYS_HEX[0]], ...(t.contactabilidad_medible ? [['Contactabilidad', SYS_HEX[1]]] : []), ['Efectividad', SYS_HEX[2]]])}<div class="chart-box">${d.serie.length ? '<canvas id="c-rates"></canvas>' : empty('Sin fechas.')}</div></div>
      </div></div>
    <div class="grid g2 mt">
      <div class="card"><div class="card-head"><div><h2>Estados de gestión</h2><p class="card-sub">Valor original en la planilla y su clasificación</p></div></div><div id="t-estados"></div></div>
      <div class="card"><div class="card-head"><div><h2>Motivos registrados</h2><p class="card-sub">Motivo no compra / no contacto</p></div></div><div class="chart-box"><canvas id="c-mot"></canvas></div></div>
    </div>
    <div class="grid g2 mt">
      <div class="card"><div class="card-head"><div><h2>Por canal de origen</h2><p class="card-sub">Tasa efectiva = efectivos / asignados</p></div></div><div id="t-canal"></div></div>
      <div class="card"><div class="card-head"><div><h2>Indicadores del proceso comercial</h2><p class="card-sub">Columnas de seguimiento de la planilla</p></div></div>
        <table class="dt">${[['convertido', 'Agenda visita'], ...proc].map(([k, l]) => {
          const v = k === 'convertido' ? (t.convertidos !== null ? { si: t.convertidos, pct: t.conversion, conv: true } : null) : t[k];
          return `<tr><td>${esc(l)}</td><td class="n">${v ? `${fmtN(v.si)} sí` : '<span class="dim">Sin datos registrados</span>'}</td><td class="n">${v ? fmtP(v.pct) + (v.conv ? ' de contactados' : ` de ${fmtN(v.n)}`) : ''}</td></tr>`;
        }).join('')}</table>
        <p class="note">Estas columnas existen en la planilla pero están vacías; se calcularán automáticamente cuando el equipo las complete.</p></div>
    </div>
    <div class="card mt"><div class="card-head"><div><h2>Tabla dinámica</h2><p class="card-sub">Cruce de dimensiones (cantidad de leads)</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <label class="inline">Filas <select id="pv-r">${DIMS.filter(([k]) => k !== 'ejecutivo' || state.me.perms.includes('view:ejecutivos')).map(([k, l]) => `<option value="${k}" ${k === pivotRows ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label class="inline">Columnas <select id="pv-c"><option value="estado_cat" ${pivotCols === 'estado_cat' ? 'selected' : ''}>Estado de gestión</option><option value="estado_crm" ${pivotCols === 'estado_crm' ? 'selected' : ''}>Estado CRM</option><option value="campana" ${pivotCols === 'campana' ? 'selected' : ''}>Campaña</option><option value="canal" ${pivotCols === 'canal' ? 'selected' : ''}>Canal</option></select></label>
        <label class="inline"><input type="checkbox" id="pv-p" ${pivotPct ? 'checked' : ''}> % por fila</label></div></div>
      <div id="pivot"></div></div>`;

  el.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => { gran = b.dataset.g; render(el, ctx); }));
  if (d.serie.length) {
    stackedCategories(el.querySelector('#c-vol'), d.serie);
    rateLines(el.querySelector('#c-rates'), d.serie, [{ key: 'cobertura', label: 'Cobertura', color: SYS_HEX[0] }, ...(t.contactabilidad_medible ? [{ key: 'contactabilidad', label: 'Contactabilidad', color: SYS_HEX[1] }] : []), { key: 'efectividad', label: 'Efectividad', color: SYS_HEX[2] }]);
  }
  dataTable(el.querySelector('#t-estados'), {
    rows: d.estados.map((e) => ({ ...e, fuenteL: e.fuente === 'contacto' ? 'Contact center' : e.fuente === 'crm' ? 'CRM' : 'Sin dato', catL: CAT[e.cat].label, raw: e.raw ?? '(vacío)' })),
    cols: [{ key: 'raw', label: 'Estado original' }, { key: 'fuenteL', label: 'Fuente' }, { key: 'catL', label: 'Clasificación', html: (r) => `<span class="legend" style="margin:0"><span><i style="background:${CAT[r.cat].hex}"></i>${esc(r.catL)}</span></span>` }, { key: 'n', label: 'Leads', num: true, fmt: fmtN }],
    initialSort: { key: 'n', dir: -1 },
  });
  const mot = d.motivos;
  if (mot.length) hbar(el.querySelector('#c-mot'), mot.map((m) => ({ label: m.motivo, value: m.n, color: CAT[m.cat].hex, extra: CAT[m.cat].label })), { isPct: false });
  else el.querySelector('#c-mot').parentElement.innerHTML = empty('Sin motivos registrados.');
  dataTable(el.querySelector('#t-canal'), {
    rows: d.canal.items,
    cols: [{ key: 'key', label: 'Canal' }, { key: 'asignados', label: 'Leads', num: true, fmt: fmtN }, { key: 'pendientes', label: 'Pend.', num: true, fmt: fmtN }, { key: 'efectividad', label: 'Efectividad', num: true, fmt: fmtP }, { key: 'tasa_efectiva', label: 'T. efectiva', num: true, fmt: fmtP }],
    initialSort: { key: 'asignados', dir: -1 },
  });
  const drawPivot = async () => {
    const data = await api('/api/pivot' + query({ rows: pivotRows, cols: pivotCols }));
    const rowsK = [...new Set(data.map((x) => x.r ?? '(sin dato)'))];
    let colsK = [...new Set(data.map((x) => x.c ?? '(sin dato)'))];
    if (pivotCols === 'estado_cat') colsK = Object.keys(CAT).filter((c) => colsK.includes(c));
    const m = {}; for (const x of data) m[`${x.r ?? '(sin dato)'}|${x.c ?? '(sin dato)'}`] = x.n;
    const rows = rowsK.map((r) => { const o = { key: r, total: 0 }; for (const c of colsK) { o[c] = m[`${r}|${c}`] || 0; o.total += o[c]; } return o; });
    if (pivotPct) for (const r of rows) for (const c of colsK) r[c] = r.total ? r[c] / r.total : 0;
    const colLabel = (c) => (pivotCols === 'estado_cat' ? CAT[c].label : c);
    const foot = { key: 'Total' }; let tt = 0;
    for (const c of colsK) { const s = data.filter((x) => (x.c ?? '(sin dato)') === c).reduce((a, x) => a + x.n, 0); foot[c] = fmtN(s); tt += s; }
    foot.total = fmtN(tt);
    dataTable(el.querySelector('#pivot'), {
      rows, search: true, initialSort: { key: 'total', dir: -1 },
      cols: [{ key: 'key', label: DIMS.find((x) => x[0] === pivotRows)[1], cls: 'key' }, ...colsK.map((c) => ({ key: c, label: colLabel(c), num: true, fmt: pivotPct ? (v) => fmtP(v) : fmtN })), { key: 'total', label: 'Total', num: true, fmt: fmtN }],
      footer: pivotPct ? null : foot,
    });
  };
  el.querySelector('#pv-r').addEventListener('change', (e) => { pivotRows = e.target.value; drawPivot(); });
  el.querySelector('#pv-c').addEventListener('change', (e) => { pivotCols = e.target.value; drawPivot(); });
  el.querySelector('#pv-p').addEventListener('change', (e) => { pivotPct = e.target.checked; drawPivot(); });
  await drawPivot();
}
