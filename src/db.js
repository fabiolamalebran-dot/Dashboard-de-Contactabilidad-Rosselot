import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

export const db = new DatabaseSync(path.join(config.dataDir, 'rosselot.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','jefa_procesos','gerencia')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uploads (
  id INTEGER PRIMARY KEY,
  filename TEXT NOT NULL,
  sheet TEXT,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  rows_total INTEGER, rows_imported INTEGER, rows_inserted INTEGER, rows_updated INTEGER,
  rows_duplicated INTEGER, rows_invalid INTEGER,
  mapping_json TEXT, warnings_json TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY,
  upload_id INTEGER REFERENCES uploads(id) ON DELETE CASCADE,
  dedup_key TEXT NOT NULL UNIQUE,  -- HMAC: nunca se guarda RUT, nombre, correo ni teléfono en claro
  hoja TEXT,
  fecha TEXT,                      -- YYYY-MM-DD
  sucursal TEXT, sucursal_raw TEXT, ejecutivo TEXT, campana TEXT, canal TEXT,
  estado_raw TEXT,                 -- valor que originó la clasificación
  estado_fuente TEXT NOT NULL CHECK (estado_fuente IN ('contacto','crm','sin_dato')),
  estado_crm TEXT,                 -- estado CRM original (siempre se conserva)
  sistema TEXT,                    -- vocabulario de origen del estado (contact center / CRM y columna)
  estado_cat TEXT NOT NULL CHECK (estado_cat IN ('EFECTIVO','NO_EFECTIVO','NO_CONTACTADO','PENDIENTE')),
  motivo TEXT,
  intentos INTEGER,
  convertido INTEGER,              -- agenda visita / conversión (Sí/No)
  presupuesto INTEGER, cont_vendedor INTEGER, primer_contacto INTEGER, seguimiento INTEGER,
  rut_hash TEXT,                   -- para detectar clientes repetidos sin guardar el RUT
  is_demo INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_rec_fecha ON records(fecha);
CREATE INDEX IF NOT EXISTS ix_rec_suc ON records(sucursal);
CREATE INDEX IF NOT EXISTS ix_rec_eje ON records(ejecutivo);
CREATE INDEX IF NOT EXISTS ix_rec_cam ON records(campana);
CREATE INDEX IF NOT EXISTS ix_rec_raw ON records(estado_fuente, estado_raw);
CREATE TABLE IF NOT EXISTS metas (
  id INTEGER PRIMARY KEY,
  dimension TEXT NOT NULL CHECK (dimension IN ('global','sucursal','campana','ejecutivo')),
  valor TEXT NOT NULL DEFAULT '',
  indicador TEXT NOT NULL CHECK (indicador IN ('contactabilidad','cobertura','efectividad')),
  objetivo REAL NOT NULL CHECK (objetivo > 0 AND objetivo <= 1),
  is_demo INTEGER NOT NULL DEFAULT 0,
  UNIQUE (dimension, valor, indicador)
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, user_id INTEGER, action TEXT NOT NULL, detail TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

export function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, JSON.stringify(value));
}
export function audit(userId, action, detail) {
  db.prepare('INSERT INTO audit_log(user_id, action, detail) VALUES (?,?,?)')
    .run(userId ?? null, action, detail ? JSON.stringify(detail) : null);
}
export function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Sal para el hash de claves de cliente (RUT, teléfono...). Usa env si existe; si no, una sal persistida. */
export function recordSalt() {
  if (config.recordKeySalt) return config.recordKeySalt;
  let s = getSetting('record_salt');
  if (!s) { s = crypto.randomBytes(32).toString('hex'); setSetting('record_salt', s); }
  return s;
}

export const DEFAULT_THRESHOLDS = {
  contactabilidad_min: 0.45,   // contactados / gestionados
  cobertura_min: 0.75,         // gestionados / asignados
  efectividad_min: 0.30,       // efectivos / contactados
  pendientes_max: 0.25,        // pendientes / asignados
  variacion_pp: 5,             // puntos porcentuales vs período anterior
  min_muestra: 30,             // gestiones mínimas para comparar/rankear
};
export const thresholds = () => ({ ...DEFAULT_THRESHOLDS, ...getSetting('thresholds', {}) });
