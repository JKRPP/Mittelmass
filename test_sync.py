import os, re, sys, tempfile, time

# Fresh database per run in a temporary directory
_tmpdir = tempfile.TemporaryDirectory()
os.environ["OPD_DB"] = os.path.join(_tmpdir.name, "test.sqlite3")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient
import server

ok = True


def check(label, cond, extra=""):
    global ok
    print(
        ("  PASS  " if cond else "  FAIL  ")
        + label
        + (("  " + str(extra)) if extra else "")
    )
    if not cond:
        ok = False


with TestClient(server.app) as c:
    # Chair creates a room
    r = c.post("/api/rooms", json={"name": "Anna", "client_id": "client-anna-0001"})
    chair = r.json()
    check(
        "room created",
        r.status_code == 200 and len(chair["code"]) == 4,
        chair.get("code"),
    )
    check("creator is chair", chair["is_chair"] is True)
    check(
        "code alphabet is unambiguous",
        not set(chair["code"]) & set("OI01L"),
        chair["code"],
    )
    code = chair["code"]

    # Wing joins
    w1 = c.post(
        f"/api/rooms/{code}/join", json={"name": "Ben", "client_id": "client-ben-0002"}
    ).json()
    w2 = c.post(
        f"/api/rooms/{code}/join", json={"name": "Cem", "client_id": "client-cem-0003"}
    ).json()
    check("wing joined as non-chair", w1["is_chair"] is False)
    check("wings get distinct tokens", w1["token"] != w2["token"])

    # Looking up a room before joining
    r = c.get(f"/api/rooms/{code.lower()}")
    chair_name = next(j["name"] for j in c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()["judges"] if j["is_chair"])
    check("the lookup gives the chair's name and nothing else", r.json() == {"code": code, "chair": chair_name}, r.json())
    check("looking up an unknown room 404s", c.get("/api/rooms/ZZZZ").status_code == 404)

    # Same device rejoins
    again = c.post(
        f"/api/rooms/{code}/join", json={"name": "Ben", "client_id": "client-ben-0002"}
    ).json()
    check(
        "rejoin resumes identity",
        again["judge_id"] == w1["judge_id"] and again["resumed"],
    )

    # Duplicate name gets resolved
    dup = c.post(
        f"/api/rooms/{code}/join", json={"name": "Ben", "client_id": "client-ben-XXXX"}
    ).json()
    check(
        "same name, different device = different judge",
        dup["judge_id"] != w1["judge_id"],
    )

    # Patches
    def patch(tok, items):
        return c.post(
            f"/api/rooms/{code}/patches?token={tok}", json={"patches": items}
        ).json()

    res = patch(
        chair["token"],
        [
            {"target": "s0", "criterion": "spr", "points": 12, "seq": 1},
            {"target": "s0", "criterion": "auf", "points": 11, "seq": 2},
        ],
    )
    check("chair patches applied", res["applied"] == 2, res)

    patch(w1["token"], [{"target": "s0", "criterion": "spr", "points": 15, "seq": 1}])
    patch(w2["token"], [{"target": "s0", "criterion": "spr", "points": 9, "seq": 1}])

    # Stale patch from before a reconnect is dropped
    res = patch(
        w1["token"], [{"target": "s0", "criterion": "spr", "points": 3, "seq": 1}]
    )
    check("stale seq rejected", res["applied"] == 0 and res["stale"] == 1, res)

    res = patch(
        w1["token"], [{"target": "s0", "criterion": "spr", "points": 14, "seq": 2}]
    )
    check("newer seq accepted", res["applied"] == 1)

    # Undo of a first-ever entry clears the cell instead of writing a 0
    patch(w2["token"], [{"target": "s1", "criterion": "auf", "points": 7, "seq": 5}])
    res = patch(
        w2["token"], [{"target": "s1", "criterion": "auf", "points": None, "seq": 6}]
    )
    check("null points applied as a delete", res["applied"] == 1, res)
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    check(
        "cleared cell is gone from the snapshot",
        not any(
            s["judge_id"] == w2["judge_id"]
            and s["target"] == "s1"
            and s["criterion"] == "auf"
            for s in snap["scores"]
        ),
    )
    late = patch(w2["token"], [{"target": "s1", "criterion": "auf", "points": 7, "seq": 5}])
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    check(
        "late older patch can't restore a cleared cell",
        late["stale"] == 1
        and not any(
            s["judge_id"] == w2["judge_id"] and s["criterion"] == "auf"
            for s in snap["scores"]
        ),
        late,
    )
    patch(w2["token"], [{"target": "s1", "criterion": "auf", "points": 8, "seq": 7}])
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    check(
        "cleared cell can be scored again",
        any(
            s["judge_id"] == w2["judge_id"] and s["criterion"] == "auf" and s["points"] == 8
            for s in snap["scores"]
        ),
    )
    patch(w2["token"], [{"target": "s1", "criterion": "auf", "points": None, "seq": 8}])
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    w2_filled = next(j["filled"] for j in snap["judges"] if j["id"] == w2["judge_id"])
    check("cleared cell no longer counts as filled", w2_filled == 1, w2_filled)

    # Snapshot recovery
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    vals = {
        s["judge_id"]: s["points"]
        for s in snap["scores"]
        if s["target"] == "s0" and s["criterion"] == "spr"
    }
    check("snapshot has the three judges who scored s0/spr", len(vals) == 3, vals)
    check("last write wins per judge", vals[w1["judge_id"]] == 14)
    check("judge list complete", len(snap["judges"]) == 4)
    check("filled counts present", snap["judges"][0]["filled"] == 2)

    # Spread the chair would show: 12 (Anna), 14 (Ben), 9 (Cem)
    nums = sorted(vals.values())
    check("spread computable from snapshot", max(nums) - min(nums) == 14 - 9, nums)

    # Authorization
    r = c.get(f"/api/rooms/{code}/snapshot?token=nonsense")
    check("bad token rejected", r.status_code == 401)
    r = c.post(
        f"/api/rooms/{code}/judges/{w2['judge_id']}/hidden"
        f"?hidden=true&token={w1['token']}"
    )
    check("wing cannot remove a judge", r.status_code == 403)
    r = c.post(
        f"/api/rooms/{code}/judges/{w2['judge_id']}/hidden"
        f"?hidden=true&token={chair['token']}"
    )
    check("chair can remove a judge", r.status_code == 200)
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    hidden_kept = any(s["judge_id"] == w2["judge_id"] for s in snap["scores"])
    check("hidden judge's scores still sent (client aggregates exclude them)", hidden_kept)
    hidden_flagged = any(
        j["id"] == w2["judge_id"] and j["hidden"] for j in snap["judges"]
    )
    check("hidden judge flagged in judges list", hidden_flagged)
    c.post(
        f"/api/rooms/{code}/join", json={"name": "Cem", "client_id": "client-cem-0003"}
    )
    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    check(
        "hidden judge stays hidden after rejoining",
        any(j["id"] == w2["judge_id"] and j["hidden"] for j in snap["judges"]),
    )

    # Handing over the chair
    def hand_over(sender, to):
        return c.post(f"/api/rooms/{code}/judges/{to['judge_id']}/chair?token={sender['token']}").status_code

    def chairs():
        judges = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()["judges"]
        return [j["id"] for j in judges if j["is_chair"]]

    check("wing cannot take the chair", hand_over(w1, w1) == 403)
    check("trainee cannot become chair", hand_over(chair, w2) == 400)
    check("unknown judge cannot become chair", hand_over(chair, {"judge_id": "nobody"}) == 404)
    check("refused handovers change nothing", chairs() == [chair["judge_id"]], chairs())
    check("chair can be handed over", hand_over(chair, w1) == 200 and chairs() == [w1["judge_id"]])
    check("a repeated handover is harmless", hand_over(chair, w1) == 200 and chairs() == [w1["judge_id"]])
    r = c.post(f"/api/rooms/{code}/free_speakers?count=3&token={chair['token']}")
    check("the previous chair loses their rights", r.status_code == 403)
    check("the new chair can hand it back", hand_over(w1, chair) == 200 and chairs() == [chair["judge_id"]])

    # Number of free speeches
    def free_count(n):
        status = c.post(f"/api/rooms/{code}/free_speakers?count={n}&token={chair['token']}").status_code
        return status, c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()["free_speakers"]

    check("a room can have no free speeches", free_count(0) == (200, 0))
    check("counts outside 0 to 10 are rejected", free_count(-1) == (422, 0) and free_count(11) == (422, 0))
    check("free speeches can be added back", free_count(3) == (200, 3))

    # The worker has to sit at the root to control / and /r/CODE
    r = c.get("/sw.js")
    check(
        "service worker served from the root",
        r.status_code == 200 and "javascript" in r.headers["content-type"],
    )
    shell = re.findall(r'^  "(/static/[^"]+)",', r.text, re.M)
    missing = [p for p in shell if c.get(p).status_code != 200]
    check("every file cached for offline use exists", shell and not missing, missing)

    # Cross-room token is rejected
    other = c.post(
        "/api/rooms", json={"name": "Dora", "client_id": "client-dora-9"}
    ).json()
    r = c.get(f"/api/rooms/{other['code']}/snapshot?token={chair['token']}")
    check("token is room-scoped", r.status_code == 401)

    # Validation
    r = c.post(
        f"/api/rooms/{code}/patches?token={chair['token']}",
        json={
            "patches": [{"target": "s0", "criterion": "spr", "points": -5, "seq": 9}]
        },
    )
    check("negative points rejected", r.status_code == 422)
    r = c.post(
        f"/api/rooms/ZZZZ/join", json={"name": "X", "client_id": "client-x-00001"}
    )
    check("unknown room 404s", r.status_code == 404)

    # Websocket fan-out
    def share(open_):
        c.post(f"/api/rooms/{code}/spread_open?open={open_}&token={chair['token']}")

    share(True)
    with c.websocket_connect(f"/ws/{code}?token={w1['token']}") as sock:
        sock.receive_json()  # Presence broadcast on connect
        patch(
            chair["token"],
            [{"target": "s3", "criterion": "urt", "points": 8, "seq": 20}],
        )
        msg = None
        for _ in range(5):
            m = sock.receive_json()
            if m.get("type") == "patches":
                msg = m
                break
        check(
            "wing receives chair's patch over ws once shared",
            msg is not None and msg["patches"][0]["points"] == 8,
            msg,
        )

    # Before sharing, wings only get their own scores
    c.post(f"/api/rooms/{code}/offline-judges?token={chair['token']}", json={"id": "offx", "name": "X"})
    with c.websocket_connect(f"/ws/{code}?token={w1['token']}") as sock:
        sock.receive_json()
        share(False)
        patch(chair["token"], [{"target": "s3", "criterion": "urt", "points": 7, "seq": 21}])
        c.post(
            f"/api/rooms/{code}/offline-scores?token={chair['token']}",
            json={"offline_id": "offx", "target": "s0", "points": 40},
        )
        patch(w1["token"], [{"target": "s3", "criterion": "urt", "points": 6, "seq": 900}])
        got = []
        while not got or got[-1].get("judge_id") != w1["judge_id"]:
            got.append(sock.receive_json())
        check(
            "locked: wing gets only their own patches live",
            [m["type"] for m in got] == ["spread_open", "patches"],
            got,
        )

    def seen_by(tok):
        s = c.get(f"/api/rooms/{code}/snapshot?token={tok}").json()
        return {x["judge_id"] for x in s["scores"]}, len(s["offline_scores"])

    everyone = seen_by(chair["token"])
    check("chair always gets all scores", len(everyone[0]) >= 3 and everyone[1] == 1, everyone)
    check("locked: wing snapshot has only own scores", seen_by(w1["token"]) == ({w1["judge_id"]}, 0))
    share(True)
    check("shared: wing snapshot has all scores", seen_by(w1["token"]) == everyone)
    share(False)
    c.delete(f"/api/rooms/{code}/offline-judges/offx?token={chair['token']}")

    from starlette.websockets import WebSocketDisconnect

    refused = False
    try:
        with c.websocket_connect(f"/ws/{code}?token=bogus"):
            pass
    except WebSocketDisconnect:
        refused = True
    check("websocket refuses a bogus token", refused)

    # Debate timer: any judge can start it and every action broadcasts to the room
    def timer_action(tok, body):
        return c.post(f"/api/rooms/{code}/timer?token={tok}", json=body)

    with c.websocket_connect(f"/ws/{code}?token={w1['token']}") as sock:
        sock.receive_json()  # Presence broadcast on connect
        r = timer_action(w1["token"], {"action": "start", "type": "ffr"})
        check("wing can start the timer", r.status_code == 200, r.text)
        started = r.json()["timer"]
        check(
            "start sets ffr duration (3:30)",
            started["duration_ms"] == 210_000,
            started,
        )
        check("start is running", started["status"] == "running")

        msg = None
        for _ in range(5):
            m = sock.receive_json()
            if m.get("type") == "timer":
                msg = m
                break
        check(
            "timer start is broadcast over ws",
            msg is not None and msg["timer"]["type"] == "ffr",
            msg,
        )

    r = timer_action(chair["token"], {"action": "pause"})
    check("chair can pause a wing-started timer", r.status_code == 200, r.text)
    paused = r.json()["timer"]
    check(
        "pause banks elapsed time and clears started_at",
        paused["status"] == "paused"
        and paused["elapsed_ms"] > 0
        and paused["started_at"] is None,
        paused,
    )
    r = timer_action(chair["token"], {"action": "pause"})
    check("pausing an already-paused timer is rejected", r.status_code == 400)

    r = timer_action(chair["token"], {"action": "adjust", "delta_ms": 5000})
    check(
        "adjust +5s while paused increases banked elapsed by 5s",
        r.status_code == 200 and r.json()["timer"]["elapsed_ms"] == paused["elapsed_ms"] + 5000,
        r.text,
    )
    r = timer_action(chair["token"], {"action": "adjust", "delta_ms": -60_000})
    check(
        "adjust clamps paused elapsed at 0, never negative",
        r.status_code == 200 and r.json()["timer"]["elapsed_ms"] == 0,
        r.text,
    )

    r = timer_action(chair["token"], {"action": "resume"})
    check("resume restarts the running clock", r.status_code == 200 and r.json()["timer"]["status"] == "running")
    running_before = r.json()["timer"]

    r = timer_action(chair["token"], {"action": "adjust", "delta_ms": 5000})
    running_after = r.json()["timer"]
    check(
        "adjust +5s while running moves started_at 5s earlier",
        running_after["status"] == "running"
        and abs((running_before["started_at"] - running_after["started_at"]) - 5.0) < 0.5,
        (running_before, running_after),
    )
    r = timer_action(chair["token"], {"action": "adjust", "delta_ms": -60_000})
    check(
        "adjust clamps a running timer instead of going negative",
        r.status_code == 200 and r.json()["timer"]["status"] == "running",
        r.text,
    )

    r = timer_action(chair["token"], {"action": "reset"})
    reset = r.json()["timer"]
    check(
        "reset zeroes elapsed but keeps the last type",
        reset["status"] == "idle" and reset["elapsed_ms"] == 0 and reset["type"] == "ffr",
        reset,
    )

    snap = c.get(f"/api/rooms/{code}/snapshot?token={chair['token']}").json()
    check("snapshot carries timer state for late joiners", snap["timer"]["type"] == "ffr", snap["timer"])

    # Jurierdiskussion is a room-level deliberation clock, not a speech
    r = timer_action(chair["token"], {"action": "start", "type": "discussion"})
    check(
        "discussion timer starts with a 20-minute nominal duration",
        r.status_code == 200 and r.json()["timer"]["duration_ms"] == 20 * 60 * 1000,
        r.text,
    )

    # "set" sends the complete state, so a retry is harmless and another judge's newer change wins
    def timer_set(tok, base, **state):
        return timer_action(tok, {"action": "set", "base": base, **state})

    seen = r.json()["timer"]["updated_at"]
    run = {"type": "team", "status": "running", "elapsed_ms": 40_000}
    r = timer_set(chair["token"], seen, **run, started_at=time.time() - 43)
    first = r.json()
    check(
        "set makes up for the time the request took",
        first["ok"] and abs(time.time() - first["timer"]["started_at"] - 43) < 1,
        first,
    )
    r = timer_set(chair["token"], seen, **run, started_at=time.time() - 5000)
    again = r.json()
    check(
        "set ignores a wrong client clock",
        again["ok"] and abs(time.time() - again["timer"]["started_at"] - 40) < 1,
        again,
    )
    r = timer_set(w1["token"], seen, type="team", status="paused", elapsed_ms=1000)
    check(
        "set based on an outdated state is overruled",
        r.status_code == 200
        and not r.json()["ok"]
        and r.json()["timer"] == again["timer"],
        r.text,
    )
    r = timer_set(
        w1["token"], again["timer"]["updated_at"], type="team", status="paused", elapsed_ms=1000
    )
    check(
        "set based on the current state applies",
        r.json()["ok"] and r.json()["timer"]["elapsed_ms"] == 1000,
        r.text,
    )
    seen = r.json()["timer"]["updated_at"]
    r = timer_set(w1["token"], seen, type="reply", step="r4", status="paused", elapsed_ms=1000)
    check("set stores the position in the debate", r.json()["timer"]["step"] == "r4", r.text)
    r = timer_action(w1["token"], {"action": "resume"})
    check("a single step keeps the position", r.json()["timer"]["step"] == "r4", r.text)
    check(
        "an invalid position is rejected",
        timer_set(w1["token"], 0, type="reply", step="r3", status="paused").status_code == 422,
    )
    check("set without a status is rejected", timer_set(w1["token"], 0).status_code == 400)
    r = timer_action(chair["token"], {"action": "start", "type": "discussion"})

    # updated_at must move on every action so clients can detect stale snapshots
    before = r.json()["timer"]["updated_at"]
    r = timer_action(chair["token"], {"action": "pause"})
    check(
        "each timer action advances updated_at",
        r.status_code == 200 and r.json()["timer"]["updated_at"] > before,
        (before, r.text),
    )

    # The lobby's OpenTab proxy works without a room, but only for registering and reading
    import httpx

    uid = "0f8fad5b-d9cb-469f-a165-70867728950e"
    api = "https://api.debateresult.com/api"

    def lobby_proxy(method, url, **extra):
        return c.post("/api/opentab/proxy", json={"method": method, "url": url, **extra})

    for label, method, url in (
        ("ballot submission", "POST", f"{api}/debate/{uid}/submissions"),
        ("other OpenTab paths", "GET", f"{api}/tournament/{uid}/admin"),
        ("paths below a participant", "GET", f"{api}/participant/{uid}/settings"),
    ):
        check(f"lobby proxy refuses {label}", lobby_proxy(method, url).status_code == 403)
    check(
        "lobby proxy refuses unknown hosts",
        lobby_proxy("GET", f"https://example.com/api/debate/{uid}").status_code == 400,
    )
    seen = []

    def fake_opentab(request):
        seen.append((request.method, request.url.path, request.headers.get("authorization")))
        return httpx.Response(200, json={"rounds": []})

    real_client = server.httpx.AsyncClient
    server.httpx.AsyncClient = lambda **kw: real_client(
        transport=httpx.MockTransport(fake_opentab), **kw
    )
    try:
        r = lobby_proxy("GET", f"{api}/participant/{uid}", bearer="tok")
        lobby_proxy("POST", f"{api}/register", body={"secret": "x"})
    finally:
        server.httpx.AsyncClient = real_client
    check("lobby proxy wraps the answer", r.json() == {"status": 200, "data": {"rounds": []}}, r.json())
    check(
        "lobby proxy relays method, path and token",
        seen
        == [
            ("GET", f"/api/participant/{uid}", "Bearer tok"),
            ("POST", "/api/register", None),
        ],
        seen,
    )

    # Judges behind one IP have separate limits; joining stays limited per IP, even with a made-up token
    real_limiters = server.api_limiter, server.room_ip_limiter
    server.api_limiter = server.SlidingWindowLimiter(max_hits=2, window_seconds=60)
    server.room_ip_limiter = server.SlidingWindowLimiter(max_hits=5, window_seconds=60)
    try:
        def snap_status(tok):
            return c.get(f"/api/rooms/{code}/snapshot?token={tok}").status_code

        per_judge = [snap_status(t) for t in (chair["token"],) * 3 + (w1["token"],)]
        check("rate limit counts per judge", per_judge == [200, 200, 429, 200], per_judge)
        capped = [snap_status(f"fake{i}") for i in range(2)]
        check("made-up tokens hit the per-IP cap", capped == [401, 429], capped)
        joins = [
            c.post(f"/api/rooms/ZZZZ/join?token=fake{i}", json={"name": "A", "client_id": "client-guess"}).status_code
            for i in range(3)
        ]
        check("a token doesn't lift the join limit", joins == [404, 404, 429], joins)
        server.api_limiter = server.SlidingWindowLimiter(max_hits=2, window_seconds=60)
        lookups = [c.get(f"/api/rooms/ZZZZ?token=fake{i}").status_code for i in range(3)]
        check("nor the lookup limit", lookups == [404, 404, 429], lookups)
    finally:
        server.api_limiter, server.room_ip_limiter = real_limiters

    # Rooms expire once unused for ROOM_MAX_AGE_DAYS; any request from inside counts as use
    def new_room(days_unused):
        r = c.post("/api/rooms", json={"name": "Old", "client_id": "client-old-0001"}).json()
        con = server.db()
        con.execute(
            "UPDATE rooms SET last_used_at=? WHERE code=?",
            (time.time() - days_unused * 86400, r["code"]),
        )
        con.commit()
        con.close()
        return r

    def status(room):
        return c.get(f"/api/rooms/{room['code']}/snapshot?token={room['token']}").status_code

    def run_on_db(fn):
        con = server.db()
        fn(con)
        con.commit()
        left = con.execute("SELECT COUNT(*) FROM judges WHERE display_name='Old'").fetchone()[0]
        con.close()
        return left

    limit = server.ROOM_MAX_AGE_DAYS
    expired, reopened, recent = new_room(limit + 1), new_room(limit + 1), new_room(limit - 1)
    status(reopened)
    left = run_on_db(server.delete_unused_rooms)
    check(
        "only rooms unused for too long expire",
        [status(expired), status(reopened), status(recent)] == [401, 200, 200] and left == 2,
        left,
    )
    stale = new_room(5)
    con = server.db()
    (rooms,) = con.execute("SELECT COUNT(*) FROM rooms").fetchone()
    con.close()
    old_max, server.MAX_ROOMS = server.MAX_ROOMS, rooms - 1
    try:
        run_on_db(server.evict_excess_rooms)
    finally:
        server.MAX_ROOMS = old_max
    check(
        "room cap removes the longest unused first",
        status(stale) == 401 and status(chair) == 200,
    )
    page = c.get("/datenschutz")
    check(
        "privacy page states the retention and has no unfilled fields",
        page.status_code == 200 and f"{limit} Tage" in page.text and "{{" not in page.text,
    )

    # Rate limiter enforces its cap and prunes idle keys
    lim = server.SlidingWindowLimiter(max_hits=2, window_seconds=0.2)
    check(
        "limiter allows up to max_hits then blocks",
        lim.allow("a") and lim.allow("a") and not lim.allow("a"),
    )
    check("limiter is per key", lim.allow("b"))
    time.sleep(0.25)
    check("window expiry lets a blocked key through again", lim.allow("a"))
    check("sweep dropped the key that went quiet", "b" not in lim.hits, lim.hits)

# Every text key used by the frontend exists in strings.de.js, and none is left over
static = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
src = {}
for name in ("strings.de.js", "strings.en.js", "app.js", "index.html"):
    with open(os.path.join(static, name), encoding="utf-8") as f:
        src[name] = f.read()
key_list = re.findall(r'^  "([a-z]+\.\w+)":', src["strings.de.js"], re.M)
keys = set(key_list)
used = set(re.findall(r'data-i18n[a-z-]*="([^"]+)"', src["index.html"]))
used |= set(re.findall(r'i18n\(\s*"([^"]+)"', src["app.js"]))
quoted = used | set(re.findall(r'"([a-z]+\.\w+)"', src["app.js"]))
check("text keys are unique", len(key_list) == len(keys))
check("every used text key exists", used and not used - keys, sorted(used - keys))
check("no text key is unused", not keys - quoted, sorted(keys - quoted))

# English may lack keys (German fallback), but not add any or change the placeholders
texts = {}
for name in ("strings.de.js", "strings.en.js"):
    pairs = re.findall(r'^  "([a-z]+\.\w+)":\s*(["\'].*["\']),$', src[name], re.M)
    texts[name] = {k: sorted(re.findall(r"\{\w+\}", v)) for k, v in pairs}
    check(f"every text in {name} is readable",
          len(pairs) == len(re.findall(r'^  "[a-z]+\.\w+":', src[name], re.M)))
de, en = texts["strings.de.js"], texts["strings.en.js"]
check("English has no unknown text keys", not en.keys() - de.keys(), sorted(en.keys() - de.keys()))
changed = sorted(k for k in en.keys() & de.keys() if en[k] != de[k])
check("English keeps the placeholders", not changed, changed)

print()
print("ALL PASS" if ok else "FAILURES ABOVE")
sys.exit(0 if ok else 1)
