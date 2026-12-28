"""Single-service entry point for a private, shared-library demonstration."""
import base64
import os
import secrets
from pathlib import Path
from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.responses import FileResponse, PlainTextResponse
from starlette.staticfiles import StaticFiles

from backend.app.main import app as api

dist = Path(__file__).resolve().parent / "dist"
static = StaticFiles(directory=dist)
password = os.environ.get("DEMO_PASSWORD", "")
if len(password) < 16 or not password.isascii():
    raise RuntimeError("Set DEMO_PASSWORD to a strong ASCII password of at least 16 characters.")
expected = b"Basic " + base64.b64encode(("retrieva:" + password).encode())


async def app(scope, receive, send):
    if scope["type"] != "http":
        return await api(scope, receive, send)
    path = scope["path"]
    headers = Headers(scope=scope)
    if path == "/healthz" and scope["method"] in ("GET", "HEAD"):
        target = PlainTextResponse("ok")
    elif not secrets.compare_digest(headers.get("authorization", "").encode(), expected):
        target = PlainTextResponse("Sign in to Retrieva", 401,
                                   headers={"WWW-Authenticate": 'Basic realm="Retrieva"'})
    elif scope["method"] not in ("GET", "HEAD") and (
        headers.get("sec-fetch-site", "same-origin") != "same-origin"
        or ("origin" in headers and urlsplit(headers["origin"]).netloc != headers.get("host"))
    ):
        target = PlainTextResponse("Cross-site request refused", 403)
    elif path in ("/", "/login", "/signup"):
        target = FileResponse(dist / "index.html", headers={"Cache-Control": "no-cache"})
    elif path.startswith(("/assets/", "/ocr/")) or path in ("/favicon.svg", "/icons.svg", "/pdf.worker.min.mjs"):
        target = static
    else:
        target = api
    await target(scope, receive, send)
