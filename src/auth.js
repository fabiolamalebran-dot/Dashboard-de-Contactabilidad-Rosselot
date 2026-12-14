import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { db, audit } from './db.js';
import { config } from './config.js';
import { HttpError } from './util.js';

export const COOKIE = 'rs_sess';
export const ROLES = {
  admin: 'Administrador',
  jefa_procesos: 'Jefa de Procesos',
  gerencia: 'Gerencia',
};

/** Matriz de permisos: un solo lugar para ajustar qué puede hacer cada rol. */
export const PERMS = {
  'view:dashboard':  ['admin', 'jefa_procesos', 'gerencia'],
  'view:ejecutivos': ['admin', 'jefa_procesos'],          // detalle individual: no para Gerencia
  'view:reports':    ['admin', 'jefa_procesos', 'gerencia'],
  'use:ai':          ['admin', 'jefa_procesos', 'gerencia'],
  'manage:targets':  ['admin', 'jefa_procesos'],          // metas y umbrales de alertas
  'manage:data':     ['admin'],                           // carga de planillas
  'manage:users':    ['admin'],
};
export const can = (user, perm) => Boolean(user && PERMS[perm]?.includes(user.role));
export const permsOf = (user) => Object.keys(PERMS).filter((p) => can(user, p));

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'La contraseña debe tener al menos 10 caracteres.');
  if (!/[a-zA-Z]/.test(pw) || !/[0-9]/.test(pw)) throw new HttpError(400, 'La contraseña debe combinar letras y números.');
}
export const hashPassword = (pw) => bcrypt.hashSync(pw, 12);

export function ensureAdmin() {
  const n = db.prepare('SELECT COUNT(*) n FROM users').get().n;
  if (n > 0) return;
  if (!config.adminEmail || !config.adminPassword) {
    console.error('\n[ERROR] No hay usuarios. Define ADMIN_EMAIL y ADMIN_PASSWORD en el entorno para crear el administrador inicial.\n');
    process.exit(1);
  }
  validatePassword(config.adminPassword);
  db.prepare('INSERT INTO users(email,name,role,password_hash,must_change_password) VALUES (?,?,?,?,1)')
    .run(config.adminEmail.toLowerCase().trim(), config.adminName, 'admin', hashPassword(config.adminPassword));
  console.log(`[auth] Administrador inicial creado: ${config.adminEmail}. Se pedirá cambiar la contraseña en el primer acceso.`);
}

// --- Limitación de intentos de login (en memoria) ---
const attempts = new Map();
function checkRate(key) {
  const a = attempts.get(key);
  if (a && a.lockedUntil > Date.now()) {
    const min = Math.ceil((a.lockedUntil - Date.now()) / 60000);
    throw new HttpError(429, `Demasiados intentos fallidos. Intenta nuevamente en ${min} min.`);
  }
}
function fail(key) {
  const a = attempts.get(key) || { n: 0, lockedUntil: 0 };
  a.n += 1;
  if (a.n >= 5) { a.lockedUntil = Date.now() + 15 * 60000; a.n = 0; }
  attempts.set(key, a);
}

export function login(email, password, ip) {
  email = String(email || '').toLowerCase().trim();
  const key = `${ip}|${email}`;
  checkRate(key);
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  // Comparar siempre (aunque el usuario no exista) para no filtrar qué correos existen por tiempo de respuesta.
  const ok = bcrypt.compareSync(String(password || ''), u?.password_hash || '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
  if (!u || !ok || !u.active) { fail(key); audit(u?.id, 'login_failed', { email }); throw new HttpError(401, 'Credenciales inválidas.'); }
  attempts.delete(key);
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)')
    .run(sha(token), u.id, Date.now() + config.sessionHours * 3600000);
  db.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(u.id);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  audit(u.id, 'login');
  return token;
}

export function cookieOpts() {
  return { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/', maxAge: config.sessionHours * 3600000 };
}

export function logout(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Adjunta req.user si hay sesión válida; renueva la expiración (sesión deslizante). */
export function sessionMiddleware(req, res, next) {
  const token = readCookie(req);
  req.sessionToken = token;
  if (token) {
    const row = db.prepare(`SELECT u.id,u.email,u.name,u.role,u.active,u.must_change_password,s.expires_at
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha(token));
    if (row && row.expires_at > Date.now() && row.active) {
      req.user = { id: row.id, email: row.email, name: row.name, role: row.role, mustChangePassword: !!row.must_change_password };
      if (row.expires_at - Date.now() < (config.sessionHours * 3600000) / 2) {
        db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + config.sessionHours * 3600000, sha(token));
        res.cookie(COOKIE, token, cookieOpts());
      }
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Sesión no válida o expirada.'));
  if (req.user.mustChangePassword && !req.path.startsWith('/auth/')) {
    return next(new HttpError(403, 'Debes cambiar tu contraseña antes de continuar.'));
  }
  next();
}
export const requirePerm = (perm) => (req, res, next) =>
  can(req.user, perm) ? next() : next(new HttpError(403, 'No tienes permisos para esta acción.'));

export function changePassword(userId, current, next) {
  const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId);
  if (!u || !bcrypt.compareSync(String(current || ''), u.password_hash)) throw new HttpError(400, 'La contraseña actual no es correcta.');
  validatePassword(next);
  if (current === next) throw new HttpError(400, 'La nueva contraseña debe ser distinta a la actual.');
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(next), userId);
  audit(userId, 'password_changed');
}
