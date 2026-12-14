// Pruebas de extremo a extremo con una planilla SINTÉTICA (sin datos reales) que imita la estructura de Rosselot.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import XLSX from 'xlsx';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-test-'));
const PORT = 3990 + Math.floor(Math.random() * 9);
const B = `http://localhost:${PORT}`;
let srv;

function workbook({ contactoMMC = [] } = {}) {
  const wb = XLSX.utils.book_new();
  // Formato A (tipo Salesforce)
  const hA = ['Fecha de creación', 'RUT', 'Nombre', 'Origen del candidato', 'Sucursal', 'Propietario del candidato', 'Estado de candidato', 'Motivo no compra', 'Estado de Contacto', 'Agenda visita'];
  const rowsA = [];
  for (let i = 0; i < 40; i++) rowsA.push([new Date(Date.UTC(2026, 11, 1 + (i % 5))), `1111${i}-1`, 'X', 'Web Marca', i < 20 ? 'SUC NORTE' : 'SUC SUR', `EJ ${i % 3}`, i % 2 ? 'Habilitado' : 'Pendiente de Contacto', null, contactoMMC[i] ?? null, null]);
  rowsA.push(rowsA[0].slice()); // RUT repetido (se cuenta, se advierte)
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([hA, ...rowsA]), 'MMC');
  // Formato B (otro CRM)
  const hB = ['# Lead', 'F.Crea', 'Marca', 'Modelo', 'Cliente', 'RUT', 'Canal', 'Sucursal', 'Ejecutivo', 'Estado', 'Estado de Contacto'];
  const rowsB = [];
  for (let i = 0; i < 35; i++) rowsB.push([9000 + i, new Date(Date.UTC(2026, 11, 2)), 'FOTON', 'M1', 'Y', `2222${i}-2`, 'Campañas Meta', 'SUC CENTRO', `EJ B${i % 2}`, i % 5 === 0 ? 'En negociación' : 'Cliente Potencial', null]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([hB, ...rowsB]), 'Foton');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[null, 'Estado'], [null, 'No Contesta']]), 'Lista');
  const f = path.join(dir, `wb-${Math.random()}.xlsx`);
  XLSX.writeFile(wb, f);
  return f;
}

let cookie = '';
async function j(p, opt = {}, ck = cookie) {
  const headers = { cookie: ck, 'x-rs-csrf': '1' };
  if (opt.body && typeof opt.body === 'string') headers['content-type'] = 'application/json';
  const r = await fetch(B + p, { ...opt, headers: { ...headers, ...(opt.headers || {}) } });
  const sc = r.headers.get('set-cookie');
  const body = await r.json().catch(() => null);
  return { status: r.status, body, cookie: sc ? sc.split(';')[0] : null };
}
async function loginAs(email, pw) { const r = await j('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: pw }) }, ''); return r.cookie; }
async function importFile(file) {
  const fd = new FormData(); fd.append('file', new Blob([fs.readFileSync(file)]), 'test.xlsx');
  const a = (await j('/api/admin/uploads', { method: 'POST', body: fd })).body;
  const plan = { campanaFromSheet: true, sheets: {} };
  for (const L of a.layouts) if (L.include) for (const s of L.sheets) plan.sheets[s] = L.suggested;
  const p = (await j(`/api/admin/uploads/${a.tmpId}/preview`, { method: 'POST', body: JSON.stringify({ plan }) })).body;
  const estadoMap = { contacto: {}, crm: {} };
  for (const e of p.estados) estadoMap[e.source][e.norm] = e.suggested;
  const c = await j(`/api/admin/uploads/${a.tmpId}/commit`, { method: 'POST', body: JSON.stringify({ plan, estadoMap, filename: 'test.xlsx' }) });
  return { a, p, c: c.body };
}

before(async () => {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/server.js'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dir, ADMIN_EMAIL: 'admin@test.local', ADMIN_PASSWORD: 'Prueba12345', NODE_ENV: 'test', SEED_DEMO: 'false', ANTHROPIC_API_KEY: '' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/healthz'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  cookie = await loginAs('admin@test.local', 'Prueba12345');
  await j('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: 'Prueba12345', next: 'ClaveNueva2026' }) });
});
after(() => { srv?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('rechaza peticiones sin sesión y sin encabezado CSRF', async () => {
  assert.equal((await fetch(B + '/api/summary')).status, 401);
  assert.equal((await fetch(B + '/api/admin/demo', { method: 'POST', headers: { cookie } })).status, 403);
  assert.equal((await fetch(B + '/', { redirect: 'manual' })).status, 302);
});

test('detecta estructuras, excluye hoja auxiliar e importa todas las filas', async () => {
  const { a, p, c } = await importFile(workbook());
  assert.equal(a.layouts.length, 3);
  assert.equal(a.layouts.find((l) => l.sheets.includes('Lista')).include, false);
  assert.equal(a.layouts.find((l) => l.sheets.includes('MMC')).suggested.ejecutivo, 'Propietario del candidato');
  assert.equal(c.imported, 76); // 41 + 35: se cuentan todas las filas (criterio acordado)
  assert.ok(p.warnings.some((w) => /repiten un RUT/.test(w)));
  const nombres = JSON.stringify(a);
  assert.ok(!nombres.includes('11110-1'), 'no se exponen RUT en el análisis');
});

test('volver a subir la misma planilla actualiza y no duplica', async () => {
  const { c } = await importFile(workbook());
  assert.equal(c.inserted, 0);
  assert.equal(c.updated, 76);
  const s = (await j('/api/summary')).body;
  assert.equal(s.actual.asignados, 76);
});

test('sin estado de contacto la contactabilidad es "no medible" (no 100%)', async () => {
  const s = (await j('/api/summary')).body.actual;
  assert.equal(s.contactabilidad, null);
  assert.equal(s.contactabilidad_medible, false);
  assert.equal(s.efectivos, 20 + 7); // Habilitado (20) + En negociación (7)
});

test('el ranking solo compara entidades de la misma fuente de estados', async () => {
  const b = (await j('/api/breakdown/campana')).body;
  assert.equal(b.mezclaSistemas, true);
  for (const it of b.items.filter((i) => i.rank)) assert.equal(it.rankDe, 1);
});

test('el estado de contacto tiene prioridad sobre el CRM', async () => {
  const contacto = Array(40).fill(null); contacto[0] = 'No Contesta'; contacto[1] = 'Interesado';
  await importFile(workbook({ contactoMMC: contacto }));
  const s = (await j('/api/summary')).body.actual;
  assert.equal(s.fuente_contacto, 3); // incluye la fila repetida (copia de la primera)
  assert.equal(s.contactabilidad_medible, true);
  assert.equal(s.no_contactados, 2);
});

test('Gerencia no accede al detalle por ejecutivo ni a administración', async () => {
  await j('/api/admin/users', { method: 'POST', body: JSON.stringify({ email: 'g@test.local', name: 'Gerencia', role: 'gerencia', password: 'Temporal2026' }) });
  let ck = await loginAs('g@test.local', 'Temporal2026');
  assert.equal((await j('/api/summary', {}, ck)).status, 403); // debe cambiar la clave primero
  await j('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: 'Temporal2026', next: 'Gerencia2026x' }) }, ck);
  assert.equal((await j('/api/summary', {}, ck)).status, 200);
  assert.equal((await j('/api/breakdown/ejecutivo', {}, ck)).status, 403);
  assert.equal((await j('/api/admin/users', {}, ck)).status, 403);
  assert.equal((await j('/api/options', {}, ck)).body.ejecutivo.length, 0);
  assert.equal((await fetch(`${B}/api/reports/pdf`, { headers: { cookie: ck } })).status, 200);
});

test('reclasificar un estado actualiza los registros cargados', async () => {
  const r = await j('/api/admin/estados', { method: 'POST', body: JSON.stringify({ changes: [{ source: 'crm', norm: 'cliente potencial', category: 'NO_EFECTIVO' }] }) });
  assert.ok(r.body.updated > 0);
  await j('/api/admin/estados', { method: 'POST', body: JSON.stringify({ changes: [{ source: 'crm', norm: 'cliente potencial', category: 'PENDIENTE' }] }) });
});
