import { api, esc, md, toast } from '../ui.js';
import { query, state, filterSummary } from '../app.js';

export async function render(el) {
  const d = await api('/api/insights' + query());
  el.innerHTML = `
    <p class="muted" style="margin:0 0 14px">Respuestas calculadas directamente a partir de los datos filtrados (${esc(filterSummary())}). Cada conclusión muestra las cifras que la respaldan; no se atribuyen causas que los datos no demuestren.</p>
    ${d.calidad.length ? `<div class="banner banner-info" style="margin:0 0 16px"><div><strong>Limitaciones de los datos</strong><ul>${d.calidad.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div></div>` : ''}
    <div class="grid g2">${d.preguntas.map((q) => `
      <div class="card q-card"><h3>${esc(q.pregunta)}</h3><p class="answer">${esc(q.respuesta)}</p>
        ${q.evidencia.length ? `<ul class="evidence">${q.evidencia.map((e) => `<li><span>${esc(e.label)}</span><span>${esc(e.value)}</span></li>`).join('')}</ul>` : ''}
        ${q.nota ? `<p class="note">${esc(q.nota)}</p>` : ''}</div>`).join('')}</div>
    <div class="card mt"><div class="card-head"><div><h2>Redacción ejecutiva con IA</h2>
      <p class="card-sub">Claude redacta un informe a partir de las cifras anteriores. Solo se envían datos agregados (sin RUT, nombres de clientes, correos ni teléfonos)${state.me.perms.includes('view:ejecutivos') ? '; los nombres de ejecutivos se anonimizan' : ''}.</p></div>
      <button class="btn btn-primary" id="ai-btn" ${state.me.aiEnabled ? '' : 'disabled'}>Generar redacción</button></div>
      <div id="ai-out">${state.me.aiEnabled ? '<p class="muted small">El texto generado debe revisarse antes de compartirlo.</p>' : '<p class="muted small">No disponible: el administrador del servidor debe configurar ANTHROPIC_API_KEY.</p>'}</div></div>`;
  el.querySelector('#ai-btn').addEventListener('click', async (e) => {
    const out = el.querySelector('#ai-out');
    e.target.disabled = true; out.innerHTML = '<div class="loading">Generando redacción… (puede tardar unos segundos)</div>';
    try {
      const f = state.filters;
      const r = await api('/api/insights/ai', { method: 'POST', body: { filtros: { desde: f.desde, hasta: f.hasta, sucursal: f.sucursal, ejecutivo: f.ejecutivo, campana: f.campana, estado: f.estado } } });
      out.innerHTML = `<div class="md">${md(r.texto)}</div><p class="note">Generado por IA (${esc(r.modelo)}) a partir de las cifras mostradas arriba. Verifique antes de compartir.${r.truncado ? ' (Respuesta truncada.)' : ''}</p>`;
    } catch (ex) { out.innerHTML = `<p class="form-error">${esc(ex.message)}</p>`; toast(ex.message, true); }
    finally { e.target.disabled = false; }
  });
}
