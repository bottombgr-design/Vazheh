#!/usr/bin/env python3
"""Run Vazheh on this computer:  python3 serve.py   then open http://localhost:8080"""
import http.server, functools, json, os, re, sys, threading

ROOT = os.path.dirname(os.path.abspath(__file__))
MODEL = re.compile(r"^[A-Za-z0-9_-]+\.(tzf|onnx|tpar|bin)\.gz$")
PROGRESS = os.path.join(ROOT, "progress", "progress.json")
LOCK = threading.Lock()

class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
                      ".webmanifest": "application/manifest+json", ".webp": "image/webp"}
    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()
    def log_message(self, *args): pass

    def own(self, change=False):
        host = self.headers.get("Host", "")
        port = self.server.server_address[1]
        ok = host in (f"127.0.0.1:{port}", f"localhost:{port}")
        if change:
            ok = ok and self.headers.get("X-Vazheh") == "1" and self.headers.get("Origin") in (None, "http://" + host)
        if not ok: self.send_error(403)
        return ok

    def reply(self, data):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def save(self, path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        temp, left = f"{path}.{threading.get_ident()}.part", int(self.headers.get("Content-Length", 0))
        with open(temp, "wb") as f:
            while left:
                chunk = self.rfile.read(min(left, 65536))
                if not chunk: raise EOFError
                f.write(chunk); left -= len(chunk)
        with LOCK: os.replace(temp, path)
        self.reply({})

    def model_path(self):
        name = self.path[len("/api/models/"):]
        return os.path.join(ROOT, "models", name) if self.path.startswith("/api/models/") and MODEL.match(name) else None

    def do_GET(self):
        if not self.own(): return
        if self.path == "/api/ping": return self.reply({"app": "vazheh"})
        if self.path == "/api/models":
            d = os.path.join(ROOT, "models")
            return self.reply([f for f in os.listdir(d) if MODEL.match(f)] if os.path.isdir(d) else [])
        if self.path == "/api/progress":
            with LOCK:
                if not os.path.exists(PROGRESS): return self.reply(None)
                with open(PROGRESS, "rb") as f: return self.reply(f.read())
        super().do_GET()

    def do_PUT(self):
        if not self.own(True): return
        if self.path == "/api/progress": return self.save(PROGRESS)
        path = self.model_path()
        self.save(path) if path else self.send_error(404)

    def do_DELETE(self):
        if not self.own(True): return
        path = PROGRESS if self.path == "/api/progress" else self.model_path()
        if not path: return self.send_error(404)
        with LOCK:
            if os.path.exists(path): os.remove(path)
        self.reply({})

    def do_POST(self):
        if not self.own(True): return
        if self.path != "/api/shutdown": return self.send_error(404)
        self.reply({})
        threading.Thread(target=self.server.shutdown).start()

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
print(f"Vazheh: http://localhost:{port}")
http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=ROOT)).serve_forever()
