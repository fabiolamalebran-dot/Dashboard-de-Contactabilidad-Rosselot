// Vista genérica de desempeño por dimensión (sucursal, ejecutivo, campaña).
import { api, esc, fmtN, fmtP, fmtD, legend, empty, dataTable, sysBadge, SYS_HEX } from '../ui.js';
import { hbar, make } from '../charts.js';
import { query } from '../app.js';

const ppDelta = (cur, prev) => {
  if (cur === null || prev === null || prev === undefined) return '<span class="dim">—</span>';
  const d = (cur - prev) * 100;
  const cls = Math.abs(d) < 0.05 ? 'flat' : d > 0 ? 'up' : 'down';
  return `<span class="delta ${cls}">${d > 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')} pp</span>`;
};

export async function renderDim(el, { dim, label, extraCols = [], intro, after }) {
  const b = await api(`/api/breakdown/${dim}` + query());
  const items = b.items;
  const comp = items.filter((i) => i.comparable);
  const sysColor = (s) => { const i = b.sistemas.indexOf(s); return i >= 0 ? SYS_HEX[i % 3] : '#b8c0cc'; };
  const medible = b.total.contactabilidad_medible;
  const anyMeta = items.some((i) => i.metas?.contactabilidad);
  const top = [...comp].filter((i) => i.tasa_efectiva !== null).sort((a, c) => c.tasa_efectiva - a.tasa_efectiva);

  el.innerHTML = `
    ${intro || ''}
    ${b.mezclaSistemas ? `<div class="banner banner-info" style="margin:0 0 16px"><div>Los ${label.toLowerCase()}s usan <strong>fuentes de estado distintas</strong> (${b.sistemas.map((s) => sysBadge(s, b.sistemas)).join(' ')}). Compare solo barras del mismo color; el ranking se calcula dentro de cada fuente.</div></div>` : ''}
    <div class="grid g2">
      <div class="card"><div class="card-head"><div><h2>Tasa efectiva por ${label.toLowerCase()}</h2><p class="card-sub">Contactos efectivos / leads asignados · ${comp.length} de ${items.length} con muestra suficiente (≥${b.minMuestra} gestiones)</p></div></div>
        ${b.sistemas.length > 1 ? legend(b.sistemas.map((s) => [s, sysColor(s)])) : ''}
        <div class="chart-box tall"><canvas id="c-ef"></canvas></div></div>
      <div class="card"><div class="card-head"><div><h2>Leads y pendientes</h2><p class="card-sub">15 ${label.toLowerCase()}s con más leads asignados</p></div></div>
        ${legend([['Gestionados', SYS_HEX[0]], ['Pendientes', '#b8c0cc']])}
        <div class="chart-box tall"><canvas id="c-vol"></canvas></div></div>
    </div>
    <div class="card mt"><div class="card-head"><div><h2>Comparación detallada</h2><p class="card-sub">${b.periodoAnterior ? `Variación vs ${b.periodoAnterior.desde} a ${b.periodoAnterior.hasta}` : 'Selecciona un rango de fechas para ver variaciones'} · Ranking por tasa efectiva dentro de cada fuente de estados</p></div></div>
      <div id="tbl"></div></div>
    <div id="after"></div>`;

  if (top.length) hbar(el.querySelector('#c-ef'), top.slice(0, 25).map((i) => ({ label: i.key, value: i.tasa_efectiva, color: sysColor(i.sistema), extra: `${fmtN(i.efectivos)} efectivos de ${fmtN(i.asignados)} · ${i.sistema ?? ''}${i.rank ? ` · #${i.rank} de ${i.rankDe}` : ''}` })));
  else el.querySelector('#c-ef').parentElement.innerHTML = empty('Ningún elemento alcanza la muestra mínima para comparar.');

  const vol = items.slice(0, 15);
  if (vol.length) {
    const cv = el.querySelector('#c-vol');
    cv.parentElement.style.height = `${Math.max(200, vol.length * 26 + 40)}px`;
    make(cv, {
      type: 'bar',
      data: { labels: vol.map((i) => i.key), datasets: [
        { label: 'Gestionados', data: vol.map((i) => i.gestionados), backgroundColor: SYS_HEX[0], borderColor: '#fff', borderWidth: { right: 2 }, barThickness: 14 },
        { label: 'Pendientes', data: vol.map((i) => i.pendientes), backgroundColor: '#b8c0cc', barThickness: 14, borderRadius: { topRight: 4, bottomRight: 4 } },
      ] },
      options: { indexAxis: 'y', interaction: { mode: 'index', intersect: false },
        scales: { x: { stacked: true, grid: { color: '#e7e7e7' }, border: { display: false } }, y: { stacked: true, grid: { display: false }, ticks: { color: '#191f29', autoSkip: false, callback(v) { const l = this.getLabelForValue(v); return l.length > 30 ? l.slice(0, 29) + '…' : l; } } } },
        plugins: { tooltip: { callbacks: { label: (it) => ` ${it.dataset.label}: ${fmtN(it.raw)}`, footer: (it) => `Asignados: ${fmtN(vol[it[0].dataIndex].asignados)}` } } } },
    });
  }

  const cols = [
    { key: 'rank', label: 'Rank', num: true, html: (r) => (r.rank ? `${r.rank}<span class="dim">/${r.rankDe}</span>` : '<span class="dim" data-tip="Muestra insuficiente o fuente mixta">—</span>'), sort: (r) => (r.rank ? -r.rank : null) },
    { key: 'key', label, cls: 'key', html: (r) => `${esc(r.key)}${r.comparable ? '' : ' <span class="badge warn" data-tip="Menos gestiones que la muestra mínima: no se rankea">muestra baja</span>'}` },
    ...extraCols,
    { key: 'asignados', label: 'Asignados', num: true, fmt: fmtN },
    { key: 'gestionados', label: 'Gestion.', num: true, fmt: fmtN },
    { key: 'contactados', label: 'Contact.', num: true, fmt: fmtN },
    { key: 'efectivos', label: 'Efectivos', num: true, fmt: fmtN },
    { key: 'pendientes', label: 'Pend.', num: true, fmt: fmtN },
    { key: 'cobertura', label: 'Cobertura', num: true, fmt: fmtP, help: 'Gestionados / asignados' },
    ...(medible ? [{ key: 'contactabilidad', label: 'Contactab.', num: true, fmt: fmtP, help: 'Contactados / gestionados' }] : []),
    { key: 'efectividad', label: 'Efectividad', num: true, fmt: fmtP, help: 'Efectivos / contactados' },
    { key: 'tasa_efectiva', label: 'T. efectiva', num: true, fmt: fmtP, help: 'Efectivos / asignados' },
    ...(b.periodoAnterior ? [{ key: 'var', label: 'Var. cobertura', num: true, html: (r) => ppDelta(r.cobertura, r.prev?.cobertura), sort: (r) => (r.prev ? r.cobertura - r.prev.cobertura : null) }] : []),
    ...(anyMeta ? [{ key: 'cumpl', label: 'Cumpl. meta', num: true, html: (r) => { const m = r.metas?.contactabilidad; return m ? `${fmtP(m.cumplimiento, 0)}<span class="dim"> / ${fmtP(m.objetivo, 0)}</span>` : '—'; }, sort: (r) => r.metas?.contactabilidad?.cumplimiento ?? null }] : []),
    ...(b.sistemas.length > 1 ? [{ key: 'sistema', label: 'Fuente de estados', html: (r) => sysBadge(r.sistema, b.sistemas) }] : []),
  ];
  const t = b.total;
  dataTable(el.querySelector('#tbl'), {
    rows: items, cols, search: true, initialSort: { key: 'asignados', dir: -1 },
    footer: { key: 'Total', asignados: fmtN(t.asignados), gestionados: fmtN(t.gestionados), contactados: fmtN(t.contactados), efectivos: fmtN(t.efectivos), pendientes: fmtN(t.pendientes), cobertura: fmtP(t.cobertura), contactabilidad: fmtP(t.contactabilidad), efectividad: fmtP(t.efectividad), tasa_efectiva: fmtP(t.tasa_efectiva) },
  });
  if (after) await after(el.querySelector('#after'), b);
}
export { ppDelta };
