# Parafrasea

Extensión de navegador (Chrome/Edge, Manifest V3) que **parafrasea, resume y cambia el tono** del texto seleccionado en cualquier página web, usando **tu propia API de LLM**. Alternativa auto-hospedada a QuillBot: sin cuenta, sin suscripción y sin que tu texto pase por servidores nuestros.

```
Selecciona texto → burbuja con modos → resultado en streaming → Copiar / Reemplazar
```

## Qué hace

- **8 modos**: parafrasear, fluidez, formal, simple, acortar, alargar, resumir, gramática.
- **Resultado en streaming** dentro de un panel flotante sobre la página (Shadow DOM: no rompe el CSS del sitio ni el sitio rompe la UI).
- **Reemplazar** el texto en la propia página: párrafos, `textarea`, `input` y editores `contenteditable` (Gmail, Notion, WordPress…).
- **Atajo** `Ctrl+Shift+Y` y **menú contextual** (clic derecho → *Parafrasear selección* / *Resumir selección*).
- **Cualquier proveedor compatible con OpenAI**: OpenAI, DeepSeek, Groq, OpenRouter, Together, LM Studio, Ollama local…
- La **API key vive sólo en `chrome.storage.local`** y la usa el service worker. El content script nunca la ve; no hay telemetría.

## Instalar (desarrollo)

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. **Cargar descomprimida** → selecciona la carpeta de este repo.
4. Clic en el icono de la extensión → **Ajustes**.
5. Elige proveedor (preset), pega tu **API key** y el **modelo**, pulsa **Probar conexión** y **Guardar**.

> Para Ollama/LM Studio en local no hace falta key: la extensión omite `Authorization` cuando el host es loopback.

## Estructura

```
parafrasea/
├── manifest.json              # MV3: permisos, content script, SW module
├── src/
│   ├── background.js          # service worker: lee ajustes, llama al LLM, hace streaming
│   ├── lib/
│   │   ├── prompts.js         # modos + construcción de prompts (puro, testeable)
│   │   └── api.js             # URL/headers/body, parser SSE incremental, errores
│   ├── content.js             # burbuja + panel (Shadow DOM) + reemplazo en la página
│   ├── storage.js             # DEFAULTS (fuente única de configuración)
│   ├── options.html/.css/.js  # ajustes + "Probar conexión"
│   └── popup.html/.js         # estado rápido
├── icons/                     # generados con scripts/make_icons.py
├── scripts/
│   ├── make_icons.py          # PNG 16/32/48/128
│   └── package.sh             # zip para cargar/subir
└── tests/
    ├── mock_llm.py            # API falsa compatible OpenAI (SSE chunked) + página de prueba
    ├── *.test.mjs             # tests unitarios (node --test)
    └── e2e/run.mjs            # E2E real: Chromium + extensión cargada + CDP
```

## Tests

```bash
npm test          # 19 tests unitarios (prompts, parser SSE, errores) — sin navegador
npm run test:e2e  # 22 comprobaciones E2E en Chromium real con la extensión cargada
```

El E2E (`tests/e2e/run.mjs`) es la prueba que importa: arranca Chromium con `--load-extension`, sirve el mock en `127.0.0.1:8899`, y verifica de verdad:

1. la extensión carga y su service worker se registra;
2. la burbuja aparece al seleccionar y ofrece los 7 modos;
3. el texto viaja al proveedor y vuelve al panel con streaming completo;
4. *Reemplazar* sustituye texto en `textarea` y en `contenteditable`;
5. los errores del proveedor (401/429/404) se muestran en el panel;
6. la página de opciones carga sin errores de JS, *Probar conexión* responde OK y *Guardar* persiste.

Requiere Chromium/Chrome (busca en `/root/.hermes/tools/chromium-*/`, o `CHROME=/ruta/chrome`) y `python3`.

## Empaquetar

```bash
npm run zip     # → dist/parafrasea-0.1.0.zip
```

## Seguridad y privacidad

- Permisos mínimos: `storage`, `contextMenus`, `activeTab` + `host_permissions` (necesario para llamar a *tu* endpoint).
- Sin `eval`, sin `innerHTML` con texto del usuario: el resultado se pinta con `textContent`.
- La API key nunca se envía al content script ni a la página.
- Los textos se envían sólo al endpoint que configures.

## Límites conocidos (v0.1)

- Sólo `http/https`; no funciona en `chrome://`, PDFs del visor interno ni dentro de iframes (`all_frames: false`).
- Una sola versión de salida (QuillBot muestra 2-3). Pendiente: variantes + historial.
- Sin sinónimos por palabra (clic en palabra) — pendiente v0.2.
- Firefox requiere `browser_specific_settings` y cambiar `chrome.*` por `browser.*` (pendiente).

## Nota legal

No es un clon de QuillBot ni usa su marca, logo ni su API: es una extensión propia sobre cualquier LLM compatible con OpenAI.