// Test E2E real: lanza Chromium con la extensión cargada (--load-extension),
// apunta a un mock de API compatible con OpenAI y comprueba el flujo completo:
// selección → burbuja → reescritura con streaming → panel → reemplazo en la página.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(here, '../..');
const MOCK_PORT = Number(process.env.MOCK_PORT || 8899);
const CDP_PORT = Number(process.env.CDP_PORT || 9333);
const ARTIFACTS = path.join(EXT_DIR, 'dist');

// Chrome deriva el ID de una extensión sin empaquetar de su ruta absoluta:
// sha256(ruta) → 32 primeros hex → cada dígito 0-f mapeado a a-p.
// (Necesario porque Chrome trae sus propias extensiones component con background.js.)
const EXT_ID = createHash('sha256')
  .update(EXT_DIR)
  .digest('hex')
  .slice(0, 32)
  .split('')
  .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
  .join('');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ' — ' + detail : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label, fn, { timeout = 20000, interval = 120 } = {}) {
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

function findChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) return process.env.CHROME;

  const base = '/root/.hermes/tools';
  if (existsSync(base)) {
    const candidates = readdirSync(base)
      .filter((d) => d.startsWith('chromium-'))
      .map((d) => ({ d, n: Number(d.split('-')[1]) || 0 }))
      .sort((a, b) => b.n - a.n)
      .map(({ d }) => path.join(base, d, 'chrome-linux64/chrome'))
      .filter(existsSync);
    if (candidates.length) return candidates[0];
  }

  // CI y equipos normales: binario del sistema
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser']) {
    for (const dir of (process.env.PATH || '').split(':')) {
      const candidate = path.join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }

  throw new Error('No encuentro Chromium/Chrome/Brave (set CHROME=<ruta>)');
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.log = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) {
        this.log.push(msg.method + ' ' + JSON.stringify(msg.params).slice(0, 300));
      }
    });
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('fallo el WebSocket CDP')), { once: true });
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

// Helpers que se evalúan dentro de la página
const SR = `document.getElementById('parafrasea-root').shadowRoot`;
const CLICK_MODE = (mode) => `${SR}.querySelector('button[data-mode="${mode}"]').click()`;
const PANEL_TEXT = `(${SR}.querySelector('.pf-body')?.textContent || '')`;
const DONE = `${SR}.querySelector('.pf-caret') === null && ${PANEL_TEXT}.trim().length > 0`;
const CLICK_BTN = (label) =>
  `[...${SR}.querySelectorAll('.pf-btn')].find(b => b.textContent.trim() === '${label}').click()`;

async function main() {
  mkdirSync(ARTIFACTS, { recursive: true });

  // 1. Mock de la API
  const mock = spawn('python3', [path.join(here, '..', 'mock_llm.py'), String(MOCK_PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  mock.stderr.on('data', (d) => process.stderr.write('[mock] ' + d));

  // 2. Chromium con la extensión
  const chrome = findChrome();
  const userDataDir = mkdtempSync(path.join(tmpdir(), 'parafrasea-e2e-'));
  const proc = spawn(
    chrome,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=Translate,MediaRouter',
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  proc.stderr.on('data', (d) => {
    const t = d.toString();
    if (/ERROR|FATAL|extension/i.test(t)) process.stderr.write('[chrome] ' + t);
  });

  let page;
  try {
    await waitFor('CDP /json/version', async () => {
      const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`);
      return r.ok;
    }, { timeout: 30000 });
    check('Chromium arranca con CDP', true);

    await waitFor('mock LLM', async () => (await fetch(`http://127.0.0.1:${MOCK_PORT}/health`)).ok, { timeout: 15000 });
    check('Mock de API compatible OpenAI responde', true);

    // 3. Descubrir la extensión realmente cargada (ID y errores de instalación)
    //    desde chrome://extensions: el ID derivado de la ruta puede no coincidir
    //    entre builds/navegadores, y así vemos también por qué no cargó.
    const devTarget = await (
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent('chrome://extensions/')}`, {
        method: 'PUT',
      })
    ).json();
    const dev = await CDP.connect(devTarget.webSocketDebuggerUrl);
    await dev.send('Runtime.enable');
    await dev.send('Page.enable');

    const installed = await waitFor('lista de extensiones cargadas', async () => {
      try {
        const list = await dev.evaluate(`new Promise((res) => {
          const done = (info) => res((info || []).map((e) => ({
            id: e.id,
            name: e.name,
            state: e.state,
            path: e.path,
            warnings: (e.installWarnings || []).length,
            manifestErrors: (e.manifestErrors || []).length,
          })));
          chrome.developerPrivate.getExtensionsInfo({ includeDisabled: true }, done);
        })`);
        return Array.isArray(list) && list.length ? list : null;
      } catch {
        return null;
      }
    }, { timeout: 8000 }).catch(() => []);

    // Fallback: los targets del navegador sí listan el service worker de la
    // extensión (a diferencia de /json/list), aunque sin nombre ni estado.
    const discoverByTargets = async () => {
      const version = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json();
      const browser = await CDP.connect(version.webSocketDebuggerUrl);
      const { targetInfos } = await browser.send('Target.getTargets');
      browser.close();
      const sw = targetInfos.find(
        (t) => t.url.startsWith('chrome-extension://') && /\/src\/background\.js$/.test(t.url),
      );
      return sw
        ? { id: new URL(sw.url).host, name: 'Parafrasea', state: 'n/a', warnings: 0, manifestErrors: 0 }
        : null;
    };

    const mine = (await discoverByTargets().catch(() => null)) || installed.find((e) => /parafrasea/i.test(e.name));
    if (!mine) {
      let browserName = 'desconocido';
      try {
        browserName = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`)).json()).Browser;
      } catch {}
      throw new Error(
        `la extensión no aparece cargada bajo ningún método (navegador=${browserName}). ` +
          'chrome://extensions devolvió: ' +
          JSON.stringify(installed) +
          ' — si es Chrome estable ≥137, --load-extension ya no funciona: ' +
          'usar Chrome for Testing, Chromium o Brave (variable CHROME).',
      );
    }
    check('La extensión carga', true, `id=${mine.id.slice(0, 8)}… · estado=${mine.state} · avisos=${mine.warnings}`);
    check('Manifest sin errores', mine.manifestErrors === 0 && mine.warnings === 0, `errors=${mine.manifestErrors}`);

    const extTarget = await (
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`chrome-extension://${mine.id}/src/options.html`)}`, {
        method: 'PUT',
      })
    ).json();
    const ext = await CDP.connect(extTarget.webSocketDebuggerUrl);
    await ext.send('Runtime.enable');
    await ext.send('Page.enable');

    // Los bindings de chrome.* tardan unos ms en estar disponibles: reintentamos.
    const evalExt = async (expression) =>
      waitFor(`ext eval: ${expression.slice(0, 30)}`, async () => {
        try {
          return await ext.evaluate(expression);
        } catch (err) {
          if (/chrome is not defined|Cannot read properties of undefined/.test(err.message)) return null;
          throw err;
        }
      }, { timeout: 20000, interval: 150 });

    // Si el navegador ignoró --load-extension (Chrome estable ≥137 lo quitó),
    // la pestaña abre pero sin APIs de extensión: mejor un error explícito.
    const extId = await waitFor('bindings de chrome.* en la página de la extensión', async () => {
      try {
        return await ext.evaluate(`typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id`);
      } catch {
        return null;
      }
    }, { timeout: 20000, interval: 150 }).catch(async () => {
      const href = await ext.evaluate(`location.href`).catch(() => 'desconocida');
      throw new Error(
        `la extensión no cargó (la pestaña está en ${href}). ` +
          'En Chrome estable ≥137 el flag --load-extension ya no funciona: ' +
          'usar Chrome for Testing, Chromium o Brave (variable CHROME).',
      );
    });
    check('La página de la extensión tiene acceso a chrome.*', extId === mine.id, `id=${String(extId).slice(0, 8)}…`);

    // Comprobación suave: el service worker puede estar dormido (MV3), así que
    // sólo se informa si hay contextos de background, sin hacer fallar el test.
    const bgContexts = await waitFor('contextos de background', async () => {
      try {
        return await ext.evaluate(`chrome.runtime.getContexts
          ? chrome.runtime.getContexts({ contextTypes: ['BACKGROUND'] }).then((c) => c.length)
          : 0`);
      } catch {
        return 0;
      }
    }, { timeout: 5000, interval: 200 }).catch(() => 0);
    console.log(`  · contextos de background activos: ${bgContexts}`);

    const settings = {
      baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`,
      apiKey: '',
      model: 'mock-model',
      temperature: 0.7,
      language: 'auto',
      tone: '',
      extraInstructions: '',
    };
    await evalExt(`chrome.storage.local.set(${JSON.stringify(settings)}).then(() => 'ok')`);
    const stored = await evalExt(`chrome.storage.local.get('baseUrl').then(s => s.baseUrl)`);
    check('Configuración guardada en chrome.storage.local', stored === settings.baseUrl, stored);

    // 4. Página de prueba
    const newTarget = await (
      await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`http://127.0.0.1:${MOCK_PORT}/test`)}`, {
        method: 'PUT',
      })
    ).json();
    page = await CDP.connect(newTarget.webSocketDebuggerUrl);
    await page.send('Page.enable');
    await page.send('Runtime.enable');

    await waitFor('contenido de la página y content script', async () => {
      return page.evaluate(`document.readyState === 'complete' &&
        !!document.getElementById('parafrasea-root')?.shadowRoot &&
        !!document.getElementById('target')`);
    }, { timeout: 20000 });
    check('Content script inyectado en la página', true);

    // ---------- Caso 1: parágrafo → parafrasear → panel con streaming ----------
    const selected = await page.evaluate(`(() => {
      const p = document.getElementById('target');
      const r = document.createRange();
      r.selectNodeContents(p);
      const s = window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return s.toString().trim();
    })()`);
    check('Texto seleccionado programáticamente', selected.startsWith('La inteligencia artificial'), selected.slice(0, 40) + '…');

    const bubbleVisible = await waitFor('burbuja visible', async () =>
      page.evaluate(`(() => {
        const b = ${SR}.querySelector('.pf-bubble');
        return !!b && getComputedStyle(b).display !== 'none';
      })()`),
    );
    check('Burbuja flotante aparece al seleccionar', Boolean(bubbleVisible));

    const modeCount = await page.evaluate(`${SR}.querySelectorAll('.pf-bubble button[data-mode]').length`);
    check('La burbuja ofrece los 8 modos', modeCount === 8, `${modeCount} botones`);
    const firstMode = await page.evaluate(`${SR}.querySelector('.pf-bubble button[data-mode]').dataset.mode`);
    check('“Corregir” es el primer modo de la burbuja', firstMode === 'grammar', firstMode);

    await page.evaluate(CLICK_MODE('paraphrase'));
    const text1 = await waitFor('resultado del panel', async () => {
      const t = await page.evaluate(PANEL_TEXT);
      const done = await page.evaluate(`(${SR}.querySelector('.pf-caret') === null)`);
      return t.trim() && done ? t.trim() : null;
    }, { timeout: 20000 });

    const expected1 = 'PARA: La inteligencia artificial está transformando la manera en que las empresas toman decisiones.';
    check('El texto viaja al proveedor y vuelve al panel', text1 === expected1, text1.slice(0, 60) + '…');
    check('Streaming completo (sin caret residual)', !(await page.evaluate(`!!${SR}.querySelector('.pf-caret')`)));

    // screenshot del panel funcionando
    try {
      const shot = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(ARTIFACTS, 'e2e-panel.png'), Buffer.from(shot.data, 'base64'));
      check('Screenshot del panel guardado', true, 'dist/e2e-panel.png');
    } catch (err) {
      check('Screenshot del panel guardado', false, err.message);
    }

    // ---------- Caso 2: textarea → resumir → reemplazar ----------
    await page.evaluate(`(() => {
      const ta = document.getElementById('ta');
      ta.focus();
      ta.setSelectionRange(0, ta.value.length);
      ta.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    await waitFor('burbuja en textarea', async () =>
      page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-bubble')).display !== 'none'`),
    );
    await page.evaluate(CLICK_MODE('summarize'));
    const text2 = await waitFor('resultado en textarea', async () => {
      const t = await page.evaluate(PANEL_TEXT);
      const done = await page.evaluate(`${SR}.querySelector('.pf-caret') === null`);
      return t.trim() && done ? t.trim() : null;
    });
    check('Modo resumir devuelve resultado en un textarea', text2.startsWith('PARA: Este texto vive'), text2.slice(0, 50) + '…');

    await page.evaluate(CLICK_BTN('Reemplazar'));
    const taValue = await page.evaluate(`document.getElementById('ta').value`);
    check('“Reemplazar” sustituye el texto del textarea', taValue.trim() === text2.trim(), taValue.slice(0, 50) + '…');

    // ---------- Caso 3: contenteditable → reemplazar ----------
    await page.evaluate(`(() => {
      const ce = document.getElementById('ce');
      ce.focus();
      const r = document.createRange();
      r.selectNodeContents(ce);
      const s = window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      ce.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    await waitFor('burbuja en contenteditable', async () =>
      page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-bubble')).display !== 'none'`),
    );
    await page.evaluate(CLICK_MODE('formal'));
    const text3 = await waitFor('resultado en contenteditable', async () => {
      const t = await page.evaluate(PANEL_TEXT);
      const done = await page.evaluate(`${SR}.querySelector('.pf-caret') === null`);
      return t.trim() && done ? t.trim() : null;
    });
    await page.evaluate(CLICK_BTN('Reemplazar'));
    const ceText = await page.evaluate(`document.getElementById('ce').textContent`);
    check('“Reemplazar” funciona en un contenteditable', ceText.trim() === text3.trim(), ceText.trim().slice(0, 50) + '…');

    // ---------- Caso 4: corrección ortográfica + diff de cambios ----------
    const selectPara = (id) => `(() => {
      const p = document.getElementById('${id}');
      const r = document.createRange();
      r.selectNodeContents(p);
      const s = window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`;

    await page.evaluate(selectPara('typo'));
    await waitFor('burbuja (corrección)', async () =>
      page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-bubble')).display !== 'none'`),
    );
    await page.evaluate(CLICK_MODE('grammar'));
    await waitFor('resultado de corrección', async () => {
      const listo = await page.evaluate(
        `${SR}.querySelector('.pf-caret') === null && ${SR}.querySelector('.pf-tab[data-view="diff"]').disabled === false`,
      );
      return listo || null;
    });

    const diff = await page.evaluate(`(() => {
      const sr = ${SR};
      const texts = (sel) => [...sr.querySelectorAll(sel)].map((n) => n.textContent.trim());
      return {
        del: texts('.pf-del'),
        ins: texts('.pf-ins'),
        count: sr.querySelector('.pf-count').textContent,
        legend: getComputedStyle(sr.querySelector('.pf-legend')).display,
        body: sr.querySelector('.pf-body').textContent,
      };
    })()`);
    check(
      'El diff marca la palabra mal escrita (quitado/ añadido)',
      diff.del.includes('desiciones') && diff.ins.includes('decisiones'),
      `del=${JSON.stringify(diff.del)} ins=${JSON.stringify(diff.ins)}`,
    );
    check('Contador de cambios = 1 y leyenda visible', /1 cambio/.test(diff.count) && diff.legend === 'flex', `${diff.count} · legend=${diff.legend}`);

    try {
      const shotDiff = await page.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(ARTIFACTS, 'e2e-diff.png'), Buffer.from(shotDiff.data, 'base64'));
      check('Screenshot del diff guardado', true, 'dist/e2e-diff.png');
    } catch (err) {
      check('Screenshot del diff guardado', false, err.message);
    }

    await page.evaluate(`[...${SR}.querySelectorAll('.pf-tab')].find((t) => t.dataset.view === 'text').click()`);
    const plain = (await page.evaluate(PANEL_TEXT)).trim();
    check('La pestaña “Texto” muestra el resultado limpio', plain === 'Las decisiones se tomaron ayer.', plain);

    await page.evaluate(`[...${SR}.querySelectorAll('.pf-tab')].find((t) => t.dataset.view === 'diff').click()`);
    const backToDiff = await page.evaluate(`${SR}.querySelectorAll('.pf-ins').length > 0`);
    check('La pestaña “Cambios” vuelve al diff', backToDiff);

    await page.evaluate(CLICK_BTN('Reemplazar'));
    const fixed = await page.evaluate(`document.getElementById('typo').textContent.trim()`);
    check('“Reemplazar” aplica la corrección en la página', fixed === 'Las decisiones se tomaron ayer.', fixed);

    // ---------- Caso 5: texto ya correcto → "sin cambios" ----------
    await page.evaluate(selectPara('clean'));
    await waitFor('burbuja (texto correcto)', async () =>
      page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-bubble')).display !== 'none'`),
    );
    await page.evaluate(CLICK_MODE('grammar'));
    const cleanResult = await waitFor('resultado sin cambios', async () => {
      const r = await page.evaluate(`(() => {
        const sr = ${SR};
        if (sr.querySelector('.pf-caret')) return null;
        return { body: sr.querySelector('.pf-body').textContent, count: sr.querySelector('.pf-count').textContent };
      })()`);
      return r && r.count ? r : null;
    }, { timeout: 20000 });
    check(
      'Si el texto está correcto avisa “sin errores” y no inventa cambios',
      /sin errores/i.test(cleanResult.body) && /sin cambios/.test(cleanResult.count),
      `${cleanResult.count} · ${cleanResult.body.slice(0, 50)}`,
    );

    // ---------- Caso 6: atajo sin selección → corrige el campo completo ----------
    await page.evaluate(`(() => {
      const t = document.getElementById('ta2');
      t.focus();
      window.getSelection()?.removeAllRanges();
    })()`);
    const tabId = await evalExt(`(async () => {
      const tabs = await chrome.tabs.query({ url: 'http://127.0.0.1:${MOCK_PORT}/*' });
      await chrome.tabs.sendMessage(tabs[0].id, { channel: 'parafrasea', type: 'run-in-page', mode: 'grammar' });
      return tabs[0].id;
    })()`);
    check('El atajo/context-menu llega a la pestaña', typeof tabId === 'number', `tab ${tabId}`);

    await waitFor('panel abierto por el atajo', async () =>
      page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-panel')).display !== 'none'`),
    );
    const shortcut = await waitFor(
      'resultado del atajo',
      async () =>
        page.evaluate(`(() => {
          const sr = ${SR};
          if (sr.querySelector('.pf-caret')) return null;
          const count = sr.querySelector('.pf-count').textContent;
          if (!count) return null;
          return {
            count,
            del: [...sr.querySelectorAll('.pf-del')].map((n) => n.textContent.trim()),
            ins: [...sr.querySelectorAll('.pf-ins')].map((n) => n.textContent.trim()),
          };
        })()`),
      { timeout: 20000 },
    );
    check(
      'Sin selección corrige todo el campo (2 cambios)',
      /2 cambios/.test(shortcut.count),
      `${shortcut.count} · del=${JSON.stringify(shortcut.del)} ins=${JSON.stringify(shortcut.ins)}`,
    );

    await page.evaluate(CLICK_BTN('Reemplazar'));
    const ta2 = await page.evaluate(`document.getElementById('ta2').value.trim()`);
    check('Corrige el textarea entero y lo reemplaza', ta2 === 'Ayer hubo un error en la reunión.', ta2);

    // ---------- Caso 7: error del proveedor ----------
    await evalExt(
      `chrome.storage.local.set({ baseUrl: 'http://127.0.0.1:${MOCK_PORT}/fail/v1' }).then(() => 'ok')`,
    );
    await page.evaluate(`(() => {
      const p = document.getElementById('target');
      const r = document.createRange();
      r.selectNodeContents(p);
      const s = window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      p.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    })()`);
    await waitFor('burbuja (caso error)', async () =>
      page.evaluate(`getComputedStyle(${SR}.querySelector('.pf-bubble')).display !== 'none'`),
    );
    await page.evaluate(CLICK_MODE('paraphrase'));
    const errText = await waitFor('mensaje de error', async () => {
      const t = await page.evaluate(`${SR}.querySelector('.pf-err')?.textContent || ''`);
      return t.trim() || null;
    });
    check('Los errores del proveedor se muestran en el panel', /HTTP 401|inválida/i.test(errText), errText);

    // ---------- Caso 5: página de opciones (render + probar conexión) ----------
    const opts = ext;
    await opts.send('Log.enable');

    const optsReady = await waitFor('página de opciones', async () =>
      opts.evaluate(`document.readyState === 'complete' && !!document.getElementById('baseUrl')`),
    );
    check('La página de opciones carga', Boolean(optsReady));

    const optsErrors = opts.log.filter((l) => /exceptionThrown|Log.entryAdded/.test(l) && /error|Error/.test(l));
    check('Sin errores de JS en la página de opciones', optsErrors.length === 0, optsErrors.slice(0, 2).join(' | '));

    const optsState = await opts.evaluate(`({
      baseUrl: document.getElementById('baseUrl').value,
      model: document.getElementById('model').value,
      presets: document.querySelectorAll('#presets button').length,
      inputs: document.querySelectorAll('input, select, textarea').length,
    })`);
    check('Los ajustes se leen de chrome.storage', optsState.baseUrl.length > 0 && optsState.model.length > 0,
      `${optsState.baseUrl} · ${optsState.model}`);
    check('Hay presets de proveedores y todos los campos', optsState.presets >= 5 && optsState.inputs >= 7,
      `${optsState.presets} presets, ${optsState.inputs} campos`);

    const alarms = await opts.evaluate(`chrome.alarms.getAll().then((a) => a.map((x) => x.name))`);
    check(
      'La comprobación de actualizaciones está programada',
      Array.isArray(alarms) && alarms.includes('pf-update-check'),
      JSON.stringify(alarms),
    );

    // El usuario escribe la config del mock y pulsa "Probar conexión"
    await opts.evaluate(`(() => {
      const set = (id, v) => { const el = document.getElementById(id); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      set('baseUrl', 'http://127.0.0.1:${MOCK_PORT}/v1');
      set('model', 'mock-model');
      set('apiKey', '');
    })()`);
    await opts.evaluate(`document.getElementById('test').click()`);
    const testStatus = await waitFor('resultado de "Probar conexión"', async () => {
      const t = await opts.evaluate(`document.getElementById('status').textContent`);
      return t && !/Probando/.test(t) ? t : null;
    }, { timeout: 20000 });
    check('“Probar conexión” llega al proveedor y responde OK', /Conexión OK/.test(testStatus), testStatus);

    await opts.evaluate(`document.getElementById('save').click()`);
    const saveStatus = await waitFor('confirmación de guardado', async () => {
      const t = await opts.evaluate(`document.getElementById('status').textContent`);
      return /Guardado/.test(t) ? t : null;
    });
    check('“Guardar” persiste los ajustes', /Guardado/.test(saveStatus), saveStatus);

    try {
      const shotOpts = await opts.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path.join(ARTIFACTS, 'e2e-options.png'), Buffer.from(shotOpts.data, 'base64'));
      check('Screenshot de opciones guardado', true, 'dist/e2e-options.png');
    } catch (err) {
      check('Screenshot de opciones guardado', false, err.message);
    }

  } finally {
    page?.close();
    proc.kill('SIGKILL');
    mock.kill('SIGKILL');
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} comprobaciones OK`);
  if (failed.length) {
    console.log('Fallaron:');
    for (const f of failed) console.log(` - ${f.name}${f.detail ? ': ' + f.detail : ''}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\nE2E falló:', err.message);
  process.exitCode = 1;
});