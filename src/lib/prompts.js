// Construcción de prompts. Funciones puras: se importan desde el service worker
// (browser) y desde los tests de Node sin cambios.

export const MODES = [
  {
    id: 'paraphrase',
    label: 'Parafrasear',
    short: 'Parafrasear',
    instruction:
      'Reescribe el texto con otras palabras conservando exactamente el mismo significado. Varía la estructura de las frases, no sólo sinónimos sueltos.',
  },
  {
    id: 'fluency',
    label: 'Fluidez',
    short: 'Fluidez',
    instruction:
      'Reescribe el texto para que suene natural y fluido, corrigiendo frases torpes sin cambiar el significado.',
  },
  {
    id: 'formal',
    label: 'Formal',
    short: 'Formal',
    instruction:
      'Reescribe el texto con un registro formal y profesional, sin coloquialismos ni contracciones.',
  },
  {
    id: 'simple',
    label: 'Simple',
    short: 'Simple',
    instruction:
      'Reescribe el texto con lenguaje sencillo y claro, frases cortas, para que lo entienda cualquiera.',
  },
  {
    id: 'shorten',
    label: 'Acortar',
    short: 'Acortar',
    instruction:
      'Acorta el texto un 40-50% eliminando redundancias, sin perder ninguna idea clave ni cifras.',
  },
  {
    id: 'expand',
    label: 'Alargar',
    short: 'Alargar',
    instruction:
      'Desarrolla el texto añadiendo detalle y contexto útiles, sin inventar datos nuevos ni cifras.',
  },
  {
    id: 'summarize',
    label: 'Resumir',
    short: 'Resumir',
    instruction:
      'Resume el texto en un párrafo breve que conserve las ideas principales y todas las cifras relevantes.',
  },
  {
    id: 'grammar',
    label: 'Gramática',
    short: 'Gramática',
    instruction:
      'Corrige únicamente ortografía, gramática y puntuación. No cambies el estilo ni el vocabulario salvo que sea incorrecto.',
  },
];

export const MODE_IDS = MODES.map((m) => m.id);

const LANGS = {
  auto: 'el mismo idioma del texto original',
  es: 'español',
  en: 'inglés',
  pt: 'portugués',
};

export function getMode(id) {
  return MODES.find((m) => m.id === id) || MODES[0];
}

export function buildSystemPrompt() {
  return [
    'Eres un editor de texto experto. Escribes como un humano nativo, no como un modelo.',
    'Devuelve ÚNICAMENTE el texto reescrito: sin explicaciones, sin comentarios, sin comillas envolventes,',
    'sin markdown, sin encabezados y sin frases del tipo "Aquí tienes" o "Claro, este es el texto".',
    'No inventes datos, nombres, cifras ni citas que no estén en el original.',
    'Si el texto original es muy corto (menos de 5 palabras), devuelve una sola versión mejorada.',
  ].join(' ');
}

export function buildUserPrompt({ text, mode = 'paraphrase', language = 'auto', tone = '', extraInstructions = '' }) {
  const m = getMode(mode);
  const lang = LANGS[language] || LANGS.auto;
  const lines = [];

  lines.push(`Tarea: ${m.instruction}`);
  lines.push(`Idioma de salida: ${lang}.`);
  if (tone && tone.trim()) lines.push(`Tono deseado: ${tone.trim()}.`);
  if (extraInstructions && extraInstructions.trim()) {
    lines.push(`Instrucciones adicionales del usuario: ${extraInstructions.trim()}`);
  }
  lines.push('');
  lines.push('Texto a reescribir (entre <<< y >>>):');
  lines.push('<<<');
  lines.push(text);
  lines.push('>>>');

  return lines.join('\n');
}

export function buildMessages(opts) {
  return [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: buildUserPrompt(opts) },
  ];
}

// Normaliza la respuesta: quita comillas envolventes y fences de markdown.
export function cleanOutput(raw) {
  let out = String(raw ?? '').trim();
  out = out.replace(/^```[a-z]*\n?/i, '').replace(/```$/g, '').trim();
  if (out.length > 1) {
    const pairs = [
      ['"', '"'],
      ["'", "'"],
      ['«', '»'],
      ['“', '”'],
    ];
    for (const [a, b] of pairs) {
      if (out.startsWith(a) && out.endsWith(b) && out.indexOf(b, a.length) === out.length - 1) {
        out = out.slice(1, -1).trim();
      }
    }
  }
  return out;
}