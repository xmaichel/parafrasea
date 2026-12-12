import { DEFAULTS } from './storage.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['baseUrl', 'apiKey', 'model', 'temperature', 'language', 'tone', 'extraInstructions'];

function setStatus(text, kind) {
  const s = $('status');
  s.textContent = text;
  s.className = 'status' + (kind ? ' ' + kind : '');
}

async function load() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  const settings = { ...DEFAULTS, ...stored };
  for (const key of FIELDS) {
    const input = $(key);
    if (!input) continue;
    input.value = settings[key] ?? '';
  }
  $('autoReload').checked = settings.autoReload !== false;
  $('version').textContent = `Versión instalada: ${chrome.runtime.getManifest().version}`;
}

function read() {
  const out = {};
  for (const key of FIELDS) {
    const input = $(key);
    if (!input) continue;
    out[key] = key === 'temperature' ? Number(input.value) : input.value.trim();
  }
  out.autoReload = $('autoReload').checked;
  return out;
}

document.addEventListener('DOMContentLoaded', () => {
  load();

  $('presets').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-base]');
    if (!btn) return;
    $('baseUrl').value = btn.dataset.base;
    $('model').value = btn.dataset.model;
    setStatus('Preset aplicado. Guarda para confirmar.', 'ok');
  });

  $('save').addEventListener('click', async () => {
    const values = read();
    if (!values.baseUrl) return setStatus('Falta la URL base', 'err');
    if (!values.model) return setStatus('Falta el modelo', 'err');
    await chrome.storage.local.set(values);
    setStatus('Guardado ✓', 'ok');
    setTimeout(() => setStatus(''), 1800);
  });

  $('checkUpdate').addEventListener('click', async () => {
    const btn = $('checkUpdate');
    btn.disabled = true;
    setStatus('Buscando…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'check-update' });
      if (res?.reloading) setStatus(`Aplicando versión ${res.reloading}… la extensión se recarga`, 'ok');
      else if (res?.upToDate) setStatus(`Ya estás en la última (${res.upToDate})`, 'ok');
      else if (res?.available) setStatus(`Versión ${res.available} disponible: pulsa otra vez para aplicarla`, 'ok');
      else if (res?.skipped) setStatus(`Sin cambios: ${res.skipped}`, 'ok');
      else setStatus(res?.error || 'No se pudo comprobar', 'err');
    } catch (err) {
      setStatus(err?.message || 'No se pudo comprobar', 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('test').addEventListener('click', async () => {
    const btn = $('test');
    btn.disabled = true;
    setStatus('Probando…');
    try {
      const res = await chrome.runtime.sendMessage({ type: 'test-connection', settings: read() });
      if (res?.ok) setStatus(`Conexión OK · ${res.model} respondió "${res.sample}"`, 'ok');
      else setStatus(res?.error || 'Falló la conexión', 'err');
    } catch (err) {
      setStatus(err?.message || 'Falló la conexión', 'err');
    } finally {
      btn.disabled = false;
    }
  });
});