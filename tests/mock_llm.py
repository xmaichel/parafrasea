"""Servidor mock compatible con OpenAI (/v1/chat/completions) para probar la extensión.

No llama a ningún LLM: devuelve una transformación determinista del texto recibido,
así el test E2E puede afirmar exactamente qué tenía que aparecer en el panel.

Uso: python3 tests/mock_llm.py [puerto]
"""
import json
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8899

STATS = {"hits": 0, "last_user": "", "last_stream": None}

TEST_PAGE = """<!doctype html>
<html lang="es"><head><meta charset="utf-8"><title>Página de prueba</title>
<style>body{font:16px/1.6 system-ui;margin:40px;max-width:720px}
p{background:#f8fafc;padding:12px;border-radius:8px}</style></head>
<body>
<h1>Artículo de prueba</h1>
<p id="target">La inteligencia artificial está transformando la manera en que las empresas toman decisiones.</p>
<textarea id="ta" rows="4" cols="60">Este texto vive dentro de un textarea editable.</textarea>
<div id="ce" contenteditable="true" style="border:1px solid #ccc;padding:12px;border-radius:8px">
Los editores de contenido también se pueden reescribir.
</div>
<p id="typo">Las desiciones se tomaron ayer.</p>
<p id="clean">Esta frase ya está correcta.</p>
<textarea id="ta2" rows="3" cols="60">Ayer hubo un eror en la reunion.</textarea>
<script>
  window.__selectionInfo = null;
</script>
</body></html>
"""


def extract_source(user_content: str) -> str:
    m = re.search(r"<<<\n(.*?)\n>>>", user_content, re.S)
    return m.group(1) if m else user_content


# Correcciones deterministas: sólo se aplican en el modo "Corregir".
FIXES = [
    ("desiciones", "decisiones"),
    ("haiga", "haya"),
    ("haber si", "a ver si"),
    ("eror", "error"),
    ("reunion", "reunión"),
]


def apply_fixes(text: str) -> str:
    for bad, good in FIXES:
        text = text.replace(bad, good)
    return text


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # silencio en tests
        pass

    def _send(self, code, body: bytes, ctype="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path in ("/", "/test", "/test.html"):
            self._send(200, TEST_PAGE.encode(), "text/html; charset=utf-8")
        elif self.path == "/health":
            self._send(200, b'{"ok":true}')
        elif self.path == "/stats":
            self._send(200, json.dumps(STATS).encode())
        else:
            self._send(404, b'{"error":"not found"}')

    def do_POST(self):
        # Leer SIEMPRE el cuerpo antes de decidir: si se deja sin leer, el siguiente
        # request por la conexión keep-alive se parsea como basura (HTTP 400).
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b""

        if "/fail/" in self.path:
            self._send(401, b'{"error":{"message":"invalid api key"}}')
            return
        if not self.path.endswith("/chat/completions"):
            self._send(404, b'{"error":"not found"}')
            return

        payload = json.loads(raw or b"{}")
        user_content = ""
        for msg in payload.get("messages", []):
            if msg.get("role") == "user":
                user_content = msg.get("content", "")
        source = extract_source(user_content).strip()
        # El modo "Corregir" devuelve el texto corregido sin prefijo, para poder
        # verificar el diff palabra a palabra; los demás modos agregan "PARA: ".
        if "Corrige la ortografía" in user_content:
            reply = apply_fixes(source)
        else:
            reply = "PARA: " + source
        STATS["hits"] += 1
        STATS["last_user"] = user_content[-400:]
        STATS["last_stream"] = bool(payload.get("stream"))

        if not payload.get("stream"):
            self._send(
                200,
                json.dumps(
                    {
                        "id": "mock",
                        "object": "chat.completion",
                        "choices": [
                            {"index": 0, "message": {"role": "assistant", "content": "OK"}, "finish_reason": "stop"}
                        ],
                    }
                ).encode(),
            )
            return

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()

        def write_chunk(data: bytes):
            self.wfile.write(b"%x\r\n" % len(data) + data + b"\r\n")
            self.wfile.flush()

        step = 8
        for i in range(0, len(reply), step):
            piece = reply[i : i + step]
            frame = {"choices": [{"index": 0, "delta": {"content": piece}, "finish_reason": None}]}
            write_chunk(f"data: {json.dumps(frame, ensure_ascii=False)}\n\n".encode())
            time.sleep(0.03)

        done = {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}
        write_chunk(f"data: {json.dumps(done)}\n\n".encode())
        write_chunk(b"data: [DONE]\n\n")
        # Cierre del cuerpo chunked: obliga al cliente a terminar el stream
        self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"mock LLM en http://127.0.0.1:{PORT}/v1", flush=True)
    srv.serve_forever()