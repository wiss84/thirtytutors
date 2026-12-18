"""Keeps a console that does not take output from stopping the server.

The server prints and logs from its event loop. A write to a console can block for as long as nothing reads
the console: on Windows a click into the console window (text selection) holds every write until a key is
pressed, and a pipe whose reader stopped fills up. One blocked write then stops every request and every websocket
of the app, because they all run on that one loop.

install() replaces sys.stdout and sys.stderr with streams whose write() only queues the text. A thread does the
real writing, so a blocked console blocks that thread alone; the text waits and is written when the console takes
it again. While the console takes nothing, the newest MAX_PENDING_WRITES writes are kept and older ones are dropped.
Everything else about the streams (encoding, isatty, reconfigure, fileno) is the real stream's.
"""

import atexit
import collections
import sys
import threading
import time

MAX_PENDING_WRITES = 5000
EXIT_DRAIN_S = 1.0
EXIT_SETTLE_S = 0.05

_installed = False


class _BackgroundStream:
    def __init__(self, target):
        self._target = target
        self._pending = collections.deque(maxlen=MAX_PENDING_WRITES)
        self._wake = threading.Event()
        threading.Thread(target=self._drain, name="console-writer", daemon=True).start()

    def write(self, text):
        self._pending.append(text)
        self._wake.set()
        return len(text)

    def writelines(self, lines):
        for line in lines:
            self.write(line)

    def flush(self):
        pass

    def drain_for(self, seconds):
        """Waits until what was written has gone to the real stream, for at most `seconds`."""
        deadline = time.monotonic() + seconds
        while self._pending and time.monotonic() < deadline:
            time.sleep(0.01)
        time.sleep(EXIT_SETTLE_S)

    def _drain(self):
        while True:
            self._wake.wait()
            self._wake.clear()
            wrote = False
            while True:
                try:
                    text = self._pending.popleft()
                except IndexError:
                    break
                try:
                    self._target.write(text)
                    wrote = True
                except (OSError, ValueError):
                    pass
            if wrote:
                try:
                    self._target.flush()
                except (OSError, ValueError):
                    pass

    def __getattr__(self, name):
        return getattr(self._target, name)


def install() -> None:
    """Puts the background streams in place of sys.stdout and sys.stderr. Safe to call twice; a windowed app that has
    no console (the streams are None) is left alone."""
    global _installed
    if _installed:
        return
    _installed = True
    streams = []
    for name in ("stdout", "stderr"):
        stream = getattr(sys, name)
        if stream is None:
            continue
        wrapper = _BackgroundStream(stream)
        setattr(sys, name, wrapper)
        streams.append(wrapper)
    atexit.register(lambda: [stream.drain_for(EXIT_DRAIN_S) for stream in streams])
