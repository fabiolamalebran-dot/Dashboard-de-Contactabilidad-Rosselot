// Datos de DEMOSTRACIÓN (ficticios). Se marcan con is_demo=1 y la interfaz los identifica en todo momento.
import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { addDays, isoDate } from './util.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function seedDemo() {
  const r = rng(20261214);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const sucursales = ['Sucursal Demo A', 'Sucursal Demo B', 'Sucursal Demo C', 'Sucursal Demo D', 'Sucursal Demo E'];
  const perfil = { 'Sucursal Demo A': 0.8, 'Sucursal Demo B': 0.65, 'Sucursal Demo C': 0.5, 'Sucursal Demo D': 0.72, 'Sucursal Demo E': 0.58 };
  const campanas = ['Marca Demo 1', 'Marca Demo 2', 'Marca Demo 3', 'Marca Demo 4'];
  const canales = ['Canal Demo Web', 'Canal Demo Redes', 'Canal Demo Derivación'];
  const ejecutivos = Array.from({ length: 14 }, (_, i) => `Ejecutivo Demo ${String(i + 1).padStart(2, '0')}`);
  const contacto = { EFECTIVO: ['Interesado'], NO_EFECTIVO: ['Sin interes', 'Llamar mas tarde', 'Compro < a 3 meses'], NO_CONTACTADO: ['No Contesta', 'Numero Erroneo', 'Cuelga la llamada'] };
  const end = isoDate(new Date());
  return tx(() => {
    const up = db.prepare("INSERT INTO uploads(filename,sheet,rows_total,is_demo) VALUES ('datos_demostracion.xlsx','DEMO',0,1)").run();
    const id = Number(up.lastInsertRowid);
    const ins = db.prepare(`INSERT INTO records(upload_id,dedup_key,hoja,fecha,sucursal,sucursal_raw,ejecutivo,campana,canal,estado_raw,estado_fuente,estado_cat,motivo,intentos,convertido,is_demo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`);
    let n = 0;
    for (let d = 120; d >= 0; d--) {
      const fecha = addDays(end, -d);
      const vol = 20 + Math.floor(r() * 25);
      for (let i = 0; i < vol; i++) {
        const suc = pick(sucursales), cam = pick(campanas);
        const p = perfil[suc] - (d < 30 && suc === 'Sucursal Demo C' ? 0.12 : 0);
        const x = r();
        const cat = d < 5 && x < 0.5 ? 'PENDIENTE' : x < 0.12 ? 'PENDIENTE' : x < 0.12 + (1 - p) * 0.5 ? 'NO_CONTACTADO' : r() < 0.45 ? 'EFECTIVO' : 'NO_EFECTIVO';
        const raw = cat === 'PENDIENTE' ? null : pick(contacto[cat]);
        ins.run(id, crypto.randomBytes(16).toString('hex'), cam, fecha, suc, suc, pick(ejecutivos), cam, pick(canales), raw,
          raw ? 'contacto' : 'sin_dato', cat, null, cat === 'PENDIENTE' ? null : 1 + Math.floor(r() * 4), cat === 'EFECTIVO' ? (r() < 0.4 ? 1 : 0) : (cat === 'PENDIENTE' ? null : 0));
        n++;
      }
    }
    db.prepare('UPDATE uploads SET rows_total=?, rows_imported=? WHERE id=?').run(n, n, id);
    db.prepare(`INSERT OR IGNORE INTO metas(dimension,valor,indicador,objetivo,is_demo) VALUES ('global','','contactabilidad',0.6,1)`).run();
    return n;
  });
}
