// Service worker: guarda la configuración y llama al proveedor de LLM.
// El content script NUNCA ve la API key: sólo pide "reescribe este texto".

import { buildMessages, cleanOutput } from './lib/prompts.js';
import { buildBody, buildHeaders, joinUrl, SSEParser, extractFull, errorFromResponse } from './lib/api.js';
import { isNewer } from './lib/version.js';
import { DEFAULTS } from './storage.js';

const inflight = new Map(); // requestId -> AbortController

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

function notify(tabId, requestId, msg) {
  const payload = { ...msg, requestId, channel: 'parafrasea' };
  // El tab puede haberse cerrado o navegado: el callback de sendMessage lo reporta, no es fatal.
  chrome.tabs.sendMessage(tabId, payload).catch(() => {});
}

async function runRewrite({ text, mode }, tabId, requestId) {
  if (!tabId) return;
  if (typeof text !== 'string' || !text.trim()) {
    notify(tabId, requestId, { type: 'error', error: 'No hay texto para reescribir.' });
    return;
  }

  const settings = await getSettings();
  const controller = new AbortController();
  inflight.set(requestId, controller);

  try {
    const url = joinUrl(settings.baseUrl);
    const headers = buildHeaders({ apiKey: settings.apiKey, baseUrl: settings.baseUrl });
    const body = buildBody({
      model: settings.model,
      messages: buildMessages({
        text: text.slice(0, 12000),
        mode,
        language: settings.language,
        tone: settings.tone,
        extraInstructions: settings.extraInstructions,
      }),
      temperature: Number(settings.temperature) || 0.7,
      stream: true,
    });

    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errorFromResponse(res.status, errText));
    }

    const contentType = res.headers.get('content-type') || '';
    let acc = '';

    if (contentType.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SSEParser();

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunkText = decoder.decode(value, { stream: true });
        for (const delta of parser.push(chunkText)) {
          acc += delta;
          notify(tabId, requestId, { type: 'delta', delta });
        }
      }
      // Resto del buffer (línea final sin salto)
      for (const delta of parser.push('\n')) {
        acc += delta;
        notify(tabId, requestId, { type: 'delta', delta });
      }
    } else {
      const json = await res.json();
      acc = extractFull(json);
      if (acc) notify(tabId, requestId, { type: 'delta', delta: acc });
    }

    notify(tabId, requestId, { type: 'done', text: cleanOutput(acc) });
  } catch (err) {
    if (err?.name === 'AbortError') {
      notify(tabId, requestId, { type: 'aborted' });
    } else {
      notify(tabId, requestId, { type: 'error', error: err?.message || 'Error desconocido' });
    }
  } finally {
    inflight.delete(requestId);
  }
}

async function testConnection(settings) {
  try {
    const url = joinUrl(settings.baseUrl);
    const headers = buildHeaders({ apiKey: settings.apiKey, baseUrl: settings.baseUrl });
    const body = buildBody({
      model: settings.model,
      messages: [
        { role: 'system', content: 'Responde sólo con la palabra OK.' },
        { role: 'user', content: 'ping' },
      ],
      temperature: 0,
      stream: false,
      maxTokens: 5,
    });
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return { ok: false, error: errorFromResponse(res.status, errText) };
    }
    const json = await res.json();
    const sample = cleanOutput(extractFull(json));
    return { ok: true, model: settings.model, sample: sample.slice(0, 40) };
  } catch (err) {
    return { ok: false, error: err?.message || 'Error desconocido' };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'rewrite') {
    const tabId = sender?.tab?.id;
    runRewrite(msg.payload || {}, tabId, msg.requestId);
    return; // respuesta asíncrona vía tabs.sendMessage
  }

  if (msg.type === 'cancel') {
    inflight.get(msg.requestId)?.abort();
    return;
  }

  if (msg.type === 'test-connection') {
    testConnection(msg.settings || DEFAULTS).then(sendResponse);
    return true; // canal abierto para respuesta asíncrona
  }

  if (msg.type === 'open-options') {
    chrome.runtime.openOptionsPage();
    return;
  }

  if (msg.type === 'check-update') {
    checkForUpdate({ force: true, deferReloadMs: 400 }).then(sendResponse);
    return true;
  }
});

// ---- Menú contextual y atajo de teclado ----

function triggerRewrite(tab, mode = 'grammar') {
  if (!tab?.id) return;
  chrome.tabs
    .sendMessage(tab.id, { channel: 'parafrasea', type: 'run-in-page', mode })
    .catch(() => {});
}

const MENU = [
  { id: 'parafrasea-grammar', title: 'Corregir ortografía y gramática', mode: 'grammar' },
  { id: 'parafrasea-fluency', title: 'Mejorar redacción', mode: 'fluency' },
  { id: 'parafrasea-paraphrase', title: 'Parafrasear', mode: 'paraphrase' },
  { id: 'parafrasea-summarize', title: 'Resumir', mode: 'summarize' },
];

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    for (const { id, title } of MENU) {
      chrome.contextMenus.create({ id, title, contexts: ['selection'] });
    }
  });
}

chrome.runtime.onInstalled.addListener(createMenus);
chrome.runtime.onStartup.addListener(createMenus);

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const entry = MENU.find((m) => m.id === info.menuItemId);
  if (entry) triggerRewrite(tab, entry.mode);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'rewrite-selection') triggerRewrite(tab, 'grammar');
});

// ---- Auto-actualización (extensiones sin empaquetar no se actualizan solas) ----
//
// Flujo: un script en el equipo del usuario sincroniza los archivos (git pull o
// descarga de la release) y esta comprobación recarga la extensión desde disco
// cuando la versión publicada es mayor que la que está corriendo.

const UPDATE_MANIFEST_URL = 'https://raw.githubusercontent.com/xmaichel/parafrasea/main/manifest.json';
const UPDATE_ALARM = 'pf-update-check';

export async function checkForUpdate({ force = false, deferReloadMs = 0 } = {}) {
  const { autoReload } = await chrome.storage.local.get({ autoReload: true });

  const own = chrome.runtime.getManifest().version;
  try {
    const res = await fetch(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return { skipped: `HTTP ${res.status}` };
    const remote = (await res.json())?.version;
    if (!isNewer(remote, own)) {
      await chrome.action.setBadgeText({ text: '' });
      return { upToDate: own, remote };
    }

    // Aviso visible aunque la recarga automática esté desactivada.
    await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
    await chrome.action.setBadgeText({ text: '↑' });
    await chrome.action.setTitle({ title: `Parafrasea ${remote} lista para aplicar` });

    if (force === false && autoReload === false) return { available: remote };

    // Evita bucles si el disco todavía no tiene los archivos nuevos.
    const { reloadedFor } = await chrome.storage.local.get({ reloadedFor: null });
    if (reloadedFor === remote) return { skipped: `ya se intentó ${remote}` };

    await chrome.storage.local.set({ reloadedFor: remote });
    // Pulsando el botón se responde antes de recargar (si no, el mensaje se corta).
    if (deferReloadMs > 0) setTimeout(() => chrome.runtime.reload(), deferReloadMs);
    else chrome.runtime.reload();
    return { reloading: remote };
  } catch (err) {
    return { error: err?.message || 'sin red' };
  }
}

chrome.alarms.create(UPDATE_ALARM, { delayInMinutes: 1, periodInMinutes: 60 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_ALARM) checkForUpdate();
});
chrome.runtime.onStartup.addListener(() => checkForUpdate());
chrome.action.setBadgeText({ text: '' });