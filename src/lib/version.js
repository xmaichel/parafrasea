// Comparación de versiones semver simple. Puro: lo importa el service worker y los tests.

export function parseVersion(value) {
  const parts = String(value || '0')
    .trim()
    .replace(/^v/i, '')
    .split('.');
  return [0, 1, 2].map((i) => {
    const n = parseInt(parts[i] ?? '0', 10);
    return Number.isFinite(n) ? n : 0;
  });
}

// -1 si a < b, 0 si iguales, 1 si a > b
export function compareVersions(a, b) {
  const A = parseVersion(a);
  const B = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (A[i] > B[i]) return 1;
    if (A[i] < B[i]) return -1;
  }
  return 0;
}

export function isNewer(remote, current) {
  return compareVersions(remote, current) > 0;
}
