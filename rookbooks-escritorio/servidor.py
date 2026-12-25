"""Sirve RookBooks de escritorio y reenvía /api al ERP por la red local."""
from __future__ import annotations

import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
CONFIG = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
PORT = int(CONFIG.get("port") or 8777)
TARGETS = [CONFIG.get("erp_api") or "http://127.0.0.1:8001", CONFIG.get("erp_api_respaldo") or "http://127.0.0.1:8001"]


def pick_target() -> str:
    for base in TARGETS:
        try:
            with urlopen(base.rstrip("/") + "/api/health", timeout=2) as res:
                if res.status < 500:
                    return base.rstrip("/")
        except Exception:
            try:
                with urlopen(base.rstrip("/") + "/docs", timeout=2) as res:
                    if res.status < 500:
                        return base.rstrip("/")
            except Exception:
                continue
    return TARGETS[0].rstrip("/")


ERP = pick_target()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):
        print("[%s] %s" % (self.log_date_time_string(), fmt % args))

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self.proxy()
        if self.path in ("/", "/index.html"):
            self.path = "/login.html"
        return super().do_GET()

    def do_POST(self):
        if self.path.startswith("/api/"):
            return self.proxy()
        self.send_error(404)

    def do_PUT(self):
        if self.path.startswith("/api/"):
            return self.proxy()
        self.send_error(404)

    def do_OPTIONS(self):
        if self.path.startswith("/api/"):
            return self.proxy()
        self.send_error(404)

    def proxy(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        url = ERP + self.path
        headers = {}
        for key in ("Content-Type", "Authorization"):
            if self.headers.get(key):
                headers[key] = self.headers.get(key)
        req = Request(url, data=body, headers=headers, method=self.command)
        try:
            with urlopen(req, timeout=30) as res:
                payload = res.read()
                self.send_response(res.status)
                content_type = res.headers.get("Content-Type") or "application/json"
                self.send_header("Content-Type", content_type)
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
        except HTTPError as err:
            payload = err.read()
            self.send_response(err.code)
            self.send_header("Content-Type", err.headers.get("Content-Type") or "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except URLError as err:
            msg = json.dumps({"detail": "No se pudo hablar con el ERP en %s (%s)" % (ERP, err.reason)}).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)


def main():
    os.chdir(ROOT)
    print("RookBooks Escritorio en http://127.0.0.1:%s" % PORT)
    print("ERP por WiFi/LAN: %s" % ERP)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
