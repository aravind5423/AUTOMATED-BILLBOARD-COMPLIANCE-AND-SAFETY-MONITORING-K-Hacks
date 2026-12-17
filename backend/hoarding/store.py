"""The register: boards, reports, jobs, visits and a log of everything that happened.

One SQLite file, so the whole product runs on a laptop with nothing to install.
"""
import json
import re
import secrets
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY,
  registered INTEGER NOT NULL,          -- 0 for a board we only know from a report
  kind TEXT NOT NULL,
  lat REAL NOT NULL, lon REAL NOT NULL,
  street TEXT, zone_name TEXT NOT NULL, ward INTEGER NOT NULL,
  road_width_m REAL, site TEXT,
  licensee TEXT, licence_no TEXT, licence_until TEXT,
  certificate TEXT,                     -- JSON: licensed size, gap and design wind speed
  state TEXT NOT NULL, state_why TEXT NOT NULL,
  photo TEXT, notice_at TEXT, notice_received_on TEXT, created_at TEXT NOT NULL,
  sample INTEGER NOT NULL DEFAULT 0     -- 1 for made up boards
);
CREATE TABLE IF NOT EXISTS checks (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, board_id TEXT, request TEXT NOT NULL, result TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  code TEXT PRIMARY KEY, board_id TEXT NOT NULL, check_id TEXT NOT NULL,
  at TEXT NOT NULL, note TEXT, contact TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT NOT NULL, reasons TEXT NOT NULL,
  at TEXT NOT NULL, done_at TEXT
);
CREATE TABLE IF NOT EXISTS visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT NOT NULL, job_id INTEGER,
  at TEXT NOT NULL, technician TEXT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS requests (  -- people asking to put up a new board
  code TEXT PRIMARY KEY, at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL,
  name TEXT NOT NULL, contact TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL, street TEXT,
  zone_name TEXT NOT NULL, zone_code TEXT NOT NULL, ward INTEGER NOT NULL, data TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', decided_at TEXT, board_id TEXT, sample INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS request_reports (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, at TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS request_log (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL, at TEXT NOT NULL, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS first_scans (  -- the one compliant citizen check we pass on per board
  board_id TEXT PRIMARY KEY, check_id TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT NOT NULL, why TEXT NOT NULL,
  at TEXT NOT NULL, ended_at TEXT
);
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT NOT NULL,
  at TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS site_references (
  board_id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS removal_checks (
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, notice_at TEXT NOT NULL,
  at TEXT NOT NULL, confirmed_at TEXT, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS removal_history ON removal_checks(board_id, confirmed_at);
CREATE TABLE IF NOT EXISTS tree_reviews (
  board_id TEXT PRIMARY KEY, visit_id INTEGER NOT NULL, status TEXT NOT NULL, job_id INTEGER,
  opened_at TEXT NOT NULL, resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS tree_checks (  -- every photo compared with the first record of the trees
  id INTEGER PRIMARY KEY, board_id TEXT NOT NULL, at TEXT NOT NULL, who TEXT NOT NULL, data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS green_notes (
  board_id TEXT PRIMARY KEY, since TEXT NOT NULL, note TEXT NOT NULL, at TEXT NOT NULL
);
"""
JSON_COLUMNS = {"certificate", "request", "result", "reasons", "data"}
# Letters and digits that are hard to mix up when read aloud.
CODE_ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Store:
    def __init__(self, path: str | Path):
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.executescript(SCHEMA)
        if "notice_received_on" not in {r["name"] for r in self._db.execute("PRAGMA table_info(boards)")}:
            # Earlier registers recorded dispatch only. Never infer delivery from it.
            self._db.execute("ALTER TABLE boards ADD COLUMN notice_received_on TEXT")
        self._lock = threading.RLock()
        # Only the opt-in demo routes change this set. A restart restores every record.
        self._demo_deleted: set[str] = set()

    @contextmanager
    def transaction(self):
        """Keep a decision, its checks and its log together on our shared connection."""
        with self._lock:
            if self._db.in_transaction:
                yield
            else:
                with self._db:
                    self._db.execute("BEGIN")
                    yield

    # Small helpers. Column names come only from our own code, never from a request.
    def _rows(self, sql: str, *args) -> list[dict]:
        with self._lock:
            rows = [dict(r) for r in self._db.execute(sql, args)]
        for row in rows:
            for key in JSON_COLUMNS & row.keys():
                row[key] = json.loads(row[key]) if row[key] else None
        return rows

    def _insert(self, table: str, **values) -> int:
        values = {k: json.dumps(v) if k in JSON_COLUMNS and v is not None else v for k, v in values.items()}
        sql = f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})"
        with self.transaction():
            return self._db.execute(sql, list(values.values())).lastrowid

    # Boards
    def demo_deleted(self) -> list[str]:
        with self._lock:
            return sorted(self._demo_deleted)

    def set_demo_deleted(self, board_id: str, deleted: bool) -> None:
        with self._lock:
            if not self.board(board_id):
                raise KeyError(board_id)
            if deleted:
                self._demo_deleted.add(board_id)
            else:
                self._demo_deleted.discard(board_id)

    def boards(self) -> list[dict]:
        with self._lock:
            return [b for b in self._rows("SELECT * FROM boards ORDER BY id") if b["id"] not in self._demo_deleted]

    def board(self, board_id: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM boards WHERE id = ?", board_id)), None)

    def add_board(self, **values) -> dict:
        values.setdefault("created_at", now())
        self._insert("boards", **values)
        return self.board(values["id"])

    def update_board(self, board_id: str, **values) -> None:
        sets = ", ".join(f"{k} = ?" for k in values)
        with self.transaction():
            self._db.execute(f"UPDATE boards SET {sets} WHERE id = ?", [*values.values(), board_id])

    def next_unregistered_id(self, zone_code: str) -> str:
        """An ID for a board nobody registered, such as 'TEY U003'."""
        start = f"{zone_code} U"
        # IDs stay reserved even while a demo board is out of view.
        used = [int(b["id"][len(start):]) for b in self._rows("SELECT id FROM boards") if b["id"].startswith(start)]
        return f"{start}{max(used, default=0) + 1:03d}"

    def next_registered_id(self, zone_code: str) -> str:
        """The number after the last registered board of this zone, such as 'TEY 0143'."""
        found = [re.fullmatch(rf"{zone_code} (\d+)", b["id"]) for b in self._rows("SELECT id FROM boards")]
        return f"{zone_code} {max((int(m[1]) for m in found if m), default=0) + 1:04d}"

    # Requests for a new board
    def add_request(self, **values) -> str:
        code = values.pop("code", None)
        while code is None or self.request(code):
            code = "N" + "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))  # N for new, never a report code
        self._insert("requests", code=code, **{"at": now()} | values)
        return code

    def request(self, code: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM requests WHERE code = ?", code)), None)

    def requests(self) -> list[dict]:
        return self._rows("SELECT * FROM requests")

    def update_request(self, code: str, **values) -> None:
        values = {k: json.dumps(v) if k in JSON_COLUMNS else v for k, v in values.items()}
        with self.transaction():
            self._db.execute(f"UPDATE requests SET {', '.join(f'{k} = ?' for k in values)} WHERE code = ?", [*values.values(), code])

    def add_request_report(self, code: str, revision: int, data: dict, keep: int) -> None:
        with self.transaction():
            self._insert("request_reports", code=code, at=now(), revision=revision, data=data)
            self._db.execute("DELETE FROM request_reports WHERE code = ? AND id NOT IN "
                             "(SELECT id FROM request_reports WHERE code = ? ORDER BY id DESC LIMIT ?)", (code, code, keep))

    def request_reports(self, code: str) -> list[dict]:
        """Newest first."""
        return self._rows("SELECT * FROM request_reports WHERE code = ? ORDER BY id DESC", code)

    def add_request_log(self, code: str, text: str, at: str | None = None) -> None:
        self._insert("request_log", code=code, at=at or now(), text=text)

    def request_log(self, code: str) -> list[dict]:
        return self._rows("SELECT at, text FROM request_log WHERE code = ? ORDER BY id DESC", code)

    # Retain approved photos even when a later report changes the board's latest photo.
    def reference(self, board_id: str) -> dict | None:
        rows = self._rows("SELECT at, data FROM site_references WHERE board_id = ?", board_id)
        return rows[0]["data"] | {"at": rows[0]["at"]} if rows else None

    def add_reference(self, board_id: str, data: dict) -> None:
        self._insert("site_references", board_id=board_id, at=now(), data=data)

    def set_reference_trees(self, board_id: str, trees: list[dict]) -> None:
        """The photo and the time stay as they were. Only the outlines of the trees change."""
        known = self._rows("SELECT data FROM site_references WHERE board_id = ?", board_id)[0]["data"]
        with self.transaction():
            self._db.execute("UPDATE site_references SET data = ? WHERE board_id = ?",
                             (json.dumps(known | {"trees": trees}), board_id))

    def add_removal_check(self, board_id: str, notice_at: str, data: dict) -> str:
        key = secrets.token_urlsafe(24)
        self._insert("removal_checks", id=key, board_id=board_id, notice_at=notice_at, at=now(), data=data)
        return key

    def pending_removal(self, key: str, board_id: str, notice_at: str) -> dict | None:
        rows = self._rows("SELECT data FROM removal_checks WHERE id = ? AND board_id = ? AND notice_at = ? "
                          "AND confirmed_at IS NULL AND datetime(at) > datetime('now', '-1 day')",
                          key, board_id, notice_at)
        return rows[0]["data"] if rows else None

    def confirm_removal(self, key: str) -> None:
        with self.transaction():
            self._db.execute("UPDATE removal_checks SET confirmed_at = ? WHERE id = ?", (now(), key))

    def removals(self, board_id: str) -> list[dict]:
        return [row["data"] | {"at": row["confirmed_at"]} for row in self._rows(
            "SELECT data, confirmed_at FROM removal_checks WHERE board_id = ? AND confirmed_at IS NOT NULL "
            "ORDER BY confirmed_at DESC", board_id)]

    def evidence_photos(self) -> set[str]:
        with self.transaction():
            self._db.execute("DELETE FROM removal_checks WHERE confirmed_at IS NULL "
                             "AND datetime(at) <= datetime('now', '-1 day')")
            return {r["data"]["photo_id"] for r in self._rows(
                "SELECT data FROM site_references UNION ALL SELECT data FROM removal_checks "
                "UNION ALL SELECT data FROM tree_checks")}

    # Checks and reports
    def add_check(self, board_id: str | None, request: dict, result: dict) -> str:
        check_id = secrets.token_urlsafe(12)
        self._insert("checks", id=check_id, at=now(), board_id=board_id, request=request, result=result)
        return check_id

    def first_scan(self, board_id: str, check_id: str) -> bool:
        """Remember a compliant check. True only the first time for each board."""
        with self.transaction():
            return self._db.execute("INSERT OR IGNORE INTO first_scans VALUES (?, ?, ?)",
                                    (board_id, check_id, now())).rowcount == 1

    def check(self, check_id: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM checks WHERE id = ?", check_id)), None)

    def add_report(self, board_id: str, check_id: str, note: str, contact: str, at: str | None = None) -> str:
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        self._insert("reports", code=code, board_id=board_id, check_id=check_id, at=at or now(),
                     note=note, contact=contact)
        return code

    def report(self, code: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM reports WHERE code = ?", code)), None)

    def report_for_check(self, check_id: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM reports WHERE check_id = ?", check_id)), None)

    def reports(self, board_id: str) -> list[dict]:
        """Newest first, each with the check it came from."""
        return self._rows("SELECT r.code, r.at, r.note, c.request, c.result FROM reports r "
                          "JOIN checks c ON c.id = r.check_id WHERE r.board_id = ? ORDER BY r.at DESC, r.rowid DESC", board_id)

    def report_counts(self) -> dict[str, int]:
        return {r["board_id"]: r["n"] for r in
                self._rows("SELECT board_id, COUNT(*) AS n FROM reports GROUP BY board_id")}

    # Jobs and visits
    def open_job(self, board_id: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM jobs WHERE board_id = ? AND done_at IS NULL", board_id)), None)

    def open_jobs(self) -> list[dict]:
        with self._lock:
            return [j for j in self._rows("SELECT * FROM jobs WHERE done_at IS NULL ORDER BY at")
                    if j["board_id"] not in self._demo_deleted]

    def add_job(self, board_id: str, reasons: list[str]) -> dict:
        """Open a job, or add the new reasons to one already open for this board."""
        job = self.open_job(board_id)
        if job:
            merged = job["reasons"] + [r for r in reasons if r not in job["reasons"]]
            with self.transaction():
                self._db.execute("UPDATE jobs SET reasons = ? WHERE id = ?", (json.dumps(merged), job["id"]))
        else:
            self._insert("jobs", board_id=board_id, reasons=reasons, at=now())
        return self.open_job(board_id)

    def finish_job(self, job_id: int) -> None:
        with self.transaction():
            self._db.execute("UPDATE jobs SET done_at = ? WHERE id = ?", (now(), job_id))

    def add_visit(self, board_id: str, job_id: int | None, technician: str, data: dict, at: str | None = None) -> int:
        return self._insert("visits", board_id=board_id, job_id=job_id, technician=technician, data=data, at=at or now())

    def visits(self, board_id: str) -> list[dict]:
        return self._rows("SELECT * FROM visits WHERE board_id = ? ORDER BY at DESC, id DESC", board_id)

    # Tree reviews stay separate from licence, damage and wind findings.
    def tree_reviews(self) -> dict[str, dict]:
        return {r["board_id"]: r for r in self._rows("SELECT * FROM tree_reviews WHERE resolved_at IS NULL")}

    def tree_review(self, board_id: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM tree_reviews WHERE board_id = ? AND resolved_at IS NULL",
                                    board_id)), None)

    def open_tree_review(self, board_id: str, visit_id: int, status: str, job_id: int) -> None:
        with self.transaction():
            self._db.execute("INSERT INTO tree_reviews (board_id, visit_id, status, job_id, opened_at) "
                             "VALUES (?, ?, ?, ?, ?) ON CONFLICT(board_id) DO UPDATE SET "
                             "visit_id=excluded.visit_id, status=excluded.status, job_id=excluded.job_id, "
                             "opened_at=excluded.opened_at, resolved_at=NULL",
                             (board_id, visit_id, status, job_id, now()))

    def resolve_tree_review(self, board_id: str) -> None:
        with self.transaction():
            self._db.execute("UPDATE tree_reviews SET resolved_at=? WHERE board_id=?", (now(), board_id))

    def past_tree_review(self, board_id: str) -> dict | None:
        """The last review, also when it is closed."""
        return next(iter(self._rows("SELECT * FROM tree_reviews WHERE board_id = ?", board_id)), None)

    def add_tree_check(self, board_id: str, who: str, data: dict, at: str | None = None) -> int:
        return self._insert("tree_checks", board_id=board_id, at=at or now(), who=who, data=data)

    def tree_checks(self, board_id: str) -> list[dict]:
        return self._rows("SELECT * FROM tree_checks WHERE board_id = ? ORDER BY at DESC, id DESC", board_id)

    # What an officer found out about greenery that satellites saw disappear.
    def green_note(self, board_id: str) -> dict | None:
        return next(iter(self._rows("SELECT since, note, at FROM green_notes WHERE board_id = ?", board_id)), None)

    def explain_green(self, board_id: str, since: str, note: str) -> None:
        with self.transaction():
            self._db.execute("INSERT INTO green_notes (board_id, since, note, at) VALUES (?, ?, ?, ?) "
                             "ON CONFLICT(board_id) DO UPDATE SET since=excluded.since, note=excluded.note, at=excluded.at",
                             (board_id, since, note, now()))

    # Wind alerts
    def open_alert(self, board_id: str) -> dict | None:
        return next(iter(self._rows("SELECT * FROM alerts WHERE board_id = ? AND ended_at IS NULL", board_id)), None)

    def begin_alert(self, board_id: str, why: str) -> None:
        self._insert("alerts", board_id=board_id, why=why, at=now())

    def end_alert(self, board_id: str) -> None:
        with self.transaction():
            self._db.execute("UPDATE alerts SET ended_at = ? WHERE board_id = ? AND ended_at IS NULL", [now(), board_id])

    def add_log(self, board_id: str, who: str, text: str, at: str | None = None) -> None:
        self._insert("log", board_id=board_id, at=at or now(), who=who, text=text)

    def log(self, board_id: str) -> list[dict]:
        return self._rows("SELECT at, who, text FROM log WHERE board_id = ? ORDER BY at DESC, id DESC", board_id)
