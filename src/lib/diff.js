// Diff a nivel de palabra (LCS) para mostrar qué cambió una corrección.
// UMD: lo usan el content script (global `__pfDiff`) y los tests de Node (`require`/`import`).

(function (root) {
  'use strict';

  const MAX_CELLS = 4_000_000; // techo de memoria/tiempo: ~2000x2000 tokens

  function tokenize(text) {
    // Cada token incluye los espacios que lo rodean (de ahí `\s*\S+\s*`):
    // concatenando todos los tokens se reconstruye el texto exacto, espacios incluidos.
    return String(text || '').match(/\s*\S+\s*/g) || [];
  }

  function diffWords(a, b) {
    const A = tokenize(a);
    const B = tokenize(b);
    const n = A.length;
    const m = B.length;

    if (n === 0 && m === 0) return [];
    if (n === 0) return [{ type: 'ins', value: b }];
    if (m === 0) return [{ type: 'del', value: a }];
    if (n * m > MAX_CELLS) return null; // demasiado grande: el llamador muestra texto plano

    // LCS con programación dinámica (matriz (n+1)x(m+1) en un solo Int32Array)
    const width = m + 1;
    const dp = new Int32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] =
          A[i] === B[j]
            ? dp[(i + 1) * width + (j + 1)] + 1
            : Math.max(dp[(i + 1) * width + j], dp[i * width + (j + 1)]);
      }
    }

    const ops = [];
    const push = (type, value) => {
      if (!value) return;
      const last = ops[ops.length - 1];
      if (last && last.type === type) last.value += value;
      else ops.push({ type, value });
    };

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) {
        push('eq', A[i]);
        i++;
        j++;
      } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
        push('del', A[i]);
        i++;
      } else {
        push('ins', B[j]);
        j++;
      }
    }
    while (i < n) push('del', A[i++]);
    while (j < m) push('ins', B[j++]);

    return orderHunks(ops);
  }

  // Dentro de un bloque de cambios, deja primero las eliminaciones y luego las inserciones.
  function orderHunks(ops) {
    const out = [];
    let dels = [];
    let inss = [];

    const flush = () => {
      for (const d of dels) out.push(d);
      for (const s of inss) out.push(s);
      dels = [];
      inss = [];
    };

    for (const op of ops) {
      if (op.type === 'del') dels.push(op);
      else if (op.type === 'ins') inss.push(op);
      else {
        flush();
        out.push(op);
      }
    }
    flush();
    return out;
  }

  // Un "cambio" = un bloque contiguo de inserciones/eliminaciones (no cada palabra).
  function countChanges(ops) {
    if (!ops) return 0;
    let count = 0;
    let inHunk = false;
    for (const op of ops) {
      if (op.type === 'eq') inHunk = false;
      else if (!inHunk) {
        count++;
        inHunk = true;
      }
    }
    return count;
  }

  const api = { diffWords, countChanges, tokenize };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.__pfDiff = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
