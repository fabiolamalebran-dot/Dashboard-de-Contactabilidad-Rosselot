export const CATS = ['EFECTIVO', 'NO_EFECTIVO', 'NO_CONTACTADO', 'PENDIENTE'];
export const CAT_LABEL = {
  EFECTIVO: 'Contacto efectivo',
  NO_EFECTIVO: 'Contacto no efectivo',
  NO_CONTACTADO: 'Gestionado sin contacto',
  PENDIENTE: 'Pendiente (sin gestión)',
};

/** Normaliza texto para comparar encabezados/valores: minúsculas, sin tildes, sin signos. */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function clean(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

/** Interpreta fechas de Excel: Date, serial numérico, dd/mm/aaaa, dd-mm-aaaa, aaaa-mm-dd. Devuelve 'YYYY-MM-DD' o null. */
export function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !isNaN(v)) {
    // SheetJS entrega fechas locales; tomamos los componentes locales para no desplazar el día.
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return isoDate(d);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let y = +m[3]; if (y < 100) y += 2000;
    return valid(y, +m[2], +m[1]); // formato chileno: día/mes/año
  }
  return null;
}
function valid(y, mo, d) {
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCMonth() === mo - 1 ? isoDate(dt) : null;
}

export function parseIntSafe(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n < 1000 ? Math.round(n) : null;
}

const TRUE_W = ['si', 's', 'yes', 'y', 'true', 'verdadero', '1', 'x', 'venta', 'vendido', 'agendado', 'convertido', 'ok'];
const FALSE_W = ['no', 'n', 'false', 'falso', '0', ''];
export function parseBool(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v > 0 ? 1 : 0;
  const n = norm(v);
  if (TRUE_W.includes(n)) return 1;
  if (FALSE_W.includes(n)) return 0;
  return null;
}

export const ratio = (a, b) => (b > 0 ? a / b : null);

export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
