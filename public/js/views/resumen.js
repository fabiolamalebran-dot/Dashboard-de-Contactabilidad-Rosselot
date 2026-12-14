import { api, esc, fmtN, fmtP, delta, kpiCard, legend, empty, CAT } from '../ui.js';
import { stackedCategories, distributionBar, sparks, hbar } from '../charts.js';
import { query, state } from '../app.js';

export async function render(el) {
  const [s, ins] = await Promise.all([api('/api/summary' + query()), api('/api/insights' + query())]);
  const a = s.actual, p = s.anterior, serie = s.serie;
  const sp = (k) => serie.slice(-30).map((x) => x[k]);
  const meta = a.metas?.contactabilidad;
  const prevTxt = s.periodoAnterior ? (p ? `vs ${s.periodoAnterior.desde} a ${s.periodoAnterior.hasta}` : 'Sin datos en el período anterior') : 'Selecciona un período para comparar';

  const cards = [
    kpiCard({ label: 'Leads asignados', value: fmtN(a.asignados), deltaHtml: delta(a.asignados, p?.asignados), sub: `${fmtN(a.clientes_unicos)} clientes únicos (RUT)`, spark: sp('asignados'), help: 'Registros cargados para el período y filtros.' }),
    kpiCard({ label: 'Gestionados', value: fmtN(a.gestionados), deltaHtml: delta(a.cobertura, p?.cobertura, { rate: true }), sub: `Cobertura ${fmtP(a.cobertura)}`, spark: sp('cobertura'), help: 'Registros con estado distinto de Pendiente. Cobertura = gestionados / asignados.' }),
    kpiCard({ label: 'Contactados', value: fmtN(a.contactados), deltaHtml: delta(a.contactados, p?.contactados), sub: 'Efectivos + no efectivos', spark: sp('contactados') }),
    kpiCard({ label: 'Contactos efectivos', value: fmtN(a.efectivos), deltaHtml: delta(a.tasa_efectiva, p?.tasa_efectiva, { rate: true }), sub: `Tasa efectiva ${fmtP(a.tasa_efectiva)}`, spark: sp('tasa_efectiva'), help: 'Tasa efectiva = contactos efectivos / leads asignados.' }),
    kpiCard({ label: 'Pendientes', value: fmtN(a.pendientes), deltaHtml: delta(a.pct_pendientes, p?.pct_pendientes, { rate: true, goodUp: false }), sub: `${fmtP(a.pct_pendientes)} del total`, spark: sp('pendientes'), help: 'Registros sin gestión registrada.' }),
    kpiCard({ label: 'Contactabilidad', value: fmtP(a.contactabilidad), na: a.contactabilidad_medible ? null : 'No medible', deltaHtml: a.contactabilidad_medible ? delta(a.contactabilidad, p?.contactabilidad, { rate: true }) : '', sub: a.contactabilidad_medible ? 'Contactados / gestionados' : 'Requiere "Estado de Contacto"', spark: a.contactabilidad_medible ? sp('contactabilidad') : null, help: a.contactabilidad_nota || 'Contactados / gestionados.' }),
    kpiCard({ label: 'Efectividad', value: fmtP(a.efectividad), deltaHtml: delta(a.efectividad, p?.efectividad, { rate: true }), sub: 'Efectivos / contactados', spark: sp('efectividad') }),
    kpiCard({ label: 'Cumplimiento de meta', value: meta ? fmtP(meta.cumplimiento, 0) : '', na: meta ? (meta.cumplimiento === null ? 'No medible' : null) : 'Sin meta definida', sub: meta ? `Meta contactabilidad ${fmtP(meta.objetivo, 0)}${meta.demo ? ' (demo)' : ''}` : 'Configurar en Metas y umbrales', help: 'Indicador / meta. Las metas son objetivos definidos por la empresa, no datos reales.' }),
  ];

  el.innerHTML = `
    ${ins.calidad.length ? `<div class="banner banner-info" style="margin:0 0 16px"><div><strong>Consideraciones sobre los datos</strong><ul>${ins.calidad.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div></div>` : ''}
    <p class="muted small" style="margin:0 0 10px">Variaciones: ${esc(prevTxt)}.</p>
    <div class="grid kpis">${cards.join('')}</div>
    <div class="grid g3 mt">
      <div class="card"><div class="card-head"><div><h2>Evolución diaria de la gestión</h2><p class="card-sub">Leads por fecha y estado de gestión</p></div></div>
        ${legend(Object.values(CAT).map((c) => [c.label, c.hex]))}
        <div class="chart-box">${serie.length ? '<canvas id="c-serie"></canvas>' : empty('Sin fechas disponibles.')}</div></div>
      <div class="card"><div class="card-head"><div><h2>Distribución de estados</h2><p class="card-sub">${fmtN(a.asignados)} leads</p></div></div>
        <div class="chart-box"><canvas id="c-dist"></canvas></div>
        <table class="dt mt">${s.distribucion.map((d) => `<tr><td><span class="legend" style="margin:0"><span><i style="background:${CAT[d.cat].hex}"></i>${esc(CAT[d.cat].label)}</span></span></td><td class="n">${fmtN(d.n)}</td><td class="n dim">${fmtP(a.asignados ? d.n / a.asignados : null)}</td></tr>`).join('')}</table></div>
    </div>
    <div class="grid g2 mt">
      <div class="card"><div class="card-head"><div><h2>Principales hallazgos</h2><p class="card-sub">Generados a partir de los datos filtrados</p></div><a href="#/ia" class="btn btn-sm btn-secondary">Ver análisis completo</a></div>
        <ul class="warn-list">${ins.hallazgos.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>
      <div class="card"><div class="card-head"><div><h2>Pendientes por sucursal</h2><p class="card-sub">10 sucursales con más leads sin gestión</p></div></div>
        <div class="chart-box"><canvas id="c-pend"></canvas></div></div>
    </div>`;
  sparks(el);
  if (serie.length) stackedCategories(el.querySelector('#c-serie'), serie);
  distributionBar(el.querySelector('#c-dist'), s.distribucion);
  const b = await api('/api/breakdown/sucursal' + query());
  const top = [...b.items].sort((x, y) => y.pendientes - x.pendientes).slice(0, 10).filter((i) => i.pendientes > 0);
  if (top.length) hbar(el.querySelector('#c-pend'), top.map((i) => ({ label: i.key, value: i.pendientes, color: '#8a94a6', extra: `${fmtP(i.pct_pendientes)} de sus ${fmtN(i.asignados)} leads` })), { isPct: false });
  else el.querySelector('#c-pend').parentElement.innerHTML = empty('Sin pendientes.');
}
