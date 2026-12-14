// Redacción ejecutiva opcional con Claude. Solo se envían cifras agregadas (sin RUT, nombres de clientes,
// correos ni teléfonos). Los nombres de ejecutivos se anonimizan salvo AI_INCLUDE_EXECUTIVE_NAMES=true.
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';
import { HttpError } from './util.js';

let client = null;
const getClient = () => (client ??= new Anthropic());

const SYSTEM = `Eres analista de BI del área de Procesos y Contactabilidad de un grupo automotriz chileno.
Redactas para la Jefa de Procesos y la Gerencia, en español de Chile, tono ejecutivo y sobrio.
Reglas estrictas:
- Usa exclusivamente las cifras del JSON entregado. No inventes datos, tendencias ni comparaciones que no estén en él.
- No atribuyas causas: describe magnitudes, diferencias y concentraciones. Si algo podría explicarse de varias formas, dilo como hipótesis a verificar.
- Cada afirmación relevante debe citar su cifra (porcentaje con denominador o conteo).
- Distingue datos reales de metas y de cálculos hipotéticos. Menciona las notas de calidad de datos si existen.
- Formato: Markdown breve con las secciones "Resumen", "Hallazgos", "Prioridades sugeridas" y "Limitaciones de los datos". Máximo 350 palabras.`;

export async function narrative(payload) {
  if (!config.aiEnabled) throw new HttpError(503, 'El análisis con IA no está configurado (falta ANTHROPIC_API_KEY en el servidor).');
  let res;
  try {
    res = await getClient().beta.messages.create({
      model: config.aiModel,
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: `Datos del dashboard (JSON):\n${JSON.stringify(payload)}\n\nRedacta el informe ejecutivo.` }],
    });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'El servicio de IA está saturado. Intenta en unos minutos.');
    if (e instanceof Anthropic.AuthenticationError) throw new HttpError(503, 'Credencial de IA inválida. Revisa ANTHROPIC_API_KEY.');
    if (e instanceof Anthropic.APIError) throw new HttpError(502, `Error del servicio de IA (${e.status ?? 'conexión'}).`);
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new HttpError(422, 'El modelo no pudo generar el informe para estos datos.');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!text) throw new HttpError(502, 'La IA no devolvió contenido.');
  return { texto: text, modelo: res.model, truncado: res.stop_reason === 'max_tokens' };
}

/** Reemplaza nombres de ejecutivos por alias estables dentro del payload. */
export function anonymize(obj, names) {
  if (config.aiIncludeExecutiveNames || !names.length) return obj;
  const alias = new Map(names.map((n, i) => [n, `Ejecutivo ${String(i + 1).padStart(2, '0')}`]));
  const json = JSON.stringify(obj);
  let out = json;
  for (const [n, a] of [...alias].sort((x, y) => y[0].length - x[0].length)) out = out.split(JSON.stringify(n).slice(1, -1)).join(a);
  return JSON.parse(out);
}
