// Fuente única de la configuración por defecto (la importan options.js y el service worker).
// Proveedor por defecto: el gateway propio FreeLLMAPI con modelo "auto"
// (el router elige el modelo disponible). La API key NO vive aquí: se pega en Ajustes.

export const DEFAULTS = {
  baseUrl: 'https://freellmapi.ywzal8.easypanel.host/v1',
  apiKey: '',
  model: 'auto',
  temperature: 0.3,
  language: 'auto',
  tone: '',
  extraInstructions: '',
  autoReload: true,
};