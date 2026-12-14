import { api, esc, fmtN, fmtP, empty } from '../ui.js';
import { query, can } from '../app.js';

const SEV = { critical: 'Crítica', serious: 'Alta', warning: 'Media', info: 'Informativa' };
let sevFilter = 'all', dimFilter = 'all';

export async function render(el) {
  const d = await api('/api/alerts' + query());
  const counts = Object.fromEntries(Object.keys(SEV).map((k) => [k, d.alertas.filter((a) => a.severidad === k).length]));
  const th = d.umbrales;
  const draw = () => {
    const list = d.alertas.filter((a) => (sevFilter === 'all' || a.severidad === sevFilter) && (dimFilter === 'all' || (a.dim || 'total') === dimFilter));
    el.querySelector('#list').innerHTML = list.length ? list.map((a) => `
      <div class="alert-row"><span class="sev sev-${a.severidad}">${SEV[a.severidad]}</span>
        <div><div><span class="ent">${esc(a.entidad)}</span> <span class="badge">${esc(a.dimLabel)}</span> <span class="muted small">· ${esc(a.indicador)}</span></div><div class="muted">${esc(a.mensaje)}</div></div>
        <span class="muted small num">${a.n ? fmtN(a.n) + ' leads' : ''}</span></div>`).join('') : empty('No hay alertas para esta selección.');
  };
  el.innerHTML = `
    ${d.calidad.length ? `<div class="banner banner-info" style="margin:0 0 16px"><div><strong>Calidad de datos</strong><ul>${d.calidad.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div></div>` : ''}
    <div class="sev-counts">${Object.entries(SEV).map(([k, l]) => `<div class="card sev-count"><span class="sev sev-${k}">${l}</span><b class="num" style="text-align:left">${counts[k]}</b></div>`).join('')}</div>
    <div class="card mt"><div class="card-head"><div><h2>Alertas activas</h2>
      <p class="card-sub">Umbrales: contactabilidad mín. ${fmtP(th.contactabilidad_min, 0)} · cobertura mín. ${fmtP(th.cobertura_min, 0)} · efectividad mín. ${fmtP(th.efectividad_min, 0)} · pendientes máx. ${fmtP(th.pendientes_max, 0)} · variación ${th.variacion_pp} pp · muestra mín. ${th.min_muestra} gestiones
      ${can('manage:targets') ? ' · <a href="#/admin/metas">Configurar</a>' : ''}</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select id="sev" aria-label="Severidad"><option value="all">Todas las severidades</option>${Object.entries(SEV).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <select id="dim" aria-label="Ámbito"><option value="all">Todos los ámbitos</option><option value="sucursal">Sucursal</option><option value="campana">Campaña</option>${can('view:ejecutivos') ? '<option value="ejecutivo">Ejecutivo</option>' : ''}<option value="total">Total</option></select></div></div>
      <div id="list"></div>
      <p class="note">Se evalúan solo entidades con al menos ${th.min_muestra} gestiones. Excluidas por muestra insuficiente: ${Object.entries(d.excluidas).map(([k, v]) => `${k} ${v}`).join(' · ')}.</p></div>`;
  el.querySelector('#sev').value = sevFilter; el.querySelector('#dim').value = dimFilter;
  el.querySelector('#sev').addEventListener('change', (e) => { sevFilter = e.target.value; draw(); });
  el.querySelector('#dim').addEventListener('change', (e) => { dimFilter = e.target.value; draw(); });
  draw();
}
