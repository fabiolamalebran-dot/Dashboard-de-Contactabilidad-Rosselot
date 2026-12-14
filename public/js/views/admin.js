import { api, esc, fmtN, fmtP, fmtDate, dataTable, empty, toast, CAT } from '../ui.js';
import { can, refreshOptions } from '../app.js';

const TABS = [
  ['carga', 'Carga de datos', 'manage:data'],
  ['drive', 'Google Drive', 'manage:data'],
  ['historial', 'Historial de cargas', 'manage:data'],
  ['estados', 'Clasificación de estados', 'manage:targets'],
  ['sucursales', 'Sucursales', 'manage:targets'],
  ['metas', 'Metas y umbrales', 'manage:targets'],
  ['usuarios', 'Usuarios', 'manage:users'],
  ['auditoria', 'Auditoría', 'manage:users'],
];
/** Sustituye el contenedor por uno limpio para no acumular listeners al recargar una pestaña. */
const fresh = (el) => { const n = el.cloneNode(false); el.replaceWith(n); return n; };
const catSelect = (name, val, attrs = '') => `<select name="${esc(name)}" ${attrs}>${val ? '' : '<option value="">— Clasificar —</option>'}${Object.entries(CAT).map(([k, c]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select>`;

export async function render(el, { sub }) {
  const tabs = TABS.filter(([, , p]) => can(p));
  const tab = tabs.find(([k]) => k === sub) ? sub : tabs[0][0];
  el.innerHTML = `<nav class="tabs">${tabs.map(([k, l]) => `<a href="#/admin/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav><div id="tab"></div>`;
  await ({ carga, drive, historial, estados, sucursales, metas, usuarios, auditoria })[tab](el.querySelector('#tab'));
}

// ---------------- Carga de datos (asistente) ----------------
async function carga(el) {
  let A = null, P = null, plan = null;
  const steps = (n) => `<div class="steps">${['1. Archivo', '2. Estructura y columnas', '3. Validación y estados', '4. Resultado'].map((s, i) => `<span class="${i + 1 === n ? 'on' : ''}">${s}</span>`).join('')}</div>`;

  const step1 = () => {
    el.innerHTML = `${steps(1)}<div class="card">
      <label class="dropzone" id="dz"><input type="file" id="file" accept=".xlsx,.xls" hidden>
        <strong>Arrastra la planilla Excel aquí o haz clic para seleccionarla</strong><br><span class="muted small">Formatos .xlsx o .xls · Se analizan todas las hojas; nada se importa hasta confirmar.</span></label>
      <p class="note">Privacidad: el RUT/correo/teléfono solo se usan para generar una huella cifrada (HMAC) que evita duplicar registros; no se almacenan nombres, RUT, correos ni teléfonos de clientes. El archivo se elimina del servidor tras importar.</p>
      <div id="err"></div></div>`;
    const dz = el.querySelector('#dz'), inp = el.querySelector('#file');
    const send = async (file) => {
      if (!file) return;
      dz.innerHTML = `<div class="loading">Analizando “${esc(file.name)}”…</div>`;
      const fd = new FormData(); fd.append('file', file);
      try { A = await api('/api/admin/uploads', { method: 'POST', body: fd }); step2(); }
      catch (e) { step1(); el.querySelector('#err').innerHTML = `<p class="form-error">${esc(e.message)}</p>`; }
    };
    inp.addEventListener('change', () => send(inp.files[0]));
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
    dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); send(e.dataTransfer.files[0]); });
  };

  const step2 = () => {
    const groups = {};
    for (const [k, f] of Object.entries(A.fields)) (groups[f.group] ||= []).push([k, f]);
    const prevFromSheet = A.lastPlan ? A.lastPlan.campanaFromSheet : true;
    el.innerHTML = `${steps(2)}
      <div class="card"><div class="card-head"><div><h2>${esc(A.filename)}</h2><p class="card-sub">${A.sheets.length} hojas · ${fmtN(A.sheets.reduce((s, x) => s + x.rows, 0))} filas con datos · ${A.layouts.length} estructuras distintas detectadas</p></div>
        <button class="btn btn-secondary btn-sm" id="cancel">Cancelar</button></div>
        <label class="inline"><input type="checkbox" id="fromSheet" ${prevFromSheet ? 'checked' : ''}> Usar el <strong>nombre de cada hoja</strong> como Campaña (marca)</label>
        <p class="note">Revisa el mapeo sugerido de cada estructura. Las columnas con datos personales no muestran ejemplos.</p></div>
      ${A.layouts.map((L) => `
      <div class="card mt" data-layout="${L.id}"><div class="card-head"><div><h2>Estructura ${L.id}</h2><p class="card-sub">${fmtN(L.rows)} filas · ${L.columns.length} columnas</p></div></div>
        <div class="grid" style="gap:6px;margin-bottom:12px"><strong class="small">Hojas a importar</strong><div style="display:flex;flex-wrap:wrap;gap:6px 16px">
          ${L.sheets.map((s) => { const sh = A.sheets.find((x) => x.name === s); return `<label class="inline"><input type="checkbox" class="sheet" value="${esc(s)}" ${L.include ? 'checked' : ''}> ${esc(s)} <span class="muted small">(${fmtN(sh.rows)})</span></label>`; }).join('')}</div>
          ${L.include ? '' : '<p class="muted small" style="margin:0">No seleccionada automáticamente: no se detectaron columnas de estado y sucursal (posible hoja auxiliar).</p>'}</div>
        <div class="table-wrap"><table class="dt map-table"><thead><tr><th class="nosort">Campo del dashboard</th><th class="nosort">Columna de la planilla</th></tr></thead><tbody>
        ${Object.entries(groups).map(([g, fs]) => `<tr><td colspan="2" class="dim small" style="background:var(--surface-2);font-weight:600">${esc(g)}</td></tr>${fs.map(([k, f]) => `<tr><td>${esc(f.label)}${k === 'estado' || k === 'estado_crm' ? ' <span class="badge">al menos uno</span>' : ''}</td>
          <td><select data-field="${k}"><option value="">— No usar —</option>${L.columns.map((c) => `<option value="${esc(c.name)}" ${L.suggested[k] === c.name ? 'selected' : ''}>${esc(c.name)} · ${c.filled ? fmtP(c.filled / Math.max(L.rows, 1), 0) + ' lleno' : 'vacía'}${c.samples.length ? ' · ' + esc(c.samples.slice(0, 3).join(', ').slice(0, 60)) : c.pii ? ' · (dato personal)' : ''}</option>`).join('')}</select></td></tr>`).join('')}`).join('')}
        </tbody></table></div></div>`).join('')}
      <div class="card mt" style="display:flex;justify-content:flex-end;gap:10px"><span id="err2"></span><button class="btn btn-primary" id="next">Validar datos</button></div>`;
    el.querySelector('#cancel').addEventListener('click', () => { api(`/api/admin/uploads/tmp/${A.tmpId}`, { method: 'DELETE' }); step1(); });
    el.querySelector('#next').addEventListener('click', async (e) => {
      plan = { campanaFromSheet: el.querySelector('#fromSheet').checked, sheets: {} };
      for (const card of el.querySelectorAll('[data-layout]')) {
        const mapping = {};
        card.querySelectorAll('select[data-field]').forEach((s) => { if (s.value) mapping[s.dataset.field] = s.value; });
        card.querySelectorAll('.sheet:checked').forEach((cb) => { plan.sheets[cb.value] = mapping; });
      }
      e.target.disabled = true; e.target.textContent = 'Validando…';
      try { P = await api(`/api/admin/uploads/${A.tmpId}/preview`, { method: 'POST', body: { plan } }); step3(); }
      catch (ex) { el.querySelector('#err2').innerHTML = `<span class="form-error">${esc(ex.message)}</span>`; e.target.disabled = false; e.target.textContent = 'Validar datos'; }
    });
  };

  const step3 = () => {
    const st = P.stats;
    el.innerHTML = `${steps(3)}
      <div class="card"><h2>Resumen de validación</h2>
        <div class="stat-row"><div><span class="muted small">Filas</span><b class="num">${fmtN(st.total)}</b></div>
          <div><span class="muted small">Hojas</span><b class="num">${Object.keys(st.porHoja).length}</b></div>
          <div><span class="muted small">Fechas</span><b>${fmtDate(st.desde)} a ${fmtDate(st.hasta)}</b></div>
          <div><span class="muted small">Estado desde contact center</span><b class="num">${fmtN(st.fuente.contacto)}</b></div>
          <div><span class="muted small">Estado desde CRM</span><b class="num">${fmtN(st.fuente.crm)}</b></div>
          <div><span class="muted small">Sin estado</span><b class="num">${fmtN(st.fuente.sin_dato)}</b></div></div>
        ${P.warnings.length ? `<h3>Advertencias</h3><ul class="warn-list">${P.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="badge ok">Sin advertencias</p>'}</div>
      <div class="card mt"><div class="card-head"><div><h2>Clasificación de estados</h2><p class="card-sub">Define qué significa cada estado. “Usados” = filas donde ese valor determina la categoría (el estado de contacto tiene prioridad sobre el CRM).</p></div></div>
        <div class="table-wrap"><table class="dt"><thead><tr><th class="nosort">Fuente</th><th class="nosort">Valor en planilla</th><th class="nosort n">Filas</th><th class="nosort n">Usados</th><th class="nosort">Categoría</th><th class="nosort"></th></tr></thead><tbody>
        ${P.estados.map((e, i) => `<tr><td>${e.source === 'contacto' ? 'Contact center' : 'CRM'}</td><td>${esc(e.raw)}</td><td class="n">${fmtN(e.n)}</td><td class="n">${fmtN(e.usados)}</td>
          <td>${catSelect(`e${i}`, e.suggested, `data-src="${e.source}" data-norm="${esc(e.norm)}"`)}</td>
          <td>${e.confirmed ? '<span class="badge ok">confirmado</span>' : e.suggested ? '<span class="badge warn" data-tip="Sugerencia automática: revisa y confirma">sugerido</span>' : '<span class="badge bad">requiere decisión</span>'}</td></tr>`).join('')}
        </tbody></table></div>
        <label class="inline mt"><input type="checkbox" id="purge" checked> Eliminar datos de demostración existentes al importar</label>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:14px"><span id="err3"></span><button class="btn btn-secondary" id="back">Volver</button><button class="btn btn-primary" id="go">Importar ${fmtN(st.total)} registros</button></div></div>`;
    el.querySelector('#back').addEventListener('click', step2);
    el.querySelector('#go').addEventListener('click', async (e) => {
      const estadoMap = { contacto: {}, crm: {} };
      let missing = 0;
      el.querySelectorAll('select[data-src]').forEach((s) => { if (!s.value) missing++; else estadoMap[s.dataset.src][s.dataset.norm] = s.value; });
      if (missing) { el.querySelector('#err3').innerHTML = `<span class="form-error">Faltan ${missing} estados por clasificar.</span>`; return; }
      e.target.disabled = true; e.target.textContent = 'Importando…';
      try {
        const r = await api(`/api/admin/uploads/${A.tmpId}/commit`, { method: 'POST', body: { plan, estadoMap, filename: A.filename, purgeDemo: el.querySelector('#purge').checked } });
        await refreshOptions();
        step4(r);
      } catch (ex) { el.querySelector('#err3').innerHTML = `<span class="form-error">${esc(ex.message)}</span>`; e.target.disabled = false; e.target.textContent = 'Importar'; }
    });
  };

  const step4 = (r) => {
    el.innerHTML = `${steps(4)}<div class="card"><h2>Carga completada</h2>
      <div class="stat-row"><div><span class="muted small">Registros procesados</span><b class="num">${fmtN(r.imported)}</b></div>
        <div><span class="muted small">Nuevos</span><b class="num">${fmtN(r.inserted)}</b></div>
        <div><span class="muted small">Actualizados</span><b class="num">${fmtN(r.updated)}</b></div></div>
      <p class="muted">Los indicadores ya reflejan los nuevos datos. Los registros existentes se actualizaron (no se duplican) cuando corresponden al mismo lead.</p>
      <a class="btn btn-primary" href="#/resumen">Ver resumen</a> <button class="btn btn-secondary" id="again">Cargar otra planilla</button></div>`;
    el.querySelector('#again').addEventListener('click', step1);
  };
  step1();
}

// ---------------- Google Drive (sincronización automática) ----------------
const IV_LABEL = { 15: 'Cada 15 minutos', 30: 'Cada 30 minutos', 60: 'Cada hora', 180: 'Cada 3 horas', 360: 'Cada 6 horas', 720: 'Cada 12 horas', 1440: 'Una vez al día' };
const fmtTs = (iso) => (iso ? new Date(iso).toLocaleString('es-CL') : '—');
async function drive(el) {
  el = fresh(el);
  const d = await api('/api/admin/gdrive');
  const { config: c, state: s } = d;
  const status = d.running ? '<span class="badge warn">Sincronizando…</span>'
    : s.status === 'ok' ? '<span class="badge ok">Actualizado</span>'
    : s.status === 'sin_cambios' ? '<span class="badge ok">Sin cambios</span>'
    : s.status === 'error' ? '<span class="badge bad">Error</span>' : '<span class="badge">Sin sincronizar</span>';
  const r = s.lastResult;
  el.innerHTML = `<div class="card"><div class="card-head"><div><h2>Sincronización con Google Drive</h2>
      <p class="card-sub">El dashboard descarga la planilla desde Google Drive y la importa sola cuando cambia, con el mismo mapeo de columnas y la misma clasificación de estados de la última carga manual. Los leads ya cargados se actualizan, no se duplican.</p></div></div>
    <form id="gf" class="form-grid mt">
      <label style="grid-column:1/-1">Enlace de la planilla (Google Sheets o Excel en Drive)<input type="text" inputmode="url" autocomplete="off" name="url" value="${esc(c.url)}" placeholder="https://docs.google.com/spreadsheets/d/…"></label>
      <label>Frecuencia<select name="intervalMin">${d.intervals.map((m) => `<option value="${m}" ${m === c.intervalMin ? 'selected' : ''}>${IV_LABEL[m] || `${m} min`}</option>`).join('')}</select></label>
      <label class="inline"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}> Sincronización automática activa</label>
      <button class="btn btn-primary">Guardar</button></form>
    <div class="note">${d.serviceAccountEmail
      ? `<strong>Acceso privado configurado.</strong> Comparte la planilla en Google Drive (botón Compartir, permiso <em>Lector</em>) con <code>${esc(d.serviceAccountEmail)}</code>. La planilla no necesita ser pública.`
      : `<strong>Sin cuenta de servicio de Google.</strong> Solo se pueden leer planillas compartidas como <em>"Cualquier persona con el enlace puede ver"</em>, lo que expone los datos de clientes a quien tenga el enlace. Para mantenerla privada, configura <code>GOOGLE_SERVICE_ACCOUNT_JSON</code> en Render (ver README).`}</div></div>
  <div class="card mt"><div class="card-head"><div><h2>Estado</h2></div>
      <div style="display:flex;gap:8px"><button class="btn btn-secondary btn-sm" id="now" ${c.fileId ? '' : 'disabled'}>Sincronizar ahora</button></div></div>
    <div class="stat-row"><div><span class="muted small">Estado</span><b>${status}</b></div>
      <div><span class="muted small">Última revisión</span><b>${fmtTs(s.lastCheck)}</b></div>
      <div><span class="muted small">Última importación</span><b>${fmtTs(s.lastSync)}</b></div></div>
    ${s.fileName ? `<p class="muted small">Archivo: ${esc(s.fileName)}${s.modifiedTime ? ` · modificado en Drive el ${fmtTs(s.modifiedTime)}` : ''}</p>` : ''}
    ${r ? `<p class="muted small">Última importación: ${fmtN(r.imported)} registros procesados, ${fmtN(r.inserted)} nuevos, ${fmtN(r.updated)} actualizados.</p>` : ''}
    ${r?.nuevos?.length ? `<p class="form-error">Estados nuevos clasificados automáticamente: ${esc(r.nuevos.join('; '))}. Revísalos en <a href="#/admin/estados">Clasificación de estados</a>.</p>` : ''}
    ${s.status === 'error' ? `<p class="form-error">${esc(s.error)}</p>` : ''}
    <p class="note">Antes de activar la sincronización, haz al menos una carga manual de la planilla para definir el mapeo de columnas. Si la planilla trae estados nuevos que no se pueden clasificar solos, la sincronización se detiene y lo avisa aquí.</p></div>`;
  el.querySelector('#gf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/admin/gdrive', { method: 'PUT', body: { url: f.url.value.trim(), intervalMin: Number(f.intervalMin.value), enabled: f.enabled.checked } });
      toast('Configuración guardada.'); drive(el);
    } catch (ex) { toast(ex.message, true); }
  });
  el.querySelector('#now').addEventListener('click', async (e) => {
    e.target.disabled = true; e.target.textContent = 'Sincronizando…';
    try {
      const res = await api('/api/admin/gdrive/sync', { method: 'POST', body: {} });
      toast(res.changed ? `Planilla importada: ${fmtN(res.inserted)} nuevos, ${fmtN(res.updated)} actualizados.` : 'La planilla no tiene cambios desde la última importación.');
      if (res.changed) await refreshOptions();
    } catch (ex) { toast(ex.message, true); }
    drive(el);
  });
}

async function historial(el) {
  el = fresh(el);
  const rows = await api('/api/admin/uploads');
  el.innerHTML = `<div class="card"><div class="card-head"><div><h2>Historial de cargas</h2><p class="card-sub">Cada lead queda asociado a la última carga que lo actualizó. Eliminar una carga borra los registros vigentes que dependen de ella.</p></div>
    <div style="display:flex;gap:8px"><button class="btn btn-secondary btn-sm" id="demo-add">Cargar datos de demostración</button><button class="btn btn-danger btn-sm" id="demo-del">Eliminar datos de demostración</button></div></div><div id="t"></div></div>`;
  dataTable(el.querySelector('#t'), {
    rows: rows.map((r) => ({ ...r, warnings: JSON.parse(r.warnings_json || '[]') })),
    cols: [
      { key: 'uploaded_at', label: 'Fecha', fmt: (v) => new Date(v + 'Z').toLocaleString('es-CL') },
      { key: 'filename', label: 'Archivo', html: (r) => `${esc(r.filename)}${r.is_demo ? ' <span class="badge bad">DEMO</span>' : ''}<div class="dim small">${esc((r.sheet || '').slice(0, 120))}</div>` },
      { key: 'usuario', label: 'Usuario' },
      { key: 'rows_imported', label: 'Procesados', num: true, fmt: fmtN },
      { key: 'rows_inserted', label: 'Nuevos', num: true, fmt: fmtN },
      { key: 'rows_updated', label: 'Actualiz.', num: true, fmt: fmtN },
      { key: 'vigentes', label: 'Vigentes', num: true, fmt: fmtN },
      { key: 'warnings', label: 'Advertencias', nosort: true, html: (r) => (r.warnings.length ? `<details><summary>${r.warnings.length}</summary><ul class="warn-list small">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : '—') },
      { key: 'id', label: '', nosort: true, html: (r) => `<button class="btn btn-danger btn-sm" data-del="${r.id}">Eliminar</button>` },
    ],
  });
  el.addEventListener('click', async (e) => {
    const id = e.target.dataset?.del;
    if (id && confirm('¿Eliminar esta carga y sus registros vigentes? Esta acción no se puede deshacer.')) { await api(`/api/admin/uploads/${id}`, { method: 'DELETE' }); await refreshOptions(); historial(el); }
  });
  el.querySelector('#demo-add').addEventListener('click', async () => { if (!confirm('Se agregarán registros FICTICIOS marcados como demostración. ¿Continuar?')) return; const r = await api('/api/admin/demo', { method: 'POST' }); toast(`${fmtN(r.n)} registros de demostración creados.`); await refreshOptions(); historial(el); });
  el.querySelector('#demo-del').addEventListener('click', async () => { if (!confirm('¿Eliminar todos los datos de demostración?')) return; await api('/api/admin/demo', { method: 'DELETE' }); toast('Datos de demostración eliminados.'); await refreshOptions(); historial(el); });
}

// ---------------- Clasificación de estados ----------------
async function estados(el) {
  el = fresh(el);
  const rows = await api('/api/admin/estados');
  el.innerHTML = `<div class="card"><div class="card-head"><div><h2>Clasificación de estados</h2><p class="card-sub">Cambiar una categoría reclasifica de inmediato todos los registros cargados con ese estado y se recuerda para próximas cargas.</p></div></div>
    <div class="table-wrap"><table class="dt"><thead><tr><th class="nosort">Fuente</th><th class="nosort">Estado original</th><th class="nosort n">Registros</th><th class="nosort">Categoría</th><th class="nosort"></th></tr></thead><tbody>
    ${rows.length ? rows.map((r, i) => `<tr><td>${r.source === 'contacto' ? 'Contact center' : 'CRM'}</td><td>${esc(r.raw)}</td><td class="n">${fmtN(r.n)}</td>
      <td>${catSelect(`c${i}`, r.cat, `data-src="${r.source}" data-norm="${esc(r.norm)}" data-orig="${r.cat}"`)}</td><td>${r.confirmed ? '<span class="badge ok">confirmado</span>' : '<span class="badge warn">provisional</span>'}</td></tr>`).join('') : `<tr><td colspan="5">${empty('Sin datos cargados.')}</td></tr>`}
    </tbody></table></div>
    <div style="display:flex;justify-content:flex-end;margin-top:12px"><button class="btn btn-primary" id="save">Guardar cambios</button></div>
    <p class="note">Categorías: <strong>Contacto efectivo</strong> = se habló con el cliente con resultado positivo (interés, oferta, negociación, agenda). <strong>Contacto no efectivo</strong> = se habló sin resultado positivo. <strong>Gestionado sin contacto</strong> = se intentó sin lograr hablar. <strong>Pendiente</strong> = sin gestión registrada.</p></div>`;
  el.querySelector('#save').addEventListener('click', async () => {
    const changes = [...el.querySelectorAll('select[data-src]')].filter((s) => s.value !== s.dataset.orig).map((s) => ({ source: s.dataset.src, norm: s.dataset.norm, category: s.value }));
    if (!changes.length) return toast('No hay cambios.');
    const r = await api('/api/admin/estados', { method: 'POST', body: { changes } });
    toast(`${fmtN(r.updated)} registros reclasificados.`);
    estados(el);
  });
}

// ---------------- Sucursales ----------------
async function sucursales(el) {
  el = fresh(el);
  const rows = await api('/api/admin/sucursales');
  const canon = [...new Set(rows.map((r) => r.alias).filter(Boolean))].sort();
  el.innerHTML = `<div class="card"><div class="card-head"><div><h2>Homologación de sucursales</h2><p class="card-sub">${rows.length} nombres distintos en las planillas. Asigna un nombre común a los que correspondan a la misma sucursal física; el cambio se aplica a todos los registros y a cargas futuras.</p></div></div>
    <datalist id="canon">${canon.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><div id="t"></div></div>`;
  dataTable(el.querySelector('#t'), {
    rows, search: true, initialSort: { key: 'n', dir: -1 },
    cols: [
      { key: 'raw', label: 'Nombre en planilla', cls: 'key' },
      { key: 'hojas', label: 'Hojas', html: (r) => `<span class="small dim">${esc((r.hojas || '').split(',').join(', '))}</span>` },
      { key: 'n', label: 'Registros', num: true, fmt: fmtN },
      { key: 'alias', label: 'Nombre unificado', nosort: true, html: (r) => `<div style="display:flex;gap:6px"><input type="text" list="canon" value="${esc(r.alias || '')}" placeholder="(sin unificar)" data-raw="${esc(r.raw)}" style="min-width:220px"><button class="btn btn-secondary btn-sm" data-save="1">Guardar</button></div>` },
    ],
  });
  el.addEventListener('click', async (e) => {
    if (!e.target.dataset?.save) return;
    const inp = e.target.previousElementSibling;
    await api('/api/admin/sucursales', { method: 'POST', body: { raw: inp.dataset.raw, canonical: inp.value.trim() || null } });
    toast('Sucursal actualizada.'); await refreshOptions();
  });
}

// ---------------- Metas y umbrales ----------------
async function metas(el) {
  el = fresh(el);
  const [ms, th, opts] = await Promise.all([api('/api/admin/metas'), api('/api/admin/thresholds'), api('/api/options')]);
  const v = th.valores;
  const pctIn = (k, label, help) => `<label>${label}<input type="number" name="${k}" min="0" max="100" step="1" value="${Math.round(v[k] * 100)}"><span class="muted small" style="font-weight:400">${help}</span></label>`;
  el.innerHTML = `<div class="grid g2">
    <div class="card"><h2>Metas (objetivos)</h2><p class="card-sub">Las metas son objetivos definidos por la empresa; se muestran siempre identificadas como tales y permiten calcular el cumplimiento.</p>
      <form id="mf" class="form-grid mt">
        <label>Ámbito<select name="dimension"><option value="global">Global</option><option value="sucursal">Sucursal</option><option value="campana">Campaña</option><option value="ejecutivo">Ejecutivo</option></select></label>
        <label>Elemento<select name="valor" disabled><option value="">(todos)</option></select></label>
        <label>Indicador<select name="indicador"><option value="contactabilidad">Contactabilidad</option><option value="cobertura">Cobertura</option><option value="efectividad">Efectividad</option></select></label>
        <label>Objetivo (%)<input type="number" name="objetivo" min="1" max="100" required></label>
        <button class="btn btn-primary">Guardar meta</button></form>
      <div id="mt" class="mt"></div></div>
    <div class="card"><h2>Umbrales de alertas</h2><p class="card-sub">Definen cuándo se genera una alerta.</p>
      <form id="tf" class="form-grid mt">
        ${pctIn('contactabilidad_min', 'Contactabilidad mínima (%)', 'Contactados / gestionados')}
        ${pctIn('cobertura_min', 'Cobertura mínima (%)', 'Gestionados / asignados')}
        ${pctIn('efectividad_min', 'Efectividad mínima (%)', 'Efectivos / contactados (campañas)')}
        ${pctIn('pendientes_max', 'Pendientes máximo (%)', 'Pendientes / asignados')}
        <label>Variación relevante (pp)<input type="number" name="variacion_pp" min="0" max="100" step="0.5" value="${v.variacion_pp}"><span class="muted small" style="font-weight:400">vs período anterior</span></label>
        <label>Muestra mínima (gestiones)<input type="number" name="min_muestra" min="1" max="10000" value="${v.min_muestra}"><span class="muted small" style="font-weight:400">para comparar y rankear</span></label>
        <button class="btn btn-primary">Guardar umbrales</button></form></div></div>`;
  const mf = el.querySelector('#mf');
  mf.dimension.addEventListener('change', () => {
    const d = mf.dimension.value, list = d === 'global' ? [] : opts[d] || [];
    mf.valor.disabled = d === 'global';
    mf.valor.innerHTML = d === 'global' ? '<option value="">(todos)</option>' : list.map((o) => `<option value="${esc(o.v)}">${esc(o.v)}</option>`).join('');
  });
  dataTable(el.querySelector('#mt'), {
    rows: ms, emptyMsg: 'No hay metas definidas.',
    cols: [{ key: 'dimension', label: 'Ámbito' }, { key: 'valor', label: 'Elemento', fmt: (x) => x || '(todos)' }, { key: 'indicador', label: 'Indicador' },
      { key: 'objetivo', label: 'Meta', num: true, html: (r) => `${fmtP(r.objetivo, 0)}${r.is_demo ? ' <span class="badge bad">demo</span>' : ''}` },
      { key: 'id', label: '', nosort: true, html: (r) => `<button class="btn btn-danger btn-sm" data-delmeta="${r.id}">Quitar</button>` }],
  });
  el.addEventListener('click', async (e) => { if (e.target.dataset?.delmeta) { await api(`/api/admin/metas/${e.target.dataset.delmeta}`, { method: 'DELETE' }); metas(el); } });
  mf.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/admin/metas', { method: 'POST', body: { dimension: mf.dimension.value, valor: mf.valor.value, indicador: mf.indicador.value, objetivo: Number(mf.objetivo.value) / 100 } }); toast('Meta guardada.'); metas(el); }
    catch (ex) { toast(ex.message, true); }
  });
  el.querySelector('#tf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, body = {};
    for (const k of ['contactabilidad_min', 'cobertura_min', 'efectividad_min', 'pendientes_max']) body[k] = Number(f[k].value) / 100;
    body.variacion_pp = Number(f.variacion_pp.value); body.min_muestra = Number(f.min_muestra.value);
    try { await api('/api/admin/thresholds', { method: 'PUT', body }); toast('Umbrales guardados.'); } catch (ex) { toast(ex.message, true); }
  });
}

// ---------------- Usuarios ----------------
const ROLES = { admin: 'Administrador', jefa_procesos: 'Jefa de Procesos', gerencia: 'Gerencia' };
async function usuarios(el) {
  el = fresh(el);
  const rows = await api('/api/admin/users');
  el.innerHTML = `<div class="card"><h2>Nuevo usuario</h2><p class="card-sub">Se pedirá cambiar la contraseña en el primer ingreso. Comunica la contraseña temporal por un canal seguro.</p>
    <form id="uf" class="form-grid mt">
      <label>Nombre<input type="text" name="name" required></label>
      <label>Correo<input type="email" name="email" required></label>
      <label>Rol<select name="role">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
      <label>Contraseña temporal<input type="text" name="password" required minlength="10" autocomplete="off"></label>
      <button class="btn btn-primary">Crear usuario</button></form>
    <p class="note"><strong>Administrador:</strong> usuarios y carga de datos + todo lo demás. <strong>Jefa de Procesos:</strong> todos los análisis, metas, umbrales y clasificación de estados. <strong>Gerencia:</strong> indicadores, alertas, análisis e informes (sin detalle individual por ejecutivo).</p></div>
    <div class="card mt"><h2>Usuarios</h2><div id="t" class="mt"></div></div>`;
  dataTable(el.querySelector('#t'), {
    rows,
    cols: [{ key: 'name', label: 'Nombre' }, { key: 'email', label: 'Correo' },
      { key: 'role', label: 'Rol', html: (r) => `<select data-role="${r.id}">${Object.entries(ROLES).map(([k, l]) => `<option value="${k}" ${k === r.role ? 'selected' : ''}>${l}</option>`).join('')}</select>` },
      { key: 'active', label: 'Estado', html: (r) => (r.active ? '<span class="badge ok">Activo</span>' : '<span class="badge bad">Inactivo</span>') },
      { key: 'last_login', label: 'Último acceso', fmt: (v) => (v ? new Date(v + 'Z').toLocaleString('es-CL') : 'Nunca') },
      { key: 'id', label: '', nosort: true, html: (r) => `<button class="btn btn-secondary btn-sm" data-toggle="${r.id}" data-active="${r.active}">${r.active ? 'Desactivar' : 'Activar'}</button> <button class="btn btn-secondary btn-sm" data-reset="${r.id}">Restablecer clave</button>` }],
  });
  el.querySelector('#uf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try { await api('/api/admin/users', { method: 'POST', body: Object.fromEntries(f) }); toast('Usuario creado.'); usuarios(el); } catch (ex) { toast(ex.message, true); }
  });
  el.addEventListener('change', async (e) => {
    if (!e.target.dataset?.role) return;
    try { await api(`/api/admin/users/${e.target.dataset.role}`, { method: 'PATCH', body: { role: e.target.value } }); toast('Rol actualizado.'); } catch (ex) { toast(ex.message, true); usuarios(el); }
  });
  el.addEventListener('click', async (e) => {
    const d = e.target.dataset || {};
    try {
      if (d.toggle) { await api(`/api/admin/users/${d.toggle}`, { method: 'PATCH', body: { active: d.active !== '1' } }); usuarios(el); }
      if (d.reset) {
        const pw = prompt('Nueva contraseña temporal (mínimo 10 caracteres, letras y números):');
        if (pw) { await api(`/api/admin/users/${d.reset}/password`, { method: 'POST', body: { password: pw } }); toast('Contraseña restablecida; se pedirá cambiarla al ingresar.'); }
      }
    } catch (ex) { toast(ex.message, true); }
  });
}

async function auditoria(el) {
  const rows = await api('/api/admin/audit');
  el.innerHTML = '<div class="card"><h2>Registro de auditoría</h2><p class="card-sub">Últimas 200 acciones (accesos, cargas, cambios de configuración, informes).</p><div id="t" class="mt"></div></div>';
  dataTable(el.querySelector('#t'), {
    rows, search: true,
    cols: [{ key: 'at', label: 'Fecha', fmt: (v) => new Date(v + 'Z').toLocaleString('es-CL') }, { key: 'email', label: 'Usuario' }, { key: 'action', label: 'Acción' },
      { key: 'detail', label: 'Detalle', html: (r) => `<span class="small dim">${esc((r.detail || '').slice(0, 160))}</span>` }],
  });
}
