// Informes ejecutivos descargables (PDF y Excel), generados en el servidor con los mismos cálculos del dashboard.
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { summary, breakdown, series, options } from './metrics.js';
import { alerts, insights, pct, num } from './analysis.js';
import { CAT_LABEL } from './util.js';

const NAVY = '#0f2440', INK = '#1f2733', MUTED = '#667085', LINE = '#d7dce3', ACCENT = '#257de0';
const SEV = { critical: 'Crítica', serious: 'Alta', warning: 'Media', info: 'Informativa' };

function collect(f, user, canEje) {
  const opts = options();
  return {
    generado: new Date(), usuario: user.name, demo: opts.demo, opts,
    s: summary(f),
    suc: breakdown(f, 'sucursal'), cam: breakdown(f, 'campana'),
    eje: canEje ? breakdown(f, 'ejecutivo') : null,
    mensual: series(f, 'mes'), diaria: series(f, 'dia'),
    al: alerts(f, { includeEjecutivos: canEje }),
    ins: insights(f, { includeEjecutivos: canEje }),
  };
}
const periodo = (f, opts) => (f.desde || f.hasta ? `${f.desde ?? opts.rango.min} a ${f.hasta ?? opts.rango.max}` : `Todo el histórico (${opts.rango.min ?? 's/d'} a ${opts.rango.max ?? 's/d'})`);
const filtrosTxt = (f) => ['sucursal', 'ejecutivo', 'campana', 'canal', 'estado'].filter((k) => f[k].length).map((k) => `${k}: ${f[k].join(', ')}`).join(' · ') || 'Sin filtros adicionales';

const DEFS = [
  ['Asignados', 'Leads/registros cargados en el período y filtros.'],
  ['Gestionados', 'Registros cuyo estado no es "Pendiente".'],
  ['Contactados', 'Contactos efectivos + contactos no efectivos.'],
  ['Cobertura', 'Gestionados / Asignados.'],
  ['Contactabilidad', 'Contactados / Gestionados.'],
  ['Efectividad', 'Contactos efectivos / Contactados.'],
  ['Tasa efectiva', 'Contactos efectivos / Asignados.'],
  ['Fuente del estado', '"Estado de Contacto" del contact center; si está vacío, estado del CRM.'],
  ['Ranking', 'Solo entre entidades con muestra suficiente y la misma fuente de estados, por tasa efectiva.'],
  ['Contactabilidad', 'No medible cuando ningún estado distingue "gestionado sin contacto" (p. ej. solo estados CRM).'],
];

// ---------------- Excel ----------------
export async function excelReport(f, user, canEje) {
  const d = collect(f, user, canEje);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Rosselot · Dashboard de Procesos y Contactabilidad';
  wb.created = d.generado;
  const head = (ws, title) => {
    ws.addRow([title]).font = { bold: true, size: 14, color: { argb: 'FF0F2440' } };
    ws.addRow([`Período: ${periodo(f, d.opts)} · ${filtrosTxt(f)}`]).font = { color: { argb: 'FF667085' } };
    if (d.demo) ws.addRow(['ATENCIÓN: incluye DATOS DE DEMOSTRACIÓN (no reales).']).font = { bold: true, color: { argb: 'FFDC3C3D' } };
    ws.addRow([]);
  };
  const table = (ws, cols, rows) => {
    const hr = ws.addRow(cols.map((c) => c.h));
    hr.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2440' } }; });
    for (const r of rows) {
      const row = ws.addRow(cols.map((c) => c.v(r)));
      cols.forEach((c, i) => { if (c.fmt) row.getCell(i + 1).numFmt = c.fmt; });
    }
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w || 14; });
  };
  const P = '0.0%', N = '#,##0';
  const kpiCols = [
    { h: 'Asignados', v: (r) => r.asignados, fmt: N }, { h: 'Gestionados', v: (r) => r.gestionados, fmt: N },
    { h: 'Contactados', v: (r) => r.contactados, fmt: N }, { h: 'Efectivos', v: (r) => r.efectivos, fmt: N },
    { h: 'Pendientes', v: (r) => r.pendientes, fmt: N }, { h: 'Cobertura', v: (r) => r.cobertura, fmt: P },
    { h: 'Contactabilidad', v: (r) => r.contactabilidad, fmt: P }, { h: 'Efectividad', v: (r) => r.efectividad, fmt: P },
    { h: 'Tasa efectiva', v: (r) => r.tasa_efectiva, fmt: P },
  ];

  let ws = wb.addWorksheet('Resumen');
  head(ws, 'Resumen ejecutivo');
  const a = d.s.actual, p = d.s.anterior;
  table(ws, [{ h: 'Indicador', v: (r) => r[0], w: 22 }, { h: 'Actual', v: (r) => r[1], w: 14 }, { h: 'Período anterior', v: (r) => r[2], w: 16 }, { h: 'Definición', v: (r) => r[3], w: 60 }], [
    ['Asignados', a.asignados, p?.asignados ?? 's/d', DEFS[0][1]], ['Gestionados', a.gestionados, p?.gestionados ?? 's/d', DEFS[1][1]],
    ['Contactados', a.contactados, p?.contactados ?? 's/d', DEFS[2][1]], ['Contactos efectivos', a.efectivos, p?.efectivos ?? 's/d', ''],
    ['Pendientes', a.pendientes, p?.pendientes ?? 's/d', ''], ['Cobertura', a.cobertura, p?.cobertura ?? 's/d', DEFS[3][1]],
    ['Contactabilidad', a.contactabilidad, p?.contactabilidad ?? 's/d', DEFS[4][1]], ['Efectividad', a.efectividad, p?.efectividad ?? 's/d', DEFS[5][1]],
    ['Tasa efectiva', a.tasa_efectiva, p?.tasa_efectiva ?? 's/d', DEFS[6][1]],
  ]);
  ws.eachRow((row) => { if (['Cobertura', 'Contactabilidad', 'Efectividad', 'Tasa efectiva'].includes(row.getCell(1).value)) for (const c of [2, 3]) row.getCell(c).numFmt = P; });
  ws.addRow([]);
  ws.addRow(['Hallazgos']).font = { bold: true };
  for (const h of d.ins.hallazgos) ws.addRow(['•', h]);
  if (d.ins.calidad.length) { ws.addRow([]); ws.addRow(['Notas de calidad de datos']).font = { bold: true }; for (const n of d.ins.calidad) ws.addRow(['•', n]); }

  const dimSheet = (name, b) => {
    const w = wb.addWorksheet(name);
    head(w, `Desempeño por ${name.toLowerCase()}`);
    table(w, [{ h: name, v: (r) => r.key, w: 42 }, ...kpiCols,
      { h: 'Meta contactab.', v: (r) => r.metas?.contactabilidad?.objetivo ?? null, fmt: P },
      { h: 'Cumplimiento', v: (r) => r.metas?.contactabilidad?.cumplimiento ?? null, fmt: P },
      { h: `Comparable (≥${b.minMuestra} gest.)`, v: (r) => (r.comparable ? 'Sí' : 'No'), w: 20 }, { h: 'Fuente de estados', v: (r) => r.sistema ?? '', w: 28 },
      { h: 'Ranking (en su fuente)', v: (r) => (r.rank ? `${r.rank} de ${r.rankDe}` : ''), w: 20 }], b.items);
  };
  dimSheet('Sucursal', d.suc);
  dimSheet('Campaña', d.cam);
  if (d.eje) dimSheet('Ejecutivo', d.eje);

  ws = wb.addWorksheet('Evolución');
  head(ws, 'Evolución diaria');
  table(ws, [{ h: 'Fecha', v: (r) => r.periodo, w: 14 }, ...kpiCols], d.diaria);
  ws.addRow([]);
  ws.addRow(['Evolución mensual']).font = { bold: true };
  table(ws, [{ h: 'Mes', v: (r) => r.periodo, w: 14 }, ...kpiCols], d.mensual);

  ws = wb.addWorksheet('Alertas');
  head(ws, 'Alertas');
  table(ws, [{ h: 'Severidad', v: (r) => SEV[r.severidad], w: 12 }, { h: 'Ámbito', v: (r) => r.dimLabel, w: 12 }, { h: 'Entidad', v: (r) => r.entidad, w: 40 },
    { h: 'Indicador', v: (r) => r.indicador, w: 24 }, { h: 'Detalle', v: (r) => r.mensaje, w: 90 }], d.al.alertas);

  ws = wb.addWorksheet('Hallazgos IA');
  head(ws, 'Análisis basado en datos');
  for (const q of d.ins.preguntas) {
    ws.addRow([q.pregunta]).font = { bold: true, color: { argb: 'FF0F2440' } };
    ws.addRow([q.respuesta]);
    for (const e of q.evidencia) ws.addRow(['', e.label, e.value]);
    if (q.nota) ws.addRow(['', 'Nota', q.nota]).font = { italic: true, color: { argb: 'FF667085' } };
    ws.addRow([]);
  }
  ws.getColumn(1).width = 100; ws.getColumn(2).width = 40; ws.getColumn(3).width = 60;

  ws = wb.addWorksheet('Metodología');
  head(ws, 'Definiciones');
  for (const [k, v] of DEFS) ws.addRow([k, v]);
  ws.addRow(['Categorías', Object.values(CAT_LABEL).join(' · ')]);
  ws.addRow(['Umbrales', Object.entries(d.al.umbrales).map(([k, v]) => `${k}=${v}`).join(' · ')]);
  ws.getColumn(1).width = 22; ws.getColumn(2).width = 100;
  return wb.xlsx.writeBuffer();
}

// ---------------- PDF ----------------
export function pdfReport(f, user, canEje, stream) {
  const d = collect(f, user, canEje);
  const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true, info: { Title: 'Informe ejecutivo · Procesos y Contactabilidad', Author: 'Rosselot' } });
  doc.pipe(stream);
  // Las fuentes estándar del PDF (WinAnsi) no incluyen algunos símbolos matemáticos: se reemplazan.
  const san = (t) => t.replace(/≈/g, 'aprox. ').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/[−–]/g, '-').replace(/→/g, '->').replace(/×/g, 'x');
  const origText = doc.text.bind(doc);
  doc.text = (t, ...a) => origText(typeof t === 'string' ? san(t) : t, ...a);
  const W = doc.page.width - 84;
  /** Recorta el texto para que quepa en el ancho dado (con la fuente actual). */
  const fit = (t, w) => { t = String(t); if (doc.widthOfString(t) <= w) return t; while (t.length > 1 && doc.widthOfString(t + '…') > w) t = t.slice(0, -1); return t + '…'; };
  const ensure = (h) => { if (doc.y + h > doc.page.height - 60) doc.addPage(); };
  const h2 = (t) => { ensure(60); doc.moveDown(0.8).font('Helvetica-Bold').fontSize(13).fillColor(NAVY).text(t); doc.moveTo(42, doc.y + 3).lineTo(42 + W, doc.y + 3).lineWidth(0.6).strokeColor(LINE).stroke(); doc.moveDown(0.6); };
  const body = (t, o = {}) => doc.font('Helvetica').fontSize(9.5).fillColor(o.color || INK).text(t, { width: W, ...o });

  // Encabezado
  doc.rect(0, 0, doc.page.width, 92).fill(NAVY);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(18).text('ROSSELOT', 42, 26, { characterSpacing: 2 });
  doc.font('Helvetica').fontSize(11).text('Informe ejecutivo · Procesos y Contactabilidad', 42, 50);
  doc.fontSize(8.5).fillColor('#c7d2e0').text(`Período: ${periodo(f, d.opts)}  ·  ${filtrosTxt(f)}  ·  Generado ${d.generado.toLocaleString('es-CL')} por ${d.usuario}`, 42, 68, { width: W });
  doc.y = 110;
  if (d.demo) { doc.rect(42, doc.y, W, 22).fill('#fde8e8'); doc.fillColor('#b42318').font('Helvetica-Bold').fontSize(9).text('DATOS DE DEMOSTRACIÓN — no corresponden a la operación real', 50, doc.y + 7); doc.y += 30; }

  // KPI cards
  const a = d.s.actual, p = d.s.anterior;
  const cards = [
    ['Leads', num(a.asignados), p ? `ant. ${num(p.asignados)}` : 'sin período anterior'],
    ['Gestionados', num(a.gestionados), `cobertura ${pct(a.cobertura)}`],
    ['Contactabilidad', a.contactabilidad_medible ? pct(a.contactabilidad) : 'No medible', a.contactabilidad_medible ? `${num(a.contactados)} contactados` : 'sin estado de contacto'],
    ['Efectividad', pct(a.efectividad), `${num(a.efectivos)} efectivos`],
    ['Pendientes', num(a.pendientes), `${pct(a.pct_pendientes)} del total`],
    ['Cumpl. meta', a.metas.contactabilidad ? pct(a.metas.contactabilidad.cumplimiento, 0) : 'Sin meta', a.metas.contactabilidad ? `meta ${pct(a.metas.contactabilidad.objetivo, 0)}` : 'definir en Metas'],
  ];
  const cw = (W - 5 * 8) / 6, y0 = doc.y;
  cards.forEach(([l, v, s], i) => {
    const x = 42 + i * (cw + 8);
    doc.roundedRect(x, y0, cw, 64, 4).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.fillColor(MUTED).font('Helvetica').fontSize(6.8).text(l.toUpperCase(), x + 8, y0 + 8, { width: cw - 12, lineBreak: false, ellipsis: true, height: 9 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(v.length > 7 ? 11 : 15).text(v, x + 8, y0 + (v.length > 7 ? 26 : 23), { width: cw - 12, lineBreak: false });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(s, x + 8, y0 + 46, { width: cw - 12, height: 16, ellipsis: true });
  });
  doc.y = y0 + 76; doc.x = 42;

  h2('Hallazgos principales');
  for (const h of d.ins.hallazgos) body(`•  ${h}`, { paragraphGap: 3 });
  if (d.ins.calidad.length) { doc.moveDown(0.4); for (const n of d.ins.calidad) body(`Nota: ${n}`, { color: MUTED, paragraphGap: 2 }); }

  // Barras horizontales por sucursal (tasa efectiva)
  h2('Comparación entre sucursales');
  const bars = d.suc.items.slice(0, 14);
  const maxV = Math.max(0.01, ...bars.map((b) => b.tasa_efectiva ?? 0));
  const labelW = 190, barW = W - labelW - 120;
  body(`Tasa efectiva (efectivos / asignados), 14 sucursales con más leads. Color = fuente de estados (solo es válido comparar barras del mismo color). Gris = menos de ${d.suc.minMuestra} gestiones.`, { color: MUTED });
  const SYS_COLORS = ['#257de0', '#f47230', '#00b894'];
  const sysColor = (sys) => { const i = d.suc.sistemas.indexOf(sys); return i >= 0 ? SYS_COLORS[i % 3] : '#b8c0cc'; };
  doc.moveDown(0.3);
  { let lx = 42; const ly = doc.y; for (const sys of d.suc.sistemas) { doc.rect(lx, ly + 1, 8, 8).fill(sysColor(sys)); doc.fillColor(INK).fontSize(8).text(sys, lx + 12, ly, { lineBreak: false }); lx += 24 + doc.widthOfString(sys); } doc.y = ly + 14; doc.x = 42; }
  doc.moveDown(0.3);
  for (const b of bars) {
    ensure(16);
    const y = doc.y;
    doc.fillColor(INK).font('Helvetica').fontSize(8); doc.text(fit(b.key, labelW - 8), 42, y + 2, { width: labelW - 8, lineBreak: false });
    const w = Math.max(1.5, ((b.tasa_efectiva ?? 0) / maxV) * barW);
    doc.roundedRect(42 + labelW, y + 2, w, 9, 2).fill(b.comparable ? sysColor(b.sistema) : '#b8c0cc');
    doc.fillColor(INK).fontSize(8).text(`${pct(b.tasa_efectiva)}  ·  ${num(b.asignados)} leads`, 42 + labelW + w + 6, y + 2, { lineBreak: false });
    doc.y = y + 15;
  }
  doc.x = 42;

  // Tabla sucursales
  const tableP = (cols, rows) => {
    const tw = cols.reduce((s, c) => s + c.w, 0), scale = W / tw;
    const drawHead = () => { const y = doc.y; doc.rect(42, y, W, 16).fill(NAVY); let x = 42; for (const c of cols) { doc.fillColor('#fff').font('Helvetica-Bold').fontSize(7.5).text(c.h, x + 3, y + 4, { width: c.w * scale - 6, align: c.a || 'left', lineBreak: false }); x += c.w * scale; } doc.y = y + 18; };
    ensure(60);
    drawHead();
    rows.forEach((r, i) => {
      if (doc.y + 14 > doc.page.height - 60) { doc.addPage(); drawHead(); }
      const y = doc.y; if (i % 2) doc.rect(42, y - 1, W, 14).fill('#f4f6f9');
      let x = 42; for (const c of cols) { doc.fillColor(INK).font('Helvetica').fontSize(7.5); doc.text(fit(c.v(r), c.w * scale - 6), x + 3, y + 2, { width: c.w * scale - 6, align: c.a || 'left', lineBreak: false }); x += c.w * scale; }
      doc.y = y + 14;
    });
    doc.x = 42;
  };
  const kcols = [
    { h: 'Asign.', w: 44, a: 'right', v: (r) => num(r.asignados) }, { h: 'Gestion.', w: 46, a: 'right', v: (r) => num(r.gestionados) },
    { h: 'Pend.', w: 40, a: 'right', v: (r) => num(r.pendientes) }, { h: 'Cobert.', w: 44, a: 'right', v: (r) => pct(r.cobertura) },
    ...(d.s.actual.contactabilidad_medible ? [{ h: 'Contactab.', w: 52, a: 'right', v: (r) => pct(r.contactabilidad) }] : []), { h: 'Efectiv.', w: 46, a: 'right', v: (r) => pct(r.efectividad) },
    { h: 'T. efect.', w: 46, a: 'right', v: (r) => pct(r.tasa_efectiva) }, { h: 'Rank', w: 34, a: 'right', v: (r) => (r.rank ? `${r.rank}/${r.rankDe}` : '—') },
  ];
  doc.moveDown(0.6);
  tableP([{ h: 'Sucursal', w: 190, v: (r) => r.key }, ...kcols], d.suc.items);
  h2('Resultados por campaña');
  tableP([{ h: 'Campaña', w: 190, v: (r) => r.key }, ...kcols], d.cam.items);

  h2('Evolución de resultados');
  if (d.diaria.length) tableP([{ h: 'Fecha', w: 80, v: (r) => r.periodo }, ...kcols.slice(0, 7)], d.diaria);
  else body('Sin fechas disponibles.');

  h2('Principales alertas');
  const al = d.al.alertas.filter((x) => x.severidad !== 'info').slice(0, 25);
  if (!al.length) body('Sin alertas con los umbrales configurados.');
  const sevColor = { critical: '#dc3c3d', serious: '#f18a59', warning: '#fbb315', info: '#8a94a6' };
  for (const x of al) {
    ensure(26);
    const y = doc.y;
    doc.circle(47, y + 5, 3).fill(sevColor[x.severidad]);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(`[${SEV[x.severidad]}] ${x.dimLabel}: ${x.entidad}`, 56, y, { width: W - 14 });
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(x.mensaje, 56, doc.y, { width: W - 14 });
    doc.moveDown(0.3); doc.x = 42;
  }

  h2('Análisis y recomendaciones');
  for (const q of d.ins.preguntas) {
    ensure(50);
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY).text(q.pregunta, { width: W });
    body(q.respuesta, { paragraphGap: 2 });
    for (const e of q.evidencia.slice(0, 7)) body(`   – ${e.label ? e.label + ': ' : ''}${e.value}`, { color: MUTED });
    if (q.nota) body(q.nota, { color: MUTED, oblique: true });
    doc.moveDown(0.5);
  }

  h2('Metodología');
  for (const [k, v] of DEFS) body(`${k}: ${v}`, { color: MUTED });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED)
      .text(`Rosselot · Uso interno · Confidencial${d.demo ? ' · DATOS DE DEMOSTRACIÓN' : ''}   —   Página ${i + 1} de ${range.count}`, 42, doc.page.height - 34, { width: W, align: 'center', lineBreak: false });
  }
  doc.end();
}
