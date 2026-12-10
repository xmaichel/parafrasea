import test from 'node:test';
import assert from 'node:assert/strict';

import {
  joinUrl,
  isLoopback,
  buildHeaders,
  buildBody,
  SSEParser,
  extractFull,
  errorFromResponse,
} from '../src/lib/api.js';

test('joinUrl normaliza barras y endpoints', () => {
  assert.equal(joinUrl('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(joinUrl('https://api.openai.com/v1/'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(joinUrl('https://x.dev/v1/chat/completions'), 'https://x.dev/v1/chat/completions');
  assert.throws(() => joinUrl(''), /URL base/);
});

test('isLoopback detecta hosts locales', () => {
  assert.equal(isLoopback('http://localhost:11434/v1'), true);
  assert.equal(isLoopback('http://127.0.0.1:8899/v1'), true);
  assert.equal(isLoopback('https://api.openai.com/v1'), false);
  assert.equal(isLoopback('no-es-url'), false);
});

test('buildHeaders exige key fuera de loopback y la omite en local', () => {
  assert.throws(() => buildHeaders({ apiKey: '', baseUrl: 'https://api.openai.com/v1' }), /API key/);
  const local = buildHeaders({ apiKey: '', baseUrl: 'http://127.0.0.1:8899/v1' });
  assert.equal(local.Authorization, undefined);
  const remote = buildHeaders({ apiKey: 'sk-123', baseUrl: 'https://api.openai.com/v1' });
  assert.equal(remote.Authorization, 'Bearer sk-123');
  assert.equal(remote['Content-Type'], 'application/json');
});

test('buildBody arma el cuerpo esperado', () => {
  const body = buildBody({ model: 'm', messages: [{ role: 'user', content: 'x' }], temperature: 0.3, stream: true });
  assert.deepEqual(body, { model: 'm', messages: [{ role: 'user', content: 'x' }], temperature: 0.3, stream: true });
  assert.equal(buildBody({ model: 'm', messages: [], maxTokens: 5 }).max_tokens, 5);
});

test('SSEParser extrae deltas de un stream completo', () => {
  const p = new SSEParser();
  const raw =
    'data: {"choices":[{"delta":{"content":"Hola "}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"mundo"}}]}\n\n' +
    'data: [DONE]\n\n';
  assert.deepEqual(p.push(raw), ['Hola ', 'mundo']);
  assert.equal(p.done, true);
});

test('SSEParser tolera chunks partidos por la mitad', () => {
  const p = new SSEParser();
  const raw =
    'data: {"choices":[{"delta":{"content":"parte1 "}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"parte2"}}]}\n\n';
  const out = [];
  // Cortes arbitrarios, incluyendo a mitad de una línea JSON
  for (let i = 0; i < raw.length; i += 7) out.push(...p.push(raw.slice(i, i + 7)));
  assert.deepEqual(out, ['parte1 ', 'parte2']);
});

test('SSEParser ignora keep-alives y comentarios', () => {
  const p = new SSEParser();
  const out = p.push(': ping\n\ndata: no-json\n\ndata: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
  assert.deepEqual(out, ['ok']);
});

test('SSEParser marca done con finish_reason', () => {
  const p = new SSEParser();
  p.push('data: {"choices":[{"delta":{"content":"a"},"finish_reason":"stop"}]}\n\n');
  assert.equal(p.done, true);
});

test('extractFull soporta string, array de partes y errores', () => {
  assert.equal(extractFull({ choices: [{ message: { content: 'hola' } }] }), 'hola');
  assert.equal(
    extractFull({ choices: [{ message: { content: [{ text: 'a' }, { text: 'b' }] } }] }),
    'ab',
  );
  assert.throws(() => extractFull({ choices: [] }), /sin contenido/);
});

test('errorFromResponse traduce códigos comunes', () => {
  assert.match(errorFromResponse(401, '{}'), /API key inválida/);
  assert.match(errorFromResponse(429, ''), /Límite de uso/);
  assert.match(errorFromResponse(404, '{"error":{"message":"model not found"}}'), /model not found/);
  assert.match(errorFromResponse(500, 'boom'), /HTTP 500\).*boom/);
});