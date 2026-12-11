// Prueba EN VIVO: extensión real + proveedor real (por defecto el gateway FreeLLMAPI
// con modelo "auto"). A diferencia de run.mjs (que usa un mock determinista), aquí
// el texto lo corrige el LLM de verdad, así que sirve para validar la API key,
// la red y el prompt de corrección de punta a punta.
//
//   FREELMAPI_KEY=... node tests/e2e/live.mjs
//   CHROME=/usr/bin/brave-browser FREELMAPI_KEY=... node tests/e2e/live.mjs
//
// La key se lee del entorno: nunca se escribe en un archivo del repo.

import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(here, '../..');
const CDP_PORT = Number(process.env.CDP_PORT || 9355);
const PAGE_PORT = Number(process.env.PAGE_PORT || 8897);
const BASE_URL = process.env.FREELMAPI_BASE || 'https://freellmapi.ywzal8.easypanel.host/v1';
const API_KEY = process.env.FREELMAPI_KEY;
const MODEL = process.env.FREELMAPI_MODEL || 'auto';
const TIMEOUT = Number(process.env.LIVE_TIMEOUT || 120000);

if (!API_KEY) {
  console.error('✗ falta FREELMAPI_KEY (la key del gateway, p. ej. FREELMAPI_KEY=freellmapi-…)');
  process.exit(2);
}

const PAGE = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Prueba en vivo</title></head>
<body style="font:16px/1.6 system-ui;margin:40px;max-width:720px">
<h1>Prueba en vivo</h1>
<p id="typo">Las desiciones se tomaron ayer en la reunion.</p>
</body></html>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME;
  const base = '/root/.hermes/tools';
  if (existsSync(base)) {
    const found = readdirSync(base)
      .filter((d) => d.startsWith('chromium-'))
      .map((d) => ({ d, n: Number(d.split('-')[1]) || 0 }))
      .sort((a, b) => b.n - a.n)
      .map(({ d }) => path.join(base, d, 'chrome-linux64/chrome'))
      .filter(existsSync);
    if (found.length) return found[0];
  }
  for (const name of ['brave-browser', 'google-chrome', 'google-chrome-stable', 'chromium']) {
    for (const dir of (process.env.PATH || '').split(':')) {
      if (existsSync(path.join(dir, name))) return path.join(dir, name);
    }
  }
  throw new Error('No encuentro navegador (set CHROME=<ruta>)');
}

async function waitFor(label, fn, { timeout = 30000, interval = 200 } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (err) {
      last = err.message;
    }
    await sleep(interval);
  }
  throw new Error(`timeout esperando ${label} (último: ${JSON.stringify(last)})`);
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('falló el WebSocket CDP')), { once: true });
    });
    return new CDP(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (res.exceptionDetails) {
      throw new Error('eval: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

const page_server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(PAGE);
});
await new Promise((r) => page_server.listen(PAGE_PORT, '127.0.0.1', r));

const chrome = findChrome();
const profile = mkdtempSync(path.join(tmpdir(), 'parafrasea-live-'));
const proc = spawn(
  chrome,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profile}`,
    `--disable-extensions-except=${EXT_DIR}`,
    `--load-extension=${EXT_DIR}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
);
proc.stderr.on('data', (d) => {
  const t = d.toString();
  if (/ERROR|FATAL/.test(t) && !/dbus|UPower|mojo|WidgetHost/.test(t)) process.stderr.write('[browser] ' + t);
});

let exitCode = 0;
try {
  await waitFor('CDP', async () => (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).ok, { timeout: 30000 });
  const version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
  console.log(`navegador: ${version.Browser}`);

  // ID real de la extensión (no se puede derivar de la ruta: cambia por máquina)
  const browser = await CDP.connect(version.webSocketDebuggerUrl);
  const extId = await waitFor('service worker de la extensión', async () => {
    const { targetInfos } = await browser.send('Target.getTargets');
    const sw = targetInfos.find(
      (t) => t.url.startsWith('chrome-extension://') && /\/src\/background\.js$/.test(t.url),
    );
    return sw ? new URL(sw.url).host : null;
  }, { timeout: 30000 });
  browser.close();
  console.log(`extensión: ${extId.slice(0, 8)}…`);

  // Configuración real (la key va a chrome.storage.local, no al repo)
  const optTarget = await (
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`chrome-extension://${extId}/src/options.html`)}`, {
      method: 'PUT',
    })
  ).json();
  const opts = await CDP.connect(optTarget.webSocketDebuggerUrl);
  await opts.send('Runtime.enable');
  await waitFor('APIs de la extensión', async () => {
    try {
      return await opts.evaluate(`typeof chrome !== 'undefined' && !!chrome.storage`);
    } catch {
      return null;
    }
  });
  await opts.evaluate(
    `chrome.storage.local.set(${JSON.stringify({
      baseUrl: BASE_URL,
      model: MODEL,
      temperature: 0.3,
      language: 'auto',
      tone: '',
      extraInstructions: '',
    })}).then(() => 'ok')`,
  );
  // La key se inyecta aparte para dejar claro que viene del entorno, no del código.
  await opts.evaluate(`chrome.storage.local.set({ apiKey: ${JSON.stringify(API_KEY)} }).then(() => 'ok')`);
  const saved = await opts.evaluate(`chrome.storage.local.get(['baseUrl', 'model', 'apiKey']).then((s) => ({
    baseUrl: s.baseUrl, model: s.model, keyLen: (s.apiKey || '').length }))`);
  console.log(`config: ${saved.baseUrl} · modelo=${saved.model} · key de ${saved.keyLen} chars`);
  if (saved.keyLen < 10) throw new Error('la API key no se guardó');

  // Página de prueba
  const pageTarget = await (
    await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`http://127.0.0.1:${PAGE_PORT}/`)}`, {
      method: 'PUT',
    })
  ).json();
  const page = await CDP.connect(pageTarget.webSocketDebuggerUrl);
  await page.send('Runtime.enable');
  await waitFor('content script', async () =>
    page.evaluate(`!!document.getElementById('parafrasea-root')?.shadowRoot && !!document.getElementById('typo')`),
  );

  const SR = `document.getElementById('parafrasea-root').shadowRoot`;
  await page.evaluate(`(() => {
    const p = document.getElementById('typo');
    const r = document.createRange();
    r.selectNodeContents(p);
    const s = window.getSelection();
    s.removeAllRanges(); s.addRange(r);
    p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  })()`);
  await waitFor('burbuja', async () =>
    page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-bubble')).display !== 'none'`),
  );
  await page.evaluate(`${SR}.querySelector('button[data-mode="grammar"]').click()`);
  console.log('→ pidiendo la corrección al modelo…');

  const result = await waitFor(
    'respuesta del modelo',
    async () =>
      page.evaluate(`(() => {
        const sr = ${SR};
        if (sr.querySelector('.pf-caret')) return null;
        const err = sr.querySelector('.pf-err')?.textContent;
        if (err) return { error: err };
        const count = sr.querySelector('.pf-count')?.textContent;
        if (!count) return null;
        return {
          count,
          body: sr.querySelector('.pf-body').textContent,
          del: [...sr.querySelectorAll('.pf-del')].map((n) => n.textContent.trim()),
          ins: [...sr.querySelectorAll('.pf-ins')].map((n) => n.textContent.trim()),
        };
      })()`),
    { timeout: TIMEOUT },
  );

  if (result.error) throw new Error('el proveedor devolvió un error: ' + result.error);

  // Ver el texto limpio (sin marcas del diff) en la pestaña "Texto"
  await page.evaluate(`[...${SR}.querySelectorAll('.pf-tab')].find((t) => t.dataset.view === 'text').click()`);
  const plain = (await page.evaluate(`${SR}.querySelector('.pf-body').textContent`)).trim();

  console.log(`\nresultado: ${JSON.stringify(result.count)}`);
  console.log(`quitado:   ${JSON.stringify(result.del)}`);
  console.log(`añadido:   ${JSON.stringify(result.ins)}`);
  console.log(`texto:     ${plain.slice(0, 200)}`);

  const fixedWords = result.del.includes('desiciones') && result.ins.includes('decisiones');
  if (!fixedWords) throw new Error('el modelo no cambió "desiciones" → "decisiones" (revisar el diff)');
  if (!plain.includes('decisiones') || plain.includes('desiciones')) {
    throw new Error('el texto final no quedó corregido: ' + plain);
  }

  // Aplicar en la página
  await page.evaluate(`[...${SR}.querySelectorAll('.pf-btn')].find((b) => b.textContent.trim() === 'Reemplazar').click()`);
  const applied = (await page.evaluate(`document.getElementById('typo').textContent.trim()`));
  console.log(`en la página: ${applied}`);
  if (!applied.includes('decisiones')) throw new Error('el reemplazo no se aplicó en la página');

  console.log('\n✓ en vivo: extensión + proveedor + modelo funcionando');
  page.close();
  opts.close();
} catch (err) {
  console.error('\n✗ en vivo falló:', err.message);
  exitCode = 1;
} finally {
  proc.kill('SIGKILL');
  page_server.close();
  setTimeout(() => process.exit(exitCode), 100);
}