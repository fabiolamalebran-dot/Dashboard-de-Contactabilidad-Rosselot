document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = document.getElementById('login-error');
  const btn = e.target.querySelector('button');
  err.hidden = true; btn.disabled = true; btn.textContent = 'Verificando…';
  try {
    const fd = new FormData(e.target);
    const r = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-rs-csrf': '1' },
      body: JSON.stringify({ email: fd.get('email'), password: fd.get('password') }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'No fue posible iniciar sesión.');
    location.href = '/';
  } catch (ex) {
    err.textContent = ex.message; err.hidden = false;
  } finally { btn.disabled = false; btn.textContent = 'Ingresar'; }
});
