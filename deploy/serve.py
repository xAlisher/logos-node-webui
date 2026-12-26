#!/usr/bin/env python3
"""Serve the built web UI (dist/) and reverse-proxy /api/* to a local Logos node.

Same shape as the DAppNode package's nginx: /api/<path> -> <node>/<path>, everything
else is a static file with SPA fallback to index.html. Stdlib only, so it runs on any
CLI node box without Docker or nginx. Streams responses (SSE endpoints stay live).

  python3 serve.py --dist ./dist --node http://127.0.0.1:8080 --host 100.x.y.z --port 8095

Read-only by default: only GET/HEAD reach the node, so nobody who can open the page can send
funds, mine or claim. Pass --write (or set WRITE=1) to forward POST/PUT/DELETE/PATCH too.
GET /webui/config tells the UI which mode it is in: {"readOnly": true|false}.
"""
import argparse
import http.client
import json
import os
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
       "te", "trailers", "transfer-encoding", "upgrade", "host", "origin"}


def cross_origin(origin, host):
    """True when a browser request comes from a page on another host.

    Node 0.3.6 refuses an Origin it doesn't know (logos-blockchain#3996), so this proxy is the
    browser boundary: it refuses other pages and forwards same-origin requests without Origin.
    """
    if not origin:
        return False
    return urllib.parse.urlsplit(origin).netloc.lower() != (host or "").lower()


def env_write():
    """WRITE=1 (or true/yes/on) turns writes on; anything else, or unset, keeps read-only."""
    return os.environ.get("WRITE", "").strip().lower() in ("1", "true", "yes", "on")


def make_handler(dist, node, write=False):
    up = urllib.parse.urlsplit(node)

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=dist, **kw)

        def log_message(self, *_):
            pass

        def end_headers(self):
            # index.html must not be cached, or a browser keeps an old bundle after an update.
            if not self.path.startswith("/assets/") and not self.path.startswith("/api/"):
                self.send_header("Cache-Control", "no-cache")
            super().end_headers()

        def _json(self, status, obj):
            data = json.dumps(obj).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(data)

        def _refuse_write(self):
            # Drain the body so the connection stays sane, then refuse without touching the node.
            n = int(self.headers.get("Content-Length") or 0)
            if n:
                self.rfile.read(n)
            self._json(403, {"error": "read_only"})

        def _proxy(self):
            if self.command not in ("GET", "HEAD") and not write:
                self._refuse_write()
                return
            if cross_origin(self.headers.get("Origin"), self.headers.get("Host")):
                self.send_error(403, "cross-origin request refused")
                return
            path = self.path[len("/api"):] or "/"
            body = None
            n = int(self.headers.get("Content-Length") or 0)
            if n:
                body = self.rfile.read(n)
            headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP}
            conn = http.client.HTTPConnection(up.hostname, up.port or 80, timeout=300)
            try:
                conn.request(self.command, path, body=body, headers=headers)
                r = conn.getresponse()
            except OSError as e:
                self.send_error(502, f"node unreachable: {e}")
                return
            self.send_response(r.status)
            for k, v in r.getheaders():
                if k.lower() not in HOP and k.lower() != "content-length":
                    self.send_header(k, v)
            self.send_header("Connection", "close")
            self.end_headers()
            try:
                while True:
                    chunk = r.read1(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                conn.close()
                self.close_connection = True

        def _static(self):
            p = urllib.parse.urlsplit(self.path).path
            if not os.path.isfile(os.path.join(dist, p.lstrip("/"))):
                self.path = "/index.html"
            super().do_GET()

        def _config(self):
            return urllib.parse.urlsplit(self.path).path == "/webui/config"

        def do_GET(self):
            if self._config():
                self._json(200, {"readOnly": not write})
            elif self.path.startswith("/api/"):
                self._proxy()
            else:
                self._static()

        def do_HEAD(self):
            if self._config():
                self._json(200, {"readOnly": not write})
            elif self.path.startswith("/api/"):
                self._proxy()
            else:
                super().do_HEAD()

        def do_POST(self):
            self._proxy() if self.path.startswith("/api/") else self.send_error(405)

        do_PUT = do_POST
        do_DELETE = do_POST
        do_PATCH = do_POST
        def do_OPTIONS(self):
            # CORS preflight is never forwarded: the UI is same-origin and needs none. Read-only
            # refuses it like any write; with writes on it is simply not allowed.
            if self.path.startswith("/api/") and not write:
                self._refuse_write()
            else:
                self.send_error(405)

    return Handler


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist"))
    ap.add_argument("--node", default="http://127.0.0.1:8080")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8095)
    ap.add_argument("--write", action="store_true",
                    help="forward writes (send, mine, claim) to the node; default read-only. Same as WRITE=1")
    a = ap.parse_args()
    write = a.write or env_write()
    srv = ThreadingHTTPServer((a.host, a.port), make_handler(os.path.abspath(a.dist), a.node, write))
    srv.daemon_threads = True
    mode = "writes ON" if write else "read-only (set WRITE=1 to send, mine or claim)"
    print(f"web UI on http://{a.host}:{a.port} -> node {a.node}, {mode}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
