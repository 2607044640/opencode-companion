#!/usr/bin/env python3
"""
OpenCode Companion Host Self-Healing Watchdog (companion_watchdog.pyw)
Continuously ensures:
  1. Windows host Companion server (node serve.mjs) is running on 127.0.0.1:5173.
  2. WSL2 OpenCode backend daemon (opencode-web.service) is running on port 5001
     (unless Windows native daemon :5002 is actively running or switching).
  3. New-API Gateway (Docker new-api) is healthy on 127.0.0.1:3000 via non-blocking
     background recovery thread so Docker timeouts never stall :5173/:5001 monitoring.
  4. Whitelist Bridge on port 5000 is running.
Hardened with Windows SO_EXCLUSIVEADDRUSE single-instance lock, rotating logs,
and live PID validation on opencode-win.pid.
"""

import ctypes
import http.client
import os
import socket
import subprocess
import sys
import threading
import time

HOST = '127.0.0.1'
PORT_FRONTEND = 5173
PORT_BACKEND = 5001
PORT_BACKEND_WIN = 5002
WIN_PID_FILE = r"C:\APISpace\opencode-win\opencode-win.pid"
PORT_GATEWAY = 3000
PORT_BRIDGE = 5000
COMPANION_DIR = os.path.dirname(os.path.abspath(__file__))
SERVE_SCRIPT = os.path.join(COMPANION_DIR, 'serve.mjs')
BRIDGE_SCRIPT = r"C:\APISpace\tools\whitelist_bridge\server.py"
GATEWAY_COMPOSE_DIR = r"C:\APISpace\gateway"
LOG_FILE = os.path.join(COMPANION_DIR, 'watchdog.log')
LOG_MAX_BYTES = 512 * 1024
LOG_BACKUPS = 2

LOCK_PORT = 51739
ENABLE_COMFYUI = False
SWITCHING_SENTINEL_TTL_SEC = 60.0

_log_lock = threading.Lock()
_gateway_lock = threading.Lock()
_gateway_recovering = False
_last_gateway_restart = 0.0
GATEWAY_RESTART_COOLDOWN = 20.0
_last_comfy_restart = 0.0
_last_bridge_restart = 0.0
COMFY_RESTART_COOLDOWN = 60.0
BRIDGE_RESTART_COOLDOWN = 60.0


def _rotate_log_if_needed():
    try:
        if not os.path.exists(LOG_FILE) or os.path.getsize(LOG_FILE) < LOG_MAX_BYTES:
            return
        for idx in range(LOG_BACKUPS, 0, -1):
            src = LOG_FILE if idx == 1 else f"{LOG_FILE}.{idx - 1}"
            dst = f"{LOG_FILE}.{idx}"
            if os.path.exists(src):
                try:
                    os.replace(src, dst)
                except OSError:
                    pass
    except OSError:
        pass


def log(msg):
    with _log_lock:
        try:
            _rotate_log_if_needed()
            with open(LOG_FILE, 'a', encoding='utf-8') as f:
                f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n")
        except Exception:
            pass


def acquire_single_instance_lock():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        # CRITICAL on Windows: SO_REUSEADDR allows duplicate binds on the same port!
        # Use SO_EXCLUSIVEADDRUSE on Windows to enforce strict single-instance ownership.
        if os.name == 'nt' and hasattr(socket, 'SO_EXCLUSIVEADDRUSE'):
            s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        s.bind((HOST, LOCK_PORT))
        s.listen(1)
        return s
    except OSError as e:
        log(f"Lock acquire failed on {LOCK_PORT}: {e}. Another instance already running.")
        sys.exit(0)


def is_port_listening(port, timeout=0.3):
    try:
        with socket.create_connection((HOST, port), timeout=timeout):
            return True
    except (socket.timeout, ConnectionRefusedError, OSError):
        return False


def is_win_pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    if os.name != 'nt':
        return False
    try:
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return ctypes.get_last_error() == 5
        try:
            exit_code = ctypes.c_ulong()
            if kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
                return exit_code.value == STILL_ACTIVE
            return True
        finally:
            kernel32.CloseHandle(handle)
    except Exception:
        return False


def is_windows_daemon_active_or_switching() -> bool:
    if is_port_listening(PORT_BACKEND_WIN, timeout=0.2):
        return True
    if not os.path.exists(WIN_PID_FILE):
        return False
    try:
        raw = open(WIN_PID_FILE, 'r', encoding='utf-8').read().strip()
        age = time.time() - os.path.getmtime(WIN_PID_FILE)
        if raw == 'switching':
            if age < SWITCHING_SENTINEL_TTL_SEC:
                return True
            log(f"Removing stale WIN_PID_FILE switching sentinel (age={age:.1f}s).")
            os.unlink(WIN_PID_FILE)
            return False
        if raw.isdigit() and is_win_pid_alive(int(raw)):
            return True
        log(f"Removing stale WIN_PID_FILE (pid={raw or 'empty'} not alive).")
        os.unlink(WIN_PID_FILE)
        return False
    except OSError:
        return False


def check_gateway_healthy(port=PORT_GATEWAY, timeout=1.0):
    try:
        conn = http.client.HTTPConnection(HOST, port, timeout=timeout)
        conn.request("GET", "/v1/models")
        resp = conn.getresponse()
        status = resp.status
        conn.close()
        return status in (200, 401, 403, 404)
    except Exception:
        return False


def _recover_gateway_worker():
    global _gateway_recovering
    try:
        log("Gateway unhealthy on port 3000. Initiating async auto-recovery...")
        try:
            res = subprocess.run(
                ['docker', 'restart', 'new-api'],
                creationflags=0x08000000,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
            )
            if res.returncode == 0:
                log("docker restart new-api succeeded.")
                return
        except Exception as e:
            log(f"docker restart new-api failed: {e}")

        try:
            res = subprocess.run(
                ['docker', 'compose', '-f', os.path.join(GATEWAY_COMPOSE_DIR, 'docker-compose.yml'), 'up', '-d'],
                creationflags=0x08000000,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=15,
            )
            log(f"docker compose up -d exit code: {res.returncode}")
        except Exception as e:
            log(f"docker compose up -d error: {e}")
    finally:
        with _gateway_lock:
            _gateway_recovering = False


def ensure_gateway():
    global _last_gateway_restart, _gateway_recovering
    if check_gateway_healthy(PORT_GATEWAY, timeout=1.0):
        return
    with _gateway_lock:
        now = time.time()
        if _gateway_recovering or (now - _last_gateway_restart < GATEWAY_RESTART_COOLDOWN):
            return
        _gateway_recovering = True
        _last_gateway_restart = now
    t = threading.Thread(target=_recover_gateway_worker, name='gateway-recovery', daemon=True)
    t.start()


def ensure_wsl_daemon():
    if is_windows_daemon_active_or_switching():
        return
    if is_port_listening(PORT_BACKEND, timeout=0.3):
        return
    log("WSL opencode-web.service not listening on port 5001. Starting...")
    try:
        subprocess.run(
            ['wsl', '-d', 'opencode-jail', '-u', 'root', 'systemctl', 'start', 'opencode-web.service'],
            creationflags=0x08000000,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
    except Exception as e:
        log(f"Failed to start WSL service: {e}")


def ensure_companion_server():
    if is_port_listening(PORT_FRONTEND, timeout=0.3):
        return

    log("Companion frontend not listening on port 5173. Starting node serve.mjs...")
    node_paths = [
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
    ]
    node_exe = next((p for p in node_paths if os.path.exists(p)), 'node.exe')

    flags = 0x00000008 | 0x00000200 | 0x08000000
    try:
        subprocess.Popen(
            [node_exe, SERVE_SCRIPT],
            cwd=COMPANION_DIR,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=flags,
            close_fds=True,
        )
    except Exception as e:
        log(f"Failed to start companion server: {e}")


def ensure_whitelist_bridge():
    if is_port_listening(PORT_BRIDGE, timeout=0.3):
        return
    if not os.path.exists(BRIDGE_SCRIPT):
        return

    log("Whitelist Bridge not listening on port 5000. Starting server.py...")
    pythonw_exe = sys.executable
    if pythonw_exe.lower().endswith("python.exe"):
        cand = pythonw_exe[:-10] + "pythonw.exe"
        if os.path.exists(cand):
            pythonw_exe = cand

    flags = 0x00000008 | 0x00000200 | 0x08000000
    try:
        subprocess.Popen(
            [pythonw_exe, BRIDGE_SCRIPT],
            cwd=os.path.dirname(BRIDGE_SCRIPT),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=flags,
            close_fds=True,
        )
    except Exception as e:
        log(f"Failed to start whitelist bridge: {e}")


def main():
    log(f"Companion Watchdog starting (pid={os.getpid()})...")
    _lock = acquire_single_instance_lock()
    log(f"Acquired exclusive single-instance lock on port {LOCK_PORT} (pid={os.getpid()}). Entering monitor loop.")

    while True:
        try:
            ensure_gateway()
            ensure_wsl_daemon()
            ensure_companion_server()
            ensure_whitelist_bridge()
        except Exception as e:
            log(f"Main loop error: {e}")
        time.sleep(3.0)


if __name__ == '__main__':
    main()
