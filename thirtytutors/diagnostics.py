"""The problem log of the app and the watchdog of the server's event loop.

The log file (DATA_DIR/logs/thirtytutors.log, rotating) holds only problems: the warnings and errors of the server
(`log`), of uvicorn and asyncio, and the problems the browser reports (POST /api/client-log, see
static/UI/game_test/client_log.js). A line has the time, the level and its source, [server] or [browser]; a browser
line starts with the time the browser saw the problem and says when it reached the server late. The console shows
the same warnings and errors as before.

The watchdog finds out why a server stops answering. The whole app runs on one event loop, so a call that blocks
it stops every request and every websocket. A task of the loop writes a heartbeat every HEARTBEAT_S seconds and a
separate thread checks it; when the heartbeat is missing for STALL_S seconds, the thread writes where the loop's
thread is stuck (and what the other threads do) to the log, and writes again every STALL_REPEAT_S seconds while it
lasts. It also reports requests that have not been answered after PENDING_REQUEST_S seconds and those that were
answered slowly. The watchdog ends with the app: stop_watchdog() at shutdown, and by itself when the loop is no
longer running, so the loop stopping on purpose is not reported as a stall.
"""

import asyncio
import collections
import logging
import sys
import threading
import time
import traceback
from contextlib import contextmanager
from datetime import datetime
from logging.handlers import RotatingFileHandler

from fastapi import APIRouter, Request

from .constants import DATA_DIR

LOG_DIR = DATA_DIR / "logs"
LOG_FILE = LOG_DIR / "thirtytutors.log"
LOG_MAX_BYTES = 1_000_000
LOG_BACKUP_COUNT = 3

HEARTBEAT_S = 0.5
WATCH_INTERVAL_S = 0.5
STALL_S = 2.0
STALL_REPEAT_S = 20.0
SLOW_REQUEST_S = 2.0
PENDING_REQUEST_S = 5.0
PENDING_REPEAT_S = 30.0
LATE_EVENT_S = 5.0
SEEN_EVENT_IDS = 2000
OTHER_THREAD_FRAMES = 4

log = logging.getLogger("thirtytutors.server")
browser_log = logging.getLogger("thirtytutors.browser")
router = APIRouter()

_configured = False
_heartbeat_task = None
_lock = threading.Lock()
_stop = threading.Event()
_requests: dict[int, dict] = {}
_request_counter = 0
# The ids of the browser reports that were written, so that a report sent again (the browser sends a batch again when
# it got no answer) is written once.
_seen_event_ids: collections.deque = collections.deque(maxlen=SEEN_EVENT_IDS)
_seen_event_set: set = set()


class _Context(logging.Filter):
    """Tells a record's source and drops what is not a problem (the start marker is kept)."""

    def filter(self, record: logging.LogRecord) -> bool:
        # On Windows asyncio reports a connection the other side cut abruptly (a closed browser connection) as an
        # exception of its transport's closing step; the app has nothing to fix there. Only that case is left out.
        if (
            record.name == "asyncio"
            and record.exc_info
            and isinstance(record.exc_info[1], ConnectionResetError)
            and "_call_connection_lost" in record.getMessage()
        ):
            return False
        is_browser = record.name == browser_log.name
        record.source = "browser" if is_browser else "server"
        record.prefix = "[browser] " if is_browser else ""
        return record.levelno >= logging.WARNING or getattr(record, "keep", False)


def setup() -> None:
    """Opens the log file and sends the warnings of the app, uvicorn and asyncio to it. Safe to call twice."""
    global _configured
    if _configured:
        return
    _configured = True

    app_log = logging.getLogger("thirtytutors")
    app_log.setLevel(logging.INFO)
    app_log.propagate = False

    try:
        LOG_DIR.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(LOG_FILE, maxBytes=LOG_MAX_BYTES, backupCount=LOG_BACKUP_COUNT, encoding="utf-8")
    except OSError as error:
        file_handler = None
        print(f"[diagnostics] the log file could not be opened ({LOG_FILE}): {error}")
    if file_handler is not None:
        file_handler.setLevel(logging.INFO)
        file_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)-7s [%(source)s] %(message)s"))
        file_handler.addFilter(_Context())
        app_log.addHandler(file_handler)
        for name in ("uvicorn.error", "asyncio"):
            logging.getLogger(name).addHandler(file_handler)

    # A windowed app (pythonw) has no console.
    if sys.stdout is not None:
        console = logging.StreamHandler(sys.stdout)
        console.setLevel(logging.WARNING)
        console.setFormatter(logging.Formatter("%(prefix)s%(message)s"))
        console.addFilter(_Context())
        app_log.addHandler(console)
    log.info("---- app started ----", extra={"keep": True})


@contextmanager
def request_scope(method: str, path: str):
    """Wraps one HTTP request: the watchdog sees it while it waits, and a slow answer is logged when it comes."""
    global _request_counter
    started = time.monotonic()
    with _lock:
        _request_counter += 1
        request_id = _request_counter
        _requests[request_id] = {"label": f"{method} {path}", "started": started, "reported": None}
    try:
        yield
    finally:
        with _lock:
            _requests.pop(request_id, None)
        seconds = time.monotonic() - started
        if seconds >= SLOW_REQUEST_S:
            log.warning("[request] %s %s was answered after %.1f s", method, path, seconds)


def _report_pending_requests(now: float) -> None:
    with _lock:
        pending = []
        for info in _requests.values():
            age = now - info["started"]
            if age >= PENDING_REQUEST_S and (info["reported"] is None or now - info["reported"] >= PENDING_REPEAT_S):
                info["reported"] = now
                pending.append((info["label"], age))
    for label, age in pending:
        log.warning("[request] %s has waited %.0f s for its answer", label, age)


def _dump_threads(loop_thread: int) -> str:
    frames = sys._current_frames()
    own = threading.get_ident()
    loop_frame = frames.get(loop_thread)
    parts = ["event loop thread:\n" + ("".join(traceback.format_stack(loop_frame)) if loop_frame else "  (not found)\n")]
    for thread in threading.enumerate():
        if thread.ident in (loop_thread, own) or thread.ident not in frames:
            continue
        parts.append(
            f"thread {thread.name}:\n" + "".join(traceback.format_stack(frames[thread.ident], limit=OTHER_THREAD_FRAMES))
        )
    return "".join(parts)


def _watch(loop: asyncio.AbstractEventLoop, loop_thread: int, state: dict) -> None:
    stall_started = None
    last_dump = 0.0
    while not _stop.wait(WATCH_INTERVAL_S):
        # The loop has stopped (the app is shutting down): it does not answer on purpose, which is not a stall.
        if not loop.is_running():
            return
        now = time.monotonic()
        lag = now - state["beat"]
        if lag >= STALL_S:
            if stall_started is None:
                stall_started = state["beat"]
                last_dump = now
                log.warning(
                    "[watchdog] the event loop has not answered for %.1f s. It is stuck here:\n%s",
                    lag,
                    _dump_threads(loop_thread),
                )
            elif now - last_dump >= STALL_REPEAT_S:
                last_dump = now
                log.warning("[watchdog] the event loop is still stuck after %.0f s:\n%s", lag, _dump_threads(loop_thread))
        elif stall_started is not None:
            log.warning("[watchdog] the event loop answers again after a stall of about %.1f s", now - stall_started)
            stall_started = None
        _report_pending_requests(now)


def start_watchdog() -> None:
    """Starts the heartbeat on the running event loop and the thread that watches it. Call from the loop's thread."""
    global _heartbeat_task
    state = {"beat": time.monotonic()}

    async def heartbeat() -> None:
        while True:
            state["beat"] = time.monotonic()
            await asyncio.sleep(HEARTBEAT_S)

    loop = asyncio.get_running_loop()
    _heartbeat_task = loop.create_task(heartbeat())
    threading.Thread(target=_watch, args=(loop, threading.get_ident(), state), name="loop-watchdog", daemon=True).start()


def stop_watchdog() -> None:
    """Stops the watchdog. Called when the app shuts down, because the loop then stops answering on purpose."""
    _stop.set()
    if _heartbeat_task is not None:
        _heartbeat_task.cancel()


@router.post("/api/client-log")
async def client_log(request: Request):
    """Writes the problems the browser reports ({events: [{level: 'error' | 'warn', message, at}]}) to the log."""
    try:
        body = await request.json()
    except ValueError:
        return {"logged": 0}
    events = body.get("events") if isinstance(body, dict) else None
    if not isinstance(events, list):
        return {"logged": 0}
    now = time.time()
    logged = 0
    for event in events:
        if not isinstance(event, dict) or not isinstance(event.get("message"), str):
            continue
        event_id = event.get("id")
        if isinstance(event_id, str):
            if event_id in _seen_event_set:
                continue
            if len(_seen_event_ids) == _seen_event_ids.maxlen:
                _seen_event_set.discard(_seen_event_ids[0])
            _seen_event_ids.append(event_id)
            _seen_event_set.add(event_id)
        text = event["message"]
        at = event.get("at")
        if isinstance(at, (int, float)) and not isinstance(at, bool):
            try:
                text = f"{datetime.fromtimestamp(at / 1000).strftime('%H:%M:%S')} {text}"
            except (OverflowError, OSError, ValueError):
                pass
            late = now - at / 1000
            if late >= LATE_EVENT_S:
                text += f" (reached the server {late:.0f} s late)"
        browser_log.log(logging.ERROR if event.get("level") == "error" else logging.WARNING, "%s", text)
        logged += 1
    return {"logged": logged}
