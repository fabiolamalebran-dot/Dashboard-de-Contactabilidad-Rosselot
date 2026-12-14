// Sincronización automática con una planilla en Google Drive.
// Descarga la planilla (Excel subido a Drive o Google Sheets), y si cambió la importa con el mismo
// mapeo de columnas de la última carga manual. Los leads existentes se actualizan, no se duplican.
//
// Dos formas de acceso:
//  1. Cuenta de servicio de Google (recomendada): variable GOOGLE_SERVICE_ACCOUNT_JSON con la clave JSON.
//     La planilla se comparte (solo lectura) con el correo de esa cuenta. La planilla sigue siendo privada.
//  2. Enlace público ("Cualquier persona con el enlace puede ver"): no requiere configuración,
//     pero cualquiera que obtenga el enlace puede ver los datos de clientes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import XLSX from 'xlsx';
import { config } from './config.js';
import { getSetting, setSetting, audit } from './db.js';
import * as ING from './ingest.js';
import { HttpError, CATS } from './util.js';

const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const INTERVALS = [15, 30, 60, 180, 360, 720, 1440]; // minutos

// ---------- Configuración ----------
export function serviceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
    return sa.client_email && sa.private_key ? sa : null;
  } catch { return null; }
}

/** Extrae el ID de archivo de un enlace de Drive/Sheets o de un ID suelto. */
export function parseFileId(input) {
  const s = String(input || '').trim();
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{20,})/) || s.match(/^([a-zA-Z0-9_-]{20,})$/);
  return m ? m[1] : null;
}

export const getConfig = () => ({ url: '', fileId: null, intervalMin: 60, enabled: false, ...getSetting('gdrive', {}) });
export const getState = () => getSetting('gdrive_state', {});
const patchState = (p) => setSetting('gdrive_state', { ...getState(), ...p });

export function saveConfig({ url, intervalMin, enabled }, userId) {
  const fileId = url ? parseFileId(url) : null;
  if (url && !fileId) throw new HttpError(400, 'El enlace no parece ser de un archivo de Google Drive o Google Sheets.');
  const iv = Number(intervalMin);
  if (!INTERVALS.includes(iv)) throw new HttpError(400, 'Frecuencia de actualización no válida.');
  if (enabled && !fileId) throw new HttpError(400, 'Indica el enlace de la planilla antes de activar la sincronización.');
  const prev = getConfig();
  const cfg = { url: String(url || '').trim().slice(0, 500), fileId, intervalMin: iv, enabled: Boolean(enabled) };
  setSetting('gdrive', cfg);
  if (prev.fileId !== fileId) setSetting('gdrive_state', {}); // otro archivo: se olvida el estado anterior
  audit(userId, 'gdrive_config', { fileId, intervalMin: iv, enabled: cfg.enabled });
  return cfg;
}

// ---------- Acceso a Google ----------
let tokenCache = null;
async function accessToken(sa) {
  if (tokenCache && tokenCache.email === sa.client_email && tokenCache.exp > Date.now() + 60000) return tokenCache.token;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google rechazó la cuenta de servicio (${data.error_description || data.error || r.status}). Revisa GOOGLE_SERVICE_ACCOUNT_JSON.`);
  tokenCache = { email: sa.client_email, token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return tokenCache.token;
}

async function readBody(r) {
  const max = config.maxUploadMb * 1024 * 1024;
  const len = Number(r.headers.get('content-length') || 0);
  if (len > max) throw new Error(`La planilla pesa más de ${config.maxUploadMb} MB (límite MAX_UPLOAD_MB).`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > max) throw new Error(`La planilla pesa más de ${config.maxUploadMb} MB (límite MAX_UPLOAD_MB).`);
  return buf;
}
// .xlsx es un ZIP ("PK"); .xls es un documento OLE (D0 CF 11 E0).
const isSpreadsheet = (b) => b.length > 4 && ((b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0));

async function downloadWithServiceAccount(fileId, sa) {
  const token = await accessToken(sa);
  const auth = { authorization: `Bearer ${token}` };
  const base = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`;
  const mr = await fetch(`${base}?fields=name,mimeType,modifiedTime&supportsAllDrives=true`, { headers: auth });
  if (mr.status === 404) throw new Error(`No se encontró la planilla. Compártela (como Lector) con ${sa.client_email}.`);
  if (!mr.ok) throw new Error(`Google Drive respondió ${mr.status} al consultar la planilla.`);
  const meta = await mr.json();
  const url = meta.mimeType === SHEET_MIME
    ? `${base}/export?mimeType=${encodeURIComponent(XLSX_MIME)}`
    : `${base}?alt=media&supportsAllDrives=true`;
  const r = await fetch(url, { headers: auth });
  if (!r.ok) throw new Error(`Google Drive respondió ${r.status} al descargar la planilla.`);
  return { buf: await readBody(r), name: meta.name, modifiedTime: meta.modifiedTime };
}

async function downloadPublic(fileId) {
  const urls = [
    `https://docs.google.com/spreadsheets/d/${fileId}/export?format=xlsx`,
    `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`,
  ];
  for (const u of urls) {
    const r = await fetch(u, { redirect: 'follow' }).catch(() => null);
    if (!r?.ok) continue;
    const buf = await readBody(r);
    if (isSpreadsheet(buf)) {
      const cd = r.headers.get('content-disposition') || '';
      const m = cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="([^"]+)"/i);
      return { buf, name: m ? decodeURIComponent(m[1]) : null, modifiedTime: null };
    }
  }
  throw new Error('No se pudo descargar la planilla. Sin cuenta de servicio configurada, debe estar compartida como "Cualquier persona con el enlace puede ver".');
}

// ---------- Sincronización ----------
/** Huella del contenido de todas las hojas: no cambia si Google regenera el archivo sin cambios reales. */
function fingerprint(file) {
  const wb = XLSX.readFile(file, { dense: true });
  const h = crypto.createHash('sha256');
  for (const s of wb.SheetNames) h.update(`\u0000${s}\u0000`).update(XLSX.utils.sheet_to_csv(wb.Sheets[s]));
  return h.digest('hex');
}

/** Mismo mapeo de la última carga para cada hoja conocida; las hojas nuevas usan el de su estructura o el sugerido. */
function buildPlan(analysis) {
  const last = getSetting('last_plan', null);
  const plan = { campanaFromSheet: last ? last.campanaFromSheet !== false : true, sheets: {} };
  for (const L of analysis.layouts) {
    const cols = new Set(L.columns.map((c) => c.name));
    const fits = (m) => m && Object.values(m).every((c) => !c || cols.has(c));
    const known = L.sheets.find((s) => fits(last?.sheets?.[s]));
    for (const s of L.sheets) {
      const own = last?.sheets?.[s];
      if (fits(own)) plan.sheets[s] = own;
      else if (L.include) plan.sheets[s] = known ? last.sheets[known] : L.suggested;
    }
  }
  return plan;
}

let running = null;
export const isRunning = () => Boolean(running);

/** Revisa la planilla y la importa si cambió. force = importar aunque no haya cambios. */
export function syncNow({ force = false, userId = null, trigger = 'auto' } = {}) {
  if (running) return running;
  running = doSync({ force, userId, trigger }).finally(() => { running = null; });
  return running;
}

async function doSync({ force, userId, trigger }) {
  const cfg = getConfig();
  if (!cfg.fileId) throw new HttpError(400, 'No hay una planilla de Google Drive configurada.');
  const started = new Date().toISOString();
  patchState({ lastCheck: started });
  let tmpId = null;
  try {
    const sa = serviceAccount();
    const { buf, name, modifiedTime } = sa ? await downloadWithServiceAccount(cfg.fileId, sa) : await downloadPublic(cfg.fileId);
    if (!isSpreadsheet(buf)) throw new Error('El archivo descargado no es una planilla Excel ni Google Sheets.');
    ING.sweepTmp();
    tmpId = ING.newTmpId();
    fs.writeFileSync(path.join(config.dataDir, 'tmp', tmpId), buf);
    const hash = fingerprint(ING.tmpPath(tmpId));
    const prev = getState();
    const fileName = name || prev.fileName || 'Planilla de Google Drive';
    if (!force && prev.lastHash === hash) {
      patchState({ status: 'sin_cambios', error: null, fileName, modifiedTime });
      return { changed: false, fileName };
    }
    const analysis = ING.analyze(tmpId, fileName);
    const plan = buildPlan(analysis);
    if (!Object.keys(plan.sheets).length) throw new Error('No se reconoció ninguna hoja para importar. Haz una carga manual una vez para definir el mapeo de columnas.');
    // Estados nunca vistos: se usa la sugerencia por palabras clave y se informa; sin sugerencia, se detiene.
    const pv = ING.preview(tmpId, plan);
    const maps = ING.estadoMaps();
    const estadoMap = { contacto: {}, crm: {} }, nuevos = [], sinCategoria = [];
    for (const e of pv.estados) {
      if (maps[e.source][e.norm]) continue;
      if (e.suggested && CATS.includes(e.suggested)) { estadoMap[e.source][e.norm] = e.suggested; nuevos.push(`${e.raw} → ${e.suggested}`); }
      else if (e.usados > 0) sinCategoria.push(e.raw);
    }
    if (sinCategoria.length) {
      throw new Error(`La planilla trae estados nuevos que no se pueden clasificar solos: ${sinCategoria.slice(0, 6).join(', ')}. Clasifícalos con una carga manual (Administración → Carga de datos) y la sincronización seguirá sola.`);
    }
    const result = ING.commit({ tmpId, filename: `Google Drive · ${fileName}`.slice(0, 200), plan, estadoMap, purgeDemo: true, userId });
    tmpId = null; // commit ya lo borró
    if (nuevos.length) result.warnings = [`Estados nuevos clasificados automáticamente (revísalos en Clasificación de estados): ${nuevos.join('; ')}`, ...result.warnings];
    patchState({
      status: 'ok', error: null, lastHash: hash, lastSync: new Date().toISOString(), fileName, modifiedTime,
      lastResult: { inserted: result.inserted, updated: result.updated, imported: result.imported, uploadId: result.uploadId, nuevos },
    });
    audit(userId, 'gdrive_sync', { trigger, uploadId: result.uploadId, inserted: result.inserted, updated: result.updated });
    return { changed: true, fileName, ...result };
  } catch (e) {
    patchState({ status: 'error', error: e.message });
    audit(userId, 'gdrive_sync_error', { trigger, error: e.message });
    throw e instanceof HttpError ? e : new HttpError(422, e.message);
  } finally {
    if (tmpId) ING.discardTmp(tmpId);
  }
}

// ---------- Programación ----------
export function startScheduler() {
  const tick = async () => {
    const cfg = getConfig();
    if (!cfg.enabled || !cfg.fileId || running) return;
    const last = Date.parse(getState().lastCheck || 0) || 0;
    if (Date.now() - last < cfg.intervalMin * 60000) return;
    try { await syncNow({ trigger: 'auto' }); }
    catch (e) { console.error(`[gdrive] ${e.message}`); }
  };
  setTimeout(tick, 20000).unref();
  setInterval(tick, 60000).unref();
}
