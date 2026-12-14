import threading
from pynput import mouse, keyboard


class GhostCursorMonitor:
    def __init__(self):
        self._lock = threading.Lock()
        self._clicks = 0
        self._keypresses = 0
        self._enabled = True
        self._mouse_listener = None
        self._key_listener = None

    def start(self) -> None:
        if self._mouse_listener is not None:
            return

        self._mouse_listener = mouse.Listener(on_click=self._on_click)
        self._key_listener = keyboard.Listener(on_press=self._on_press)
        self._mouse_listener.daemon = True
        self._key_listener.daemon = True
        self._mouse_listener.start()
        self._key_listener.start()

    def stop(self) -> None:
        if self._mouse_listener:
            self._mouse_listener.stop()
            self._mouse_listener = None
        if self._key_listener:
            self._key_listener.stop()
            self._key_listener = None

    def set_enabled(self, enabled: bool) -> None:
        self._enabled = enabled
        if not enabled:
            self.flush()

    def _on_click(self, x, y, button, pressed) -> None:
        if pressed and self._enabled:
            with self._lock:
                self._clicks += 1

    def _on_press(self, key) -> None:
        if self._enabled:
            with self._lock:
                self._keypresses += 1

    def flush(self) -> tuple[int, int]:
        with self._lock:
            c, k = self._clicks, self._keypresses
            self._clicks = 0
            self._keypresses = 0
        return c, k