// Configuración centralizada: todo valor sensible proviene de variables de entorno.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

// Carga mínima de .env (sin dependencias). Las variables ya definidas en el entorno tienen prioridad.
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// Todas las fechas se tratan como fechas de calendario (sin zona horaria).
process.env.TZ = 'UTC';
const env = process.env;
export const config = {
  port: Number(env.PORT || 3000),
  isProd: env.NODE_ENV === 'production',
  dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
  sessionHours: Number(env.SESSION_HOURS || 8),
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  adminName: env.ADMIN_NAME || 'Administrador',
  recordKeySalt: env.RECORD_KEY_SALT, // si falta, se genera y persiste en la BD
  seedDemo: env.SEED_DEMO === 'true',
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 25),
  trustProxy: env.TRUST_PROXY || (env.NODE_ENV === 'production' ? '1' : ''),
  aiEnabled: Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
  aiModel: env.AI_MODEL || 'claude-opus-5-5',
  aiIncludeExecutiveNames: env.AI_INCLUDE_EXECUTIVE_NAMES === 'true',
};
fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'tmp'), { recursive: true });
