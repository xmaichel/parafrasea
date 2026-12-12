# Parafrasea

Extensión de navegador (Chrome/Edge, Manifest V3) para **corregir ortografía, gramática y redacción** del texto que selecciones en cualquier página web, usando **tu propia API de LLM**. Alternativa auto-hospedada a QuillBot/Grammarly: sin cuenta, sin suscripción y sin que tu texto pase por servidores de terceros (sólo por el proveedor que tú configures).

```
Selecciona texto → Corregir → ves qué se quitó y qué se añadió → Reemplazar en la página
```

## Qué hace

- **Corregir** (modo por defecto): ortografía, tildes, b/v, c/s/z, concordancia, tiempos verbales, puntuación y errores de tipeo. Mantiene el estilo; si el texto ya está bien, lo dice y no inventa cambios.
- **Redacción**: mejora claridad, orden de ideas y naturalidad, corrigiendo de paso la gramática.
- Además: Formal, Simple, Acortar, Alargar, Resumir, Parafrasear.
- **Diff de cambios en el panel**: cada corrección se muestra en rojo (lo que se quita) y verde (lo que se añade), con contador (`3 cambios`) y leyenda. Pestaña **Texto** para el resultado limpio.
- **Reemplazar** en la propia página: párrafos, `textarea`, `input` y editores `contenteditable` (Gmail, Notion, WordPress…), con el undo nativo del navegador.
- Resultado **en streaming** dentro de un panel flotante en Shadow DOM (no rompe el CSS del sitio).
- **Atajo** `Ctrl+Shift+Y` y **menú contextual** (clic derecho → corregir / redacción / parafrasear / resumir). Si no hay nada seleccionado pero el cursor está en un `textarea` o editor, corrige **el campo completo**.
- **Cualquier proveedor compatible con OpenAI**: OpenAI, DeepSeek, Groq, OpenRouter, Together, LM Studio, Ollama local…
- La **API key vive sólo en `chrome.storage.local`** y la usa el service worker. El content script nunca la ve; no hay telemetría.

## Instalar (desarrollo)

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. **Cargar descomprimida** → selecciona la carpeta de este repo.
4. Clic en el icono de la extensión → **Ajustes**.
5. Elige proveedor (preset), pega tu **API key** y el **modelo**, pulsa **Probar conexión** y **Guardar**.

> Para Ollama/LM Studio en local no hace falta key: la extensión omite `Authorization` cuando el host es loopback.

## Proveedor por defecto: FreeLLMAPI (`auto`)

De fábrica apunta al gateway propio (`https://freellmapi.ywzal8.easypanel.host/v1`) con modelo **`auto`**: el router de FreeLLMAPI elige el modelo disponible y hace failover entre proveedores gratuitos. Sólo falta pegar la **API key** (panel de FreeLLMAPI → *API key*); se guarda únicamente en `chrome.storage.local` y nunca en el repo.

- `Base URL`: `https://freellmapi.ywzal8.easypanel.host/v1`
- `Modelo`: `auto`
- `Temperatura`: `0.3` (correcciones más literales)

`auto` es un id virtual: cualquier otro nombre de modelo (`gemini-flash-lite-latest`, `gpt-4o-mini`…) también funciona si el gateway lo conoce.

## Instalar desde Git (recomendado)

```bash
git clone https://github.com/xmaichel/parafrasea.git
```

`brave://extensions` (o `chrome://extensions`) → **Modo de desarrollador** → **Cargar descomprimida** → la carpeta clonada.

Actualizar: `git pull` y pulsar ↻ en la tarjeta de la extensión.

## Publicar una versión

```bash
npm run release          # 0.2.1 → patch
npm run release minor    # 0.3.0
npm run release major    # 1.0.0
```

El script sube la versión en `manifest.json` + `package.json`, corre los tests, commitea, taguea y empuja. El tag dispara `.github/workflows/release.yml`, que empaqueta y publica **`parafrasea-<versión>.zip` en Releases** — ese zip es el que se descarga e instala, sin compilar nada.

Cada push a `main` corre CI (tests unitarios + E2E real en Chrome for Testing); si el E2E no pasa, no se publica nada.

## Actualización automática (sin zip ni pulsar ↻)

Son dos piezas, y las dos son necesarias:

1. **Traer los archivos nuevos**: `scripts/update.sh` (macOS/Linux) o `scripts/update.ps1` (Windows) hacen `git pull` si la carpeta es un repo, o descargan el zip de la última release si no lo es.
2. **Recargar la extensión**: al abrir el navegador y cada hora, la extensión compara su versión con la publicada en GitHub. Si hay una más nueva, se recarga sola (`chrome.runtime.reload()`) y, mientras tanto, muestra un **↑ en el icono**. Se controla en *Ajustes → Actualizaciones* (donde también está la versión instalada y el botón **Buscar actualización ahora**).

> La recarga automática es lo que hace que no tengas que pulsar ↻. Si la desactivas, el ↑ queda como aviso y la versión nueva se aplica al reiniciar Brave o al pulsar el botón. Si alguna vez tras actualizar la extensión aparece desactivada en `brave://extensions`, actívala y desactiva la recarga automática: los archivos quedan intactos.

Programar la pieza 1 (una vez):

```powershell
# Windows: cada hora
schtasks /Create /SC HOURLY /TN "Parafrasea update" /TR "powershell -NoProfile -ExecutionPolicy Bypass -File C:\ruta\parafrasea\scripts\update.ps1" /F
```

```bash
# macOS / Linux: cada hora
crontab -e
0 * * * * /ruta/parafrasea/scripts/update.sh >> /tmp/parafrasea-update.log 2>&1
```

Resultado: publicas con `npm run release` y en ≤1 h tu navegador ya corre la versión nueva, sin tocar nada. Límite conocido: las pestañas ya abiertas mantienen el content script viejo hasta que las recargas (la extensión y las páginas nuevas sí quedan al día).

Alternativa sin scripts: publicar en la Chrome Web Store (no listada) — las actualizaciones las gestiona el navegador, pero cuesta US$5 una vez y cada versión pasa por revisión.

## Brave (navegador principal)

Brave es Chromium: la extensión funciona sin cambios. Verificado con **Brave 159.1.101.63** corriendo el E2E completo (33/33) contra su binario:

```bash
npm run test:e2e:brave   # CHROME=/usr/bin/brave-browser
```

En Brave:

1. `brave://extensions` → activa **Modo de desarrollador** → **Cargar descomprimida** → carpeta del proyecto.
2. Ajustes (`brave://extensions` → Detalles → Opciones de la extensión) → proveedor + API key → *Probar conexión* → *Guardar*.
3. Atajos: `brave://extensions/shortcuts` — si `Ctrl+Shift+Y` choca con otro atajo de Brave, se cambia ahí.
4. Brave Shields no interfiere: el fetch al proveedor sale del service worker con `host_permissions`, no del sitio.

Para instalarla en otro equipo: `npm run zip` y cargar ese contenido descomprimido, o publicar en la Chrome Web Store (Brave instala desde ahí).

## Estructura

```
parafrasea/
├── manifest.json              # MV3: permisos, content scripts, SW module
├── src/
│   ├── background.js          # service worker: lee ajustes, llama al LLM, hace streaming
│   ├── lib/
│   │   ├── prompts.js         # modos + construcción de prompts (puro, testeable)
│   │   ├── api.js             # URL/headers/body, parser SSE incremental, errores
│   │   └── diff.js            # diff por palabra (LCS) para mostrar los cambios
│   ├── content.js             # burbuja + panel (Shadow DOM) + reemplazo en la página
│   ├── storage.js             # DEFAULTS (fuente única de configuración)
│   ├── options.html/.css/.js  # ajustes + "Probar conexión"
│   └── popup.html/.js         # estado rápido
├── icons/                     # generados con scripts/make_icons.py
├── scripts/
│   ├── make_icons.py          # PNG 16/32/48/128
│   ├── make_zip.py            # empaquetado sin binario `zip`
│   └── package.sh             # zip verificado para cargar/subir
└── tests/
    ├── mock_llm.py            # API falsa compatible OpenAI (SSE chunked) + página de prueba
    ├── *.test.mjs             # tests unitarios (node --test)
    └── e2e/run.mjs            # E2E real: Chromium + extensión cargada + CDP
```

## Tests

```bash
npm test          # 28 tests unitarios (prompts, parser SSE, errores, diff) — sin navegador
npm run test:e2e  # 35 comprobaciones E2E en Chromium real con la extensión cargada
npm run test:live # prueba EN VIVO contra el proveedor real (necesita FREELMAPI_KEY)
```

`test:live` (`tests/e2e/live.mjs`) carga la extensión en el navegador, le pone la key real y le pide al modelo que corrija un texto con errores. Sirve para validar de punta a punta la key, la red y el prompt:

```bash
FREELMAPI_KEY=freellmapi-… npm run test:live
CHROME=/usr/bin/brave-browser FREELMAPI_KEY=… node tests/e2e/live.mjs   # en Brave
```

El E2E (`tests/e2e/run.mjs`) es la prueba que importa: arranca Chromium con `--load-extension`, sirve el mock en `127.0.0.1:8899` y verifica de verdad:

1. la extensión carga y su service worker se registra;
2. la burbuja aparece al seleccionar, con 8 modos y **Corregir** primero;
3. el texto viaja al proveedor y vuelve al panel con streaming completo;
4. *Reemplazar* sustituye texto en `textarea` y en `contenteditable`;
5. **corrección**: el diff marca `desiciones → decisiones`, cuenta 1 cambio y la pestaña “Texto” muestra el resultado limpio;
6. **texto ya correcto** → “sin errores detectados”, sin cambios inventados;
7. los errores del proveedor (401/429/404) se muestran en el panel;
8. la página de opciones carga sin errores de JS, *Probar conexión* responde OK y *Guardar* persiste.

Requiere Chromium/Chrome (busca en `/root/.hermes/tools/chromium-*/`, o `CHROME=/ruta/chrome`) y `python3`.

## Empaquetar

```bash
npm run zip     # → dist/parafrasea-0.2.0.zip (verifica el manifest dentro del zip)
```

## Seguridad y privacidad

- Permisos mínimos: `storage`, `contextMenus`, `activeTab` + `host_permissions` (necesario para llamar a *tu* endpoint).
- Sin `eval`, sin `innerHTML` con texto del usuario: el resultado se pinta con `textContent`.
- La API key nunca se envía al content script ni a la página.
- Los textos se envían sólo al endpoint que configures.

## Límites conocidos (v0.2)

- Sólo `http/https`; no funciona en `chrome://`, PDFs del visor interno ni dentro de iframes (`all_frames: false`).
- La corrección es **bajo demanda** (selección + clic), no subrayado en vivo mientras escribes como Grammarly.
- Una sola versión de salida (QuillBot ofrece 2-3).
- Firefox requiere `browser_specific_settings` y cambiar `chrome.*` por `browser.*` (pendiente).

## Nota legal

No es un clon de QuillBot ni usa su marca, logo ni su API: es una extensión propia sobre cualquier LLM compatible con OpenAI.