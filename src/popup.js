import { DEFAULTS } from './storage.js';

const $ = (id) => document.getElementById(id);

function render(settings) {
  const configured = Boolean(settings.apiKey) || /localhost|127\.0\.0\.1/.test(settings.baseUrl);
  $('model').textContent = `${settings.model} · ${new URL(settings.baseUrl).host}`;
  const s = $('state');
  if (configured) {
    s.className = 'state ok';
    s.textContent = 'Listo. Selecciona texto en cualquier página.';
  } else {
    s.className = 'state err';
    s.textContent = 'Falta la API key. Abre Ajustes para configurarla.';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const settings = { ...DEFAULTS, ...(await chrome.storage.local.get(DEFAULTS)) };
  render(settings);

  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

  $('test').addEventListener('click', async () => {
    const s = $('state');
    s.className = 'state';
    s.textContent = 'Probando…';
    try {
      const res = await chrome.runtime.sendMessage({ type: 'test-connection', settings });
      if (res?.ok) {
        s.className = 'state ok';
        s.textContent = `Conexión OK · ${res.model}`;
      } else {
        s.className = 'state err';
        s.textContent = res?.error || 'Falló la conexión';
      }
    } catch (err) {
      s.className = 'state err';
      s.textContent = err?.message || 'Falló la conexión';
    }
  });
});