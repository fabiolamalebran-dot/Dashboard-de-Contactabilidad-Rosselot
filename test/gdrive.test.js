// Sincronización con Google Drive, con descargas simuladas (sin red ni datos reales).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import XLSX from 'xlsx';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-gd-'));
process.env.DATA_DIR = dir;
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = '';
const ING = await import('../src/ingest.js');
const GD = await import('../src/gdrive.js');
const { db } = await import('../src/db.js');

function book(extraEstado) {
  const wb = XLSX.utils.book_new();
  const h = ['# Lead', 'F.Crea', 'Modelo', 'RUT', 'Sucursal', 'Ejecutivo', 'Estado', 'Estado de Contacto'];
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push([7000 + i, new Date(Date.UTC(2026, 10, 1 + (i % 9))), 'M1', `3333${i}-3`, 'SUC CENTRO', `EJ ${i % 2}`, 'Cliente Potencial', i % 3 ? 'No Contesta' : 'Interesado']);
  if (extraEstado) rows.push([7999, new Date(Date.UTC(2026, 10, 20)), 'M1', '39999-9', 'SUC CENTRO', 'EJ 0', 'Cliente Potencial', extraEstado]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([h, ...rows]), 'Chery');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[null, 'Estado'], [null, 'No Contesta']]), 'Lista');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

let served = book();
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  if (String(url).includes('docs.google.com/spreadsheets/d/')) return new Response(served, { status: 200, headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  return new Response('<html>no</html>', { status: 200 });
};

const FILE = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';

test('parseFileId reconoce enlaces de Sheets, Drive e ID suelto', () => {
  assert.equal(GD.parseFileId(FILE), '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(GD.parseFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/view?usp=sharing'), '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(GD.parseFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'), '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(GD.parseFileId('https://example.com/x'), null);
});

test('sincroniza, omite sin cambios, actualiza sin duplicar y clasifica estados nuevos', async () => {
  // Carga manual inicial (define el mapeo), como haría el administrador.
  const tmp = ING.newTmpId();
  fs.writeFileSync(path.join(dir, 'tmp', tmp), served);
  const a = ING.analyze(tmp, 'manual.xlsx');
  const plan = { campanaFromSheet: true, sheets: {} };
  for (const L of a.layouts) if (L.include) for (const s of L.sheets) plan.sheets[s] = L.suggested;
  assert.deepEqual(Object.keys(plan.sheets), ['Chery']);
  ING.commit({ tmpId: tmp, filename: 'manual.xlsx', plan, estadoMap: {}, purgeDemo: true, userId: null });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM records').get().n, 30);

  assert.throws(() => GD.saveConfig({ url: 'https://example.com', intervalMin: 60, enabled: true }), /no parece/);
  GD.saveConfig({ url: FILE, intervalMin: 60, enabled: true }, null);

  const r1 = await GD.syncNow({ trigger: 'test' });
  assert.equal(r1.changed, true);
  assert.equal(r1.inserted, 0);
  assert.equal(r1.updated, 30);
  assert.equal(GD.getState().status, 'ok');

  served = book(); // Google regenera el archivo: mismo contenido, otros bytes posibles
  const r2 = await GD.syncNow({ trigger: 'test' });
  assert.equal(r2.changed, false);
  assert.equal(GD.getState().status, 'sin_cambios');

  served = book('Cliente agenda visita'); // fila nueva con un estado nunca visto
  const r3 = await GD.syncNow({ trigger: 'test' });
  assert.equal(r3.changed, true);
  assert.equal(r3.inserted, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM records').get().n, 31);
  assert.match(GD.getState().lastResult.nuevos[0], /Cliente agenda visita → EFECTIVO/);

  served = book('Zzz desconocido');
  await assert.rejects(GD.syncNow({ trigger: 'test' }), /estados nuevos/);
  assert.equal(GD.getState().status, 'error');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM records').get().n, 31);
  assert.equal(fs.readdirSync(path.join(dir, 'tmp')).length, 0, 'no quedan archivos temporales');
});

test('archivo no accesible: error claro', async () => {
  served = Buffer.from('<html>login</html>');
  await assert.rejects(GD.syncNow({ trigger: 'test', force: true }), /Cualquier persona con el enlace/);
});

test('cuenta de servicio: firma JWT, exporta Google Sheets como xlsx', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'sync@proy.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) });
  served = book('Cliente agenda visita');
  const seen = [];
  globalThis.fetch = async (url, opt = {}) => {
    const u = String(url); seen.push([u, opt.headers?.authorization]);
    if (u.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'tok', expires_in: 3600 });
    if (u.includes('/export?mimeType=')) return new Response(served);
    if (u.includes('/drive/v3/files/')) return Response.json({ name: 'Leads 2026', mimeType: 'application/vnd.google-apps.spreadsheet', modifiedTime: '2026-12-14T10:00:00Z' });
    return new Response('x', { status: 404 });
  };
  const r = await GD.syncNow({ trigger: 'test', force: true });
  assert.equal(r.changed, true);
  assert.equal(r.fileName, 'Leads 2026');
  assert.ok(seen.some(([u, a]) => u.includes('/export?mimeType=') && a === 'Bearer tok'));
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = '';
});
