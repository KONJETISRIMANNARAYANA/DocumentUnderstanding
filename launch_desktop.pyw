"""Windows launcher for the local Retrieva AI installation."""
import ctypes
import http.client
import json
import msvcrt
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import webbrowser

ROOT = Path(__file__).resolve().parent
LOGS = ROOT / ".venv" / "launcher"
HOST = "127.0.0.1"
URL = f"http://{HOST}:5173/"


def ready(port):
    connection = http.client.HTTPConnection(HOST, port, timeout=1)
    try:
        connection.request("GET", "/")
        response = connection.getresponse()
        body = response.read(65536)
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()
    if response.status == 200 and b"Retrieva AI" in body:
        return True
    raise RuntimeError(f"Another application is using port {port}.")


def start(port, command):
    with (LOGS / f"{port}.log").open("ab") as log:
        return subprocess.Popen(command, cwd=ROOT, stdin=subprocess.DEVNULL,
                                stdout=log, stderr=subprocess.STDOUT,
                                creationflags=subprocess.CREATE_NO_WINDOW)


def launch():
    LOGS.mkdir(exist_ok=True)
    with (LOGS / "startup.lock").open("a+b") as lock:
        lock.seek(0)
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            return  # A previous click is still starting the app.
        node = shutil.which("node.exe") or r"C:\Program Files\nodejs\node.exe"
        commands = {
            8000: [str(Path(sys.executable).with_name("python.exe")), "-m", "uvicorn",
                   "backend.app.main:app", "--host", HOST, "--port", "8000"],
            5173: [node, "node_modules/vite/bin/vite.js", "--host", HOST,
                   "--port", "5173", "--strictPort"],
        }
        pending = {port: start(port, command) for port, command in commands.items()
                   if not ready(port)}
        deadline = time.monotonic() + 240
        while pending:
            for port, process in list(pending.items()):
                if ready(port):
                    del pending[port]
                elif process.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError(f"Could not start port {port}. See {LOGS / f'{port}.log'}")
            if pending:
                time.sleep(0.35)

        for folder, relative in [
            ("ProgramFiles(x86)", r"Microsoft\Edge\Application\msedge.exe"),
            ("ProgramFiles", r"Google\Chrome\Application\chrome.exe"),
        ]:
            browser = Path(os.environ.get(folder, "")) / relative
            if browser.is_file():
                subprocess.Popen([str(browser), "--app=" + URL])
                break
        else:
            webbrowser.open(URL)
        (LOGS / "last-start.json").write_text(json.dumps({"opened": URL, "time": time.time()}))


if __name__ == "__main__":
    try:
        launch()
    except Exception as exc:
        ctypes.windll.user32.MessageBoxW(None, str(exc), "Retrieva AI", 0x10)
