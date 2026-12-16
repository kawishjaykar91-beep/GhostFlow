import socket
import threading
import time
import webbrowser
import uvicorn
import webview
import pystray
from PIL import Image, ImageDraw

from core.config import APP_NAME, SERVER_HOST, SERVER_PORT
from core.database import init_db
from core.engine import engine
from server.api import app

DASHBOARD_URL = f"http://{SERVER_HOST}:{SERVER_PORT}"

_window = None
_tray_icon = None
_is_quitting = False


def create_tray_image() -> Image.Image:
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle(
        (4, 4, 60, 60),
        radius=16,
        fill=(15, 23, 42, 255),
        outline=(99, 102, 241, 255),
        width=3,
    )
    draw.ellipse((18, 16, 46, 44), fill=(99, 102, 241, 255))
    draw.rectangle((18, 30, 46, 48), fill=(99, 102, 241, 255))
    draw.ellipse((24, 24, 30, 30), fill=(255, 255, 255, 255))
    draw.ellipse((34, 24, 40, 30), fill=(255, 255, 255, 255))
    return img


def is_server_running(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except OSError:
        return False


def wait_for_server(host: str, port: int, timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if is_server_running(host, port):
            return
        time.sleep(0.1)


def run_server() -> None:
    uvicorn.run(app, host=SERVER_HOST, port=SERVER_PORT, log_level="warning")


def on_open_dashboard(icon, item) -> None:
    if _window is not None:
        try:
            _window.show()
            _window.restore()
        except Exception:
            webbrowser.open(DASHBOARD_URL)


def on_open_in_browser(icon, item) -> None:
    webbrowser.open(DASHBOARD_URL)


def on_toggle_pause(icon, item) -> None:
    status = engine.get_live_status()
    engine.set_paused(not status["paused"])


def on_quit_app(icon, item) -> None:
    global _is_quitting
    _is_quitting = True
    engine.stop()
    if _window is not None:
        try:
            _window.destroy()
        except Exception:
            pass
    icon.stop()


def start_tray() -> None:
    global _tray_icon
    menu = pystray.Menu(
        pystray.MenuItem("Open GhostFlow", on_open_dashboard, default=True),
        pystray.MenuItem("Open in Browser", on_open_in_browser),
        pystray.MenuItem(
            "Pause Tracking",
            on_toggle_pause,
            checked=lambda item: engine.get_live_status()["paused"],
        ),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Quit GhostFlow", on_quit_app),
    )
    _tray_icon = pystray.Icon(APP_NAME, create_tray_image(), APP_NAME, menu)
    threading.Thread(target=_tray_icon.run, daemon=True).start()


def on_window_closing() -> bool:
    if _is_quitting:
        return True
    if _window is not None:
        _window.hide()
    return False


def main() -> None:
    global _window

    if is_server_running(SERVER_HOST, SERVER_PORT):
        print(f"{APP_NAME} is already running at {DASHBOARD_URL}. Opening dashboard...")
        webbrowser.open(DASHBOARD_URL)
        return

    init_db()
    engine.start()

    server_thread = threading.Thread(target=run_server, daemon=True)
    server_thread.start()
    wait_for_server(SERVER_HOST, SERVER_PORT)

    start_tray()

    _window = webview.create_window(
        title=APP_NAME,
        url=DASHBOARD_URL,
        width=1280,
        height=820,
        min_size=(960, 640),
        background_color="#09090b",
    )
    _window.events.closing += on_window_closing

    try:
        webview.start()
    finally:
        engine.stop()
        if _tray_icon is not None:
            _tray_icon.stop()


if __name__ == "__main__":
    main()