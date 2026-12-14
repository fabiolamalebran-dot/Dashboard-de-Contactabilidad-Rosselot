import { esc } from '../ui.js';
import { query, filterSummary, state } from '../app.js';

export async function render(el) {
  el.innerHTML = `
    <div class="card"><div class="card-head"><div><h2>Generar informe ejecutivo</h2><p class="card-sub">Usa los filtros activos del dashboard: <strong>${esc(filterSummary())}</strong>. Para cambiarlos, vuelve a cualquier vista de análisis.</p></div></div>
      <div class="grid g2">
        <div class="card" style="box-shadow:none"><h2>Informe PDF</h2><p class="muted">Documento listo para Gerencia: resumen ejecutivo, indicadores principales, comparación entre sucursales y campañas, evolución, alertas, hallazgos y metodología.</p>
          <a class="btn btn-primary" href="/api/reports/pdf${query()}" download>Descargar PDF</a></div>
        <div class="card" style="box-shadow:none"><h2>Informe Excel</h2><p class="muted">Libro con hojas de resumen, sucursales, campañas${state.me.perms.includes('view:ejecutivos') ? ', ejecutivos' : ''}, evolución, alertas, hallazgos y definiciones, para análisis adicional.</p>
          <a class="btn btn-primary" href="/api/reports/xlsx${query()}" download>Descargar Excel</a></div>
      </div>
      <p class="note">Los informes no incluyen RUT, nombres de clientes, correos ni teléfonos. ${state.opts.demo ? '<strong>Atención: hay datos de demostración cargados; el informe lo indicará.</strong>' : ''}</p></div>`;
}
