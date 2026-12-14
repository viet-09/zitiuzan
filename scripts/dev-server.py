"""Local static server that makes the browser revalidate every file, as Vercel does
(max-age=0, must-revalidate). Plain `python -m http.server` sends no Cache-Control,
so Chrome keeps using stale JS and JSON for minutes after an edit.

    python scripts/dev-server.py [port]
"""
import http.server
import sys


class RevalidatingHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    http.server.ThreadingHTTPServer(("127.0.0.1", port), RevalidatingHandler).serve_forever()
