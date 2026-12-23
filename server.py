"""Mittelmaß sync backend"""

import asyncio
import json
import os
import re
import secrets
import sqlite3
import time
from collections import deque
from contextlib import asynccontextmanager
from typing import Optional
from urllib.parse import urlsplit

import httpx
from fastapi import (
    FastAPI,
    HTTPException,
    Query,
    Request,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
)
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

DB_PATH = os.environ.get("OPD_DB", "opd.sqlite3")
ROOT = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(ROOT, "static")

# Fields of the Impressum and privacy pages come from the environment (see docker-compose.yml)
LEGAL_DEFAULTS = {
    "IMPRESSUM_NAME": "[Vor- und Nachname bzw. Firmenname]",
    "IMPRESSUM_STREET": "[Straße und Hausnummer]",
    "IMPRESSUM_CITY": "[PLZ und Ort]",
    "IMPRESSUM_COUNTRY": "[Land]",
    "IMPRESSUM_EMAIL": "[E-Mail-Adresse]",
    "PRIVACY_HOSTING": "[Hosting-Anbieter und Speicherdauer der Server-Logs]",
}

# Unambiguous characters only, since room codes get read aloud across a lecture hall
ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679"

# Rooms are never closed explicitly, so they expire and their number is capped; everything else cascades off rooms
MAX_ROOMS = 5000
# Days without use until a room is deleted; also stated on the privacy page
ROOM_MAX_AGE_DAYS = 90

SCHEMA = """
CREATE TABLE IF NOT EXISTS rooms (
  code          TEXT PRIMARY KEY,
  motion        TEXT NOT NULL DEFAULT '',
  spread_open   INTEGER NOT NULL DEFAULT 0,
  free_speakers INTEGER NOT NULL DEFAULT 3,
  created_at    REAL NOT NULL,
  last_used_at  REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS judges (
  id           TEXT PRIMARY KEY,
  room_code    TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  client_id    TEXT NOT NULL,
  token        TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_chair     INTEGER NOT NULL DEFAULT 0,
  hidden       INTEGER NOT NULL DEFAULT 0,
  joined_at    REAL NOT NULL,
  UNIQUE (room_code, client_id)
);
CREATE TABLE IF NOT EXISTS scores (
  judge_id   TEXT NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
  target     TEXT NOT NULL,
  criterion  TEXT NOT NULL,
  points     INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  updated_at REAL NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (judge_id, target, criterion)
);
CREATE TABLE IF NOT EXISTS deductions (
  room_code   TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  speaker_idx INTEGER NOT NULL,
  level       TEXT NOT NULL DEFAULT '',
  updated_at  REAL NOT NULL,
  PRIMARY KEY (room_code, speaker_idx)
);
CREATE TABLE IF NOT EXISTS exclusions (
  judge_id   TEXT NOT NULL REFERENCES judges(id) ON DELETE CASCADE,
  target     TEXT NOT NULL,
  updated_at REAL NOT NULL,
  PRIMARY KEY (judge_id, target)
);
CREATE TABLE IF NOT EXISTS offline_judges (
  id         TEXT PRIMARY KEY,
  room_code  TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  name       TEXT NOT NULL DEFAULT '',
  hidden     INTEGER NOT NULL DEFAULT 0,
  updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS offline_scores (
  offline_id TEXT NOT NULL REFERENCES offline_judges(id) ON DELETE CASCADE,
  target     TEXT NOT NULL,
  points     INTEGER NOT NULL,
  updated_at REAL NOT NULL,
  PRIMARY KEY (offline_id, target)
);
CREATE INDEX IF NOT EXISTS idx_judges_room ON judges(room_code);
CREATE INDEX IF NOT EXISTS idx_offline_judges_room ON offline_judges(room_code);
"""


def db() -> sqlite3.Connection:
    con = sqlite3.connect(DB_PATH, timeout=5.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    return con


@asynccontextmanager
async def lifespan(app: FastAPI):
    con = db()
    con.executescript(SCHEMA)
    # Columns added after the first release; each ALTER is a no-op on a fresh database
    for ddl in (
        "ALTER TABLE rooms ADD COLUMN spread_open INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE rooms ADD COLUMN free_speakers INTEGER NOT NULL DEFAULT 3",
        "ALTER TABLE rooms ADD COLUMN timer_type TEXT",
        "ALTER TABLE rooms ADD COLUMN timer_status TEXT NOT NULL DEFAULT 'idle'",
        "ALTER TABLE rooms ADD COLUMN timer_duration_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE rooms ADD COLUMN timer_elapsed_ms INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE rooms ADD COLUMN timer_started_at REAL",
        "ALTER TABLE rooms ADD COLUMN timer_updated_at REAL NOT NULL DEFAULT 0",
        "ALTER TABLE rooms ADD COLUMN timer_updated_by TEXT",
        "ALTER TABLE rooms ADD COLUMN timer_step TEXT",
        "ALTER TABLE rooms ADD COLUMN last_used_at REAL NOT NULL DEFAULT 0",
        "ALTER TABLE offline_judges ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE scores ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0",
    ):
        try:
            con.execute(ddl)
        except sqlite3.OperationalError:
            pass  # Column already exists
    # Rooms from before last_used_at existed: their latest known activity
    con.execute(
        """UPDATE rooms SET last_used_at = MAX(
             created_at, timer_updated_at,
             COALESCE((SELECT MAX(j.joined_at) FROM judges j WHERE j.room_code=rooms.code), 0),
             COALESCE((SELECT MAX(s.updated_at) FROM scores s JOIN judges j ON j.id=s.judge_id
                       WHERE j.room_code=rooms.code), 0)
           ) WHERE last_used_at=0"""
    )
    con.commit()
    cleanup = asyncio.create_task(cleanup_daily())
    yield
    cleanup.cancel()
    # Stays open but idle until here: when the last connection closes, SQLite merges and deletes the WAL file, which made every save slow
    con.close()


async def cleanup_daily() -> None:
    """Delete expired rooms at startup and then once a day"""
    while True:
        con = db()
        try:
            delete_unused_rooms(con)
            con.commit()
        except sqlite3.Error as e:
            print("room cleanup failed, retrying tomorrow:", e)
        finally:
            con.close()
        await asyncio.sleep(24 * 60 * 60)


app = FastAPI(title="OPD Jurierbogen", lifespan=lifespan)


# Websockets


class Hub:
    """Live sockets per room code; presence is derived from this, not stored"""

    def __init__(self) -> None:
        self.rooms: dict[str, dict[WebSocket, str]] = {}

    def add(self, code: str, ws: WebSocket, judge_id: str) -> None:
        self.rooms.setdefault(code, {})[ws] = judge_id

    def remove(self, code: str, ws: WebSocket) -> None:
        room = self.rooms.get(code)
        if room:
            room.pop(ws, None)
            if not room:
                self.rooms.pop(code, None)

    def present(self, code: str) -> set[str]:
        return set(self.rooms.get(code, {}).values())

    def sockets_for(self, code: str, judge_id: str) -> list[WebSocket]:
        room = self.rooms.get(code, {})
        return [ws for ws, jid in room.items() if jid == judge_id]

    async def broadcast(
        self, code: str, msg: dict, only: Optional[set[str]] = None
    ) -> None:
        """Send to everyone in the room, or just to the judge ids in only"""
        payload = json.dumps(msg)
        dead = []
        for ws, judge_id in list(self.rooms.get(code, {}).items()):
            if only is not None and judge_id not in only:
                continue
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.remove(code, ws)


hub = Hub()


# Rate limiting


class SlidingWindowLimiter:
    """Per-key sliding-window rate limiter; idle keys are swept once per window so the map stays small"""

    def __init__(self, max_hits: int, window_seconds: float) -> None:
        self.max_hits = max_hits
        self.window = window_seconds
        self.hits: dict[str, deque[float]] = {}
        self.next_sweep = 0.0

    def allow(self, key: str) -> bool:
        now = time.time()
        self.sweep(now)
        q = self.hits.get(key)
        if q is None:
            q = self.hits[key] = deque()
        while q and now - q[0] > self.window:
            q.popleft()
        if len(q) >= self.max_hits:
            return False
        q.append(now)
        return True

    def sweep(self, now: float) -> None:
        """Drop keys whose newest hit has expired"""
        if now < self.next_sweep:
            return
        self.next_sweep = now + self.window
        for key in [
            k for k, q in self.hits.items() if not q or now - q[-1] > self.window
        ]:
            del self.hits[key]


# At most 300 API requests per minute, per judge inside a room and per IP otherwise (which also slows down guessing room codes)
api_limiter = SlidingWindowLimiter(max_hits=300, window_seconds=60)
# Requests from inside rooms per IP: high, since a venue shares one, but capped, since tokens can be made up
room_ip_limiter = SlidingWindowLimiter(max_hits=3000, window_seconds=60)
# At most 60 room creations per IP per 10 minutes
room_create_limiter = SlidingWindowLimiter(max_hits=60, window_seconds=600)


def client_key(request: Request) -> str:
    """Client IP for rate limiting, taken from the first X-Forwarded-For hop behind a proxy"""
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    path = request.url.path
    if path.startswith("/api/"):
        key = client_key(request)
        if path == "/api/rooms" and request.method == "POST":
            if not room_create_limiter.allow(key):
                return JSONResponse(
                    {"detail": "too many rooms created, slow down"}, status_code=429
                )
        token = request.query_params.get("token")
        # Joining and looking up a room (/api/rooms/CODE) need no token, so adding one must not lift their limit
        if (
            token
            and path.startswith("/api/rooms/")
            and path.count("/") > 3
            and not path.endswith("/join")
        ):
            allowed = room_ip_limiter.allow(key) and api_limiter.allow(
                "token:" + token[:64]
            )
        else:
            allowed = api_limiter.allow(key)
        if not allowed:
            return JSONResponse({"detail": "too many requests"}, status_code=429)
    return await call_next(request)


# Cache policy for the page and static files
@app.middleware("http")
async def cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/api/"):
        return response
    if path.startswith("/static/fonts/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    else:
        response.headers.setdefault("Cache-Control", "no-cache")
    return response


# Helper functions


def new_code(con: sqlite3.Connection) -> str:
    for _ in range(50):
        code = "".join(secrets.choice(ALPHABET) for _ in range(4))
        if not con.execute("SELECT 1 FROM rooms WHERE code=?", (code,)).fetchone():
            return code
    raise HTTPException(500, "could not allocate a room code")


def delete_unused_rooms(con: sqlite3.Connection) -> None:
    """Delete rooms nobody used for ROOM_MAX_AGE_DAYS"""
    con.execute(
        "DELETE FROM rooms WHERE last_used_at<?",
        (time.time() - ROOM_MAX_AGE_DAYS * 24 * 60 * 60,),
    )


def evict_excess_rooms(con: sqlite3.Connection) -> None:
    """Delete the longest-unused rooms beyond MAX_ROOMS; runs only on room creation"""
    (count,) = con.execute("SELECT COUNT(*) FROM rooms").fetchone()
    if count <= MAX_ROOMS:
        return
    con.execute(
        """DELETE FROM rooms WHERE code IN (
             SELECT code FROM rooms ORDER BY last_used_at ASC LIMIT ?
           )""",
        (count - MAX_ROOMS,),
    )


def auth(con: sqlite3.Connection, code: str, token: str) -> sqlite3.Row:
    """Judge row for a token in this room, or 401; also marks the room as used"""
    row = con.execute(
        """SELECT j.*, r.last_used_at FROM judges j JOIN rooms r ON r.code=j.room_code
           WHERE j.token=? AND j.room_code=?""",
        (token, code),
    ).fetchone()
    if not row:
        raise HTTPException(401, "unknown token for this room")
    now = time.time()
    # Hourly is precise enough and spares a write per request
    if row["last_used_at"] < now - 3600:
        con.execute("UPDATE rooms SET last_used_at=? WHERE code=?", (now, code))
        con.commit()
    return row


def score_viewers(con: sqlite3.Connection, code: str, owner: str = "") -> Optional[set[str]]:
    """Judge ids who may see the owner's scores: None (everyone) once shared, else the chair and the owner"""
    if con.execute("SELECT spread_open FROM rooms WHERE code=?", (code,)).fetchone()[0]:
        return None
    rows = con.execute(
        "SELECT id FROM judges WHERE room_code=? AND is_chair=1", (code,)
    ).fetchall()
    return {owner, *(r["id"] for r in rows)}


def judge_list(con: sqlite3.Connection, code: str) -> list[dict]:
    """Room's judges with live online status"""
    online = hub.present(code)
    rows = con.execute(
        """SELECT j.id, j.display_name, j.is_chair, j.hidden, j.joined_at,
                  (SELECT COUNT(*) FROM scores s WHERE s.judge_id = j.id AND NOT s.deleted) AS filled
           FROM judges j WHERE j.room_code=? ORDER BY j.joined_at""",
        (code,),
    ).fetchall()
    return [
        {
            "id": r["id"],
            "name": r["display_name"],
            "is_chair": bool(r["is_chair"]),
            "hidden": bool(r["hidden"]),
            "filled": r["filled"],
            "online": r["id"] in online,
        }
        for r in rows
    ]


# Models


class CreateRoom(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    client_id: str = Field(min_length=8, max_length=64)
    motion: str = Field(default="", max_length=400)


class JoinRoom(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    client_id: str = Field(min_length=8, max_length=64)


class Patch(BaseModel):
    target: str = Field(min_length=1, max_length=32)
    criterion: str = Field(min_length=1, max_length=32)
    # None clears the cell; writing 0 instead would count as a real score for other judges
    points: Optional[int] = Field(default=None, ge=0, le=500)
    seq: int = Field(ge=0)


class PatchBatch(BaseModel):
    patches: list[Patch] = Field(default_factory=list, max_length=200)


class DeductionSet(BaseModel):
    speaker_idx: int = Field(ge=0, le=63)
    level: str = Field(default="", max_length=8)


class ExclusionSet(BaseModel):
    target: str = Field(min_length=1, max_length=32)
    excluded: bool = True


class OfflineJudgeSet(BaseModel):
    # Client-minted id, upserted; the name may stay blank until the chair fills it in
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(default="", max_length=60)


class OfflineScoreSet(BaseModel):
    offline_id: str = Field(min_length=1, max_length=64)
    target: str = Field(min_length=1, max_length=32)
    points: Optional[int] = Field(default=None, ge=0, le=500)


# Server-authoritative timer durations, mirrored by TIMER_TYPES in app.js
TIMER_DURATIONS_MS = {
    "team": 7 * 60 * 1000,
    "ffr": 3 * 60 * 1000 + 30 * 1000,
    "reply": 60 * 1000,
    "discussion": 20 * 60 * 1000,
}


class TimerAction(BaseModel):
    # Clients send "set"; the single steps are kept for devices still running a cached older app.js
    action: str = Field(pattern="^(set|start|pause|resume|reset|adjust)$")
    type: Optional[str] = Field(default=None, pattern="^(team|ffr|reply|discussion)$")
    # Position in the debate, see TIMER_STEPS in app.js; missing from an older app.js, which leaves it unknown
    step: Optional[str] = Field(
        default=None, pattern="^(s([0-9]|1[0-5])|r([4-9]|1[0-3])|discussion)$"
    )
    # For "adjust" only; bounded so one call can't move the clock arbitrarily far
    delta_ms: Optional[int] = Field(default=None, ge=-60_000, le=60_000)
    # For "set" only: the complete state, so a retry can't apply twice; elapsed_ms is the total when sent
    status: Optional[str] = Field(default=None, pattern="^(idle|running|paused)$")
    elapsed_ms: int = Field(default=0, ge=0, le=24 * 60 * 60 * 1000)
    # Start on the client's estimate of the server clock, used to cancel out the time the request took
    started_at: Optional[float] = None
    # updated_at of the last server state the client saw
    base: float = 0


# Longest request delay believed from started_at, matching the client's timeout; beyond it the client's clock is off
TIMER_MAX_TRANSIT_S = 15


def timer_payload(room: sqlite3.Row) -> dict:
    """Room's timer state as sent to clients"""
    return {
        # Let clients ignore outdated states and tell their own changes from others' (see applyTimerState in app.js)
        "updated_at": room["timer_updated_at"],
        "updated_by": room["timer_updated_by"],
        "type": room["timer_type"],
        "step": room["timer_step"],
        "status": room["timer_status"],
        "duration_ms": room["timer_duration_ms"],
        "elapsed_ms": room["timer_elapsed_ms"],
        "started_at": room["timer_started_at"],
    }


# Routes


@app.post("/api/rooms")
async def create_room(body: CreateRoom):
    con = db()
    try:
        code = new_code(con)
        now = time.time()
        con.execute(
            "INSERT INTO rooms (code, motion, created_at, last_used_at) VALUES (?,?,?,?)",
            (code, body.motion.strip(), now, now),
        )
        jid, token = secrets.token_urlsafe(9), secrets.token_urlsafe(24)
        con.execute(
            """INSERT INTO judges (id, room_code, client_id, token, display_name,
                                   is_chair, joined_at) VALUES (?,?,?,?,?,1,?)""",
            (jid, code, body.client_id, token, body.name.strip(), now),
        )
        evict_excess_rooms(con)
        con.commit()
        return {
            "code": code,
            "token": token,
            "judge_id": jid,
            "name": body.name.strip(),
            "is_chair": True,
            "motion": body.motion.strip(),
        }
    finally:
        con.close()


@app.get("/api/rooms/{code}")
async def room_info(code: str):
    """Chair's name for the join popup; readable without a token, so it must not return anything else about the room"""
    code = code.upper()
    con = db()
    try:
        chair = con.execute(
            "SELECT display_name FROM judges WHERE room_code=? AND is_chair=1", (code,)
        ).fetchone()
        if not chair:
            raise HTTPException(404, "room not found")
        return {"code": code, "chair": chair["display_name"]}
    finally:
        con.close()


@app.post("/api/rooms/{code}/join")
async def join_room(code: str, body: JoinRoom):
    code = code.upper()
    con = db()
    try:
        room = con.execute("SELECT * FROM rooms WHERE code=?", (code,)).fetchone()
        if not room:
            raise HTTPException(404, "room not found")

        # Same device rejoining gets its existing identity back, so a browser crash is harmless; a trainee stays one
        existing = con.execute(
            "SELECT * FROM judges WHERE room_code=? AND client_id=?",
            (code, body.client_id),
        ).fetchone()
        if existing:
            con.execute(
                "UPDATE judges SET display_name=? WHERE id=?",
                (body.name.strip(), existing["id"]),
            )
            con.commit()
            out = {
                "code": code,
                "token": existing["token"],
                "judge_id": existing["id"],
                "name": body.name.strip(),
                "is_chair": bool(existing["is_chair"]),
                "motion": room["motion"],
                "resumed": True,
            }
        else:
            jid, token = secrets.token_urlsafe(9), secrets.token_urlsafe(24)
            con.execute(
                """INSERT INTO judges (id, room_code, client_id, token, display_name,
                                       is_chair, joined_at) VALUES (?,?,?,?,?,0,?)""",
                (jid, code, body.client_id, token, body.name.strip(), time.time()),
            )
            con.commit()
            out = {
                "code": code,
                "token": token,
                "judge_id": jid,
                "name": body.name.strip(),
                "is_chair": False,
                "motion": room["motion"],
                "resumed": False,
            }
        await hub.broadcast(code, {"type": "judges", "judges": judge_list(con, code)})
        return out
    finally:
        con.close()


@app.get("/api/rooms/{code}/snapshot")
async def snapshot(code: str, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        room = con.execute("SELECT * FROM rooms WHERE code=?", (code,)).fetchone()
        # Wings only get their own scores until the chair shares the dashboard
        all_scores = bool(me["is_chair"] or room["spread_open"])
        # Hidden judges' scores are sent too; the client excludes them from aggregates
        rows = con.execute(
            """SELECT s.judge_id, s.target, s.criterion, s.points, s.seq
               FROM scores s JOIN judges j ON j.id = s.judge_id
               WHERE j.room_code=? AND NOT s.deleted AND (? OR s.judge_id=?)""",
            (code, all_scores, me["id"]),
        ).fetchall()
        deds = con.execute(
            "SELECT speaker_idx, level FROM deductions WHERE room_code=?", (code,)
        ).fetchall()
        excl = con.execute(
            """SELECT e.judge_id, e.target FROM exclusions e
               JOIN judges j ON j.id = e.judge_id WHERE j.room_code=?""",
            (code,),
        ).fetchall()
        offl_judges = con.execute(
            "SELECT id, name, hidden FROM offline_judges WHERE room_code=?", (code,)
        ).fetchall()
        offl_scores = con.execute(
            """SELECT os.offline_id, os.target, os.points FROM offline_scores os
               JOIN offline_judges oj ON oj.id = os.offline_id
               WHERE oj.room_code=? AND ?""",
            (code, all_scores),
        ).fetchall()
        return {
            "code": code,
            "motion": room["motion"],
            "spread_open": bool(room["spread_open"]),
            "free_speakers": room["free_speakers"],
            "timer": timer_payload(room),
            "me": {
                "judge_id": me["id"],
                "name": me["display_name"],
                "is_chair": bool(me["is_chair"]),
            },
            "judges": judge_list(con, code),
            "scores": [dict(r) for r in rows],
            "deductions": [dict(r) for r in deds],
            "exclusions": [dict(r) for r in excl],
            "offline_judges": [dict(r) for r in offl_judges],
            "offline_scores": [dict(r) for r in offl_scores],
            "server_time": time.time(),
        }
    finally:
        con.close()


@app.post("/api/rooms/{code}/patches")
async def apply_patches(code: str, body: PatchBatch, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        # Hidden judges may still score; only client-side aggregates skip them
        now = time.time()
        applied, stale = [], 0
        for p in body.patches:
            cur = con.execute(
                "SELECT seq FROM scores WHERE judge_id=? AND target=? AND criterion=?",
                (me["id"], p.target, p.criterion),
            ).fetchone()
            if cur and cur["seq"] >= p.seq:
                stale += 1  # Late arrival from before a reconnect
                continue
            # A cleared cell keeps its row and seq, so a late older patch can't bring the score back
            con.execute(
                """INSERT INTO scores (judge_id, target, criterion, points, seq, updated_at, deleted)
                   VALUES (?,?,?,?,?,?,?)
                   ON CONFLICT(judge_id, target, criterion)
                   DO UPDATE SET points=excluded.points, seq=excluded.seq,
                                 updated_at=excluded.updated_at, deleted=excluded.deleted""",
                (me["id"], p.target, p.criterion, p.points or 0, p.seq, now, p.points is None),
            )
            applied.append(p)
        con.commit()

        if applied:
            await hub.broadcast(
                code,
                {
                    "type": "patches",
                    "judge_id": me["id"],
                    "patches": [p.model_dump() for p in applied],
                },
                only=score_viewers(con, code, me["id"]),
            )
        return {"applied": len(applied), "stale": stale, "server_time": now}
    finally:
        con.close()


@app.post("/api/rooms/{code}/judges/{judge_id}/hidden")
async def set_hidden(
    code: str, judge_id: str, hidden: bool = Query(True), token: str = Query(...)
):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can do that")
        if judge_id == me["id"]:
            raise HTTPException(400, "the chair cannot hide themselves")
        changed = con.execute(
            "UPDATE judges SET hidden=? WHERE id=? AND room_code=? AND hidden<>?",
            (hidden, judge_id, code, hidden),
        ).rowcount
        con.commit()
        if not changed:
            return {"ok": True}  # A retry, so the judge isn't notified twice
        await hub.broadcast(code, {"type": "judges", "judges": judge_list(con, code)})
        # Hiding is reversible and never disconnects the judge
        notice = {"type": "removed" if hidden else "restored"}
        for ws in hub.sockets_for(code, judge_id):
            try:
                await ws.send_text(json.dumps(notice))
            except Exception:
                pass
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/judges/{judge_id}/chair")
async def hand_over_chair(code: str, judge_id: str, token: str = Query(...)):
    """Make another judge the chair; the previous chair becomes a wing"""
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        target = con.execute(
            "SELECT is_chair, hidden FROM judges WHERE id=? AND room_code=?",
            (judge_id, code),
        ).fetchone()
        if target and target["is_chair"]:
            return {"ok": True}  # A retry, whose sender is no longer chair
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can do that")
        if not target:
            raise HTTPException(404, "judge not found")
        if target["hidden"]:
            raise HTTPException(400, "a trainee cannot be chair")
        # One statement, so the room always has exactly one chair
        con.execute("UPDATE judges SET is_chair=(id=?) WHERE room_code=?", (judge_id, code))
        con.commit()
        await hub.broadcast(code, {"type": "judges", "judges": judge_list(con, code)})
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/deductions")
async def set_deduction(code: str, body: DeductionSet, token: str = Query(...)):
    code = code.upper()
    if body.level not in ("", "small", "big"):
        raise HTTPException(400, "level must be '', 'small' or 'big'")
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can set deductions")
        now = time.time()
        con.execute(
            """INSERT INTO deductions (room_code, speaker_idx, level, updated_at)
               VALUES (?,?,?,?)
               ON CONFLICT(room_code, speaker_idx)
               DO UPDATE SET level=excluded.level, updated_at=excluded.updated_at""",
            (code, body.speaker_idx, body.level, now),
        )
        con.commit()
        await hub.broadcast(
            code,
            {
                "type": "deductions",
                "speaker_idx": body.speaker_idx,
                "level": body.level,
            },
        )
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/exclusions")
async def set_exclusion(code: str, body: ExclusionSet, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        now = time.time()
        if body.excluded:
            con.execute(
                """INSERT INTO exclusions (judge_id, target, updated_at) VALUES (?,?,?)
                   ON CONFLICT(judge_id, target) DO UPDATE SET updated_at=excluded.updated_at""",
                (me["id"], body.target, now),
            )
        else:
            con.execute(
                "DELETE FROM exclusions WHERE judge_id=? AND target=?",
                (me["id"], body.target),
            )
        con.commit()
        await hub.broadcast(
            code,
            {
                "type": "exclusions",
                "judge_id": me["id"],
                "target": body.target,
                "excluded": body.excluded,
            },
        )
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/offline-judges")
async def set_offline_judge(code: str, body: OfflineJudgeSet, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can manage offline judges")
        now = time.time()
        oid = body.id
        name = body.name.strip()
        existing = con.execute(
            "SELECT hidden FROM offline_judges WHERE id=? AND room_code=?", (oid, code)
        ).fetchone()
        if existing:
            con.execute(
                "UPDATE offline_judges SET name=?, updated_at=? WHERE id=?",
                (name, now, oid),
            )
            hidden = bool(existing["hidden"])
        else:
            con.execute(
                """INSERT INTO offline_judges (id, room_code, name, hidden, updated_at)
                   VALUES (?,?,?,0,?)""",
                (oid, code, name, now),
            )
            hidden = False
        con.commit()
        await hub.broadcast(
            code, {"type": "offline_judges", "id": oid, "name": name, "hidden": hidden}
        )
        return {"ok": True, "id": oid}
    finally:
        con.close()


@app.delete("/api/rooms/{code}/offline-judges/{offline_id}")
async def delete_offline_judge(code: str, offline_id: str, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can manage offline judges")
        con.execute(
            "DELETE FROM offline_judges WHERE id=? AND room_code=?", (offline_id, code)
        )
        con.commit()
        await hub.broadcast(code, {"type": "offline_judges_removed", "id": offline_id})
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/offline-judges/{offline_id}/hidden")
async def set_offline_hidden(
    code: str, offline_id: str, hidden: bool = Query(True), token: str = Query(...)
):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can manage offline judges")
        row = con.execute(
            "SELECT name FROM offline_judges WHERE id=? AND room_code=?",
            (offline_id, code),
        ).fetchone()
        if not row:
            raise HTTPException(404, "offline judge not found")
        con.execute(
            "UPDATE offline_judges SET hidden=? WHERE id=? AND room_code=?",
            (1 if hidden else 0, offline_id, code),
        )
        con.commit()
        # No removed/restored notice, since offline judges have no socket to notify
        await hub.broadcast(
            code,
            {
                "type": "offline_judges",
                "id": offline_id,
                "name": row["name"],
                "hidden": hidden,
            },
        )
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/offline-scores")
async def set_offline_score(code: str, body: OfflineScoreSet, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can manage offline judges")
        owner = con.execute(
            "SELECT 1 FROM offline_judges WHERE id=? AND room_code=?",
            (body.offline_id, code),
        ).fetchone()
        if not owner:
            raise HTTPException(404, "offline judge not found")
        now = time.time()
        if body.points is None:
            con.execute(
                "DELETE FROM offline_scores WHERE offline_id=? AND target=?",
                (body.offline_id, body.target),
            )
        else:
            con.execute(
                """INSERT INTO offline_scores (offline_id, target, points, updated_at)
                   VALUES (?,?,?,?)
                   ON CONFLICT(offline_id, target)
                   DO UPDATE SET points=excluded.points, updated_at=excluded.updated_at""",
                (body.offline_id, body.target, body.points, now),
            )
        con.commit()
        await hub.broadcast(
            code,
            {
                "type": "offline_scores",
                "offline_id": body.offline_id,
                "target": body.target,
                "points": body.points,
            },
            only=score_viewers(con, code),
        )
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/spread_open")
async def set_spread_open(code: str, open: bool = Query(...), token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can do that")
        con.execute(
            "UPDATE rooms SET spread_open=? WHERE code=?", (1 if open else 0, code)
        )
        con.commit()
        await hub.broadcast(code, {"type": "spread_open", "open": open})
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/free_speakers")
async def set_free_speakers(
    code: str, count: int = Query(..., ge=0, le=10), token: str = Query(...)
):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can do that")
        con.execute("UPDATE rooms SET free_speakers=? WHERE code=?", (count, code))
        con.commit()
        await hub.broadcast(code, {"type": "free_speakers", "count": count})
        return {"ok": True}
    finally:
        con.close()


@app.post("/api/rooms/{code}/timer")
async def set_timer(code: str, body: TimerAction, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        room = con.execute("SELECT * FROM rooms WHERE code=?", (code,)).fetchone()
        now = time.time()

        if body.action == "set":
            if body.status is None or (body.type is None and body.status != "idle"):
                raise HTTPException(400, "status and type are required to set the timer")
            # Someone else changed the timer since this client last saw it, so their change wins
            if (
                room["timer_updated_at"] > body.base
                and room["timer_updated_by"] != me["id"]
            ):
                return {"ok": False, "timer": timer_payload(room), "server_time": now}
            elapsed, started_at = body.elapsed_ms, None
            if body.status == "running":
                started_at = now - elapsed / 1000.0
                if (
                    body.started_at is not None
                    and 0 <= started_at - body.started_at <= TIMER_MAX_TRANSIT_S
                ):
                    started_at = body.started_at
                elapsed = 0
            con.execute(
                """UPDATE rooms SET timer_type=?, timer_step=?, timer_status=?, timer_duration_ms=?,
                       timer_elapsed_ms=?, timer_started_at=? WHERE code=?""",
                (
                    body.type,
                    body.step,
                    body.status,
                    TIMER_DURATIONS_MS.get(body.type, 0),
                    elapsed,
                    started_at,
                    code,
                ),
            )
        elif body.action == "start":
            if body.type is None:
                raise HTTPException(400, "type is required to start a timer")
            con.execute(
                """UPDATE rooms SET timer_type=?, timer_step=?, timer_status='running',
                       timer_duration_ms=?, timer_elapsed_ms=0, timer_started_at=?
                   WHERE code=?""",
                (body.type, body.step, TIMER_DURATIONS_MS[body.type], now, code),
            )
        elif body.action == "pause":
            if room["timer_status"] != "running":
                raise HTTPException(400, "timer is not running")
            elapsed = room["timer_elapsed_ms"] + (now - room["timer_started_at"]) * 1000
            con.execute(
                """UPDATE rooms SET timer_status='paused', timer_elapsed_ms=?,
                       timer_started_at=NULL WHERE code=?""",
                (int(elapsed), code),
            )
        elif body.action == "resume":
            if room["timer_status"] != "paused":
                raise HTTPException(400, "timer is not paused")
            con.execute(
                "UPDATE rooms SET timer_status='running', timer_started_at=? WHERE code=?",
                (now, code),
            )
        elif body.action == "reset":
            con.execute(
                """UPDATE rooms SET timer_status='idle', timer_elapsed_ms=0,
                       timer_started_at=NULL WHERE code=?""",
                (code,),
            )
        elif body.action == "adjust":
            if room["timer_type"] is None:
                raise HTTPException(400, "no timer to adjust")
            if body.delta_ms is None:
                raise HTTPException(400, "delta_ms is required to adjust")
            if room["timer_status"] == "running":
                # Moving started_at earlier increases the live elapsed time; clamp so it never goes negative
                new_started_at = room["timer_started_at"] - body.delta_ms / 1000.0
                max_started_at = now + room["timer_elapsed_ms"] / 1000.0
                if new_started_at > max_started_at:
                    new_started_at = max_started_at
                con.execute(
                    "UPDATE rooms SET timer_started_at=? WHERE code=?",
                    (new_started_at, code),
                )
            else:
                new_elapsed = max(0, room["timer_elapsed_ms"] + body.delta_ms)
                con.execute(
                    "UPDATE rooms SET timer_elapsed_ms=? WHERE code=?",
                    (new_elapsed, code),
                )

        # Every branch above changed the timer, returned or raised, so always stamp the update; strictly increasing
        con.execute(
            "UPDATE rooms SET timer_updated_at=?, timer_updated_by=? WHERE code=?",
            (max(now, room["timer_updated_at"] + 0.001), me["id"], code),
        )
        con.commit()
        room = con.execute("SELECT * FROM rooms WHERE code=?", (code,)).fetchone()
        payload = timer_payload(room)
        await hub.broadcast(code, {"type": "timer", "timer": payload})
        return {"ok": True, "timer": payload, "server_time": now}
    finally:
        con.close()


# The only hosts the proxy relays to, so it can't act as an open relay; keep in sync with OPENTAB_SERVERS in app.js
OPENTAB_ALLOWED_HOSTS = {"api.debateresult.com", "api.opentab2.limperg.de"}


class OpenTabProxyRequest(BaseModel):
    # Request body for the forward-only OpenTab judge-ballot proxy
    method: str = Field(pattern="^(GET|POST)$")
    url: str
    body: Optional[dict] = None
    bearer: Optional[str] = None


@app.post("/api/rooms/{code}/opentab/proxy")
async def opentab_proxy(code: str, req: OpenTabProxyRequest, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        me = auth(con, code, token)
        if not me["is_chair"]:
            raise HTTPException(403, "only the chair can do that")
    finally:
        con.close()
    return await forward_to_opentab(req)


# What the lobby may call without a room: register a link, list the judge's rounds, read a ballot
OPENTAB_LOBBY_PATHS = {
    "POST": re.compile(r"/api/register"),
    "GET": re.compile(r"/api/(participant|debate)/[0-9a-fA-F-]{36}"),
}


@app.post("/api/opentab/proxy")
async def opentab_lobby_proxy(req: OpenTabProxyRequest):
    if not OPENTAB_LOBBY_PATHS[req.method].fullmatch(urlsplit(req.url).path):
        raise HTTPException(403, "not available without a room")
    return await forward_to_opentab(req)


async def forward_to_opentab(req: OpenTabProxyRequest) -> JSONResponse:
    """Relay one request to an allowed OpenTab server and wrap its status and body"""
    parsed = urlsplit(req.url)
    if parsed.scheme != "https" or parsed.hostname not in OPENTAB_ALLOWED_HOSTS:
        raise HTTPException(
            400,
            "url must be https:// on one of: " + ", ".join(sorted(OPENTAB_ALLOWED_HOSTS)),
        )
    headers = {}
    if req.bearer:
        headers["Authorization"] = "Bearer " + req.bearer
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            if req.method == "GET":
                r = await client.get(req.url, headers=headers)
            else:
                r = await client.post(req.url, json=req.body, headers=headers)
    except httpx.HTTPError as e:
        raise HTTPException(502, "OpenTab unreachable: " + str(e))
    try:
        data = r.json()
    except ValueError:
        data = None
    return JSONResponse({"status": r.status_code, "data": data})


@app.websocket("/ws/{code}")
async def ws_endpoint(ws: WebSocket, code: str, token: str = Query(...)):
    code = code.upper()
    con = db()
    try:
        row = con.execute(
            "SELECT * FROM judges WHERE token=? AND room_code=?", (token, code)
        ).fetchone()
    finally:
        con.close()
    if not row:
        await ws.close(code=4401)
        return

    await ws.accept()
    hub.add(code, ws, row["id"])
    con = db()
    try:
        await hub.broadcast(code, {"type": "judges", "judges": judge_list(con, code)})
    finally:
        con.close()

    try:
        while True:
            # Inbound messages are keepalive only; all writes go through POST /patches so a half-dead socket can't drop scores
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text('{"type":"pong"}')
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        hub.remove(code, ws)
        con = db()
        try:
            await hub.broadcast(
                code, {"type": "judges", "judges": judge_list(con, code)}
            )
        finally:
            con.close()


@app.get("/healthz")
async def healthz():
    return {"ok": True}


app.mount("/static", StaticFiles(directory=STATIC), name="static")


def legal_page(filename: str) -> HTMLResponse:
    """A legal page with the operator's details filled in"""
    with open(os.path.join(STATIC, filename), encoding="utf-8") as f:
        html = f.read()
    for key, default in LEGAL_DEFAULTS.items():
        html = html.replace("{{" + key + "}}", os.environ.get(key) or default)
    return HTMLResponse(html.replace("{{ROOM_MAX_AGE_DAYS}}", str(ROOM_MAX_AGE_DAYS)))


@app.get("/impressum")
async def impressum():
    return legal_page("impressum.html")


@app.get("/datenschutz")
async def privacy():
    return legal_page("datenschutz.html")


@app.get("/license")
async def license_text():
    with open(os.path.join(ROOT, "LICENSE"), encoding="utf-8") as f:
        return PlainTextResponse(f.read())


@app.get("/.well-known/assetlinks.json")
async def assetlinks():
    return FileResponse(os.path.join(STATIC, "assetlinks.json"))


# Served from the root, since a worker under /static/ could not control / and /r/CODE
@app.get("/sw.js")
async def service_worker():
    return FileResponse(os.path.join(STATIC, "sw.js"), media_type="text/javascript")


@app.get("/")
@app.get("/r/{code}")
async def index(code: str = ""):
    return FileResponse(os.path.join(STATIC, "index.html"))
