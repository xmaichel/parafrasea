// Cliente mínimo para APIs compatibles con OpenAI (/chat/completions).
// Sin dependencias: la misma lógica corre en el service worker y en Node (tests).

export function joinUrl(baseUrl, path = '/chat/completions') {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('Falta la URL base del proveedor');
  // Acepta tanto "https://api.x.com/v1" como "https://api.x.com/v1/chat/completions"
  if (/\/chat\/completions$/.test(base)) return base;
  return base + path;
}

export function isLoopback(url) {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

export function buildHeaders({ apiKey, baseUrl }) {
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  else if (!isLoopback(baseUrl)) {
    throw new Error('Falta la API key del proveedor');
  }
  return headers;
}

export function buildBody({ model, messages, temperature = 0.7, stream = true, maxTokens }) {
  const body = { model, messages, temperature, stream };
  if (maxTokens) body.max_tokens = maxTokens;
  return body;
}

// Parser incremental de Server-Sent Events: tolera líneas partidas entre chunks.
export class SSEParser {
  constructor() {
    this.buffer = '';
    this.done = false;
  }

  // Devuelve el arreglo de deltas de texto contenidos en el trozo recibido.
  push(chunk) {
    this.buffer += chunk;
    const deltas = [];
    const parts = this.buffer.split('\n');
    // El último elemento puede ser una línea incompleta: se conserva.
    this.buffer = parts.pop();

    for (const rawLine of parts) {
      const line = rawLine.trim();
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') {
        this.done = true;
        continue;
      }
      try {
        const json = JSON.parse(data);
        const delta = json?.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta.length) deltas.push(delta);
        const finish = json?.choices?.[0]?.finish_reason;
        if (finish) this.done = true;
      } catch {
        // Línea no-JSON (algunos proveedores mandan keep-alives): se ignora.
      }
    }
    return deltas;
  }
}

// Respuesta completa (cuando el proveedor no soporta streaming o devuelve JSON).
export function extractFull(json) {
  const choice = json?.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
  }
  throw new Error('Respuesta del proveedor sin contenido');
}

export function errorFromResponse(status, bodyText) {
  let detail = '';
  try {
    const j = JSON.parse(bodyText);
    detail = j?.error?.message || j?.message || '';
  } catch {
    detail = String(bodyText || '').slice(0, 300);
  }
  if (status === 401 || status === 403) return `API key inválida o sin permisos (HTTP ${status})`;
  if (status === 429) return 'Límite de uso alcanzado en el proveedor (HTTP 429)';
  if (status === 404) return `Modelo o endpoint no encontrado (HTTP 404). ${detail}`.trim();
  return `Error del proveedor (HTTP ${status})${detail ? ': ' + detail : ''}`;
}