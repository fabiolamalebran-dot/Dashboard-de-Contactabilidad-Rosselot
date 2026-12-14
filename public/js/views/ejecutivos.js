import { renderDim } from './dimview.js';
import { fmtD } from '../ui.js';
export const render = (el) => renderDim(el, {
  dim: 'ejecutivo', label: 'Ejecutivo',
  extraCols: [{ key: 'gestiones_por_dia', label: 'Gestiones/día', num: true, fmt: (v) => fmtD(v), help: 'Productividad: gestionados / días con leads asignados en el período (aprox.; la fecha disponible es la de creación del lead).' }],
  intro: '<p class="muted small" style="margin:0 0 12px">Ejecutivo = responsable/propietario del lead según la planilla. La productividad es aproximada porque la planilla registra la fecha de creación del lead, no la fecha de cada gestión.</p>',
});
