// Envoltorios de Chart.js con la paleta validada y especificaciones de marcas (barras finas, líneas de 2px, tooltips).
import { CAT, fmtN, fmtP, fmtDate } from './ui.js';

const Chart = window.Chart;
const INK = '#191f29', MUTED = '#667085', GRID = '#e7e7e7', AXIS = '#c2c2c2';
Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
Chart.defaults.font.size = 12;
Chart.defaults.color = MUTED;
Chart.defaults.plugins.legend.display = false; // leyendas propias en HTML
Chart.defaults.plugins.tooltip.backgroundColor = '#0f2440';
Chart.defaults.plugins.tooltip.padding = 10;
Chart.defaults.plugins.tooltip.boxPadding = 4;
Chart.defaults.maintainAspectRatio = false;
Chart.defaults.animation.duration = 250;

const registry = new Map();
export function destroyAll() { for (const c of registry.values()) c.destroy(); registry.clear(); }
export function make(canvas, cfg) {
  if (registry.has(canvas)) registry.get(canvas).destroy();
  const c = new Chart(canvas, cfg);
  registry.set(canvas, c);
  return c;
}
const scaleX = (o = {}) => ({ grid: { display: false }, border: { color: AXIS }, ticks: { color: MUTED, maxRotation: 0, autoSkipPadding: 12 }, ...o });
const scaleY = (o = {}) => ({ grid: { color: GRID }, border: { display: false }, ticks: { color: MUTED }, beginAtZero: true, ...o });
const pctTicks = { callback: (v) => `${Math.round(v * 100)}%` };
const shortDate = (p) => (/^\d{4}-\d{2}-\d{2}$/.test(p) ? fmtDate(p).slice(0, 5) : p);

/** Barras apiladas por categoría de estado a lo largo del tiempo. */
export function stackedCategories(canvas, serie, { cats = ['EFECTIVO', 'NO_EFECTIVO', 'NO_CONTACTADO', 'PENDIENTE'] } = {}) {
  const key = { EFECTIVO: 'efectivos', NO_EFECTIVO: 'no_efectivos', NO_CONTACTADO: 'no_contactados', PENDIENTE: 'pendientes' };
  return make(canvas, {
    type: 'bar',
    data: { labels: serie.map((s) => s.periodo), datasets: cats.map((c) => ({
      label: CAT[c].label, data: serie.map((s) => s[key[c]]), backgroundColor: CAT[c].hex,
      borderColor: '#fff', borderWidth: { top: 2 }, borderRadius: 2, maxBarThickness: 34,
    })) },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: { x: scaleX({ stacked: true, ticks: { callback(v) { return shortDate(this.getLabelForValue(v)); }, color: MUTED, maxRotation: 0, autoSkipPadding: 12 } }), y: scaleY({ stacked: true, ticks: { callback: (v) => fmtN(v) } }) },
      plugins: { tooltip: { callbacks: { title: (it) => fmtDate(it[0].label), label: (it) => ` ${it.dataset.label}: ${fmtN(it.raw)}`, footer: (it) => `Total: ${fmtN(it.reduce((s, x) => s + (x.raw || 0), 0))}` } } },
    },
  });
}

/** Líneas de tasas (todas en %, un solo eje). */
export function rateLines(canvas, serie, lines) {
  return make(canvas, {
    type: 'line',
    data: { labels: serie.map((s) => s.periodo), datasets: lines.map((l) => ({
      label: l.label, data: serie.map((s) => s[l.key]), borderColor: l.color, backgroundColor: l.color,
      borderWidth: 2, pointRadius: serie.length > 40 ? 0 : 3, pointHoverRadius: 5, tension: 0.25, spanGaps: true,
    })) },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: { x: scaleX({ ticks: { callback(v) { return shortDate(this.getLabelForValue(v)); }, color: MUTED, maxRotation: 0, autoSkipPadding: 12 } }), y: scaleY({ max: 1, ticks: pctTicks }) },
      plugins: { tooltip: { callbacks: { title: (it) => fmtDate(it[0].label), label: (it) => ` ${it.dataset.label}: ${fmtP(it.raw)}` } } },
    },
  });
}

/** Barras horizontales. items: [{label, value, color, extra}] ; isPct para formato. */
export function hbar(canvas, items, { isPct = true, max } = {}) {
  canvas.parentElement.style.height = `${Math.max(180, items.length * 26 + 40)}px`;
  return make(canvas, {
    type: 'bar',
    data: { labels: items.map((i) => i.label), datasets: [{ data: items.map((i) => i.value), backgroundColor: items.map((i) => i.color || '#257de0'), borderRadius: 4, barThickness: 14 }] },
    options: {
      indexAxis: 'y',
      scales: {
        x: scaleY({ max: isPct ? (max ?? undefined) : undefined, ticks: isPct ? pctTicks : { callback: (v) => fmtN(v) } }),
        y: { grid: { display: false }, border: { color: AXIS }, ticks: { color: INK, autoSkip: false, callback(v) { const l = this.getLabelForValue(v); return l.length > 34 ? l.slice(0, 33) + '…' : l; } } },
      },
      plugins: { tooltip: { callbacks: { title: (it) => items[it[0].dataIndex].label, label: (it) => ` ${isPct ? fmtP(it.raw) : fmtN(it.raw)}`, afterLabel: (it) => items[it.dataIndex].extra || '' } } },
    },
  });
}

/** Barra única 100% apilada (distribución de estados). */
export function distributionBar(canvas, dist) {
  const total = dist.reduce((s, d) => s + d.n, 0) || 1;
  canvas.parentElement.style.height = '64px';
  return make(canvas, {
    type: 'bar',
    data: { labels: [''], datasets: dist.map((d) => ({ label: CAT[d.cat].label, data: [d.n / total], raw: d.n, backgroundColor: CAT[d.cat].hex, borderColor: '#fff', borderWidth: { right: 2 }, barThickness: 26 })) },
    options: {
      indexAxis: 'y',
      scales: { x: { stacked: true, max: 1, display: false }, y: { stacked: true, display: false } },
      plugins: { tooltip: { callbacks: { label: (it) => ` ${it.dataset.label}: ${fmtN(it.dataset.raw)} (${fmtP(it.raw)})` } } },
    },
  });
}

/** Mini gráfico de tendencia para tarjetas KPI (sin ejes). */
export function sparks(root) {
  root.querySelectorAll('canvas[data-spark]').forEach((cv) => {
    const data = JSON.parse(cv.dataset.spark);
    if (!data || data.filter((v) => v !== null).length < 2) { cv.remove(); return; }
    make(cv, {
      type: 'line',
      data: { labels: data.map((_, i) => i), datasets: [{ data, borderColor: '#257de0', borderWidth: 1.5, pointRadius: 0, tension: 0.3, fill: false, spanGaps: true }] },
      options: { responsive: false, events: [], scales: { x: { display: false }, y: { display: false } }, plugins: { tooltip: { enabled: false } } },
    });
  });
}
