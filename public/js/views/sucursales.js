import { renderDim } from './dimview.js';
import { can } from '../app.js';
export const render = (el) => renderDim(el, {
  dim: 'sucursal', label: 'Sucursal',
  intro: `<div class="banner banner-info" style="margin:0 0 16px"><div>Las planillas de distintas marcas nombran sucursales de forma diferente (p. ej. por dirección o por nombre comercial). ${can('manage:targets') ? 'Unifícalas en <a href="#/admin/sucursales">Administración → Sucursales</a> para que la comparación sea válida.' : 'El administrador puede unificarlas para mejorar la comparación.'}</div></div>`,
});
