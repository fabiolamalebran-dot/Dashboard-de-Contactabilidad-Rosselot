import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { config, ROOT } from './config.js';
import { db, audit, thresholds, setSetting, DEFAULT_THRESHOLDS } from './db.js';
import {
  ensureAdmin, login, logout, cookieOpts, COOKIE, sessionMiddleware, requireAuth, requirePerm,
  can, permsOf, ROLES, changePassword, validatePassword, hashPassword,
} from './auth.js';
import * as M from './metrics.js';
import { alerts, insights } from './analysis.js';
import { narrative, anonymize } from './ai.js';
import { excelReport, pdfReport } from './reports.js';
import * as ING from './ingest.js';
import { seedDemo } from './demo.js';
import * as GD from './gdrive.js';
import { HttpError } from './util.js';

ensureAdmin();
if (config.seedDemo && db.prepare('SELECT COUNT(*) n FROM records').get().n === 0) console.log(`[demo] ${seedDemo()} registros de demostración creados.`);

const app = express();
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: { directives: { 'script-src': ["'self'"], 'img-src': ["'self'", 'data:'], 'connect-src': ["'self'"] } },
  crossOriginEmbedderPolicy: false,
}));
app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });
app.use(express.json({ limit: '2mb' }));
app.use(sessionMiddleware);

// Defensa CSRF: toda petición que modifica datos debe traer un encabezado propio (no enviable desde otro sitio sin CORS).
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && req.get('x-rs-csrf') !== '1') return next(new HttpError(403, 'Solicitud no válida.'));
  next();
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const canEje = (req) => can(req.user, 'view:ejecutivos');
/** Filtros desde la query. Gerencia no ve el detalle individual de ejecutivos. */
const filters = (req) => { const f = M.parseFilters(req.query); if (!canEje(req)) f.ejecutivo = []; return f; };

// ---------- Autenticación ----------
app.post('/api/auth/login', wrap((req, res) => {
  const token = login(req.body?.email, req.body?.password, req.ip);
  res.cookie(COOKIE, token, cookieOpts());
  res.json({ ok: true });
}));
app.post('/api/auth/logout', (req, res) => {
  logout(req.sessionToken);
  if (req.user) audit(req.user.id, 'logout');
  res.clearCookie(COOKIE, { ...cookieOpts(), maxAge: undefined });
  res.json({ ok: true });
});
app.use('/api', requireAuth);
app.get('/api/auth/me', (req, res) => res.json({ ...req.user, roleLabel: ROLES[req.user.role], perms: permsOf(req.user), aiEnabled: config.aiEnabled }));
app.post('/api/auth/password', wrap((req, res) => { changePassword(req.user.id, req.body?.current, req.body?.next); res.json({ ok: true }); }));

// ---------- Dashboard ----------
app.use(['/api/options', '/api/summary', '/api/contactability', '/api/breakdown', '/api/alerts', '/api/insights', '/api/pivot'], requirePerm('view:dashboard'));
app.get('/api/options', (req, res) => {
  const o = M.options();
  if (!canEje(req)) o.ejecutivo = [];
  res.json(o);
});
app.get('/api/summary', wrap((req, res) => res.json(M.summary(filters(req)))));
app.get('/api/contactability', wrap((req, res) => {
  const f = filters(req);
  const gran = ['dia', 'semana', 'mes'].includes(req.query.gran) ? req.query.gran : 'dia';
  res.json({ totales: M.totals(f), distribucion: M.distribution(f), serie: M.series(f, gran), gran,
    motivos: M.motivos(f), estados: M.estadosDetalle(f), intentos: M.intentosDist(f), canal: M.breakdown(f, 'canal') });
}));
app.get('/api/breakdown/:dim', wrap((req, res) => {
  if (req.params.dim === 'ejecutivo' && !canEje(req)) throw new HttpError(403, 'No tienes acceso al detalle por ejecutivo.');
  const f = filters(req);
  const b = M.breakdown(f, req.params.dim);
  b.serie = req.query.serie === '1' ? M.pivot(f, req.params.dim === 'canal' ? 'canal' : req.params.dim, 'fecha') : undefined;
  res.json(b);
}));
app.get('/api/pivot', wrap((req, res) => {
  if ([req.query.rows, req.query.cols].includes('ejecutivo') && !canEje(req)) throw new HttpError(403, 'No tienes acceso al detalle por ejecutivo.');
  res.json(M.pivot(filters(req), String(req.query.rows || 'sucursal'), String(req.query.cols || 'estado_cat')));
}));
app.get('/api/alerts', wrap((req, res) => res.json(alerts(filters(req), { includeEjecutivos: canEje(req) }))));
app.get('/api/insights', wrap((req, res) => res.json(insights(filters(req), { includeEjecutivos: canEje(req) }))));
app.post('/api/insights/ai', requirePerm('use:ai'), wrap(async (req, res) => {
  const f = M.parseFilters(req.body?.filtros || {});
  if (!canEje(req)) f.ejecutivo = [];
  const ins = insights(f, { includeEjecutivos: canEje(req) });
  const s = M.summary(f);
  const payload = {
    filtros: f, actual: s.actual, anterior: s.anterior, periodoAnterior: s.periodoAnterior,
    preguntas: ins.preguntas, calidad: ins.calidad,
    alertas: alerts(f, { includeEjecutivos: canEje(req) }).alertas.slice(0, 25).map(({ id, ...a }) => a),
  };
  const names = canEje(req) ? M.options().ejecutivo.map((e) => e.v) : [];
  const out = await narrative(anonymize(payload, names));
  audit(req.user.id, 'ai_narrative', { filtros: f });
  res.json(out);
}));

// ---------- Informes ----------
app.get('/api/reports/xlsx', requirePerm('view:reports'), wrap(async (req, res) => {
  const buf = await excelReport(filters(req), req.user, canEje(req));
  audit(req.user.id, 'report_xlsx');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Informe_Contactabilidad_${new Date().toISOString().slice(0, 10)}.xlsx"`);
  res.send(Buffer.from(buf));
}));
app.get('/api/reports/pdf', requirePerm('view:reports'), wrap((req, res) => {
  const f = filters(req);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Informe_Contactabilidad_${new Date().toISOString().slice(0, 10)}.pdf"`);
  audit(req.user.id, 'report_pdf');
  pdfReport(f, req.user, canEje(req), res);
}));

// ---------- Administración: datos ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(config.dataDir, 'tmp'),
    filename: (req, file, cb) => cb(null, ING.newTmpId()),
  }),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(/\.(xlsx|xls)$/i.test(file.originalname) ? null : new HttpError(400, 'Solo se aceptan archivos .xlsx o .xls.'), true),
});
const D = requirePerm('manage:data');
app.post('/api/admin/uploads', D, upload.single('file'), wrap((req, res) => {
  if (!req.file) throw new HttpError(400, 'No se recibió archivo.');
  ING.sweepTmp();
  try { res.json(ING.analyze(req.file.filename, req.file.originalname)); } catch (e) { ING.discardTmp(req.file.filename); throw e; }
}));
app.post('/api/admin/uploads/:tmp/preview', D, wrap((req, res) => res.json(ING.preview(req.params.tmp, req.body?.plan))));
app.post('/api/admin/uploads/:tmp/commit', D, wrap((req, res) => res.json(ING.commit({
  tmpId: req.params.tmp, filename: String(req.body?.filename || 'planilla.xlsx').slice(0, 200), plan: req.body?.plan,
  estadoMap: req.body?.estadoMap, purgeDemo: req.body?.purgeDemo !== false, userId: req.user.id,
}))));
app.delete('/api/admin/uploads/tmp/:tmp', D, (req, res) => { if (/^[a-f0-9]{32}$/.test(req.params.tmp)) ING.discardTmp(req.params.tmp); res.json({ ok: true }); });
app.get('/api/admin/uploads', D, (req, res) => res.json(db.prepare(`SELECT u.id,u.filename,u.sheet,u.uploaded_at,u.rows_total,u.rows_imported,u.rows_inserted,u.rows_updated,
  u.rows_duplicated,u.warnings_json,u.is_demo,us.name usuario,(SELECT COUNT(*) FROM records r WHERE r.upload_id=u.id) vigentes
  FROM uploads u LEFT JOIN users us ON us.id=u.uploaded_by ORDER BY u.id DESC LIMIT 100`).all()));
app.delete('/api/admin/uploads/:id', D, (req, res) => {
  const n = db.prepare('DELETE FROM uploads WHERE id = ?').run(Number(req.params.id)).changes;
  audit(req.user.id, 'upload_deleted', { id: req.params.id });
  res.json({ ok: n > 0 });
});
// Sincronización con Google Drive
app.get('/api/admin/gdrive', D, (req, res) => {
  const sa = GD.serviceAccount();
  res.json({ config: GD.getConfig(), state: GD.getState(), running: GD.isRunning(), intervals: GD.INTERVALS, serviceAccountEmail: sa ? sa.client_email : null });
});
app.put('/api/admin/gdrive', D, wrap((req, res) => res.json(GD.saveConfig(req.body || {}, req.user.id))));
app.post('/api/admin/gdrive/sync', D, wrap(async (req, res) => res.json(await GD.syncNow({ force: req.body?.force === true, userId: req.user.id, trigger: 'manual' }))));
app.post('/api/admin/demo', D, (req, res) => { const n = seedDemo(); audit(req.user.id, 'demo_seed', { n }); res.json({ n }); });
app.delete('/api/admin/demo', D, (req, res) => { ING.purgeDemoData(); audit(req.user.id, 'demo_purge'); res.json({ ok: true }); });

// ---------- Administración: metas, umbrales, clasificación, sucursales ----------
const T = requirePerm('manage:targets');
app.get('/api/admin/metas', T, (req, res) => res.json(db.prepare('SELECT * FROM metas ORDER BY dimension, valor, indicador').all()));
app.post('/api/admin/metas', T, wrap((req, res) => {
  const { dimension, valor = '', indicador, objetivo } = req.body || {};
  const v = Number(objetivo);
  if (!['global', 'sucursal', 'campana', 'ejecutivo'].includes(dimension) || !['contactabilidad', 'cobertura', 'efectividad'].includes(indicador)) throw new HttpError(400, 'Meta inválida.');
  if (!(v > 0 && v <= 1)) throw new HttpError(400, 'El objetivo debe estar entre 0 y 100%.');
  db.prepare(`INSERT INTO metas(dimension,valor,indicador,objetivo) VALUES (?,?,?,?)
    ON CONFLICT(dimension,valor,indicador) DO UPDATE SET objetivo=excluded.objetivo, is_demo=0`).run(dimension, dimension === 'global' ? '' : String(valor), indicador, v);
  audit(req.user.id, 'meta_set', req.body);
  res.json({ ok: true });
}));
app.delete('/api/admin/metas/:id', T, (req, res) => { db.prepare('DELETE FROM metas WHERE id = ?').run(Number(req.params.id)); audit(req.user.id, 'meta_deleted', { id: req.params.id }); res.json({ ok: true }); });
app.get('/api/admin/thresholds', T, (req, res) => res.json({ valores: thresholds(), defecto: DEFAULT_THRESHOLDS }));
app.put('/api/admin/thresholds', T, wrap((req, res) => {
  const out = {};
  for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
    if (req.body?.[k] === undefined) continue;
    const v = Number(req.body[k]);
    if (!Number.isFinite(v) || v < 0 || (k !== 'min_muestra' && k !== 'variacion_pp' && v > 1)) throw new HttpError(400, `Valor inválido para ${k}.`);
    out[k] = v;
  }
  setSetting('thresholds', out);
  audit(req.user.id, 'thresholds', out);
  res.json(thresholds());
}));
app.get('/api/admin/estados', T, (req, res) => res.json(ING.estadoCatalog()));
app.post('/api/admin/estados', T, wrap((req, res) => res.json(ING.reclassify(req.body?.changes || [], req.user.id))));
app.get('/api/admin/sucursales', T, (req, res) => res.json(ING.sucursalCatalog()));
app.post('/api/admin/sucursales', T, wrap((req, res) => {
  const raw = String(req.body?.raw || '');
  if (!raw) throw new HttpError(400, 'Falta la sucursal original.');
  ING.setSucursalAlias(raw, req.body?.canonical ? String(req.body.canonical).slice(0, 120) : null, req.user.id);
  res.json({ ok: true });
}));

// ---------- Administración: usuarios ----------
const U = requirePerm('manage:users');
app.get('/api/admin/users', U, (req, res) => res.json(db.prepare('SELECT id,email,name,role,active,must_change_password,created_at,last_login FROM users ORDER BY name').all()));
app.post('/api/admin/users', U, wrap((req, res) => {
  const { email, name, role, password } = req.body || {};
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) throw new HttpError(400, 'Correo inválido.');
  if (!ROLES[role]) throw new HttpError(400, 'Rol inválido.');
  if (!String(name || '').trim()) throw new HttpError(400, 'Falta el nombre.');
  validatePassword(password);
  try {
    db.prepare('INSERT INTO users(email,name,role,password_hash,must_change_password) VALUES (?,?,?,?,1)').run(email.toLowerCase().trim(), name.trim(), role, hashPassword(password));
  } catch { throw new HttpError(409, 'Ya existe un usuario con ese correo.'); }
  audit(req.user.id, 'user_created', { email, role });
  res.json({ ok: true });
}));
app.patch('/api/admin/users/:id', U, wrap((req, res) => {
  const id = Number(req.params.id);
  const { role, active, name } = req.body || {};
  if (id === req.user.id && (active === false || (role && role !== 'admin'))) throw new HttpError(400, 'No puedes desactivar ni quitar el rol de administrador a tu propio usuario.');
  if (role !== undefined) { if (!ROLES[role]) throw new HttpError(400, 'Rol inválido.'); db.prepare('UPDATE users SET role=? WHERE id=?').run(role, id); }
  if (active !== undefined) { db.prepare('UPDATE users SET active=? WHERE id=?').run(active ? 1 : 0, id); if (!active) db.prepare('DELETE FROM sessions WHERE user_id=?').run(id); }
  if (name) db.prepare('UPDATE users SET name=? WHERE id=?').run(String(name).trim(), id);
  audit(req.user.id, 'user_updated', { id, role, active });
  res.json({ ok: true });
}));
app.post('/api/admin/users/:id/password', U, wrap((req, res) => {
  validatePassword(req.body?.password);
  const id = Number(req.params.id);
  db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(hashPassword(req.body.password), id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
  audit(req.user.id, 'user_password_reset', { id });
  res.json({ ok: true });
}));
app.get('/api/admin/audit', U, (req, res) => res.json(db.prepare(`SELECT a.at,a.action,a.detail,u.email FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200`).all()));

app.use('/api', (req, res) => res.status(404).json({ error: 'Recurso no encontrado.' }));

// ---------- Archivos estáticos ----------
const pub = path.join(ROOT, 'public');
const chartJs = path.join(ROOT, 'node_modules/chart.js/dist/chart.umd.min.js');
app.get('/login', (req, res) => (req.user ? res.redirect('/') : res.sendFile(path.join(pub, 'login.html'))));
app.use('/css', express.static(path.join(pub, 'css')));
app.get('/js/login.js', (req, res) => res.sendFile(path.join(pub, 'js/login.js')));
app.get('/healthz', (req, res) => res.json({ ok: true }));
// Todo lo demás requiere sesión.
app.use((req, res, next) => (req.user ? next() : res.redirect('/login')));
app.get('/vendor/chart.js', (req, res) => res.sendFile(chartJs));
app.use(express.static(pub, { index: 'index.html' }));
app.get('/{*splat}', (req, res) => res.sendFile(path.join(pub, 'index.html')));

// ---------- Errores ----------
app.use((err, req, res, next) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? `El archivo supera el máximo de ${config.maxUploadMb} MB.` : status < 500 ? err.message : 'Error interno del servidor.';
  if (status >= 500) console.error(err);
  res.status(status).json({ error: msg });
});

app.listen(config.port, () => console.log(`Rosselot Dashboard escuchando en http://localhost:${config.port}`));
GD.startScheduler();
