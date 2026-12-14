// Aplicación: sesión, navegación, filtros globales y enrutamiento.
import { api, esc, fmtN, fmtDate, multiSelect, toast, CAT } from './ui.js';
import { destroyAll } from './charts.js';

const VIEWS = [
  { path: 'resumen', title: 'Resumen ejecutivo', ico: '◧', group: 'Análisis', perm: 'view:dashboard', mod: './views/resumen.js' },
  { path: 'contactabilidad', title: 'Análisis de contactabilidad', ico: '☏', group: 'Análisis', perm: 'view:dashboard', mod: './views/contactabilidad.js' },
  { path: 'sucursales', title: 'Desempeño por sucursal', ico: '⌂', group: 'Análisis', perm: 'view:dashboard', mod: './views/sucursales.js' },
  { path: 'ejecutivos', title: 'Desempeño de ejecutivos', ico: '◉', group: 'Análisis', perm: 'view:ejecutivos', mod: './views/ejecutivos.js' },
  { path: 'campanas', title: 'Análisis de campañas', ico: '◈', group: 'Análisis', perm: 'view:dashboard', mod: './views/campanas.js' },
  { path: 'alertas', title: 'Alertas y oportunidades', ico: '⚑', group: 'Gestión', perm: 'view:dashboard', mod: './views/alertas.js' },
  { path: 'ia', title: 'Análisis inteligente', ico: '✦', group: 'Gestión', perm: 'view:dashboard', mod: './views/ia.js' },
  { path: 'informes', title: 'Informes ejecutivos', ico: '⎙', group: 'Gestión', perm: 'view:reports', mod: './views/informes.js' },
  { path: 'admin', title: 'Administración', ico: '⚙', group: 'Configuración', perm: ['manage:data', 'manage:targets', 'manage:users'], mod: './views/admin.js' },
  { path: 'cuenta', title: 'Mi cuenta', ico: '', group: null, perm: null, mod: './views/cuenta.js', hidden: true },
];
const NO_FILTERS = new Set(['admin', 'cuenta', 'informes']);

export const state = { me: null, opts: null, filters: loadFilters() };
const can = (p) => !p || (Array.isArray(p) ? p.some((x) => state.me.perms.includes(x)) : state.me.perms.includes(p));
export { can };

function loadFilters() {
  try { return { preset: 'todo', desde: '', hasta: '', sucursal: [], ejecutivo: [], campana: [], estado: [], ...JSON.parse(sessionStorage.getItem('rs_filters') || '{}') }; }
  catch { return { preset: 'todo', desde: '', hasta: '', sucursal: [], ejecutivo: [], campana: [], estado: [] }; }
}
export function query(extra = {}) {
  const f = state.filters, p = new URLSearchParams();
  if (f.desde) p.set('desde', f.desde);
  if (f.hasta) p.set('hasta', f.hasta);
  for (const k of ['sucursal', 'ejecutivo', 'campana', 'estado']) for (const v of f[k]) p.append(k, v);
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}
export function filterSummary() {
  const f = state.filters, parts = [];
  parts.push(f.desde || f.hasta ? `${fmtDate(f.desde || state.opts.rango.min)} a ${fmtDate(f.hasta || state.opts.rango.max)}` : 'Todo el período');
  for (const [k, l] of [['sucursal', 'Sucursal'], ['ejecutivo', 'Ejecutivo'], ['campana', 'Campaña'], ['estado', 'Estado']]) if (f[k].length) parts.push(`${l}: ${f[k].length === 1 ? (k === 'estado' ? CAT[f[k][0]].label : f[k][0]) : f[k].length + ' sel.'}`);
  return parts.join(' · ');
}

const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function applyPreset(preset) {
  const max = state.opts.rango.max, f = state.filters;
  f.preset = preset;
  if (!max || preset === 'todo') { f.desde = ''; f.hasta = ''; return; }
  if (preset === 'ult7') { f.hasta = max; f.desde = addDays(max, -6); }
  if (preset === 'ult30') { f.hasta = max; f.desde = addDays(max, -29); }
  if (preset === 'mes') { f.desde = max.slice(0, 8) + '01'; f.hasta = max; }
  if (preset === 'mes_ant') { const d = new Date(max.slice(0, 8) + '01T00:00:00Z'); d.setUTCDate(0); f.hasta = d.toISOString().slice(0, 10); f.desde = f.hasta.slice(0, 8) + '01'; }
}

function renderFilters() {
  const el = document.getElementById('filters');
  const o = state.opts, f = state.filters;
  el.innerHTML = `
    <div class="f-field"><span>Período</span><select id="f-preset">
      <option value="todo">Todo el período</option><option value="mes">Último mes con datos</option><option value="mes_ant">Mes anterior</option>
      <option value="ult7">Últimos 7 días</option><option value="ult30">Últimos 30 días</option><option value="custom">Personalizado</option></select></div>
    <div class="f-field"><span>Desde</span><input type="date" id="f-desde" value="${esc(f.desde)}" min="${o.rango.min ?? ''}" max="${o.rango.max ?? ''}"></div>
    <div class="f-field"><span>Hasta</span><input type="date" id="f-hasta" value="${esc(f.hasta)}" min="${o.rango.min ?? ''}" max="${o.rango.max ?? ''}"></div>
    <div class="f-field"><span>Sucursal</span><div id="f-sucursal"></div></div>
    ${can('view:ejecutivos') ? '<div class="f-field"><span>Ejecutivo</span><div id="f-ejecutivo"></div></div>' : ''}
    <div class="f-field"><span>Campaña</span><div id="f-campana"></div></div>
    <div class="f-field"><span>Estado de gestión</span><div id="f-estado"></div></div>
    <div class="f-actions"><button class="btn btn-sm btn-secondary" id="f-clear">Limpiar filtros</button></div>`;
  el.querySelector('#f-preset').value = f.preset;
  const changed = () => { sessionStorage.setItem('rs_filters', JSON.stringify(state.filters)); route(); };
  el.querySelector('#f-preset').addEventListener('change', (e) => { if (e.target.value !== 'custom') applyPreset(e.target.value); else f.preset = 'custom'; renderFilters(); changed(); });
  for (const k of ['desde', 'hasta']) el.querySelector(`#f-${k}`).addEventListener('change', (e) => { f[k] = e.target.value; f.preset = 'custom'; el.querySelector('#f-preset').value = 'custom'; changed(); });
  const ms = (k, options, renderLabel) => {
    const node = el.querySelector(`#f-${k}`);
    if (node) multiSelect(node, { label: k, options, selected: f[k], renderLabel, onChange: (v) => { if (JSON.stringify(v) !== JSON.stringify(f[k])) { f[k] = v; changed(); } } });
  };
  ms('sucursal', o.sucursal);
  ms('ejecutivo', o.ejecutivo);
  ms('campana', o.campana);
  ms('estado', Object.keys(CAT).map((v) => ({ v })), (v) => CAT[v]?.label ?? v);
  el.querySelector('#f-clear').addEventListener('click', () => { state.filters = { preset: 'todo', desde: '', hasta: '', sucursal: [], ejecutivo: [], campana: [], estado: [] }; renderFilters(); changed(); });
}

function renderBanners() {
  const b = document.getElementById('banners');
  const o = state.opts;
  let html = '';
  if (o.demo) html += `<div class="banner banner-demo">⚠ DATOS DE DEMOSTRACIÓN — los valores mostrados son ficticios y no corresponden a la operación real.${can('manage:data') ? ' Elimínalos en Administración → Datos.' : ''}</div>`;
  if (!o.registros) html += `<div class="banner banner-info">Aún no hay datos cargados.${can('manage:data') ? ' Sube la planilla en <a href="#/admin">Administración → Carga de datos</a>.' : ' Solicita al administrador la carga de la planilla.'}</div>`;
  b.innerHTML = html;
  const st = document.getElementById('data-stamp');
  st.textContent = o.ultimaCarga ? `Datos: ${fmtN(o.registros)} registros · ${fmtDate(o.rango.min)} a ${fmtDate(o.rango.max)} · Última carga ${new Date(o.ultimaCarga.uploaded_at + 'Z').toLocaleString('es-CL')}` : '';
}

export async function refreshOptions() {
  state.opts = await api('/api/options');
  // Descartar selecciones que ya no existen.
  for (const k of ['sucursal', 'ejecutivo', 'campana']) { const valid = new Set(state.opts[k].map((x) => x.v)); state.filters[k] = state.filters[k].filter((v) => valid.has(v)); }
  renderBanners();
  renderFilters();
}

function renderNav(active) {
  let html = '', group = null;
  for (const v of VIEWS.filter((v) => !v.hidden && can(v.perm))) {
    if (v.group !== group) { group = v.group; html += `<div class="nav-group">${esc(group)}</div>`; }
    html += `<a class="side-link${v.path === active ? ' active' : ''}" href="#/${v.path}"><span class="ico" aria-hidden="true">${v.ico}</span>${esc(v.title.replace('Análisis de contactabilidad', 'Contactabilidad').replace('Desempeño por sucursal', 'Sucursales').replace('Desempeño de ejecutivos', 'Ejecutivos').replace('Análisis de campañas', 'Campañas').replace('Alertas y oportunidades', 'Alertas').replace('Informes ejecutivos', 'Informes'))}</a>`;
  }
  document.getElementById('nav').innerHTML = html;
}

let seq = 0;
export async function route() {
  const [path, sub] = (location.hash.replace(/^#\/?/, '') || 'resumen').split('/');
  let view = VIEWS.find((v) => v.path === path && can(v.perm)) || VIEWS[0];
  if (state.me.mustChangePassword) view = VIEWS.find((v) => v.path === 'cuenta');
  renderNav(view.path);
  document.getElementById('page-title').textContent = view.title;
  document.title = `${view.title} · ROSSELOT`;
  document.getElementById('filters').hidden = NO_FILTERS.has(view.path) || state.me.mustChangePassword;
  document.getElementById('app').classList.remove('nav-open');
  const el = document.getElementById('view');
  const my = ++seq;
  destroyAll();
  el.innerHTML = '<div class="loading">Cargando…</div>';
  try {
    const mod = await import(view.mod);
    if (my !== seq) return;
    await mod.render(el, { sub, isCurrent: () => my === seq });
  } catch (e) {
    if (my === seq) el.innerHTML = `<div class="card"><p class="form-error">${esc(e.message)}</p></div>`;
  }
}

async function boot() {
  try { state.me = await api('/api/auth/me'); } catch { return; }
  document.getElementById('user-name').textContent = state.me.name;
  document.getElementById('user-role').textContent = `${state.me.roleLabel} · ${state.me.email}`;
  document.getElementById('logout').addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); location.href = '/login'; });
  document.getElementById('menu-btn').addEventListener('click', () => document.getElementById('app').classList.toggle('nav-open'));
  document.getElementById('scrim').addEventListener('click', () => document.getElementById('app').classList.remove('nav-open'));
  document.getElementById('filters-toggle').addEventListener('click', (e) => { const f = document.getElementById('filters'); f.classList.toggle('open'); e.target.setAttribute('aria-expanded', f.classList.contains('open')); });
  if (!state.me.mustChangePassword) await refreshOptions().catch((e) => toast(e.message, true));
  else state.opts = { rango: {}, sucursal: [], ejecutivo: [], campana: [], registros: 0 };
  window.addEventListener('hashchange', route);
  route();
}
boot();
