"""Tests for serve.py: read-only by default, writes only with WRITE=1 / --write.

Stdlib only. Each test spins serve.py's handler on a free port in front of a tiny fake node
that records every request it gets, so "refused" also means "the node never saw it".

  python3 -m unittest discover -s deploy -p 'test_*.py' -v
"""
import http.client
import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import serve  # noqa: E402


class FakeNode:
    """Records (method, path) and answers 200 {"ok": true}."""

    def __init__(self):
        hits = self.hits = []

        class H(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def _answer(self):
                n = int(self.headers.get("Content-Length") or 0)
                if n:
                    self.rfile.read(n)
                hits.append((self.command, self.path))
                body = b'{"ok": true}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(body)

            do_GET = do_HEAD = do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = _answer

        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.srv.server_address[1]}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def close(self):
        self.srv.shutdown()
        self.srv.server_close()


def start_ui(dist, node_url, **kw):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), serve.make_handler(dist, node_url, **kw))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


class Base(unittest.TestCase):
    write = None  # None = call make_handler without the argument (the default)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        with open(os.path.join(self.tmp.name, "index.html"), "w") as f:
            f.write('<div id="root"></div>')
        self.node = FakeNode()
        kw = {} if self.write is None else {"write": self.write}
        self.ui = start_ui(self.tmp.name, self.node.url, **kw)
        self.port = self.ui.server_address[1]

    def tearDown(self):
        self.ui.shutdown()
        self.ui.server_close()
        self.node.close()
        self.tmp.cleanup()

    def req(self, method, path, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Host": f"127.0.0.1:{self.port}"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        c.request(method, path, body=body, headers=headers)
        r = c.getresponse()
        data = r.read()
        c.close()
        return r.status, r.getheader("Content-Type") or "", data


class ReadOnlyByDefault(Base):
    def test_get_is_forwarded(self):
        status, _, data = self.req("GET", "/api/cryptarchia/info")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data), {"ok": True})
        self.assertEqual(self.node.hits, [("GET", "/cryptarchia/info")])

    def test_head_is_forwarded(self):
        status, _, _ = self.req("HEAD", "/api/version")
        self.assertEqual(status, 200)
        self.assertEqual(self.node.hits, [("HEAD", "/version")])

    def test_writes_are_refused_and_never_reach_the_node(self):
        cases = [
            ("POST", "/api/wallet/transactions/transfer-funds", b'{"amount": 1}'),
            ("PUT", "/api/pow/mining/start", None),
            ("PUT", "/api/pow/mining/stop", None),
            ("POST", "/api/leader/claim", None),
            ("DELETE", "/api/anything", None),
            ("PATCH", "/api/anything", b"{}"),
            ("OPTIONS", "/api/pow/mining/start", None),
        ]
        for method, path, body in cases:
            with self.subTest(method=method, path=path):
                status, ctype, data = self.req(method, path, body)
                self.assertEqual(status, 403)
                self.assertIn("application/json", ctype)
                self.assertEqual(json.loads(data), {"error": "read_only"})
        self.assertEqual(self.node.hits, [])

    def test_config_says_read_only(self):
        status, ctype, data = self.req("GET", "/webui/config")
        self.assertEqual(status, 200)
        self.assertIn("application/json", ctype)
        self.assertEqual(json.loads(data), {"readOnly": True})
        self.assertEqual(self.node.hits, [], "config is served locally, not proxied")

    def test_static_still_served(self):
        status, _, data = self.req("GET", "/wallet")
        self.assertEqual(status, 200)
        self.assertIn(b'id="root"', data)


class WritesOn(Base):
    write = True

    def test_put_and_post_are_forwarded(self):
        self.assertEqual(self.req("PUT", "/api/pow/mining/start")[0], 200)
        self.assertEqual(self.req("POST", "/api/leader/claim", b"{}")[0], 200)
        self.assertEqual(self.node.hits, [("PUT", "/pow/mining/start"), ("POST", "/leader/claim")])

    def test_config_says_writable(self):
        status, _, data = self.req("GET", "/webui/config")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data), {"readOnly": False})

    def test_preflight_still_not_forwarded(self):
        self.assertEqual(self.req("OPTIONS", "/api/pow/mining/start")[0], 405)
        self.assertEqual(self.node.hits, [])


class WriteEnv(unittest.TestCase):
    def setUp(self):
        self.saved = os.environ.get("WRITE")

    def tearDown(self):
        if self.saved is None:
            os.environ.pop("WRITE", None)
        else:
            os.environ["WRITE"] = self.saved

    def test_only_explicit_values_turn_writes_on(self):
        for v, want in [("1", True), ("true", True), ("YES", True), ("on", True),
                        ("", False), ("0", False), ("false", False), ("no", False)]:
            with self.subTest(v=v):
                os.environ["WRITE"] = v
                self.assertIs(serve.env_write(), want)
        os.environ.pop("WRITE", None)
        self.assertIs(serve.env_write(), False)


if __name__ == "__main__":
    unittest.main()
