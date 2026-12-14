import { renderDim } from './dimview.js';
import { api, esc, fmtN, fmtP, sysBadge } from '../ui.js';
import { query } from '../app.js';

export const render = (el) => renderDim(el, {
  dim: 'campana', label: 'Campaña',
  intro: '<p class="muted small" style="margin:0 0 12px">Campaña = marca (hoja de la planilla), según el criterio definido. La conversión no se calcula porque la columna "Agenda visita" aún no tiene datos.</p>',
  after: async (box, b) => {
    const by = {};
    for (const i of b.items.filter((x) => x.rank)) (by[i.sistema] ||= []).push(i);
    const groups = Object.entries(by).map(([sys, g]) => { g.sort((x, y) => x.rank - y.rank); return { sys, best: g.slice(0, 3), worst: g.length > 3 ? g.slice(-3).reverse() : [] }; });
    const line = (i) => `<li><span>${esc(i.key)}</span><span>${fmtP(i.tasa_efectiva)} · ${fmtN(i.efectivos)}/${fmtN(i.asignados)}</span></li>`;
    box.innerHTML = groups.length ? `<div class="grid g2 mt">${groups.map((g) => `
      <div class="card"><div class="card-head"><div><h2>Mejores y peores resultados</h2><p class="card-sub">Dentro de ${sysBadge(g.sys, b.sistemas)}</p></div></div>
        <h3>Mejor tasa efectiva</h3><ul class="evidence">${g.best.map(line).join('')}</ul>
        ${g.worst.length ? `<h3 class="mt">Menor tasa efectiva</h3><ul class="evidence">${g.worst.map(line).join('')}</ul>` : ''}</div>`).join('')}</div>` : '';
  },
});
