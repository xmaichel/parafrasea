import test from 'node:test';
import assert from 'node:assert/strict';
// `diff.js` es un script clásico (sin imports/exports) para poder cargarse como
// content script; al importarlo en Node deja su API en globalThis.
import '../src/lib/diff.js';

const { diffWords, countChanges, tokenize } = globalThis.__pfDiff;

const rebuild = (ops, side) =>
  ops
    .filter((o) => o.type === 'eq' || o.type === side)
    .map((o) => o.value)
    .join('');

test('textos idénticos → un solo bloque eq y 0 cambios', () => {
  const a = 'Las decisiones se tomaron ayer.';
  const ops = diffWords(a, a);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].type, 'eq');
  assert.equal(countChanges(ops), 0);
  assert.equal(rebuild(ops, 'ins'), a);
});

test('sustitución de una palabra → un cambio (del + ins)', () => {
  const a = 'Las desiciones se tomaron ayer.';
  const b = 'Las decisiones se tomaron ayer.';
  const ops = diffWords(a, b);
  assert.equal(countChanges(ops), 1);
  const del = ops.filter((o) => o.type === 'del').map((o) => o.value.trim()).join(' ');
  const ins = ops.filter((o) => o.type === 'ins').map((o) => o.value.trim()).join(' ');
  assert.equal(del, 'desiciones');
  assert.equal(ins, 'decisiones');
});

test('reconstruye ambos textos exactamente (incluye espacios)', () => {
  const cases = [
    ['Hola mundo', 'Hola mundo'],
    ['Hola  mundo', 'Hola mundo'],
    ['uno dos tres', 'cero uno dos tres'],
    ['uno dos tres', 'uno tres'],
    ['a b c d', 'a x c y d'],
    ['', 'algo nuevo'],
    ['algo viejo', ''],
  ];
  for (const [a, b] of cases) {
    const ops = diffWords(a, b);
    assert.equal(rebuild(ops, 'ins'), b, `ins de ${JSON.stringify(a)}→${JSON.stringify(b)}`);
    assert.equal(rebuild(ops, 'del'), a, `del de ${JSON.stringify(a)}→${JSON.stringify(b)}`);
  }
});

test('los espacios se conservan: el resultado concatenado es idéntico', () => {
  const a = 'El  gato   duerme.';
  const b = 'El gato duerme.';
  const ops = diffWords(a, b);
  assert.ok(ops.some((o) => o.type !== 'eq'), 'debería detectar el cambio de espacios');
  assert.equal(rebuild(ops, 'ins'), b);
});

test('varios cambios separados se cuentan por separado', () => {
  const a = 'El niño comio pan y despues salio.';
  const b = 'El niño comió pan y después salió.';
  const ops = diffWords(a, b);
  assert.ok(countChanges(ops) >= 2, `cambios detectados: ${countChanges(ops)}`);
});

test('inserción al final de una palabra', () => {
  const ops = diffWords('Falta el punto', 'Falta el punto.');
  assert.equal(countChanges(ops), 1);
  const last = ops[ops.length - 1];
  assert.equal(last.type, 'ins');
  assert.equal(last.value, 'punto.');
});

test('dels antes que ins dentro de un bloque', () => {
  const ops = diffWords('rojo', 'azul');
  assert.deepEqual(
    ops.map((o) => o.type),
    ['del', 'ins'],
  );
});

test('textos enormes devuelven null en vez de colgarse', () => {
  const a = Array.from({ length: 2100 }, (_, i) => `w${i}`).join(' ');
  const b = Array.from({ length: 2100 }, (_, i) => `v${i}`).join(' ');
  assert.equal(diffWords(a, b), null);
  assert.equal(countChanges(null), 0);
});

test('tokenize mantiene el texto si se concatena', () => {
  const s = '  uno\tdos\n\ntres ';
  assert.equal(tokenize(s).join(''), s);
});
