"""Local static server that makes the browser revalidate every file, as Vercel does
(max-age=0, must-revalidate). Plain `python -m http.server` sends no Cache-Control,
so Chrome keeps using stale JS and JSON for minutes after an edit.

    python scripts/dev-server.py [port]
"""
import http.server
import sys


class RevalidatingHandler(http.server.SimpleHTTPRequestHandler):
    # Keep-alive: the app loads ~60 ES modules at once, one connection each under HTTP/1.0.
    protocol_version = "HTTP/1.1"
    # Older Pythons (and some Windows registries) have no type for the WebP page scans.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".webp": "image/webp"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class DevServer(http.server.ThreadingHTTPServer):
    # The default backlog of 5 makes Windows refuse connections during that burst.
    request_queue_size = 128


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    DevServer(("127.0.0.1", port), RevalidatingHandler).serve_forever()
