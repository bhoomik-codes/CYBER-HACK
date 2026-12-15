"""Supervise the guided UI, local API, and security portal with a live dev TUI."""

from __future__ import annotations

import argparse
import csv
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from collections import deque
from dataclasses import dataclass
from datetime import datetime
from io import StringIO
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOG_DIR = ROOT / ".startup-logs"
SERVICES = (
    ("API", 8000, "http://127.0.0.1:8000/api/health"),
    ("Security portal", 8100, "http://127.0.0.1:8100/sec-api/health"),
    ("Website", 5175, "http://127.0.0.1:5175/"),
)

_ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")
_PRINT_LOCK = threading.Lock()
_USE_COLOR = False

_ANSI = {
    "reset": "\033[0m",
    "bold": "\033[1m",
    "dim": "\033[2m",
    "rev": "\033[7m",
    "cyan": "\033[36m",
    "green": "\033[32m",
    "magenta": "\033[35m",
    "blue": "\033[34m",
    "yellow": "\033[33m",
    "red": "\033[31m",
}

_SERVICE_COLORS = {
    "Supervisor": "cyan",
    "API": "green",
    "Security portal": "magenta",
    "Website": "blue",
}


@dataclass(frozen=True)
class LogEntry:
    timestamp: str
    source: str
    level: str
    text: str


def _init_console_colors() -> bool:
    """Enable ANSI colors/VT100 on Windows 10+ terminals when stdout is a TTY."""
    if not sys.stdout.isatty():
        return False
    if os.name != "nt":
        return True
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
        mode = ctypes.c_uint32()
        if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            kernel32.SetConsoleMode(handle, mode.value | 0x0004)  # ENABLE_VIRTUAL_TERMINAL_PROCESSING
            return True
    except Exception:
        return False
    return False


def _classify_level(text: str) -> str:
    lower = text.lower()
    if any(tok in lower for tok in ("traceback", "exception", "critical", "error:", "failed", " 500 ", " 502 ", " 503 ")):
        return "error"
    if any(tok in lower for tok in ("warning", "warn:", " 404 ", " 401 ", " 403 ", " 422 ")):
        return "warn"
    return "info"


class LogStore:
    """Thread-safe ring buffer of interleaved Python, web server, and supervisor logs."""

    def __init__(self, maxlen: int = 5000) -> None:
        self._lock = threading.Lock()
        self._entries: deque[LogEntry] = deque(maxlen=maxlen)
        self._counts: dict[str, int] = {}
        self.version = 0

    def add(self, source: str, text: str, level: str | None = None) -> None:
        clean = _ANSI_RE.sub("", text).replace("\t", "  ").rstrip("\r\n")
        if not clean:
            return
        entry = LogEntry(
            timestamp=datetime.now().strftime("%H:%M:%S"),
            source=source,
            level=level or _classify_level(clean),
            text=clean,
        )
        with self._lock:
            self._entries.append(entry)
            self._counts[source] = self._counts.get(source, 0) + 1
            self.version += 1

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self.version += 1

    def count(self, source: str) -> int:
        with self._lock:
            return self._counts.get(source, 0)

    def query(self, source_filter: str | None, search: str, errors_only: bool) -> list[LogEntry]:
        needle = search.strip().lower()
        with self._lock:
            items = list(self._entries)
        if source_filter:
            items = [e for e in items if e.source == source_filter]
        if errors_only:
            items = [e for e in items if e.level in {"warn", "error"}]
        if needle:
            items = [e for e in items if needle in e.text.lower() or needle in e.source.lower()]
        return items


def _fmt_tag(source: str, timestamp: str | None = None) -> str:
    stamp = timestamp or datetime.now().strftime("%H:%M:%S")
    label = f"{source:<15}"
    if not _USE_COLOR:
        return f"[{stamp}] [{label}]"
    color = _ANSI.get(_SERVICE_COLORS.get(source, "cyan"), "")
    return f"{_ANSI['dim']}[{stamp}]{_ANSI['reset']} {color}[{label}]{_ANSI['reset']}"


def _plain_print(entry: LogEntry, stream=None) -> None:
    target = stream or sys.stdout
    tag = _fmt_tag(entry.source, entry.timestamp)
    if _USE_COLOR and entry.level in {"warn", "error"}:
        color = _ANSI["yellow"] if entry.level == "warn" else _ANSI["red"]
        text = f"{tag} {color}{entry.text}{_ANSI['reset']}"
    else:
        text = f"{tag} {entry.text}"
    with _PRINT_LOCK:
        print(text, file=target, flush=True)


def _stream_pipe(name: str, pipe, log_handle, store: LogStore, tui_active: bool) -> None:
    """Forward child stdout/stderr line-by-line to log file, store, and optional plain console."""
    try:
        for raw_line in iter(pipe.readline, b""):
            try:
                log_handle.write(raw_line)
                log_handle.flush()
            except OSError:
                pass
            text = raw_line.decode("utf-8", errors="replace").rstrip("\r\n")
            if not text:
                continue
            store.add(name, text)
            if not tui_active:
                clean = _ANSI_RE.sub("", text)
                _plain_print(LogEntry(datetime.now().strftime("%H:%M:%S"), name, _classify_level(clean), clean))
    except (OSError, ValueError):
        pass
    finally:
        try:
            pipe.close()
        except OSError:
            pass


def local_env() -> dict[str, str]:
    """Load local secrets for child services without exposing them to the browser build."""
    values: dict[str, str] = {}
    path = ROOT / ".env"
    if path.is_file():
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line or line.lstrip().startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            if key.isidentifier():
                values[key] = value.strip().strip('"').strip("'")
    return values


def port_busy(port: int) -> bool:
    with socket.socket() as sock:
        sock.settimeout(0.3)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def listening_pids(ports: set[int]) -> dict[int, set[int]]:
    """Return Windows TCP listener PIDs for the requested local ports."""
    result = subprocess.run(
        ["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True,
        errors="replace", timeout=10, check=True,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    owners: dict[int, set[int]] = {port: set() for port in ports}
    for line in result.stdout.splitlines():
        fields = line.split()
        if len(fields) != 5 or fields[0] != "TCP" or fields[3] != "LISTENING":
            continue
        try:
            port = int(fields[1].rsplit(":", 1)[1])
            pid = int(fields[4])
        except (ValueError, IndexError):
            continue
        if port in owners:
            owners[port].add(pid)
    return owners


def process_name(pid: int) -> str:
    try:
        result = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/FO", "CSV", "/NH"],
            capture_output=True, text=True, errors="replace", timeout=10, check=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        row = next(csv.reader(StringIO(result.stdout)), [])
        return row[0] if len(row) > 1 and row[1] == str(pid) else "unknown process"
    except (OSError, subprocess.SubprocessError):
        return "unknown process"


def clear_occupied_ports() -> bool:
    occupied = [(name, port) for name, port, _ in SERVICES if port_busy(port)]
    if not occupied:
        return True
    print("\nYe ports pehle se use ho rahe hain:")
    if os.name != "nt":
        print(", ".join(f"{name} ({port})" for name, port in occupied), file=sys.stderr)
        print("Existing service band karke dobara chalayein.", file=sys.stderr)
        return False
    ports = {port for _, port in occupied}
    try:
        owners = listening_pids(ports)
    except (OSError, subprocess.SubprocessError):
        print("Port use karne wale process ka pata nahi chal saka. Manually band karke dobara chalayein.", file=sys.stderr)
        return False
    if any(not owners[port] for port in ports):
        print("Kisi port ka process nahi mila. Manually band karke dobara chalayein.", file=sys.stderr)
        return False
    for name, port in occupied:
        for pid in sorted(owners[port]):
            print(f"  {name} ({port}): {process_name(pid)} (PID {pid})")
    pids = set().union(*owners.values())
    if any(pid <= 4 or pid in {os.getpid(), os.getppid()} for pid in pids):
        print("System ya current process mila; automatic stop allowed nahi hai.", file=sys.stderr)
        return False
    try:
        answer = input("In processes ko stop karke Drishti chalu karein? [y/N]: ").strip().lower()
    except (EOFError, KeyboardInterrupt):
        print()
        return False
    if answer not in {"y", "yes", "haan", "ha"}:
        print("Theek hai. Koi existing process stop nahi hua.")
        return False
    if listening_pids(ports) != owners:
        print("Port owner badal gaya. Dobara start karein.", file=sys.stderr)
        return False
    for pid in sorted(pids):
        result = subprocess.run(
            ["taskkill", "/PID", str(pid), "/F"], capture_output=True, text=True,
            errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if result.returncode != 0:
            print(f"PID {pid} stop nahi hua: {result.stderr.strip() or result.stdout.strip()}", file=sys.stderr)
            return False
        print(f"Stopped PID {pid}.")
    for _ in range(20):
        if not any(port_busy(port) for port in ports):
            return True
        time.sleep(0.25)
    print("Ports abhi bhi busy hain. Dobara try karein.", file=sys.stderr)
    return False


def ready(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=1) as response:
            return 200 <= response.status < 500
    except (OSError, urllib.error.URLError):
        return False


def tail(path: Path, lines: int = 14) -> str:
    try:
        return "\n".join(path.read_text(encoding="utf-8", errors="replace").splitlines()[-lines:])
    except OSError:
        return "No log output yet."


def stop(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(
            ["taskkill", "/PID", str(process.pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return
    process.terminate()
    try:
        process.wait(timeout=7)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=3)


def python_snapshot(directories: tuple[Path, ...]) -> dict[Path, tuple[int, int]]:
    """Track only source files; uploads, models, and cache changes must not restart servers."""
    snapshot = {}
    for directory in directories:
        for path in directory.rglob("*.py"):
            try:
                stat = path.stat()
                snapshot[path] = (stat.st_mtime_ns, stat.st_size)
            except OSError:
                continue
    return snapshot


def changed_python_files(old: dict[Path, tuple[int, int]], new: dict[Path, tuple[int, int]]) -> list[str]:
    paths = set(old) | set(new)
    changed = [path for path in paths if old.get(path) != new.get(path)]
    return sorted(str(path.relative_to(ROOT)) for path in changed)


def _start_service(
    name: str,
    command: list[str],
    env: dict[str, str],
    no_window: int,
    log_path: Path,
    store: LogStore,
    tui_active: bool,
    append: bool = False,
):
    mode = "ab" if append else "wb"
    handle = log_path.open(mode)
    if append:
        handle.write(b"\n--- Code changed; restarting service ---\n")
        handle.flush()
    try:
        process = subprocess.Popen(
            command,
            cwd=ROOT,
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=no_window,
        )
    except OSError:
        handle.close()
        raise
    reader = threading.Thread(
        target=_stream_pipe,
        args=(name, process.stdout, handle, store, tui_active),
        daemon=True,
    )
    reader.start()
    return process, handle, reader


def restart_entry(
    entry: tuple,
    command: list[str],
    env: dict[str, str],
    no_window: int,
    port: int,
    store: LogStore,
    tui_active: bool,
) -> tuple:
    name, process, log_path, handle, reader = entry
    store.add("Supervisor", f"Stopping {name} (PID {process.pid}) on port {port}...")
    stop(process)
    reader.join(timeout=2)
    handle.close()
    for _ in range(20):
        if not port_busy(port):
            break
        time.sleep(0.25)
    else:
        raise OSError(f"port {port} is still busy after stopping {name}")
    new_process, new_handle, new_reader = _start_service(
        name, command, env, no_window, log_path, store, tui_active, append=True
    )
    store.add("Supervisor", f"Restarted {name} (PID {new_process.pid}) -> http://127.0.0.1:{port}")
    return name, new_process, log_path, new_handle, new_reader


class DevTUI:
    """Zero-dependency interactive terminal UI for navigating Python & Web server logs."""

    TABS = (
        ("0", "All", None),
        ("1", "API", "API"),
        ("2", "Portal", "Security portal"),
        ("3", "Website", "Website"),
        ("4", "Supervisor", "Supervisor"),
    )

    def __init__(self, store: LogStore, watch_enabled: bool) -> None:
        self.store = store
        self.watch_enabled = watch_enabled
        self.tab_index = 0
        self.scroll_offset = 0
        self.auto_follow = True
        self.errors_only = False
        self.search = ""
        self.search_mode = False
        self._entered = False
        self._last_render_key: tuple | None = None

    def enter(self) -> None:
        if not self._entered:
            sys.stdout.write("\033[?1049h\033[?25l\033[2J\033[H")
            sys.stdout.flush()
            self._entered = True

    def exit(self) -> None:
        if self._entered:
            sys.stdout.write("\033[?25h\033[?1049l")
            sys.stdout.flush()
            self._entered = False

    def poll_key(self) -> str | None:
        """Read non-blocking key presses on Windows and return an action name if any."""
        if os.name != "nt":
            return None
        import msvcrt

        while msvcrt.kbhit():
            ch = msvcrt.getwch()
            if ch == "\x03":
                raise KeyboardInterrupt
            if self.search_mode:
                if ch in ("\r", "\n"):
                    self.search_mode = False
                elif ch == "\x1b":
                    self.search = ""
                    self.search_mode = False
                elif ch == "\x08":
                    self.search = self.search[:-1]
                elif ch.isprintable():
                    self.search += ch
                self.scroll_offset = 0
                self._last_render_key = None
                continue

            if ch in ("\x00", "\xe0"):
                code = msvcrt.getwch() if msvcrt.kbhit() else ""
                if code == "H":  # Up
                    self._scroll(1)
                elif code == "P":  # Down
                    self._scroll(-1)
                elif code == "I":  # PgUp
                    self._scroll(10)
                elif code == "Q":  # PgDn
                    self._scroll(-10)
                elif code == "G":  # Home
                    self.auto_follow = False
                    self.scroll_offset = 10**9
                elif code == "O":  # End
                    self.auto_follow = True
                    self.scroll_offset = 0
            elif ch in ("0", "1", "2", "3", "4"):
                self.tab_index = int(ch)
                self.scroll_offset = 0
                self.auto_follow = True
            elif ch == "\t":
                self.tab_index = (self.tab_index + 1) % len(self.TABS)
                self.scroll_offset = 0
                self.auto_follow = True
            elif ch == "k":
                self._scroll(1)
            elif ch == "j":
                self._scroll(-1)
            elif ch == "g":
                self.auto_follow = False
                self.scroll_offset = 10**9
            elif ch == "G":
                self.auto_follow = True
                self.scroll_offset = 0
            elif ch in ("/", "f"):
                self.search_mode = True
            elif ch == "\x1b" and self.search:
                self.search = ""
            elif ch == "e":
                self.errors_only = not self.errors_only
                self.scroll_offset = 0
            elif ch == " ":
                self.auto_follow = not self.auto_follow
                if self.auto_follow:
                    self.scroll_offset = 0
            elif ch == "c":
                self.store.clear()
                self.scroll_offset = 0
            elif ch == "r":
                return "restart_python"
            elif ch == "q":
                return "quit"
            self._last_render_key = None
        return None

    def _scroll(self, delta: int) -> None:
        self.scroll_offset = max(0, self.scroll_offset + delta)
        self.auto_follow = self.scroll_offset == 0

    def render(self, statuses: list[tuple[str, int, str, int | None]]) -> None:
        size = shutil.get_terminal_size((120, 32))
        cols, rows = max(60, size.columns), max(16, size.lines)
        _, tab_label, source_filter = self.TABS[self.tab_index]
        entries = self.store.query(source_filter, self.search, self.errors_only)
        body_rows = max(4, rows - 6)

        max_offset = max(0, len(entries) - body_rows)
        if self.auto_follow:
            self.scroll_offset = 0
        else:
            self.scroll_offset = min(self.scroll_offset, max_offset)

        end_idx = len(entries) - self.scroll_offset
        start_idx = max(0, end_idx - body_rows)
        visible = entries[start_idx:end_idx]

        render_key = (
            cols, rows, self.store.version, self.tab_index, self.scroll_offset,
            self.auto_follow, self.errors_only, self.search, self.search_mode, tuple(statuses),
        )
        if render_key == self._last_render_key:
            return
        self._last_render_key = render_key

        c = _ANSI
        lines: list[str] = []

        # 1. Top title bar
        follow_badge = f"{c['green']}LIVE{c['reset']}" if self.auto_follow else f"{c['yellow']}PAUSED{c['reset']}"
        watch_badge = "WATCH:ON" if self.watch_enabled else "WATCH:OFF"
        title = (
            f"{c['bold']}{c['cyan']} DRISHTI DEV CONSOLE {c['reset']} "
            f"| UI: http://127.0.0.1:5175 | {watch_badge} | {follow_badge}"
        )
        lines.append(title)

        # 2. Service status strip
        svc_parts = []
        for name, port, st, pid in statuses:
            st_col = c["green"] if st == "READY" else (c["yellow"] if st == "STARTING" else c["red"])
            pid_txt = f"#{pid}" if pid else "-"
            svc_parts.append(f"{c['bold']}{name}{c['reset']}(:{port} {st_col}{st}{c['reset']} {pid_txt})")
        lines.append(" " + "  |  ".join(svc_parts))

        # 3. Tabs + active filters
        tab_parts = []
        for idx_str, lbl, src in self.TABS:
            cnt = len(self.store.query(src, "", False)) if src else sum(self.store.count(s) for s in ("API", "Security portal", "Website", "Supervisor"))
            is_cur = int(idx_str) == self.tab_index
            chip = f"[{idx_str}] {lbl} ({cnt})"
            if is_cur:
                tab_parts.append(f"{c['rev']}{c['bold']} {chip} {c['reset']}")
            else:
                tab_parts.append(f" {chip} ")
        filter_txt = ""
        if self.errors_only:
            filter_txt += f"  {c['red']}[WARN+ERR]{c['reset']}"
        if self.search_mode:
            filter_txt += f"  {c['yellow']}Search: {self.search}_{c['reset']}"
        elif self.search:
            filter_txt += f"  {c['yellow']}Filter: '{self.search}' (Esc clear){c['reset']}"
        lines.append(" " + "".join(tab_parts) + filter_txt)

        # 4. Divider
        lines.append(f"{c['dim']}{'─' * cols}{c['reset']}")

        # 5. Log body
        for i in range(body_rows):
            if i < len(visible):
                e = visible[i]
                tag = _fmt_tag(e.source, e.timestamp)
                prefix_len = 28  # "[HH:MM:SS] [123456789012345] "
                avail = max(16, cols - prefix_len - 1)
                msg = e.text if len(e.text) <= avail else e.text[: avail - 1] + "…"
                if e.level == "error":
                    lines.append(f"{tag} {c['red']}{msg}{c['reset']}")
                elif e.level == "warn":
                    lines.append(f"{tag} {c['yellow']}{msg}{c['reset']}")
                else:
                    lines.append(f"{tag} {msg}")
            else:
                lines.append("")

        # 6. Footer / keybindings + scroll position
        lines.append(f"{c['dim']}{'─' * cols}{c['reset']}")
        pos = f"Showing {start_idx + 1}-{end_idx}/{len(entries)}" if entries else "No matching logs"
        keys = "[0-4/Tab] View  [↑↓/PgUpDn] Scroll  [End] Live  [/] Search  [e] Warn/Err  [r] Restart Py  [c] Clear  [q] Quit"
        footer = f" {c['cyan']}{keys}{c['reset']}  |  {pos} ({tab_label})"
        lines.append(footer[: cols + 32])

        frame = "\033[H" + "\n".join(f"{ln}\033[K" for ln in lines[:rows]) + "\033[J"
        with _PRINT_LOCK:
            sys.stdout.write(frame)
            sys.stdout.flush()


def main() -> int:
    global _USE_COLOR
    _USE_COLOR = _init_console_colors()

    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--no-watch", action="store_true", help="Run without automatic code reloads.")
    parser.add_argument("--no-tui", action="store_true", help="Stream plain logs instead of opening the TUI.")
    args = parser.parse_args()

    if not clear_occupied_ports():
        return 1

    LOG_DIR.mkdir(exist_ok=True)
    env = os.environ.copy()
    loaded_env = local_env()
    for key, value in loaded_env.items():
        env.setdefault(key, value)
    env["PYTHONPATH"] = str(ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    env["DRISHTI_FRONTEND_PORT"] = "5175"
    env["DRISHTI_BACKEND_PORT"] = "8000"
    env["DRISHTI_PORTAL_PORT"] = "8100"

    use_tui = (not args.no_tui) and sys.stdout.isatty() and _USE_COLOR
    store = LogStore()
    tui = DevTUI(store, watch_enabled=not args.no_watch) if use_tui else None

    def emit(source: str, message: str, level: str = "info") -> None:
        store.add(source, message, level=level)
        if not use_tui:
            _plain_print(LogEntry(datetime.now().strftime("%H:%M:%S"), source, level, message))

    emit("Supervisor", f"Drishti supervisor starting | Python {sys.version.split()[0]} | Root: {ROOT}")
    emit("Supervisor", "Port check passed: 8000, 8100, and 5175 are free.")
    if loaded_env:
        emit("Supervisor", f"Loaded {len(loaded_env)} environment variable(s) from .env.")

    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    api_command = [
        sys.executable, "-m", "uvicorn", "backend.main:app",
        "--host", "127.0.0.1", "--port", "8000", "--log-level", "info",
    ]
    portal_command = [
        sys.executable, "-m", "uvicorn", "security_portal.app:app",
        "--host", "127.0.0.1", "--port", "8100", "--log-level", "info",
    ]
    commands = (
        ("API", api_command),
        ("Security portal", portal_command),
        ("Website", ["node", str(ROOT / "node_modules" / "vite" / "bin" / "vite.js"), "--host", "127.0.0.1", "--port", "5175"]),
    )

    processes: list[tuple[str, subprocess.Popen[bytes], Path, object, threading.Thread]] = []
    ready_flags = {name: False for name, _, _ in SERVICES}
    try:
        if tui is not None:
            tui.enter()

        start_time = time.monotonic()
        for (name, command), (_, port, health_url) in zip(commands, SERVICES):
            log_path = LOG_DIR / (name.lower().replace(" ", "-") + ".log")
            process, handle, reader = _start_service(name, command, env, no_window, log_path, store, use_tui)
            processes.append((name, process, log_path, handle, reader))
            emit("Supervisor", f"Launched {name} (PID {process.pid}) | port {port} | health: {health_url} | log: {log_path.name}")

        def current_statuses() -> list[tuple[str, int, str, int | None]]:
            out = []
            for (svc_name, port, _), (_, proc, _, _, _) in zip(SERVICES, processes):
                if proc.poll() is not None:
                    st = f"EXIT({proc.returncode})"
                elif ready_flags.get(svc_name):
                    st = "READY"
                else:
                    st = "STARTING"
                out.append((svc_name, port, st, proc.pid))
            return out

        deadline = time.monotonic() + 45
        waiting = list(SERVICES)
        while waiting and time.monotonic() < deadline:
            if tui is not None:
                if tui.poll_key() == "quit":
                    return 0
                tui.render(current_statuses())
            for name, process, log_path, _, _ in processes:
                if process.poll() is not None:
                    if tui is not None:
                        tui.exit()
                    print(f"{name} stopped during startup (exit {process.returncode}).\n{tail(log_path)}", file=sys.stderr)
                    return 1
            still_waiting = []
            for item in waiting:
                svc_name, svc_port, svc_url = item
                if ready(svc_url):
                    ready_flags[svc_name] = True
                    elapsed = time.monotonic() - start_time
                    emit("Supervisor", f"READY: {svc_name} responded on port {svc_port} ({elapsed:.1f}s)")
                else:
                    still_waiting.append(item)
            waiting = still_waiting
            if waiting:
                time.sleep(0.25)

        if waiting:
            if tui is not None:
                tui.exit()
            for name, _, log_path, _, _ in processes:
                if any(item[0] == name for item in waiting):
                    print(f"{name} did not become ready.\n{tail(log_path)}", file=sys.stderr)
            return 1

        emit("Supervisor", f"All services ready! UI: http://127.0.0.1:5175 | Portal: http://127.0.0.1:5175/security-portal | Logs: {LOG_DIR}")
        if not use_tui:
            print("\nDrishti Tool:    http://127.0.0.1:5175")
            print("Advanced tools:  http://127.0.0.1:5175/legacy?tab=desk")
            print("Security portal: http://127.0.0.1:5175/security-portal")
            print(f"Log files:       {LOG_DIR}")
            print("Press Ctrl+C to stop all three services.\n", flush=True)

        if not args.no_browser:
            webbrowser.open("http://127.0.0.1:5175")

        watch_dirs = (ROOT / "backend", ROOT / "security_portal")
        snapshot = python_snapshot(watch_dirs) if not args.no_watch else {}
        pending_change: float | None = None
        changed_files: list[str] = []
        reported_stops: set[str] = set()

        while True:
            action = tui.poll_key() if tui is not None else None
            if action == "quit":
                emit("Supervisor", "Quit requested from TUI — stopping services...", level="warn")
                return 0
            if action == "restart_python":
                emit("Supervisor", "Manual restart triggered for API & Security portal...", level="warn")
                for index in (0, 1):
                    ready_flags[SERVICES[index][0]] = False
                    processes[index] = restart_entry(
                        processes[index], commands[index][1], env, no_window, SERVICES[index][1], store, use_tui
                    )
                    if ready(SERVICES[index][2]):
                        ready_flags[SERVICES[index][0]] = True
                reported_stops.clear()

            if not args.no_watch:
                current = python_snapshot(watch_dirs)
                if current != snapshot:
                    changed_files = sorted(set(changed_files) | set(changed_python_files(snapshot, current)))
                    snapshot = current
                    pending_change = time.monotonic()
                if pending_change is not None and time.monotonic() - pending_change >= 0.8:
                    pending_change = None
                    summary = ", ".join(changed_files[:5]) + (f" (+{len(changed_files) - 5} more)" if len(changed_files) > 5 else "")
                    changed_files = []
                    emit("Supervisor", f"Python file(s) changed [{summary}]; restarting API & Security portal...", level="warn")
                    for index in (0, 1):
                        try:
                            ready_flags[SERVICES[index][0]] = False
                            processes[index] = restart_entry(
                                processes[index], commands[index][1], env, no_window, SERVICES[index][1], store, use_tui
                            )
                        except OSError as exc:
                            emit("Supervisor", f"{commands[index][0]} restart failed: {exc}", level="error")
                    reported_stops.clear()
                    snapshot = python_snapshot(watch_dirs)

            for svc_name, _, svc_url in SERVICES[:2]:
                if not ready_flags[svc_name] and ready(svc_url):
                    ready_flags[svc_name] = True
                    emit("Supervisor", f"READY: {svc_name} is back online.")

            for name, process, log_path, _, _ in processes:
                if process.poll() is not None:
                    ready_flags[name] = False
                    if args.no_watch or name == "Website":
                        if tui is not None:
                            tui.exit()
                        print(f"{name} stopped (exit {process.returncode}).\n{tail(log_path)}", file=sys.stderr)
                        return 1
                    if name not in reported_stops:
                        emit("Supervisor", f"{name} stopped (exit {process.returncode}). Save a Python file or press 'r' to restart.", level="error")
                        reported_stops.add(name)

            if tui is not None:
                tui.render(current_statuses())
                time.sleep(0.1)
            else:
                time.sleep(0.4)
    except KeyboardInterrupt:
        emit("Supervisor", "Ctrl+C received — stopping all Drishti services...", level="warn")
        return 0
    finally:
        if tui is not None:
            tui.exit()
        for name, process, _, _, reader in reversed(processes):
            stop(process)
            reader.join(timeout=2)
        for _, _, _, handle, _ in processes:
            handle.close()
        print("All Drishti services stopped.")


if __name__ == "__main__":
    raise SystemExit(main())
