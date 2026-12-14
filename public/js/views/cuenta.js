import { api, esc, toast } from '../ui.js';
import { state } from '../app.js';

export async function render(el) {
  const forced = state.me.mustChangePassword;
  el.innerHTML = `<div class="card" style="max-width:520px">
    <h2>${forced ? 'Debes cambiar tu contraseña' : 'Cambiar contraseña'}</h2>
    <p class="muted">${forced ? 'Por seguridad, define una contraseña personal antes de continuar.' : `${esc(state.me.name)} · ${esc(state.me.roleLabel)}`}</p>
    <form id="pw" class="grid" style="gap:12px">
      <label>Contraseña actual<input type="password" name="current" required autocomplete="current-password"></label>
      <label>Nueva contraseña<input type="password" name="next" required minlength="10" autocomplete="new-password"></label>
      <label>Repetir nueva contraseña<input type="password" name="next2" required minlength="10" autocomplete="new-password"></label>
      <p class="muted small" style="margin:0">Mínimo 10 caracteres, combinando letras y números.</p>
      <p class="form-error" id="pw-err" hidden></p>
      <button class="btn btn-primary">Guardar</button></form></div>`;
  el.querySelector('#pw').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), err = el.querySelector('#pw-err');
    err.hidden = true;
    if (f.get('next') !== f.get('next2')) { err.textContent = 'Las contraseñas no coinciden.'; err.hidden = false; return; }
    try {
      await api('/api/auth/password', { method: 'POST', body: { current: f.get('current'), next: f.get('next') } });
      toast('Contraseña actualizada.');
      if (forced) location.replace('/'); else e.target.reset();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}
