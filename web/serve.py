"""Tiny local web server for the AI E-Challan web app.

    python serve.py            -> http://localhost:5500
    python serve.py --open     -> same, and opens the browser once it's ready
    python serve.py 8080       -> use another port

Why not plain `python -m http.server`? On some Windows machines it serves .js
files as text/plain, and browsers then refuse to run them as modules. This
server sets the correct types and only listens on this computer (localhost).
"""

import functools
import http.server
import os
import sys
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
ARGS = sys.argv[1:]
OPEN_BROWSER = "--open" in ARGS
PORTS = [a for a in ARGS if a.isdigit()]
PORT = int(PORTS[0]) if PORTS else 5500
URL = f"http://localhost:{PORT}"


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json",
        ".webmanifest": "application/manifest+json",
        ".svg": "image/svg+xml",
        ".jpg": "image/jpeg",
        ".png": "image/png",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Keep the window readable: only show failed requests.
        if len(args) > 1 and str(args[1])[:1] in "45":
            super().log_message(fmt, *args)


class Server(http.server.ThreadingHTTPServer):
    # Python turns on address reuse by default. On Windows that lets a second
    # copy listen on the same port, so double-clicking START.bat twice would
    # run two servers. Turn it off so the second copy reports "already running".
    allow_reuse_address = False


def main() -> int:
    handler = functools.partial(Handler, directory=ROOT)
    try:
        server = Server(("127.0.0.1", PORT), handler)
    except OSError:
        print(f"Port {PORT} is already in use - the app is probably already running.")
        print(f"Opening {URL} ...")
        if OPEN_BROWSER:
            webbrowser.open(URL)
        return 1

    with server:
        print(f"AI E-Challan is running at {URL}")
        print("Keep this window open while you use the app. Press Ctrl+C or close it to stop.")
        if OPEN_BROWSER:
            webbrowser.open(URL)  # only now: the server is already listening
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
