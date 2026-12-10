import test from 'node:test';
import assert from 'node:assert/strict';

import { MODES, buildMessages, buildUserPrompt, cleanOutput, getMode } from '../src/lib/prompts.js';

test('MODES tiene los 8 modos esperados y sin ids duplicados', () => {
  const ids = MODES.map((m) => m.id);
  assert.equal(ids.length, 8);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ['paraphrase', 'fluency', 'formal', 'simple', 'shorten', 'expand', 'summarize', 'grammar']) {
    assert.ok(ids.includes(id), `falta el modo ${id}`);
  }
});

test('cada modo tiene una instrucción no vacía', () => {
  for (const m of MODES) {
    assert.ok(m.instruction.length > 30, `instrucción corta en ${m.id}`);
    assert.ok(m.label.length > 0);
  }
});

test('getMode cae en paraphrase para ids desconocidos', () => {
  assert.equal(getMode('no-existe').id, 'paraphrase');
  assert.equal(getMode(undefined).id, 'paraphrase');
  assert.equal(getMode('formal').id, 'formal');
});

test('buildUserPrompt incluye el texto entre marcadores y la instrucción del modo', () => {
  const prompt = buildUserPrompt({ text: 'Hola mundo', mode: 'shorten' });
  assert.match(prompt, /Acorta el texto/);
  assert.match(prompt, /<<<\nHola mundo\n>>>/);
  assert.match(prompt, /Idioma de salida: el mismo idioma del texto original/);
});

test('buildUserPrompt respeta idioma, tono e instrucciones extra', () => {
  const prompt = buildUserPrompt({
    text: 'Hola',
    mode: 'formal',
    language: 'en',
    tone: 'cercano',
    extraInstructions: 'usa tuteo',
  });
  assert.match(prompt, /Idioma de salida: inglés/);
  assert.match(prompt, /Tono deseado: cercano/);
  assert.match(prompt, /Instrucciones adicionales del usuario: usa tuteo/);
});

test('buildUserPrompt ignora tono/extra en blanco', () => {
  const prompt = buildUserPrompt({ text: 'Hola', tone: '   ', extraInstructions: '' });
  assert.doesNotMatch(prompt, /Tono deseado/);
  assert.doesNotMatch(prompt, /Instrucciones adicionales/);
});

test('buildMessages devuelve system + user con el texto', () => {
  const msgs = buildMessages({ text: 'Texto de prueba', mode: 'summarize' });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'system');
  assert.equal(msgs[1].role, 'user');
  assert.match(msgs[0].content, /Devuelve ÚNICAMENTE el texto reescrito/);
  assert.match(msgs[1].content, /Texto de prueba/);
});

test('cleanOutput quita comillas envolventes, fences y espacios', () => {
  assert.equal(cleanOutput('  "texto"  '), 'texto');
  assert.equal(cleanOutput('«texto»'), 'texto');
  assert.equal(cleanOutput('```\ntexto\n```'), 'texto');
  assert.equal(cleanOutput('```md\ntexto\n```'), 'texto');
  assert.equal(cleanOutput('“texto”'), 'texto');
});

test('cleanOutput no rompe comillas internas', () => {
  assert.equal(cleanOutput('Dijo "hola" y se fue'), 'Dijo "hola" y se fue');
  assert.equal(cleanOutput('"inicio" medio "fin"'), '"inicio" medio "fin"');
  assert.equal(cleanOutput(''), '');
  assert.equal(cleanOutput(null), '');
});