"""Prepare the shared OpenCode SQLite DB before switching between Linux and Windows daemons.

1. Flushes and truncates any WAL left by the stopped daemon.
2. Rewrites stored project/worktree/session paths to match the target OS mode.
"""

from __future__ import annotations

import argparse
import sqlite3
from pathlib import Path

DEFAULT_SHARED_DB = Path(r"C:\Users\26070\.local\share\opencode-shared\opencode\opencode.db")

LINUX_TO_WIN_PREFIXES = (
    ("/home/developer/projects/APISpace", "C:/APISpace"),
    ("/workspace/projects/APISpace", "C:/APISpace"),
    ("/home/developer/projects/ObsidianNote", "C:/ObsidianNote"),
    ("/workspace/projects/ObsidianNote", "C:/ObsidianNote"),
    ("/home/developer/projects/ObsidianDev", "C:/ObsidianDev"),
    ("/workspace/projects/ObsidianDev", "C:/ObsidianDev"),
    ("/home/developer/projects/AISpace", "C:/Godot/AISpace"),
    ("/workspace/projects/AISpace", "C:/Godot/AISpace"),
    ("/home/developer/projects/AICore", "C:/AICore"),
    ("/workspace/projects/AICore", "C:/AICore"),
    ("/home/developer/projects/NullSpace", "C:/NullSpace"),
    ("/workspace/projects/NullSpace", "C:/NullSpace"),
)

WIN_TO_LINUX_PREFIXES = (
    ("c:/apispace", "/home/developer/projects/APISpace"),
    ("c:/obsidiannote", "/home/developer/projects/ObsidianNote"),
    ("c:/obsidiandev", "/home/developer/projects/ObsidianDev"),
    ("c:/godot/aispace", "/home/developer/projects/AISpace"),
    ("c:/aicore", "/home/developer/projects/AICore"),
    ("c:/nullspace", "/home/developer/projects/NullSpace"),
)


def map_path_for_mode(raw: str | None, target_mode: str) -> str | None:
    if raw is None or raw == "" or raw == "/":
        return raw
    norm = raw.replace("\\", "/")
    if target_mode == "windows":
        for linux_prefix, win_prefix in LINUX_TO_WIN_PREFIXES:
            if norm == linux_prefix:
                return win_prefix
            if norm.startswith(linux_prefix + "/"):
                return win_prefix + norm[len(linux_prefix):]
        if norm in ("/home/developer/projects", "home/developer/projects"):
            return "C:/APISpace"
        return raw

    if target_mode == "linux":
        lower = norm.lower()
        for win_prefix, linux_prefix in WIN_TO_LINUX_PREFIXES:
            if lower == win_prefix:
                return linux_prefix
            if lower.startswith(win_prefix + "/"):
                return linux_prefix + norm[len(win_prefix):]
        return raw

    raise ValueError(f"Unsupported mode: {target_mode}")


def _rewrite_composite_dir_table(con: sqlite3.Connection, table: str, target_mode: str) -> int:
    rows = con.execute(f"SELECT project_id, directory FROM {table}").fetchall()
    changed = 0
    for project_id, directory in rows:
        mapped = map_path_for_mode(directory, target_mode)
        if mapped is None or mapped == directory:
            continue
        cur = con.execute(
            f"UPDATE OR IGNORE {table} SET directory = ? WHERE project_id = ? AND directory = ?",
            (mapped, project_id, directory),
        )
        if cur.rowcount == 0:
            con.execute(
                f"DELETE FROM {table} WHERE project_id = ? AND directory = ?",
                (project_id, directory),
            )
        changed += 1
    return changed


def sync_shared_db(db_path: Path, target_mode: str) -> dict[str, int]:
    if not db_path.is_file():
        return {"skipped": 1}

    con = sqlite3.connect(str(db_path), timeout=15.0)
    try:
        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        tables = {
            r[0]
            for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        stats: dict[str, int] = {"project": 0, "project_directory": 0, "worktree": 0, "session_v2": 0, "session": 0}

        with con:
            if "project" in tables:
                for pid, worktree in con.execute("SELECT id, worktree FROM project").fetchall():
                    mapped = map_path_for_mode(worktree, target_mode)
                    if mapped is not None and mapped != worktree:
                        con.execute("UPDATE project SET worktree = ? WHERE id = ?", (mapped, pid))
                        stats["project"] += 1

            if "project_directory" in tables:
                stats["project_directory"] = _rewrite_composite_dir_table(con, "project_directory", target_mode)

            if "worktree" in tables:
                stats["worktree"] = _rewrite_composite_dir_table(con, "worktree", target_mode)

            for sess_table in ("session_v2", "session"):
                if sess_table not in tables:
                    continue
                for sid, directory, path_val in con.execute(
                    f"SELECT id, directory, path FROM {sess_table}"
                ).fetchall():
                    new_dir = map_path_for_mode(directory, target_mode)
                    new_path = map_path_for_mode(path_val, target_mode)
                    if new_dir != directory or new_path != path_val:
                        con.execute(
                            f"UPDATE {sess_table} SET directory = ?, path = ? WHERE id = ?",
                            (new_dir, new_path, sid),
                        )
                        stats[sess_table] += 1

        con.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        return stats
    finally:
        con.close()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", required=True, choices=("linux", "windows"))
    parser.add_argument("--db", type=Path, default=DEFAULT_SHARED_DB)
    args = parser.parse_args()
    stats = sync_shared_db(args.db, args.mode)
    print("SYNC_OK", args.mode, stats)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
