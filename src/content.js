// Content script: burbuja flotante al seleccionar + panel de resultado con streaming.
// Toda la UI vive en un Shadow DOM para que el CSS de la página no la rompa.

(() => {
  if (window.__parafraseaInjected) return;
  window.__parafraseaInjected = true;

  const CHANNEL = 'parafrasea';
  const TOOLBAR_MODES = [
    { id: 'grammar', label: 'Corregir' },
    { id: 'fluency', label: 'Redacción' },
    { id: 'formal', label: 'Formal' },
    { id: 'simple', label: 'Simple' },
    { id: 'shorten', label: 'Acortar' },
    { id: 'expand', label: 'Alargar' },
    { id: 'summarize', label: 'Resumir' },
    { id: 'paraphrase', label: 'Parafrasear' },
  ];

  const MODE_LABEL = Object.fromEntries(TOOLBAR_MODES.map((m) => [m.id, m.label]));

  const state = {
    text: '',
    mode: 'grammar',
    range: null,
    target: null,
    inputStart: 0,
    inputEnd: 0,
    requestId: null,
    output: '',
    ops: null,
    view: 'diff', // 'diff' = ver qué cambió, 'text' = ver el resultado limpio
    busy: false,
  };

  const nodes = {};
  let host = null;
  let root = null;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .pf-bubble, .pf-panel {
      position: fixed;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.45;
      color: #111827;
      pointer-events: auto;
    }
    .pf-bubble {
      display: flex; align-items: center; gap: 2px;
      padding: 4px; border-radius: 10px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      box-shadow: 0 6px 24px rgba(15, 23, 42, .16), 0 2px 6px rgba(15, 23, 42, .08);
      max-width: min(92vw, 640px);
      overflow-x: auto;
      scrollbar-width: none;
      z-index: 2147483646;
    }
    .pf-bubble::-webkit-scrollbar { display: none; }
    .pf-bubble button {
      all: unset;
      cursor: pointer;
      padding: 6px 9px;
      border-radius: 7px;
      white-space: nowrap;
      color: #374151;
      font: inherit;
      font-weight: 500;
    }
    .pf-bubble button:hover { background: #eef2ff; color: #4338ca; }
    .pf-bubble button:focus-visible { outline: 2px solid #6366f1; outline-offset: 1px; }
    .pf-bubble .pf-logo {
      display: flex; align-items: center; justify-content: center;
      width: 24px; height: 24px; margin: 0 2px 0 4px;
      border-radius: 6px;
      background: linear-gradient(135deg, #6366f1, #8b5cf6);
      color: #fff; font-weight: 700; font-size: 12px;
      user-select: none; cursor: default;
    }

    .pf-panel {
      width: min(440px, calc(100vw - 24px));
      max-height: min(60vh, 460px);
      display: flex; flex-direction: column;
      border-radius: 12px;
      background: #ffffff;
      border: 1px solid #e5e7eb;
      box-shadow: 0 18px 48px rgba(15, 23, 42, .20), 0 4px 12px rgba(15, 23, 42, .10);
      overflow: hidden;
      z-index: 2147483647;
    }
    .pf-head {
      display: flex; align-items: center; gap: 8px;
      padding: 10px 12px;
      border-bottom: 1px solid #f1f5f9;
      background: #fafafa;
    }
    .pf-dot { width: 8px; height: 8px; border-radius: 50%; background: linear-gradient(135deg, #6366f1, #8b5cf6); }
    .pf-title { font-weight: 600; font-size: 13px; flex: 1; }
    .pf-x {
      all: unset; cursor: pointer; width: 24px; height: 24px; border-radius: 6px;
      display: flex; align-items: center; justify-content: center;
      color: #6b7280; font-size: 16px; line-height: 1;
    }
    .pf-x:hover { background: #f1f5f9; color: #111827; }

    .pf-tabs { display: flex; gap: 2px; background: #f1f5f9; border-radius: 7px; padding: 2px; }
    .pf-tab {
      all: unset; cursor: pointer;
      font: inherit; font-size: 11px; font-weight: 600;
      padding: 3px 8px; border-radius: 5px;
      color: #64748b;
    }
    .pf-tab[aria-selected="true"] { background: #fff; color: #4338ca; box-shadow: 0 1px 2px rgba(15,23,42,.10); }
    .pf-tab:disabled { opacity: .4; cursor: default; }

    .pf-ins { background: #dcfce7; color: #14532d; border-radius: 3px; padding: 0 1px; }
    .pf-del { background: #fee2e2; color: #991b1b; text-decoration: line-through; border-radius: 3px; padding: 0 1px; }
    .pf-nochange { color: #15803d; font-style: normal; font-size: 13px; margin-bottom: 6px; }
    .pf-legend { display: flex; gap: 10px; font-size: 10.5px; color: #94a3b8; padding: 0 12px 6px; }
    .pf-legend span::before { content: "■"; margin-right: 3px; }
    .pf-legend .l-del::before { color: #fca5a5; }
    .pf-legend .l-ins::before { color: #86efac; }

    .pf-body {
      padding: 12px;
      overflow-y: auto;
      flex: 1;
      min-height: 56px;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 14px;
      color: #1f2937;
    }
    .pf-body.is-empty { color: #6b7280; font-style: italic; }
    .pf-err { color: #b91c1c; font-style: normal; }
    .pf-caret {
      display: inline-block; width: 2px; height: 14px; background: #6366f1;
      vertical-align: -2px; margin-left: 1px; animation: pf-blink 1s steps(2) infinite;
    }
    @keyframes pf-blink { 50% { opacity: 0; } }

    .pf-foot {
      display: flex; align-items: center; gap: 6px;
      padding: 8px 10px;
      border-top: 1px solid #f1f5f9;
      background: #fafafa;
    }
    .pf-foot .pf-spacer { flex: 1; }
    .pf-btn {
      all: unset; cursor: pointer;
      padding: 6px 10px; border-radius: 7px;
      font: inherit; font-weight: 500; font-size: 12px;
      color: #374151; background: #fff; border: 1px solid #e5e7eb;
      white-space: nowrap;
    }
    .pf-btn:hover:not(:disabled) { background: #f8fafc; border-color: #d1d5db; }
    .pf-btn:disabled { opacity: .45; cursor: not-allowed; }
    .pf-btn.primary {
      background: #4f46e5; border-color: #4f46e5; color: #fff;
    }
    .pf-btn.primary:hover:not(:disabled) { background: #4338ca; border-color: #4338ca; }
    .pf-count { font-size: 11px; color: #9ca3af; }
  `;

  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function ensureUI() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'parafrasea-root';
    host.style.cssText = 'all:initial; position:fixed; inset:0; pointer-events:none; z-index:2147483647;';
    root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);

    // Evita que al pulsar la UI se pierda la selección de la página.
    root.addEventListener('mousedown', (e) => {
      const t = e.target;
      if (t instanceof Element && t.closest('button')) e.preventDefault();
      if (t instanceof Element && t.closest('.pf-panel')) e.preventDefault();
    });

    document.documentElement.appendChild(host);
  }

  // ---------- Burbuja ----------

  function hideBubble() {
    if (nodes.bubble) nodes.bubble.style.display = 'none';
  }

  function bubbleNode() {
    if (nodes.bubble) return nodes.bubble;
    const bubble = h('div', 'pf-bubble');
    bubble.style.display = 'none';
    const logo = h('div', 'pf-logo', 'P');
    logo.title = 'Parafrasea';
    bubble.appendChild(logo);
    for (const m of TOOLBAR_MODES) {
      const b = h('button', null, m.label);
      b.type = 'button';
      b.dataset.mode = m.id;
      b.addEventListener('click', () => {
        hideBubble();
        startRewrite(m.id);
      });
      bubble.appendChild(b);
    }
    root.appendChild(bubble);
    nodes.bubble = bubble;
    return bubble;
  }

  function showBubble(rect) {
    const bubble = bubbleNode();
    bubble.style.display = 'flex';
    bubble.style.visibility = 'hidden';
    bubble.style.top = '0px';
    bubble.style.left = '0px';
    const w = bubble.offsetWidth;
    const hgt = bubble.offsetHeight;
    let left = rect.left + rect.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = rect.bottom + 8;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, rect.top - hgt - 8);
    bubble.style.left = `${Math.round(left)}px`;
    bubble.style.top = `${Math.round(top)}px`;
    bubble.style.visibility = 'visible';
  }

  // ---------- Panel ----------

  function panelNode() {
    if (nodes.panel) return nodes.panel;

    const panel = h('div', 'pf-panel');
    panel.style.display = 'none';

    const head = h('div', 'pf-head');
    const dot = h('div', 'pf-dot');
    const title = h('div', 'pf-title', 'Corregir');
    const tabs = h('div', 'pf-tabs');
    const tabDiff = h('button', 'pf-tab', 'Cambios');
    tabDiff.type = 'button';
    tabDiff.dataset.view = 'diff';
    const tabText = h('button', 'pf-tab', 'Texto');
    tabText.type = 'button';
    tabText.dataset.view = 'text';
    for (const tab of [tabDiff, tabText]) {
      tab.addEventListener('click', () => {
        state.view = tab.dataset.view;
        syncTabs();
        renderResult();
      });
    }
    tabs.append(tabDiff, tabText);
    tabDiff.disabled = true;
    tabText.disabled = true;

    const x = h('button', 'pf-x', '×');
    x.type = 'button';
    x.title = 'Cerrar (Esc)';
    x.addEventListener('click', closePanel);
    head.append(dot, title, tabs, x);

    const body = h('div', 'pf-body is-empty', 'Escribiendo…');
    const legend = h('div', 'pf-legend');
    const lDel = h('span', 'l-del', 'quitado');
    const lIns = h('span', 'l-ins', 'añadido');
    legend.append(lDel, lIns);
    legend.style.display = 'none';
    const foot = h('div', 'pf-foot');
    const copy = h('button', 'pf-btn', 'Copiar');
    copy.type = 'button';
    const replace = h('button', 'pf-btn primary', 'Reemplazar');
    replace.type = 'button';
    const again = h('button', 'pf-btn', 'Otra vez');
    again.type = 'button';
    const count = h('span', 'pf-count', '');
    const spacer = h('div', 'pf-spacer');
    foot.append(copy, replace, again, spacer, count);

    copy.addEventListener('click', async () => {
      if (!state.output) return;
      try {
        await navigator.clipboard.writeText(state.output);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = state.output;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      copy.textContent = '¡Copiado!';
      setTimeout(() => (copy.textContent = 'Copiar'), 1200);
    });

    replace.addEventListener('click', () => {
      if (!state.output) return;
      const ok = replaceSelection(state.output);
      if (ok) closePanel();
    });

    again.addEventListener('click', () => startRewrite(state.mode));

    panel.append(head, body, legend, foot);
    root.appendChild(panel);

    nodes.panel = panel;
    nodes.title = title;
    nodes.body = body;
    nodes.tabs = tabs;
    nodes.tabDiff = tabDiff;
    nodes.tabText = tabText;
    nodes.legend = legend;
    nodes.copy = copy;
    nodes.replace = replace;
    nodes.again = again;
    nodes.count = count;
    return panel;
  }

  function positionPanel(rect) {
    const panel = nodes.panel;
    panel.style.visibility = 'hidden';
    panel.style.display = 'flex';
    const w = panel.offsetWidth;
    const hgt = panel.offsetHeight;
    let left = rect.left;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = rect.bottom + 10;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, rect.top - hgt - 10);
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.visibility = 'visible';
  }

  function closePanel() {
    if (state.requestId) {
      chrome.runtime.sendMessage({ type: 'cancel', requestId: state.requestId }).catch(() => {});
      state.requestId = null;
    }
    state.busy = false;
    if (nodes.panel) nodes.panel.style.display = 'none';
    nodes.body.textContent = '';
  }

  function syncTabs() {
    for (const tab of nodes.tabs.querySelectorAll('.pf-tab')) {
      const active = tab.dataset.view === state.view && !tab.disabled;
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  // Mientras llega el streaming sólo se puede pintar texto plano.
  function renderStreaming() {
    const body = nodes.body;
    body.textContent = '';
    body.classList.toggle('is-empty', !state.output);
    body.appendChild(document.createTextNode(state.output || 'Escribiendo'));
    body.appendChild(h('span', 'pf-caret'));
    nodes.count.textContent = '';
    if (nodes.legend) nodes.legend.style.display = 'none';
  }

  function computeOps() {
    const api = window.__pfDiff;
    state.ops = api ? api.diffWords(state.text, state.output) : null;
    // Sin diferencias → arreglo vacío (el panel muestra "sin cambios").
    if (Array.isArray(state.ops) && state.ops.every((op) => op.type === 'eq')) state.ops = [];
    return state.ops;
  }

  // Pinta el resultado según la vista activa: "cambios" (diff) o "texto" limpio.
  function renderResult() {
    const body = nodes.body;
    body.textContent = '';
    body.classList.remove('is-empty');

    const hasOps = Array.isArray(state.ops);
    if (nodes.tabDiff) {
      nodes.tabDiff.disabled = !hasOps;
      nodes.tabText.disabled = !state.output;
      syncTabs();
    }

    if (!state.output) {
      if (nodes.legend) nodes.legend.style.display = 'none';
      nodes.count.textContent = '';
      return;
    }

    if (state.view === 'diff' && hasOps) {
      const changes = window.__pfDiff.countChanges(state.ops);
      if (nodes.legend) nodes.legend.style.display = changes ? 'flex' : 'none';
      if (!changes) {
        body.appendChild(h('div', 'pf-nochange', '✓ Sin errores detectados: el texto ya está correcto.'));
      }
      for (const op of state.ops) {
        if (op.type === 'eq') body.appendChild(document.createTextNode(op.value));
        else body.appendChild(h('span', op.type === 'ins' ? 'pf-ins' : 'pf-del', op.value));
      }
      nodes.count.textContent = changes
        ? `${changes} ${changes === 1 ? 'cambio' : 'cambios'}`
        : 'sin cambios';
      return;
    }

    if (nodes.legend) nodes.legend.style.display = 'none';
    body.appendChild(document.createTextNode(state.output));
    const words = state.output.trim() ? state.output.trim().split(/\s+/).length : 0;
    nodes.count.textContent = `${words} palabras`;
  }

  function showError(msg) {
    const body = nodes.body;
    body.textContent = '';
    const p = h('div', 'pf-err', msg);
    body.appendChild(p);
    state.output = '';
    state.ops = null;
    if (nodes.legend) nodes.legend.style.display = 'none';
    if (nodes.tabDiff) {
      nodes.tabDiff.disabled = true;
      nodes.tabText.disabled = true;
      syncTabs();
    }
    nodes.copy.disabled = true;
    nodes.replace.disabled = true;
    nodes.again.disabled = false;
    nodes.count.textContent = '';
  }

  // ---------- Reescritura ----------

  function newRequestId() {
    return `r${Date.now()}${Math.random().toString(36).slice(2, 7)}`;
  }

  function startRewrite(mode) {
    if (!state.text) return;
    state.mode = mode;
    state.output = '';
    state.busy = true;
    state.requestId = newRequestId();

    ensureUI();
    const panel = panelNode();
    nodes.title.textContent = MODE_LABEL[mode] || 'Corregir';
    nodes.body.classList.remove('is-empty');
    state.ops = null;
    if (nodes.tabDiff) {
      nodes.tabDiff.disabled = true;
      nodes.tabText.disabled = true;
      syncTabs();
    }
    nodes.copy.disabled = true;
    nodes.replace.disabled = true;
    nodes.again.disabled = true;
    renderStreaming();

    const rect = state.range ? state.range.getBoundingClientRect() : { left: 40, top: 80, bottom: 100, width: 0 };
    positionPanel(rect);

    chrome.runtime
      .sendMessage({
        type: 'rewrite',
        requestId: state.requestId,
        payload: { text: state.text, mode },
      })
      .catch((err) => {
        if (!String(err?.message || '').includes('Receiving end does not exist')) {
          showError('No se pudo contactar la extensión. Recarga la página.');
        }
      });
  }

  function finishRewrite() {
    state.busy = false;
    nodes.again.disabled = false;
    nodes.copy.disabled = !state.output;
    nodes.replace.disabled = !state.output;
  }

  // ---------- Reemplazo en la página ----------

  function replaceSelection(text) {
    const t = state.target;
    try {
      if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && /^(text|search|url|email|tel)$/i.test(t.type)))) {
        t.focus();
        if (typeof t.setSelectionRange === 'function') t.setSelectionRange(state.inputStart, state.inputEnd);
        const ok = document.execCommand('insertText', false, text);
        if (!ok) {
          const v = t.value;
          t.value = v.slice(0, state.inputStart) + text + v.slice(state.inputEnd);
          t.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return true;
      }
      if (state.range) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(state.range);
        const ok = document.execCommand('insertText', false, text);
        if (!ok) {
          state.range.deleteContents();
          state.range.insertNode(document.createTextNode(text));
        }
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  // ---------- Selección ----------

  function currentSelection() {
    const sel = window.getSelection();
    const active = document.activeElement;
    const isField =
      active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && /^(text|search|url|email|tel)$/i.test(active.type)));

    if (isField && typeof active.selectionStart === 'number' && active.selectionEnd > active.selectionStart) {
      return {
        text: active.value.slice(active.selectionStart, active.selectionEnd),
        range: null,
        target: active,
        inputStart: active.selectionStart,
        inputEnd: active.selectionEnd,
        rect: active.getBoundingClientRect(),
      };
    }

    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const text = sel.toString();
    if (!text || !text.trim()) return null;
    const range = sel.getRangeAt(0).cloneRange();
    return {
      text,
      range,
      target: null,
      inputStart: 0,
      inputEnd: 0,
      rect: range.getBoundingClientRect(),
    };
  }

  // Campo activo completo (sin selección): permite corregir todo un textarea o
  // editor con el atajo de teclado, sin tener que seleccionar el texto a mano.
  function wholeFieldSelection() {
    const active = document.activeElement;
    if (!active) return null;

    const isTextField =
      active.tagName === 'TEXTAREA' ||
      (active.tagName === 'INPUT' && /^(text|search|url|email|tel)$/i.test(active.type));

    if (isTextField) {
      const value = active.value || '';
      if (!value.trim()) return null;
      return {
        text: value,
        range: null,
        target: active,
        inputStart: 0,
        inputEnd: value.length,
        rect: active.getBoundingClientRect(),
      };
    }

    if (active.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(active);
      const text = range.toString();
      if (!text.trim()) return null;
      return {
        text,
        range: range.cloneRange(),
        target: null,
        inputStart: 0,
        inputEnd: 0,
        rect: active.getBoundingClientRect(),
      };
    }

    return null;
  }

  function onMouseUp(e) {
    // Ignora eventos originados en nuestra propia UI (Shadow DOM re-targeting → host).
    if (host && (e.target === host || host.contains(e.target))) return;

    setTimeout(() => {
      const current = currentSelection();
      if (!current) {
        hideBubble();
        return;
      }
      const t = current.text.trim();
      if (t.length < 3 || t.length > 15000) {
        hideBubble();
        return;
      }
      state.text = t;
      state.range = current.range;
      state.target = current.target;
      state.inputStart = current.inputStart;
      state.inputEnd = current.inputEnd;
      if (!nodes.bubble) ensureUI();
      showBubble(current.rect);
    }, 10);
  }

  // ---------- Mensajes del background ----------

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.channel !== CHANNEL) return;

    if (msg.type === 'run-in-page') {
      let current = currentSelection();
      if (!current) current = wholeFieldSelection(); // atajo sin selección: todo el campo
      if (!current) return;
      if (current.text.length > 15000) return;
      state.text = current.text.trim();
      state.range = current.range;
      state.target = current.target;
      state.inputStart = current.inputStart;
      state.inputEnd = current.inputEnd;
      ensureUI();
      hideBubble();
      startRewrite(msg.mode || 'grammar');
      return;
    }

    if (msg.requestId !== state.requestId) return;

    if (msg.type === 'delta') {
      state.output += msg.delta;
      renderStreaming();
      nodes.body.scrollTop = nodes.body.scrollHeight;
    } else if (msg.type === 'done') {
      state.output = msg.text || state.output;
      computeOps();
      renderResult();
      finishRewrite();
      sendResponse?.({ ok: true });
    } else if (msg.type === 'error') {
      showError(msg.error || 'Error desconocido');
      state.requestId = null;
      finishRewrite();
    } else if (msg.type === 'aborted') {
      finishRewrite();
    }
  });

  // ---------- Eventos globales ----------

  document.addEventListener('mouseup', onMouseUp, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideBubble();
      if (nodes.panel && nodes.panel.style.display !== 'none') closePanel();
    }
  });

  window.addEventListener('scroll', hideBubble, true);
  window.addEventListener('resize', hideBubble);

  ensureUI();
})();