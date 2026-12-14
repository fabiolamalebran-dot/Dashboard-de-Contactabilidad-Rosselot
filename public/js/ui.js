// Utilidades de interfaz: formato, API, tablas, tarjetas KPI, selector múltiple.
export const CAT = {
  EFECTIVO: { label: 'Contacto efectivo', color: 'var(--s1)', hex: '#257de0' },
  NO_EFECTIVO: { label: 'Contacto no efectivo', color: 'var(--s2)', hex: '#f47230' },
  NO_CONTACTADO: { label: 'Gestionado sin contacto', color: 'var(--s3)', hex: '#00b894' },
  PENDIENTE: { label: 'Pendiente (sin gestión)', color: 'var(--neutral)', hex: '#b8c0cc' },
};
export const SYS_HEX = ['#257de0', '#f47230', '#00b894'];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtN = (x) => (x === null || x === undefined ? '—' : Math.round(x).toLocaleString('es-CL'));
export const fmtP = (x, d = 1) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(d).replace('.', ',')}%`);
export const fmtD = (x, d = 1) => (x === null || x === undefined ? '—' : x.toFixed(d).replace('.', ','));
export const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('-') : '—');

export async function api(path, opt = {}) {
  const headers = { 'x-rs-csrf': '1', ...(opt.headers || {}) };
  let body = opt.body;
  if (body && !(body instanceof FormData) && typeof body !== 'string') { body = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  const r = await fetch(path, { ...opt, body, headers, credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/login'; throw new Error('Sesión expirada'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 403 && /cambiar tu contraseña/.test(data.error || '')) location.hash = '#/cuenta';
    throw new Error(data.error || `Error ${r.status}`);
  }
  return data;
}

export function toast(msg, isErr = false) {
  const t = document.createElement('div');
  t.className = `toast${isErr ? ' err' : ''}`; t.textContent = msg; t.setAttribute('role', 'status');
  document.body.appendChild(t);
  setTimeout(() => t.remove(), isErr ? 6000 : 3500);
}

/** Variación: para tasas en puntos porcentuales; para conteos en %. `goodUp` define el color. */
export function delta(cur, prev, { rate = false, goodUp = true } = {}) {
  if (cur === null || cur === undefined || prev === null || prev === undefined) return '';
  const d = rate ? (cur - prev) * 100 : prev ? ((cur - prev) / prev) * 100 : null;
  if (d === null) return '<span class="delta flat">—</span>';
  const cls = Math.abs(d) < 0.05 ? 'flat' : (d > 0) === goodUp ? 'up' : 'down';
  const arrow = Math.abs(d) < 0.05 ? '■' : d > 0 ? '▲' : '▼';
  return `<span class="delta ${cls}" title="vs período anterior">${arrow} ${d > 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')}${rate ? ' pp' : '%'}</span>`;
}

export function kpiCard({ label, value, na, sub, deltaHtml, help, spark }) {
  return `<div class="card kpi">
    <div class="kpi-label"><span>${esc(label)}</span>${help ? `<span class="info-dot" data-tip="${esc(help)}">ⓘ</span>` : ''}</div>
    <div class="kpi-value${na ? ' na' : ''}">${na ? esc(na) : value}</div>
    <div class="kpi-foot"><div>${deltaHtml || ''}<div>${sub || ''}</div></div>${spark ? `<canvas class="kpi-spark" width="92" height="30" data-spark='${esc(JSON.stringify(spark))}'></canvas>` : ''}</div>
  </div>`;
}

export const empty = (msg) => `<div class="empty">${esc(msg)}</div>`;
export const legend = (items) => `<div class="legend">${items.map(([l, c]) => `<span><i style="background:${c}"></i>${esc(l)}</span>`).join('')}</div>`;

export function sysBadge(sys, sistemas) {
  if (!sys) return '';
  const i = sistemas.indexOf(sys);
  return `<span class="badge ${i >= 0 ? 'sys' + (i % 3) : ''}">${esc(sys)}</span>`;
}

/**
 * Tabla ordenable. cols: [{key, label, fmt?, num?, html?, sort?(row)=>valor, help?}]
 */
export function dataTable(el, { cols, rows, search = false, initialSort, footer, emptyMsg = 'Sin datos.' }) {
  let sortKey = initialSort?.key ?? null, dir = initialSort?.dir ?? -1, q = '';
  const valOf = (c, r) => (c.sort ? c.sort(r) : r[c.key]);
  function render() {
    let data = rows.filter((r) => !q || cols.some((c) => String(r[c.key] ?? '').toLowerCase().includes(q)));
    if (sortKey) {
      const c = cols.find((x) => x.key === sortKey);
      data = [...data].sort((a, b) => {
        const va = valOf(c, a), vb = valOf(c, b);
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;
        return (typeof va === 'string' ? va.localeCompare(vb, 'es') : va - vb) * dir;
      });
    }
    el.innerHTML = `${search ? `<div class="table-tools"><input type="text" placeholder="Buscar…" value="${esc(q)}" aria-label="Buscar en tabla"><span class="muted small">${data.length} filas</span></div>` : ''}
    <div class="table-wrap"><table class="dt"><thead><tr>${cols.map((c) => `<th data-k="${c.key}" class="${c.num ? 'n' : ''}${c.nosort ? ' nosort' : ''}" ${c.help ? `data-tip="${esc(c.help)}"` : ''}>${esc(c.label)}${sortKey === c.key ? `<span class="arr">${dir > 0 ? '▲' : '▼'}</span>` : ''}</th>`).join('')}</tr></thead>
    <tbody>${data.length ? data.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? 'n' : ''}${c.cls ? ' ' + c.cls : ''}">${c.html ? c.html(r) : esc(c.fmt ? c.fmt(r[c.key], r) : r[c.key] ?? '—')}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}">${empty(emptyMsg)}</td></tr>`}</tbody>
    ${footer ? `<tfoot><tr>${cols.map((c) => `<td class="${c.num ? 'n' : ''}">${footer[c.key] ?? ''}</td>`).join('')}</tr></tfoot>` : ''}</table></div>`;
    el.querySelectorAll('th:not(.nosort)').forEach((th) => th.addEventListener('click', () => {
      const k = th.dataset.k; if (sortKey === k) dir = -dir; else { sortKey = k; dir = -1; } render();
    }));
    const inp = el.querySelector('.table-tools input');
    if (inp) inp.addEventListener('input', (e) => { q = e.target.value.toLowerCase(); const pos = e.target.selectionStart; render(); const n = el.querySelector('.table-tools input'); n.focus(); n.setSelectionRange(pos, pos); });
  }
  render();
}

/** Selector múltiple con búsqueda. options: [{v, n}] */
export function multiSelect(el, { label, options, selected = [], onChange, renderLabel = (v) => v }) {
  let sel = new Set(selected), open = false, q = '';
  const btnText = () => (sel.size === 0 ? 'Todos' : sel.size === 1 ? renderLabel([...sel][0]) : `${sel.size} seleccionados`);
  el.classList.add('ms');
  el.innerHTML = `<button type="button" class="ms-btn${sel.size ? ' has' : ''}" aria-haspopup="listbox" aria-label="${esc(label)}"><span>${esc(btnText())}</span><span aria-hidden="true">▾</span></button>`;
  const btn = el.querySelector('.ms-btn');
  let pop = null;
  const close = () => { open = false; pop?.remove(); pop = null; document.removeEventListener('mousedown', outside); };
  const outside = (e) => { if (!el.contains(e.target)) { close(); onChange([...sel]); } };
  function drawList() {
    const list = options.filter((o) => !q || renderLabel(o.v).toLowerCase().includes(q));
    pop.querySelector('.ms-list').innerHTML = list.length ? list.map((o) => `<label class="ms-opt"><input type="checkbox" value="${esc(o.v)}" ${sel.has(o.v) ? 'checked' : ''}><span>${esc(renderLabel(o.v))}</span>${o.n !== undefined ? `<small>${fmtN(o.n)}</small>` : ''}</label>`).join('') : empty('Sin opciones');
    pop.querySelectorAll('.ms-list input').forEach((cb) => cb.addEventListener('change', () => {
      cb.checked ? sel.add(cb.value) : sel.delete(cb.value);
      btn.querySelector('span').textContent = btnText(); btn.classList.toggle('has', sel.size > 0);
    }));
  }
  btn.addEventListener('click', () => {
    if (open) { close(); onChange([...sel]); return; }
    open = true;
    pop = document.createElement('div'); pop.className = 'ms-pop';
    pop.innerHTML = `${options.length > 8 ? '<input type="text" placeholder="Buscar…">' : ''}<div class="ms-list" role="listbox"></div>
      <div class="ms-foot"><button type="button" class="btn btn-link btn-sm" data-a="clear">Limpiar</button><button type="button" class="btn btn-primary btn-sm" data-a="ok">Aplicar</button></div>`;
    el.appendChild(pop);
    drawList();
    pop.querySelector('input[type=text]')?.addEventListener('input', (e) => { q = e.target.value.toLowerCase(); drawList(); });
    pop.querySelector('[data-a=clear]').addEventListener('click', () => { sel.clear(); drawList(); btn.querySelector('span').textContent = btnText(); btn.classList.remove('has'); });
    pop.querySelector('[data-a=ok]').addEventListener('click', () => { close(); onChange([...sel]); });
    setTimeout(() => document.addEventListener('mousedown', outside));
    pop.querySelector('input[type=text]')?.focus();
  });
}

/** Markdown mínimo y seguro (se escapa todo el HTML antes de formatear). */
export function md(text) {
  const lines = esc(text).split('\n');
  let html = '', inList = false;
  for (const l of lines) {
    const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>');
    if (/^\s*[-*]\s+/.test(l)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(l.replace(/^\s*[-*]\s+/, ''))}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    const h = l.match(/^(#{1,3})\s+(.*)/);
    if (h) html += `<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`;
    else if (l.trim()) html += `<p>${inline(l)}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

// Tooltips para elementos con data-tip
const tip = () => document.getElementById('tip');
document.addEventListener('mouseover', (e) => {
  const t = e.target.closest('[data-tip]');
  if (!t) return;
  const el = tip(); el.textContent = t.dataset.tip; el.hidden = false;
  const r = t.getBoundingClientRect();
  el.style.left = `${Math.min(window.innerWidth - 310, Math.max(8, r.left))}px`;
  el.style.top = `${r.bottom + 6}px`;
});
document.addEventListener('mouseout', (e) => { if (e.target.closest('[data-tip]')) tip().hidden = true; });
