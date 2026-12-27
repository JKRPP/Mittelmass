"""Browser tests for static/app.js: drives the real app in a headless Edge or Chrome and prints PASS/FAIL

  python test_ui.py               every topic
  python test_ui.py lobby timer   only topics whose name contains one of these words

Each topic has its own server, temporary database and browser profile, so local rooms are never touched.
BROWSER=<path> picks the browser, JOBS=<n> how many topics run at once. Screenshots of failures go to test-ui-failures/
"""

import asyncio, base64, glob, json, os, re, shutil, socket, sqlite3, subprocess, sys, tempfile, traceback, urllib.request

import websockets

ROOT = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(ROOT, "test-ui-failures")
JOBS = int(os.environ.get("JOBS", "3"))
# Seconds to wait for a change to arrive; generous for slow machines, as it only costs time on a failure
LIVE = 15
# For reconnects, whose retries back off
RECONNECT = 60

READY = "typeof doJoin==='function' && document.readyState==='complete'"
LOBBY = READY + " && !ME"
ROOM = READY + " && ME"
SYNCED = "pendingCount()===0 && !roomInFlight && !timerInFlight"
SNAPSHOT = "fetch('/api/rooms/'+ME.code+'/snapshot?token='+ME.token).then(function(r){return r.json()})"
INFO = "(document.getElementById('infoModal')||{textContent:''}).textContent"
STATUS = "document.getElementById('cstate').textContent"
CONFIRM = "document.querySelector('#confirmModal .btn:not(.ghost)').click()"


# Browser control over the DevTools protocol


def find_browser():
    if os.environ.get("BROWSER"):
        return os.environ["BROWSER"]
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "chrome", "msedge"):
        if shutil.which(name):
            return shutil.which(name)
    for base in filter(None, (os.environ.get(v) for v in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"))):
        for rel in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
            if os.path.exists(os.path.join(base, rel)):
                return os.path.join(base, rel)
    for path in (
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ):
        if os.path.exists(path):
            return path
    sys.exit("No Edge or Chrome found, set BROWSER to its path")


class PageError(Exception):
    pass


class Connection:
    def __init__(self, ws):
        self.ws, self.last_id, self.lock = ws, 0, asyncio.Lock()

    async def cmd(self, method, **params):
        async with self.lock:
            self.last_id += 1
            await self.ws.send(json.dumps({"id": self.last_id, "method": method, "params": params}))
            while True:
                r = json.loads(await asyncio.wait_for(self.ws.recv(), 60))
                if r.get("id") == self.last_id:
                    break
        if "error" in r:
            raise PageError(f"{method}: {r['error'].get('message')}")
        return r.get("result", {})


class Page(Connection):
    base = ""

    async def ev(self, js, **values):
        """Result of an expression; $name in it stands for a value passed by that name"""
        if values:
            js = re.sub(r"\$(\w+)", lambda m: json.dumps(values[m.group(1)]), js)
        r = await self.cmd("Runtime.evaluate", expression=js, returnByValue=True, awaitPromise=True)
        if "exceptionDetails" in r:
            detail = r["exceptionDetails"].get("exception", {}).get("description", "unknown error")
            raise PageError(f"{detail[:300]}\n  in: {js[:200]}")
        return r.get("result", {}).get("value")

    async def until(self, js, limit=LIVE, **values):
        """Whether the expression becomes true within the limit"""
        clock = asyncio.get_running_loop().time
        end = clock() + limit
        while True:
            try:
                if await self.ev(f"!!({js})", **values) is True:
                    return True
            except PageError:
                pass  # E.g. the page is just loading
            if clock() > end:
                return False
            await asyncio.sleep(0.05)

    async def wait(self, js, limit=RECONNECT, **values):
        """Like until(), for a step the following checks depend on"""
        if not await self.until(js, limit, **values):
            raise PageError(f"never became true: {js} {values or ''}")

    async def open(self, path, ready=READY):
        await self.cmd("Page.navigate", url=self.base + path)
        await self.wait(ready)

    async def size(self, width, height, mobile=False):
        await self.cmd("Emulation.setDeviceMetricsOverride", width=width, height=height, deviceScaleFactor=1, mobile=mobile)
        await self.ev("new Promise(function(r){requestAnimationFrame(function(){requestAnimationFrame(r)})})")

    async def press(self, key, alt=False):
        code = {"PageUp": 33, "PageDown": 34, "Enter": 13}.get(key) or ord(key.upper())
        await self.cmd("Input.dispatchKeyEvent", type="keyDown", key=key, modifiers=1 if alt else 0, windowsVirtualKeyCode=code)
        await self.cmd("Input.dispatchKeyEvent", type="keyUp", key=key, windowsVirtualKeyCode=code)

    async def type(self, text):
        for ch in text:
            await self.cmd("Input.dispatchKeyEvent", type="keyDown", key=ch, text=ch)
            await self.cmd("Input.dispatchKeyEvent", type="keyUp", key=ch)

    async def create_room(self, name="Chair"):
        await self.open("/", LOBBY)
        await self.ev("document.getElementById('nm').value=$name;document.getElementById('btnCreate').click()", name=name)
        await self.wait("ME && online")
        return await self.ev("ME.code")

    async def join_room(self, code, name="Wing"):
        await self.open("/r/" + code, LOBBY)
        await self.ev("document.getElementById('joinName').value=$name;document.getElementById('btnJoin').click()", name=name)
        await self.wait("ME && online")
        return await self.ev("ME.judge_id")

    async def intercept(self):
        """Lets fail() break requests; every request is logged in __log"""
        await self.ev(
            """window.__fetch=window.fetch;window.__log=[];window.__rule=null;window.fetch=function(u,o){
            u=String(u);__log.push(u);var r=window.__rule;
            if(r&&u.indexOf(r.match)!==-1){
              if(r.status)return Promise.resolve(new Response('{}',{status:r.status}));
              if(r.lose)return __fetch(u,o).then(function(){throw new TypeError('answer lost')});
              return Promise.reject(new TypeError('offline'))}
            return __fetch(u,o)};0"""
        )

    async def fail(self, match, **how):
        """Requests containing match fail: not sent at all, or status=n, or lose=True (they arrive, but the answer is lost)"""
        await self.ev("window.__rule=$rule", rule=dict(match=match, **how))

    async def heal(self):
        await self.ev("window.__rule=null;flush();0")

    async def resync(self):
        await self.ev("peers={};resync();0")
        await self.wait("Object.keys(peers).length")


# Topic setup


async def in_thread(fn, *args):
    return await asyncio.get_running_loop().run_in_executor(None, fn, *args)


class World:
    """One topic's server, pages and results"""

    def __init__(self, name, browser, devtools, tmp):
        self.name, self.browser, self.devtools, self.tmp = name, browser, devtools, tmp
        self.db = os.path.join(tmp, name + ".sqlite3")
        self.lines, self.failed, self.pages, self.server = [], 0, [], None
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            self.port = s.getsockname()[1]
        self.base = f"http://127.0.0.1:{self.port}"

    async def start_server(self):
        with open(os.path.join(self.tmp, self.name + ".log"), "ab") as log:
            self.server = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "server:app", "--port", str(self.port), "--log-level", "error"],
                cwd=ROOT,
                env=dict(os.environ, OPD_DB=self.db, PYTHONDONTWRITEBYTECODE="1"),
                stdout=log,
                stderr=log,
            )
        for _ in range(600):
            try:
                return await in_thread(lambda: urllib.request.urlopen(self.base + "/healthz", timeout=5).read())
            except OSError:
                await asyncio.sleep(0.1)
        raise RuntimeError("the server did not start")

    async def stop_server(self):
        if self.server:
            self.server.terminate()
            await in_thread(self.server.wait)
            self.server = None

    async def page(self, width=1400, height=900, mobile=False):
        """A window with its own storage, like another device"""
        context = (await self.browser.cmd("Target.createBrowserContext"))["browserContextId"]
        target = (await self.browser.cmd("Target.createTarget", url="about:blank", browserContextId=context))["targetId"]
        p = Page(await websockets.connect(f"ws://127.0.0.1:{self.devtools}/devtools/page/{target}", max_size=None))
        p.base = self.base
        self.pages.append(p)
        await p.cmd("Page.enable")
        await p.size(width, height, mobile)
        return p

    async def chair_and_wing(self):
        chair, wing = await self.page(), await self.page()
        code = await chair.create_room()
        wing_id = await wing.join_room(code)
        await chair.wait("Object.keys(peers).length===2")
        return chair, wing, code, wing_id

    def sql(self, statement, *args):
        con = sqlite3.connect(self.db, timeout=10)
        con.execute("PRAGMA foreign_keys=ON")
        con.execute(statement, args)
        con.commit()
        con.close()

    async def check(self, label, cond, extra=""):
        self.lines.append(("  PASS  " if cond else "  FAIL  ") + label + (f"  {extra}" if extra != "" and not cond else ""))
        if not cond:
            self.failed += 1
            await self.screenshots()

    async def screenshots(self):
        os.makedirs(SHOTS, exist_ok=True)
        for i, p in enumerate(self.pages):
            try:
                png = (await p.cmd("Page.captureScreenshot", format="png"))["data"]
            except Exception:
                continue
            with open(os.path.join(SHOTS, f"{self.name}-{self.failed}-page{i + 1}.png"), "wb") as f:
                f.write(base64.b64decode(png))


TOPICS = []


def topic(fn):
    TOPICS.append(fn)
    return fn


FREE_SPEAKERS = "openFreeSpeakersModal();document.querySelector('#freeSpeakersModal input').value=$n;document.querySelector('#freeSpeakersModal .btn').click()"
OFFLINE_ROOM = "window.__fetch=window.fetch;window.fetch=function(){return Promise.reject(new TypeError('offline'))};createOfflineRoom('Solo');"
PROMOTE = "window.fetch=__fetch;promoteOfflineRoom()"
PROMOTED = "ME && !ME.pendingCreate && online && Object.keys(peers).length && " + SYNCED


# Topics


@topic
async def offline(w):
    chair, wing, code, _ = await w.chair_and_wing()
    await chair.ev(FREE_SPEAKERS + ";write('s8','spr',7)", n="5")
    await chair.wait("navigator.serviceWorker.controller && navigator.serviceWorker.controller.state==='activated' && " + SYNCED)
    await w.stop_server()
    await chair.open("/r/" + code, ROOM)
    x = await chair.ev("[mine['s8|spr'],freeSpeakerCount,document.styleSheets.length,SPEAKERS.length,online]")
    await w.check("room opens without a server, scores and free speakers kept", x == [7, 5, 1, 16, False], x)
    await chair.ev("write('s1','spr',9)")
    await chair.open("/", READY)
    await w.check("lobby opens without a server", await chair.ev("ME===null"))
    await chair.open("/r/" + code, ROOM)
    await w.start_server()
    await chair.ev("resume()")
    await w.check("offline score is sent on return", await chair.until("online && " + SYNCED, RECONNECT))
    await chair.ev("if(!spreadOpen)toggleSpreadOpen()")
    got = "online && Object.keys(remote).some(function(i){return remote[i]['s1|spr']===9})"
    await w.check("and reaches the wing", await wing.until(got, RECONNECT))
    x = await chair.ev("Promise.all(['/impressum','/license','/healthz'].map(function(u){return fetch(u).then(function(r){return r.status})}))")
    await w.check("other pages still load", x == [200] * 3, x)

    solo = await w.page()
    await solo.open("/", LOBBY)
    await solo.ev(OFFLINE_ROOM)
    await solo.ev(FREE_SPEAKERS, n="5")
    await solo.ev("setNote(0,'spr','offline note');cs=8;write('s8','spr',7)")
    old_code = await solo.ev("ME.code")
    await solo.ev(PROMOTE)
    await solo.wait(PROMOTED)
    x = [await solo.ev(SNAPSHOT + ".then(function(s){return s.free_speakers})")] + await solo.ev("[freeSpeakerCount,cs]")
    await w.check("offline room goes online with its free speakers, same speech open", x == [5, 5, 8], x)
    x = await solo.ev("[LS.get('opd.notes.'+ME.code)['s0|spr'],LS.get('opd.scores.'+ME.code)['s8|spr'],LS.get('opd.session.'+ME.code).judge_id===ME.judge_id]")
    await w.check("its notes and scores are stored under the new code", x == ["offline note", 7, True], x)
    x = await solo.ev(
        "Object.keys(localStorage).filter(function(k){return k.indexOf($old)>0}).length+LS.get('opd.recent').filter(function(r){return r.code===$old}).length",
        old=old_code,
    )
    await w.check("nothing is left of the old code", x == 0, x)


@topic
async def sync(w):
    chair, wing, _, wing_id = await w.chair_and_wing()
    await chair.intercept()
    # Shared only afterwards: a score sent while the wing is loading the shared ones can get lost there
    await chair.ev("write('s0','spr',9)")
    await chair.wait(SYNCED)
    await chair.ev("toggleSpreadOpen()")
    await chair.wait(SYNCED)
    chairs = "(remote[Object.keys(peers).filter(function(i){return peers[i].is_chair})[0]]||{})"
    await wing.wait(f"spreadOpen && {chairs}['s0|spr']===9")
    await chair.fail("/patches")
    await chair.ev("write('s0','spr',null)")
    await chair.resync()
    await w.check("unsent deletion survives a snapshot", await chair.ev("remote[ME.judge_id]['s0|spr']===undefined"))
    await chair.heal()
    await w.check("deletion reaches the wing", await wing.until(f"{chairs}['s0|spr']===undefined"))
    await chair.wait(SYNCED)
    await chair.ev("write('s0','spr',7)")
    await chair.wait(SYNCED)
    await chair.resync()
    await w.check("a deleted score can be entered again", await chair.ev("remote[ME.judge_id]['s0|spr']===7"))

    await chair.fail("/spread_open")
    await chair.ev("toggleSpreadOpen()")
    await chair.resync()
    x = [await chair.ev("[spreadOpen,pendingCount()]"), await wing.ev("spreadOpen")]
    await w.check("unsent lock is applied, pending and survives a snapshot", x == [[False, 1], True], x)
    await w.check("it is stored for a reload", await chair.ev("LS.get('opd.room.'+ME.code).queue[0].kind==='share'"))
    await chair.ev("spreadOpen=true;loadLocal()")
    await w.check("and applied again after one", await chair.ev("spreadOpen===false"))
    await chair.heal()
    await w.check("it is retried", await wing.until("!spreadOpen") and await chair.until(SYNCED))
    await chair.fail("/spread_open", status=403)
    await chair.ev("toggleSpreadOpen()")
    await w.check("a refused change is announced and undone", await chair.until(INFO + " && !spreadOpen && pendingCount()===0"))
    await chair.ev("closeModal('infoModal')")
    await chair.heal()

    await chair.fail("/judges/")
    await chair.ev("confirmHiddenToggle($id,'Wing',true);" + CONFIRM, id=wing_id)
    await chair.resync()
    await w.check("unsent trainee change survives a snapshot", await chair.ev("peers[$id].hidden && pendingCount()===1", id=wing_id))
    await chair.fail("/judges/", lose=True)
    await chair.ev("flush();0")
    await w.check("trainee change reaches the wing", await wing.until(INFO))
    await wing.ev("closeModal('infoModal')")
    await chair.heal()
    await chair.wait(SYNCED)
    await w.check("its retry doesn't notify twice", not await wing.ev(INFO))

    await chair.ev(FREE_SPEAKERS, n="4")
    await w.check("free speaker count reaches the wing", await wing.until("freeSpeakerCount===4"))
    await chair.wait(SYNCED)
    await chair.fail("free_speakers")
    await chair.ev(FREE_SPEAKERS, n="6")
    await chair.resync()
    await w.check("unsent count survives a snapshot", await chair.ev("freeSpeakerCount===6"))
    await chair.heal()
    await w.check("and is retried", await wing.until("freeSpeakerCount===6"))
    await chair.wait(SYNCED)
    await chair.ev(FREE_SPEAKERS, n="")
    x = await chair.ev("[!!document.querySelector('#freeSpeakersModal .err').textContent,freeSpeakerCount]")
    await w.check("an empty count is refused instead of read as 0", x == [True, 6], x)
    await chair.ev("cs=4;" + FREE_SPEAKERS, n="0")
    await w.check("no free speeches at all reaches the wing", await wing.until("freeSpeakerCount===0"))
    await chair.wait(SYNCED)
    await chair.resync()
    x = await chair.ev("[freeSpeakerCount,cs,activeSpeakerCount()]")
    await w.check("0 survives a snapshot and leaves the open free speech", x == [0, 3, 6], x)
    x = await chair.ev("(freeSpeakerCount=3,loadLocal(),freeSpeakerCount)")
    await w.check("and a reload", x == 0, x)
    # Any exception while rendering fails the topic
    await chair.ev("addOfflineJudge('Off');['namen','dashboard','schnell','blatt','teampoints','notes','offline','opentab','settings'].forEach(function(v){setDashboardView(v);render()})")
    await chair.ev("['einzel','wertung','ballot'].forEach(function(t){setDashboardView('dashboard');dashSectionByView.dashboard=t;render()})")
    await chair.ev("setDashboardView('dashboard');dashSectionByView.dashboard='wertung';dashboardSelected={kind:'speaker',s:0};render()")
    cols = "[].map.call(document.querySelectorAll('#v-dashboard .dashwtable, #v-dashboard .dashwexp table'),function(t){return t.rows[0].querySelectorAll('.trainee').length})"
    x = [await chair.ev("[peers[$id].hidden]", id=wing_id), await chair.ev(cols)]
    await chair.ev("document.querySelector('#v-dashboard .dashwtoggles input').click()")
    x.append(await chair.ev(cols))
    await chair.ev("document.querySelector('#v-dashboard .dashwtoggles input').click()")
    x.append(await chair.ev(cols))
    await w.check("trainee columns are shown, hidden and shown again", x == [[True], [1, 1], [0, 0], [1, 1]], x)
    await chair.size(400, 800, True)
    await chair.ev("['namen','sheet','team','matrix','chair','offlinem'].forEach(function(v){showView(v);render()})")
    await chair.ev("['spreads','result','ballot','jury','opentab'].forEach(function(t){showView('chair');dashSectionByView.chairm=t;render()})")
    await w.check("every view renders without free speeches", True)


@topic
async def timer(w):
    chair, wing, _, _ = await w.chair_and_wing()
    await chair.intercept()
    await chair.ev("startTimer('s0')")
    await w.check("start reaches the wing", await wing.until("timer.status==='running'"))
    await chair.wait(SYNCED)
    await chair.ev("adjustTimer(5000);adjustTimer(5000);adjustTimer(5000);pauseTimer();resumeTimer()")
    await chair.wait(SYNCED)
    same = "timer.status==='running' && timerElapsedMs()>=15000 && Math.abs(timer.startedAt-$at)<.01"
    await w.check("fast taps are all kept", await wing.until(same, at=await chair.ev("timer.startedAt")), await wing.ev("timerElapsedMs()"))
    await chair.fail("/timer")
    await chair.ev("adjustTimer(60000)")
    await chair.resync()
    x = await chair.ev("[timerElapsedMs()>70000,pendingCount()]")
    await w.check("unsent change survives a snapshot and shows as pending", x == [True, 1], x)
    await chair.fail("/timer", lose=True)
    await chair.ev("flush();0")
    await wing.wait("timerElapsedMs()>70000")
    await chair.heal()
    await chair.wait(SYNCED)
    x = await chair.ev("timer.startedAt") - await wing.ev("timer.startedAt")
    await w.check("a lost answer doesn't add the time twice", abs(x) < 0.01, x)

    await chair.fail("/timer")
    await chair.ev("startTimer('s4')")
    await chair.wait("timerElapsedMs()>=3000")
    await chair.heal()
    await wing.wait("timer.type==='ffr'")
    x = await chair.ev("timer.startedAt") - await wing.ev("timer.startedAt")
    await w.check("a late start keeps the time of the tap", abs(x) < 0.5, x)
    await chair.wait(SYNCED)

    await chair.fail("/timer")
    await wing.wait("timerSeenAt===$at", at=await chair.ev("timerSeenAt"))
    await chair.ev("ws.onmessage=null;pauseTimer()")
    await wing.ev("startTimer('r4')")
    await wing.wait(SYNCED)
    await chair.heal()
    reply = "timer.type==='reply' && timer.status==='running'"
    await w.check("another judge's newer change wins", await chair.until(reply + " && " + SYNCED) and await wing.ev(reply))
    await chair.ev("ws.close()")
    await chair.wait("online && ws.onmessage")
    await chair.fail("/timer")
    await chair.ev("pauseTimer()")
    await wing.ev("startTimer('s0')")
    await w.check("a newer live change drops the unsent one", await chair.until("timer.type==='team' && !timerUnsent"))
    await chair.heal()
    await chair.wait(SYNCED)
    await chair.fail("/timer", status=422)
    await chair.ev("pauseTimer()")
    await w.check("a refused change is undone", await chair.until(INFO + " && timer.status==='running' && !timerUnsent"))
    await chair.ev("closeModal('infoModal')")
    await chair.heal()
    await wing.ev("resetTimer()")
    await w.check("reset reaches the chair", await chair.until("timer.status==='idle'"))

    solo = await w.page()
    await solo.open("/", LOBBY)
    await solo.ev(
        "window.__now=Date.now;Date.now=function(){return __now.call(Date)+600000};"
        + OFFLINE_ROOM
        + "startTimer('s0');adjustTimer(20000);toggleSpreadOpen()"
    )
    await solo.ev(PROMOTE)
    await solo.wait(PROMOTED)
    x = await solo.ev(SNAPSHOT + ".then(function(s){return [s.timer.status,s.server_time-s.timer.started_at,s.spread_open,timerElapsedMs()/1000]})")
    good = x[0] == "running" and 19 < x[1] < 80 and x[2] and abs(x[1] - x[3]) < 2
    await w.check("offline room keeps timer and sharing despite a wrong clock", good, x)


@topic
async def timer_sequence(w):
    chair, wing, _, _ = await w.chair_and_wing()
    click = "document.getElementById('%s').click()"
    pick = "(function(){var s=document.querySelector('#timerModal select');s.value='%s';s.dispatchEvent(new Event('change'))})()"
    walk = "(function(){var o=['s0'],n;while((n=nextTimerStep(o[o.length-1])))o.push(n);return o.join(' ')})()"
    x = await chair.ev(walk)
    await w.check("speeches follow the debate, each free one with its reply", x == "s0 s1 s2 s3 s4 r4 s5 r5 s6 r6 s14 s15 discussion", x)
    x = await chair.ev("(function(){freeSpeakerCount=0;var r=[" + walk + ",nextTimerStep('r5')];freeSpeakerCount=3;return r})()")
    await w.check("removed free speeches are skipped", x == ["s0 s1 s2 s3 s14 s15 discussion", "s14"], x)

    await chair.ev("openTimerModal()")
    x = await chair.ev("[document.activeElement.id,document.getElementById('timerStart').textContent.indexOf(SPEAKERS[0].label)!==-1]")
    await w.check("the first speech is one tap away", x == ["timerStart", True], x)
    await chair.ev(pick % "s1")
    await w.check("choosing another speech doesn't start it", await chair.ev("timer.status==='idle'"))
    await chair.ev(click % "timerStart")
    await w.check("the chosen speech reaches the wing", await wing.until("timer.step==='s1' && timer.status==='running'"))

    await chair.ev("adjustTimer(60000);adjustTimer(60000);adjustTimer(60000);openTimerModal();window.__rings=0;ringBell=function(){__rings++}")
    await chair.wait(SYNCED)
    at = await chair.ev("timer.startedAt")
    await chair.ev(pick % "s4")
    same = "timer.step==='s4' && timer.type==='ffr' && timer.status==='running' && timer.durationMs===210000 && Math.abs(timer.startedAt-$at)<.1"
    await w.check("correcting the speech keeps the clock everywhere", await chair.ev(same.replace("$at", str(at))) and await wing.until(same, at=at), await wing.ev("timer"))
    await chair.ev(pick % "r4")
    await chair.ev("tickTimer()")
    x = await chair.ev("[__rings,document.getElementById('timerNext').textContent.indexOf(SPEAKERS[5].label)!==-1]")
    await w.check("correcting doesn't ring past signals and moves the sequence", x == [0, True], x)

    await chair.ev("startTimer('s4');openTimerModal()")
    shown = "[document.getElementById('timerNext').offsetParent!==null,document.querySelector('#timerModal details').open]"
    x = await chair.ev(shown)
    await w.check("a running speech shows neither the next one nor the correction", x == [False, False], x)
    await chair.ev("pauseTimer()")
    x = await chair.ev(shown)
    await w.check("pausing offers the next speech", x == [True, False], x)
    await chair.ev("resumeTimer()")
    await w.check("resuming hides it again", await chair.ev(shown) == [False, False])
    await chair.ev("pauseTimer();" + click % "timerNext")
    await w.check("the reply follows its free speech", await wing.until("timer.step==='r4' && timerElapsedMs()<30000"))
    await chair.ev("adjustTimer(60000)")
    x = await chair.ev("(function(){var n=timerWidgetParts.next,v=!n.classList.contains('hide');n.click();return [v,timer.step]})()")
    await w.check("the bar offers the next speech once time is up", x == [True, "s5"], x)

    await chair.ev("resetTimer()")
    x = await chair.ev("[timer.status,timer.step]")
    await w.check("a false start stays up after a reset", x == ["idle", "s5"], x)
    await chair.ev("startTimer('s5');adjustTimer(60000);adjustTimer(60000);resetTimer()")
    x = await chair.ev("[timer.status,timer.step,timer.type]")
    await w.check("a held speech makes way for the next after a reset", x == ["idle", "r5", "reply"], x)
    await w.check("the wing is offered the same", await wing.until("upcomingTimerStep()==='r5' && timer.status==='idle'"))
    await chair.ev("timer.step=null;timer.status='running';timer.startedAt=Date.now()/1000;openTimerModal()")
    x = await chair.ev("[document.querySelector('#timerModal select').value,!!document.getElementById('timerNext')]")
    await w.check("an unknown position offers no next speech", x == ["", False], x)

    await chair.ev("startTimer('s0')")
    overlap = (
        "['namen','schnell','blatt','teampoints','notes'].map(function(v){setDashboardView(v);render();"
        "var b=document.querySelector('.bar').getBoundingClientRect(),t=timerWidgetParts.host.getBoundingClientRect();"
        "return Math.round(b.bottom-t.bottom)})"
    )
    x = await chair.ev(overlap)
    await w.check("a running timer joins the view below but stays out of a team band", x == [0, 0, 1, 1, 1], x)

    phone = await w.page(360, 780, True)
    await phone.open("/", LOBBY)
    await phone.ev(OFFLINE_ROOM + "startTimer('s4')")
    x = await phone.ev(
        "(function(){var l=timerWidgetParts.label,r=document.createRange();r.selectNodeContents(l);"
        "return [r.getBoundingClientRect().width,l.getBoundingClientRect().width]})()"
    )
    await w.check("the status text gives way before the speech's name", x[0] > 0 and x[0] - x[1] < 0.01, x)
    await phone.ev("startTimer('s15');for(var i=0;i<7;i++)adjustTimer(60000)")
    x = await phone.ev(
        "(function(){var n=timerWidgetParts.next.getBoundingClientRect(),h=timerWidgetParts.host.getBoundingClientRect();"
        "return [document.documentElement.scrollWidth<=innerWidth,n.width>0&&n.right<=h.right]})()"
    )
    await w.check("the longest next button fits a phone", x == [True, True], x)


@topic
async def deleted_room(w):
    chair, wing, code, _ = await w.chair_and_wing()
    gone = INFO + ".indexOf(i18n('room.goneTitle'))!==-1"
    await chair.ev("write('s0','spr',9)")
    await chair.wait(SYNCED)
    await chair.intercept()
    w.sql("DELETE FROM rooms WHERE code=?", code)
    await chair.ev("write('s0','auf',8);startTimer('s0');toggleSpreadOpen()")
    await w.check("noticed on the next score", await chair.until("ME.gone && " + gone))
    x = await chair.ev(f"[{STATUS}===i18n('status.roomGone'),mine['s0|spr'],mine['s0|auf']]")
    await w.check("status says so, scores are kept", x == [True, 9, 8], x)
    await chair.ev("closeModal('infoModal');__log.length=0;resume();write('s0','urt',7);setDeduction(0,'small');pauseTimer()")
    await asyncio.sleep(5)  # Nothing may happen, so there is nothing to wait for
    x = await chair.ev(f"[__log.length,{INFO},mine['s0|urt']]")
    await w.check("no more requests and no second notice", x == [0, "", 7], x)
    await w.check("an idle wing isn't told by its dead connection", not await wing.ev("!!ME.gone"))
    await wing.ev("ws.close()")
    await w.check("but notices on reconnecting", await wing.until("ME.gone && " + gone, RECONNECT))
    await chair.open("/r/" + code, ROOM)
    x = await chair.until(gone, RECONNECT) and await chair.ev("mine['s0|urt']===7")
    await w.check("a reopened link says so and shows the scores", x)
    await chair.ev("closeModal('infoModal');leaveRoom();createRoom('Chair',document.createElement('button'),function(){});0")
    await chair.wait("ME && online")
    await chair.ev("write('s0','spr',5)")
    await w.check("a new room works afterwards", await chair.until("!ME.gone && " + SYNCED))
    await chair.ev("checkRoomGone({status:401},{})")
    await w.check("a late answer for the old room is ignored", await chair.ev("!ME.gone"))
    await w.stop_server()
    x = await chair.until(f"!online && !ME.gone && {STATUS}===i18n('status.offline')", RECONNECT)
    await w.check("a stopped server is offline, not gone", x)
    await w.start_server()
    await w.check("and reconnects when it is back", await chair.until("online", RECONNECT))


@topic
async def sharing(w):
    chair, wing, _, wing_id = await w.chair_and_wing()
    chair_id = await chair.ev("ME.judge_id")
    held = "Object.keys(remote[$id]||{}).length"
    await chair.ev(
        "CRITERIA.forEach(function(c){write('s0',c.key,11)});addOfflineJudge('Off');setOfflineScore(Object.keys(offlineJudges)[0],'s0',50)"
    )
    await chair.wait(SYNCED)
    await wing.ev("CRITERIA.forEach(function(c){write('s0',c.key,10)})")
    await wing.wait(SYNCED)
    await wing.resync()
    none = held + "===0 && !Object.keys(offlineScores).length"
    own = "Object.keys(remote[ME.judge_id]).length===CRITERIA.length"
    await w.check("locked: the wing holds no foreign scores", await wing.ev(none, id=chair_id))
    await w.check("locked: but keeps its own", await wing.ev(own))
    await w.check("the chair sees the wing live", await chair.until(held + "===CRITERIA.length", id=wing_id))
    await chair.ev("toggleSpreadOpen()")
    x = await wing.until("spreadOpen && " + held + "===CRITERIA.length && Object.keys(offlineScores).length===1", id=chair_id)
    await w.check("shared: earlier scores arrive", x)
    await wing.ev("setDashboardView('dashboard');dashSectionByView.dashboard='ballot';render()")
    text = "document.getElementById('v-dashboard').textContent"
    await w.check("shared: shown in the dashboard", await wing.until(text + ".indexOf('55')!==-1"))
    await chair.ev("CRITERIA.forEach(function(c){write('s0',c.key,13)})")
    await w.check("shared: the dashboard follows by itself", await wing.until(text + ".indexOf('65')!==-1"))
    await chair.ev("toggleSpreadOpen()")
    await w.check("locked again: foreign scores are discarded", await wing.until("!spreadOpen && " + none, id=chair_id))
    await w.check("locked again: own scores stay", await wing.ev(own))
    x = await chair.ev(held + "===CRITERIA.length && Object.keys(offlineScores).length===1", id=wing_id)
    await w.check("the chair keeps everything", x)

    await chair.ev("setDashboardView('schnell');render();toggleRoomPanel();window.__table=document.querySelector('#v-schnell table')")
    await wing.ev("CRITERIA.forEach(function(c){write('s1',c.key,10)})")
    panel = "document.querySelector('#roomPanel table').textContent"
    await w.check("open room panel shows live progress", await chair.until(panel + ".indexOf('10/')!==-1"), await chair.ev(panel))
    await w.check("while the view behind it isn't rebuilt", await chair.ev("document.contains(__table)"))
    await chair.ev("closeRoomPanel()")
    await chair.size(400, 800, True)
    await chair.ev("showView('chair');dashSectionByView.chairm='jury';render()")
    await wing.ev("write('s3','spr',9)")
    await w.check("the phone's jury tab is live too", await chair.until("document.getElementById('v-chair').textContent.indexOf('11/')!==-1"))


@topic
async def names(w):
    chair, wing, _, wing_id = await w.chair_and_wing()
    await chair.ev("setDashboardView('namen');render()")
    root = "document.querySelector('#v-namenroom')"
    drawn = "[].map.call(" + root + ".querySelectorAll('.seatdot .tabicon'),function(i){return i.firstElementChild.getAttribute('d')})"
    x = await chair.ev("(function(d){return [d.length,d.filter(function(p,i){return p&&d.indexOf(p)===i}).length]})(" + drawn + ")")
    await w.check("every seat of a small room has its own drawn circle", x[0] == x[1] > 6, x)
    await w.check("the bench buttons show drawn signs", await chair.ev(root + ".querySelectorAll('.benchbtn .tabicon path').length===3 && !" + root + ".querySelector('.tabiconph')"))
    await chair.ev("focusNameField(0)")
    for name in ("Ann", "Ben"):
        await chair.type(name)
        await chair.press("Enter")
    x = await chair.ev("[getName(0),getName(1),document.activeElement.closest('.namecard').getAttribute('data-s')," + root + ".querySelectorAll('button.seatdot.filled:not(.jury)').length]")
    await w.check("Enter follows the speaking order and named seats fill", x == ["Ann", "Ben", "2", 2], x)
    gaze = "(function(){function look(s){var d=" + root + ".querySelector('.seatdot[data-s=\"'+s+'\"]'),e=d.querySelector('.eyes'),r=e.getBoundingClientRect(),c=d.getBoundingClientRect();return r.width?Math.sign(r.left+r.width/2-c.left-c.width/2):0}return [look(0),look(1),look(2)]})()"
    x = await chair.ev(gaze)
    await w.check("the teams look at each other, empty seats have no eyes", x == [1, -1, 0], x)
    x = await chair.ev("[0,2].map(function(s){return " + root + ".querySelector('.seatdot[data-s=\"'+s+'\"] .seatmark').offsetWidth>0})")
    await w.check("only empty seats show their number", x == [False, True], x)
    more = root + ".querySelectorAll('.benchhead.team-free .benchbtn')"
    await chair.ev(more + "[1].click()")
    await w.check("one more free speech reaches the wing", await wing.until("freeSpeakerCount===4") and await chair.ev(root + ".querySelectorAll('.seatdot.team-free').length===4"))
    long = "activeSpeakerIndices().forEach(function(s){setName(s,'Maximiliane Hohenstein-Wiedenbrück')});"
    await chair.ev("setFreeSpeakerCount(10);" + long + "for(var i=0;i<3;i++)addOfflineJudge('Judge '+i);render()")
    apart = """(function(root){var r=[].map.call(root.querySelectorAll('.seatlabel .wrapfield, .seatlabel .seatname'),function(e){return e.getBoundingClientRect()}),box=root.querySelector('.namenstage').getBoundingClientRect();
      return r.every(function(a,i){return a.left>=box.left-1&&a.right<=box.right+1&&r.every(function(b,j){return i===j||a.right<=b.left+1||b.right<=a.left+1||a.bottom<=b.top+1||b.bottom<=a.top+1})})})(%s)"""
    await w.check("a full room fits without overlapping names", await chair.ev(apart % root))
    whole = """[].every.call(%s.querySelectorAll('.seatname, .seatwide .wrapfield textarea, .wraptext'),function(e){return e.scrollHeight-e.clientHeight<(e.tagName==='TEXTAREA'?1:6)&&e.scrollWidth<=e.clientWidth+1})"""
    await w.check("long names wrap instead of being cut off", await chair.ev(whole % root))
    await chair.size(1024, 800)
    await w.check("also on the narrowest desktop", await chair.ev("render()," + apart % root))
    await chair.size(1400, 900)
    dot = root + ".querySelector('button.seatdot[data-s=\"'+$id+'\"]')"
    await chair.ev(dot + ".click()", id=wing_id)
    await w.check("a judge's seat opens a menu", await chair.ev("!!document.querySelector('.namenmenu')"))
    await chair.ev("focusNameField(2)")
    await w.check("which closes once a name is edited", await chair.ev("!document.querySelector('.namenmenu')"))
    await chair.ev("document.activeElement.blur();" + dot + ".click();document.querySelector('.namenmenu button').click();" + CONFIRM, id=wing_id)
    await w.check("and makes a wing a trainee", await chair.ev("isTraineeId($id) && " + root + ".querySelector('.seatlabel[data-s=\"'+$id+'\"]').textContent.indexOf(i18n('role.trainee'))!==-1", id=wing_id))
    await w.check("whose face is drawn fainter", await chair.ev(dot + ".classList.contains('trainee')", id=wing_id))
    count = await chair.ev("Object.keys(offlineJudges).length")
    await chair.ev(root + ".querySelector('.benchhead.jury .benchbtn').click()")
    await chair.type("Off")
    x = await chair.ev("document.activeElement.blur(),[Object.keys(offlineJudges).length,Object.keys(offlineJudges).filter(function(id){return offlineJudges[id].name==='Off'}).length,effectiveDashboardView()]")
    await w.check("a new offline judge is named at the table", x == [count + 1, 1, "namen"], x)

    plan = "document.querySelector('#namenList')"
    for width in (390, 360, 320):
        await chair.size(width, 760, True)
        await chair.ev("showView('namen');render()")
        # 320px phones may still shorten the longest names in a full room
        if width >= 360:
            await w.check(f"with long names in full at {width}px", await chair.ev(whole % plan))
        x = await chair.ev("[" + apart % plan + ",document.documentElement.scrollWidth]")
        await w.check(f"the plan fits a {width}px phone", x == [True, width], x)
    await chair.ev("setName(3,'');render()")
    await chair.ev(plan + ".querySelector('.seatdot[data-s=\"3\"]').click()")
    await chair.type("Cem")
    x = await chair.ev("[getName(3)," + plan + ".querySelector('.seatlabel[data-s=\"3\"] .wraptext').textContent]")
    await w.check("a tapped seat takes the name right away", x == ["Cem", "Cem"], x)
    await chair.press("Enter")
    x = await chair.ev("document.activeElement.closest('.namecard').getAttribute('data-s')")
    await w.check("Enter goes on to the next seat", x == "4", x)
    x = await chair.ev("getComputedStyle(document.activeElement).fontSize")
    await w.check("a field is large enough that phones don't zoom in", x == "16px", x)
    await chair.ev(plan + ".querySelector('.seatlabel[data-s=\"'+$id+'\"]').click()", id=wing_id)
    x = await chair.ev("(function(){var m=document.querySelector('#namenList .namenmenu').getBoundingClientRect();return [m.left>=0,m.right<=innerWidth,m.top>=0]})()")
    await w.check("a judge's name opens the menu on the phone too", x == [True] * 3, x)
    await chair.ev("document.querySelector('#namenTitle').click()")
    await w.check("a tap elsewhere closes it", await chair.ev("!document.querySelector('.namenmenu')"))
    size = "document.querySelector('#namenList .seattable.team-free').offsetWidth"
    x = [await chair.ev("setFreeSpeakerCount(%d)," % n + size) for n in (0, 1, 3, 4)]
    await w.check("a bench is never shorter than for three", x[0] == x[1] == x[2] < x[3], x)
    off = """(function(){function mid(e){var r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]}
      var t=mid(document.querySelector('#namenList .seattable.team-free')),d=[].map.call(document.querySelectorAll('#namenList .seatdot.team-free'),mid);
      return [0,1].map(function(k){return Math.abs(d.reduce(function(a,m){return a+m[k]},0)/d.length-t[k])<1})})()"""
    x = [await chair.ev("setFreeSpeakerCount(%d)," % n + off) for n in (1, 2, 3)]
    await w.check("one or two seats are centred on it", x == [[True, True]] * 3, x)
    await w.check("no team names without OpenTab", await chair.ev("!document.querySelector('.teamname')"))


@topic
async def handover(w):
    chair, wing, code, wing_id = await w.chair_and_wing()
    chair_id = await chair.ev("ME.judge_id")
    held = "Object.keys(remote[$id]||{}).length"
    await chair.ev("write('s0','spr',9)")
    await wing.ev("write('s0','spr',8)")
    await chair.wait(SYNCED + " && " + held + "===1", id=wing_id)
    await chair.ev("setDashboardView('namen');render()")
    seat = "document.querySelector('#v-namenroom button.seatdot[data-s=\"'+$id+'\"]')"
    await w.check("only the chair can pick a judge's seat", await chair.ev("!!" + seat, id=wing_id) and await wing.ev("!" + seat, id=chair_id))
    names = "[].map.call(document.querySelectorAll('#v-namenroom .juryname'),function(e){return e.textContent})"
    x = await chair.ev(names)
    await w.check("the jury card marks the chair with ©", x == ["Chair ©", "Wing"], x)
    x = await chair.ev("[nameWithStatus('A',['Offline','Trainee']),nameWithStatus('A',['',false])]")
    await w.check("several statuses share the parentheses", x == ["A (Offline, Trainee)", "A"], x)
    pick = seat + ".click();[].filter.call(document.querySelectorAll('.namenmenu button'),function(b){return b.textContent===i18n('jury.handOver')})[0].click();"
    await chair.ev(pick.replace("$id", "ME.judge_id"))
    await w.check("the chair's own seat offers the wings to choose from", await chair.ev("document.querySelectorAll('#handOverModal .handoverpick').length===1"))
    await chair.ev("closeModal('handOverModal')")
    hand_over = pick + CONFIRM

    await chair.intercept()
    await chair.fail("/free_speakers")
    await chair.ev(FREE_SPEAKERS, n="5")
    await chair.ev(hand_over, id=wing_id)
    await w.check("refused while changes are unsent", await chair.ev(INFO + ".indexOf(i18n('jury.handOverFailed'))!==-1 && ME.is_chair"))
    await chair.ev("closeModal('infoModal')")
    await chair.heal()
    await chair.wait(SYNCED)

    await chair.ev(hand_over, id=wing_id)
    await w.check("the wing becomes chair and is told", await wing.until("ME.is_chair && " + INFO + ".indexOf(i18n('jury.nowChairNotice'))!==-1"))
    await w.check("the new chair gets all scores", await wing.until(held + "===1", id=chair_id))
    await w.check("and can pick the old one", await wing.until("!!" + seat, id=chair_id))
    await w.check("the old chair is a wing without foreign scores", await chair.until("!ME.is_chair && " + held + "===0", id=wing_id))
    await w.check("but keeps their own", await chair.ev("remote[ME.judge_id]['s0|spr']===9"))
    await w.check("and can't pick judges any more", await chair.until("!" + seat, id=wing_id))
    stored = "LS.get('opd.session.'+ME.code).is_chair"
    await w.check("both roles are stored for a reload", [await chair.ev(stored), await wing.ev(stored)] == [False, True])
    await wing.ev("closeModal('infoModal')")
    await wing.ev(FREE_SPEAKERS, n="6")
    await w.check("the new chair's changes are accepted", await chair.until("freeSpeakerCount===6"))
    await wing.size(400, 800, True)
    await wing.ev("showView('chair');dashSectionByView.chairm='jury';render()")
    await w.check("the phone's jury tab has it too", await wing.ev("document.getElementById('v-chair').textContent.indexOf(i18n('jury.handOver'))!==-1"))


# A ballot as OpenTab sends it, with both room judges mapped
BALLOT = """otState.debateId='d';otState.tournamentId='t';otSaveToken('t','x');otState.ballot={uuid:'b',
  speeches:[{role:'government',position:0,speaker:null},{role:'opposition',position:0,speaker:null}],
  government:{uuid:'g',name:'G',members:[{uuid:'m',name:'M'}]},opposition:{uuid:'o',name:'O',members:[]},
  adjudicators:[{uuid:'a',name:'A'},{uuid:'w',name:'W'}],president:null};otState.judgeMap={a:ME.judge_id,w:$wing};0"""
PAYLOAD = """(function(){var slots=otBuildSlotMap(otState.ballot),p=otBuildSubmission(otState.ballot,slots);
  return {speeches:p.speeches.map(function(s){return s.scores}),opp:p.opposition.scores,missing:otMissingScores(p,otState.ballot,slots)}})()"""
DASHBOARD_TABS = "setDashboardView('dashboard');['einzel','wertung','ballot'].map(function(t){dashSectionByView.dashboard=t;render();return %s})"


@topic
async def results(w):
    chair, wing, _, wing_id = await w.chair_and_wing()
    await chair.ev(
        "TEAMCATS.forEach(function(c){write('t0',c.key,Math.floor(c.max/2))});[0,2,15].forEach(function(s){CRITERIA.forEach(function(c){write('s'+s,c.key,10)})})"
    )
    await wing.ev("write('t0','eroef',10)")
    await chair.wait("(remote[$id]||{})['t0|eroef']===10", id=wing_id)
    x = await chair.ev("computeChairSummary().teamRows[0]")
    await w.check("unfinished team points are left out and marked", x["teamAvg"] == 98 and x["partial"], x)
    x = await chair.ev("[].map.call(fullBallotTable(computeChairSummary()).rows,function(r){return r.textContent}).slice(-5).join(' | ')")
    await w.check("the ballot marks them too", "10 *" in x and "248 *" in x, x)
    x = await chair.ev(DASHBOARD_TABS % "document.getElementById('v-dashboard').textContent.indexOf('NaN')")
    await w.check("no dashboard tab shows NaN", x == [-1] * 3, x)
    await wing.ev("TEAMCATS.forEach(function(c){write('t0',c.key,10)})")
    await chair.wait("Object.keys(remote[$id]).length===7", id=wing_id)
    x = await chair.ev("computeChairSummary().teamRows[0]")
    await w.check("finished team points count", x["teamAvg"] == 84 and not x["partial"], x)

    # 5 points less a 15 point deduction: a total never goes below 0
    await chair.ev("CRITERIA.forEach(function(c){write('s1',c.key,1)});setDeduction(1,'big')")
    await wing.ev("CRITERIA.forEach(function(c){write('s1',c.key,5)})")
    await chair.wait("Object.keys(remote[$id]).length===12 && " + SYNCED, id=wing_id)
    x = await chair.ev("[personPunkte(1),personPunkteFor(ME.judge_id,1),computeChairSummary().speakerRows[1].avg]")
    await w.check("a total stops at 0 after deductions, also in the average", x == [0, 0, 5], x)
    x = await chair.ev("[].map.call(fullBallotTable(computeChairSummary()).rows[2].cells,function(c){return c.textContent}).slice(1)")
    await w.check("also in the ballot", x == ["0", "10", "5"], x)
    x = await chair.ev(DASHBOARD_TABS % "[].some.call(document.querySelectorAll('#v-dashboard td'),function(c){return c.textContent==='-10'})")
    await w.check("also in the dashboard", x == [False] * 3, x)
    x = await chair.ev(
        "buildPrintSheet(true,true);[].map.call(document.querySelectorAll('#printSheet .printspeaker')[1].querySelectorAll('.tot'),function(r){return r.cells[1].textContent})"
    )
    await w.check("also in the printout", x == ["0", "5"], x)
    await chair.ev(BALLOT, wing=wing_id)
    x = (await chair.ev(PAYLOAD))["speeches"][1]
    await w.check("also in what OpenTab gets", [x["a"]["total"], x["w"]["total"]] == [0, 10], x)


@topic
async def mobile_spreads(w):
    chair, wing, code, _ = await w.chair_and_wing()
    trainee = await w.page()
    trainee_id = await trainee.join_room(code, "Wing")  # Same name as the wing: columns must stay apart
    for page, value in (chair, 8), (wing, 10), (trainee, 2):
        await page.ev("CRITERIA.forEach(function(c){write('s0',c.key,$v)})", v=value)
        await page.wait(SYNCED)
    await chair.wait("Object.keys(remote).filter(function(i){return Object.keys(remote[i]).length===CRITERIA.length}).length===3")
    desktop = "[document.querySelectorAll('.dashwtabs button').length,document.querySelectorAll('.dashwtoggles input').length]"
    mobile = "document.querySelectorAll('.chairtoggles .choicetoggle').length"
    await chair.ev("setDashboardView('dashboard');dashSectionByView.dashboard='wertung';render()")
    x = [await chair.ev(desktop)]
    await chair.ev("confirmHiddenToggle($id,'Wing',true);" + CONFIRM, id=trainee_id)
    x.append(await chair.ev(desktop))
    await chair.wait(SYNCED)
    await w.check("desktop offers the trainee toggles once there is a trainee", x == [[3, 0], [3, 2]], x)
    await chair.size(360, 800, True)
    await chair.ev("showView('chair');dashSectionByView.chairm='spreads';openSpread={s0:true};render()")
    rows = """(function(){function t(r){return [].map.call(r.cells,function(c){return c.textContent})}
      var d=document.querySelector('#v-chair .dtbl');
      return [t(document.querySelector('.chairspreadrow')).slice(1),t(d.rows[d.rows.length-1]).slice(1),d.querySelectorAll('th.trainee').length,d.rows[1].querySelectorAll('.hi,.lo').length]})()"""
    pick = "document.querySelectorAll('.chairtoggles .choicetoggle')[$row].querySelectorAll('button')[$option].click()"
    x = await chair.ev(rows)
    await w.check("trainees are shown but not counted", x == [["45,0", "2", "10"], ["40", "50", "10", "10"], 1, 2], x)
    await chair.ev(pick, row=2, option=0)
    x = await chair.ev(rows)
    await w.check("the spread can count them, the average doesn't", x == [["45,0", "2", "40"], ["40", "50", "10", "40"], 1, 2], x)
    await chair.ev(pick, row=2, option=1)
    await chair.ev(pick, row=1, option=1)
    x = await chair.ev(rows)
    await w.check("trainees can be hidden", x == [["45,0", "2", "10"], ["40", "50", "10"], 0, 2], x)
    x = await chair.ev("[].every.call(document.querySelectorAll('.chairtoggles button'),function(b){return b.scrollWidth<=b.clientWidth}) && document.documentElement.scrollWidth<=360")
    await w.check("the switches fit a narrow phone", x)
    x = [await chair.ev(mobile)]
    await chair.ev("confirmHiddenToggle($id,'Wing',false);" + CONFIRM, id=trainee_id)
    x.append(await chair.ev(mobile))
    await chair.ev("addOfflineJudge('Off');offlineJudges[Object.keys(offlineJudges)[0]].hidden=true;render()")
    x.append(await chair.ev(mobile))
    await w.check("so does mobile, also for an offline trainee", x == [3, 1, 3], x)


@topic
async def opentab(w):
    chair, wing, _, wing_id = await w.chair_and_wing()
    score = (
        "['s0','s1'].forEach(function(s){CRITERIA.forEach(function(c){write(s,c.key,$s)})});"
        "['t0','t1'].forEach(function(t){TEAMCATS.forEach(function(c){write(t,c.key,$t)})})"
    )
    await chair.ev(score, s=10, t=6)
    await wing.ev(score, s=11, t=5)
    await chair.wait("Object.keys(remote[$id]||{}).length===24 && " + SYNCED, id=wing_id)
    await chair.ev(BALLOT, wing=wing_id)
    x = await chair.ev(PAYLOAD)
    speech = {"a": {"type": "Aggregate", "total": 50}, "w": {"type": "Aggregate", "total": 55}}
    good = x["speeches"] == [speech, speech] and len(x["opp"]) == 2 and x["missing"] == ""
    await w.check("complete ballot: every score, no warning", good, x)
    await chair.ev("otState.teamSpeakerUuid={0:'m'};window.__sent=0;otSubmit=function(){__sent++;return Promise.resolve({submission_id:1})};0")
    submit = "otDoSubmit(document.getElementById('v-opentab'));0"
    cells = "[].map.call(document.querySelectorAll('#confirmModal tr'),function(r){return [].map.call(r.cells,function(c){return (c.querySelector('.matrixname')||c).textContent})})"
    await chair.ev(submit)
    x = await chair.ev(cells)
    good = x[0][1:3] == ["A", "W"] and x[1:] == [
        ["M", "50", "55", "52.50"],
        [await chair.ev("i18n('opentab.noSpeaker')"), "50", "55", "52.50"],
        ["G", "42", "35", "38.50"],
        ["O", "42", "35", "38.50"],
    ]
    await w.check("a complete ballot is previewed under OpenTab's names", good, x)
    await chair.ev("document.querySelector('#confirmModal .btn.ghost').click()")
    await w.check("cancelling the preview sends nothing", await chair.ev("__sent===0 && !document.getElementById('confirmModal')"))
    await wing.ev("setExclusion('s0',true)")
    await chair.wait("(remoteExclusions[$id]||{}).s0", id=wing_id)
    await chair.ev("write('t1','zrufe',null)")
    x = await chair.ev(PAYLOAD)
    good = list(x["speeches"][0]) == ["a"] and list(x["opp"]) == ["w"] and "Wing (" in x["missing"] and "Chair (" in x["missing"]
    await w.check("excluded and unfinished scores are left out and named", good, x)

    await chair.ev(
        "dashSectionByView.opentab='redner';setDashboardView('opentab');render();window.__select=document.querySelector('#v-opentab select');__select.focus()"
    )
    await wing.ev("write('s1','spr',9);setExclusion('s1',true)")
    await chair.wait("remote[$id]['s1|spr']===9 && remoteExclusions[$id].s1", id=wing_id)
    x = await chair.ev("document.contains(__select) && document.activeElement===__select")
    await w.check("an open dropdown survives incoming changes", x)
    tab = "[].filter.call(document.querySelectorAll('#v-opentab .dashtabs > button'),function(b){return b.textContent===i18n($key)})"
    await chair.ev(tab + "[0].click()", key="opentab.submit")
    await w.check("tabs still switch", await chair.ev("!!document.querySelector('#v-opentab .otjudgetable')"))
    await chair.ev(
        submit
    )
    await w.check("asks before sending an incomplete ballot", await chair.ev("__sent===0 && !!document.getElementById('confirmModal')"))
    x = await chair.ev(cells)
    await w.check("left out scores show as - and don't count", x[1] == ["M", "50", "-", "50.00"], x)
    await chair.ev(CONFIRM)
    await w.check("sends it once confirmed", await chair.until("__sent===1 && " + INFO))

    # The rules of OpenTab's own form: one speech per member
    await chair.ev(
        "closeModal('infoModal');otState.teamSpeakerUuid={};otState.ballot.government.members=['m','n','p'].map(function(u){return {uuid:u,name:u.toUpperCase()}});"
        "dashSectionByView.opentab='redner';document.activeElement.blur();render();"
        "window.__pick=function(i,v){var s=document.querySelectorAll('#v-opentab select')[i];s.focus();s.value=v;s.dispatchEvent(new Event('change'))};0"
    )
    gov = "[[0,2,15].map(function(s){return otState.teamSpeakerUuid[s]||''}),[0,2,5].map(function(i){return document.querySelectorAll('#v-opentab select')[i].value}),[0,2,15].map(getName)]"
    await chair.ev("otState.ballot.speeches[0].speaker={uuid:'n',name:'N'};render();" + submit)
    x = await chair.ev("[document.querySelector('#v-opentab select').value,otBuildSubmission(otState.ballot,otBuildSlotMap(otState.ballot)).speeches[0].speaker,document.getElementById('confirmModal').textContent.indexOf(i18n('opentab.openSpeakers',{speeches:[0,1].map(function(s){return shortLabel(SPEAKERS[s].label)}).join(', ')}))!==-1]")
    await w.check("team speeches start open whatever the ballot says, and are named before sending", x == ["", None, True], x)
    await chair.ev("closeModal('confirmModal');__pick(0,'m');__pick(2,'n')")
    x = await chair.ev(gov)
    await w.check("the last open speech is filled in", x == [["m", "n", "p"], ["m", "n", "p"], ["M", "N", "P"]], x)
    await chair.ev("__pick(0,'p')")
    x = await chair.ev(gov)
    await w.check("picking a member again swaps the speeches", x == [["p", "n", "m"], ["p", "n", "m"], ["P", "N", "M"]], x)
    await chair.ev("otState.teamSpeakerUuid={0:'m',2:'m'};" + submit)
    x = await chair.ev("[!!document.getElementById('confirmModal'),document.querySelector('#v-opentab .otstatus').textContent===i18n('opentab.errSpeakerTwice',{name:'M'})]")
    await w.check("a member with two speeches isn't sent", x == [False, True], x)
    await chair.ev("otState.teamSpeakerUuid={0:'m',2:'gone'};otState.judgeMap.gone=ME.judge_id;" + submit)
    x = await chair.ev("[otState.judgeMap.gone===undefined,otState.teamSpeakerUuid,!!document.getElementById('confirmModal')]")
    await w.check("judges and speakers no longer on the ballot are dropped", x == [True, {"0": "m"}, True], x)

    # Free speakers' names follow the ballot
    free = "otState.ballot.speeches.filter(function(s){return s.role!=='non_aligned'}).concat([[1,$b],[0,$a]].map(function(x){return {role:'non_aligned',position:x[0],speaker:x[1]&&{uuid:x[1],name:x[1]}}}))"
    load = "window.otGetDebate=function(){return Promise.resolve(Object.assign({},otState.ballot,{speeches:" + free + "}))};"
    refresh = "closeModal('confirmModal');setName(5,'typed');otDoRefresh(document.getElementById('v-opentab'));0"
    await chair.ev(load + refresh, a="Ada", b=None)
    x = await chair.until("getName(4)==='Ada'") and await chair.ev("getName(5)")
    await w.check("free speakers' names carry over, one without a speaker keeps its name", x == "typed", x)
    await chair.ev(load + refresh, a="Ada", b="Bo")
    await w.check("a reload brings changed ones", await chair.until("getName(5)==='Bo'"))
    await chair.ev("setDashboardView('namen');render()")
    x = await chair.ev("[4,5].map(function(s){return document.querySelector('#v-namenroom .namecard[data-s=\"'+s+'\"] textarea').value})")
    await w.check("the Namen tab shows them", x == ["Ada", "Bo"], x)
    x = await chair.ev("[].map.call(document.querySelectorAll('#v-namenroom .teamname'),function(e){return e.textContent})")
    await w.check("with the team names", x == ["G", "O"], x)
    x = await chair.ev("(function(){var g=otState.ballot.government,old=g.name,q=function(c){return document.querySelector('#v-namenroom '+c).getBoundingClientRect()};g.name='Ein sehr langer Teamname '.repeat(4);render();var r=[q('.teamname').height>60,q('.seattable').top-q('.teamname').bottom>=10];g.name=old;render();return r})()")
    await w.check("a long one pushes the tables down", x == [True, True], x)
    boxes = "[0,2,15,1].map(function(s){var e=document.querySelector($root+' .namecard[data-s=\"'+s+'\"]').querySelector('textarea,select');return [e.tagName,e.value]})"
    await chair.ev("otState.teamSpeakerUuid={};render();window.__name=function(root,s,v){var e=document.querySelector(root+' .namecard[data-s=\"'+s+'\"] select');e.focus();e.value=v;e.dispatchEvent(new Event('change'))};0")
    x = await chair.ev(boxes, root="#v-namenroom")
    await w.check("it has dropdowns for team speeches, unless the ballot has no members", [b[0] for b in x] == ["SELECT"] * 3 + ["TEXTAREA"] and x[0][1] == "", x)
    await chair.ev("__name('#v-namenroom',0,'m');__name('#v-namenroom',2,'n')")
    x = [await chair.ev(boxes, root="#v-namenroom"), await chair.ev("[otState.teamSpeakerUuid[15],getName(15)]")]
    await w.check("they follow the same rules", [b[1] for b in x[0][:3]] == ["m", "n", "p"] and x[1] == ["p", "P"], x)
    await chair.press("Enter")
    x = await chair.ev("document.activeElement.closest('.namecard').getAttribute('data-s')")
    await w.check("Enter goes on to the next speech", x == "3", x)
    await chair.ev("document.activeElement.blur()")
    await chair.size(400, 800, True)
    await chair.ev("showView('namen');render();__name('#namenList',0,'p')")
    seats = "[0,2,15].map(function(s){return document.querySelector('#namenList .seatlabel[data-s=\"'+s+'\"] .wraptext').textContent})"
    x = [await chair.ev(seats), await chair.ev("document.documentElement.scrollWidth")]
    await w.check("the phone has them too", x[0] == ["P", "N", "M"] and x[1] <= 400, x)
    await chair.ev("document.activeElement.blur()")
    await chair.size(1400, 900)
    await wing.ev("otState.ballot=$ballot;setDashboardView('namen');render()", ballot=await chair.ev("otState.ballot"))
    await w.check("a wing keeps typing names", await wing.ev("!document.querySelector('#v-namenroom select')"))
    solo = await w.page()
    await solo.open("/", LOBBY)
    await solo.ev("createRoom('Solo',document.getElementById('btnCreate'),function(){},{debateId:'d',tournamentId:'t',ballot:$ballot});0", ballot=await chair.ev("otState.ballot"))
    await solo.wait("ME && online")
    x = await solo.ev("[getName(4),getName(5),!!otState.ballot]")
    await w.check("a room created for a ballot starts with them", x == ["Ada", "Bo", True], x)
    await chair.ev("dashSectionByView.opentab='redner';setDashboardView('opentab');render();document.querySelector('#v-opentab select').focus();otDoDisconnect(document.getElementById('v-opentab'));0")
    x = await chair.ev("!otState.ballot && !document.querySelector('#v-opentab select') && " + tab + ".length===1", key="opentab.tabConnect")
    await w.check("disconnecting redraws the view", x)


@topic
async def score_entry(w):
    p = await w.page()
    await p.create_room()
    show = "cs=0;setDashboardView($v);render()"
    for view, field in (("schnell", "#v-schnell input.schnellinput"), ("blatt", "#blatt-val-0-0")):
        await p.ev("write('s0','spr',12);" + show, v=view)
        await p.wait(SYNCED)
        x = await p.ev(
            "(function(){var i=document.querySelector($f),was=i.value;i.value='';i.dispatchEvent(new Event('change'));return [was,i.value,sget(0,0)]})()",
            f=field,
        )
        await w.check(f"{view}: emptying a field clears the score", x == ["12", "", None], x)
        await p.wait(SYNCED)
        x = await p.ev(SNAPSHOT + ".then(function(s){return s.scores.length})")
        await w.check(f"{view}: also on the server", x == 0, x)
    x = await p.ev("(function(){var before=seq;document.querySelector('#v-blatt .blattinput').dispatchEvent(new Event('change'));return seq-before})()")
    await w.check("leaving an empty field writes nothing", x == 0, x)

    # What is typed, shown afterwards and stored; a criterion gets at most 20 points, the first team category 25
    fields = {
        "schnell": ("#v-schnell input.schnellinput", "sget(0,0)"),
        "blatt": ("#blatt-val-0-0", "sget(0,0)"),
        "teampoints": ("#teampoints-val-t0-c0", "tget(0,0)"),
    }
    for mode, view, typed, shown, stored in (
        ("", "schnell", "1x7", "17", 17),
        ("", "schnell", "25", "20", 20),
        ("", "blatt", "8", "8", 8),
        ("", "blatt", "99", "20", 20),
        ("", "teampoints", "99", "25", 25),
        ("numbers", "schnell", "2+", "2+", 12),
        ("numbers", "blatt", "x3-9", "3-", 7),
        ("numbers", "blatt", "++", "3-", 7),
        ("letters", "schnell", "a", "A", 14),
        ("letters", "blatt", "b-", "B-", 10),
        ("letters", "teampoints", "c", "C", None),
    ):
        field, get = fields[view]
        await p.ev(
            "setGradeInputMode('speaker',$m);setGradeInputMode('team',$m);" + show + ";document.querySelector($f).focus()", m=mode, v=view, f=field
        )
        await p.type(typed)
        await p.press("Enter")
        x = await p.ev(
            f"(function(){{var i=document.querySelector($f),a=document.activeElement;return [i.value,{get},a!==i && a.classList.contains('schnellinput')]}})()",
            f=field,
        )
        good = x[0] == shown and (x[1] == stored if stored is not None else 0 < x[1] < 25) and x[2]
        await w.check(f"{view}, {mode or 'points'}: typing {typed} and Enter gives {shown} and moves on", good, x)
    # Komplette Wertung moves on by itself; fields 0 to 44 are the speeches, then 7 per team
    cells = "[].slice.call(document.querySelectorAll('#v-schnell input.schnellinput'))"
    at = cells + ".indexOf(document.activeElement)"
    for mode, start, typed, moved, stored in (
        ("", 0, "17", 1, "17"),
        ("", 0, "3", 1, "3"),
        ("", 0, "2", 0, "2"),
        ("", 44, "15", 45, "15"),
        ("", 45, "25", 46, "25"),
        ("", 51, "6", 52, "6"),
        ("", 58, "50", -1, "50"),
        ("numbers", 0, "2+", 1, "2+"),
        ("numbers", 0, "2", 0, "2"),
        ("numbers", 0, "++", 0, "++"),
        ("letters", 0, "b-", 1, "B-"),
    ):
        await p.ev(
            "document.activeElement.blur();setGradeInputMode('speaker',$m);setGradeInputMode('team',$m);setDashboardView('schnell');render();" + cells + "[$i].focus()",
            m=mode, i=start,
        )
        await p.type(typed)
        x = [await p.ev(at), await p.ev(cells + "[$i].value", i=start)]
        await w.check(f"schnell, {mode or 'points'}: typing {typed} in field {start} leads to {moved}", x == [moved, stored], x)
    await p.ev("document.activeElement.blur();setGradeInputMode('speaker','');setGradeInputMode('team','');render()")
    x = await p.ev("[tget(1,6)," + cells + ".length]")
    await w.check("the last field is stored without leaving it", x == [50, 59], x)
    arrow = cells + "[$i].focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:$k,bubbles:true}));"
    x = [await p.ev(arrow + at, i=i, k=k) for i, k in ((0, "ArrowDown"), (5, "ArrowUp"), (0, "ArrowRight"), (1, "ArrowLeft"), (45, "ArrowDown"), (0, "ArrowUp"))]
    await w.check("arrow keys move within a table", x == [5, 0, 1, 0, 52, 0], x)
    await p.ev("document.activeElement.blur()")

    await p.ev("setGradeInputMode('speaker','');setGradeInputMode('team','');write('s0','spr',19);write('t0','eroef',1);" + show, v="blatt")
    x = await p.ev(
        "(function(){var b=document.getElementById('blatt-plus-0-0');b.click();return [sget(0,0),b.disabled,document.getElementById('blatt-val-0-0').value,document.getElementById('blattTot').textContent===String(personPunkte(0))]})()"
    )
    await w.check("+1 stops at the maximum", x == [20, True, "20", True], x)
    x = await p.ev(
        "setDashboardView('teampoints');render();(function(){var b=document.getElementById('teampoints-minus-t0-c0');b.click();return [tget(0,0),b.disabled]})()"
    )
    await w.check("-1 stops at 0", x == [0, True], x)
    await p.ev("addOfflineJudge('Off');setDashboardView('offline');render()")
    x = await p.ev(
        "[].map.call(document.querySelectorAll('#v-offline input.schnellinput'),function(i){i.value='999';i.dispatchEvent(new Event('change'));return i.value})"
    )
    await w.check("offline judges' sums stop at 100 per speech and 200 per team", x == ["100"] * 9 + ["200"] * 2, x)


@topic
async def mobile_notes(w):
    p = await w.page(390, 844, mobile=True)
    await p.create_room()
    await p.ev("showView('sheet');render()")
    tab = "document.querySelectorAll('#dockSheet .padtabs > button')[$i].click();"
    row = "document.querySelectorAll('#crits .crit')[$i].click();"
    shown = "[document.getElementById('padHost').offsetHeight>0,document.getElementById('padHost-note').offsetHeight>0]"
    focused = "document.activeElement.id==='padHost-note'"
    text = "document.getElementById('padHost-note').value"
    marks = "[].map.call(document.querySelectorAll('#crits .notemark'),function(m){return m.offsetWidth>0})"

    x = await p.ev(shown)
    await w.check("the keypad shows first", x == [True, False], x)
    x = await p.ev(row + "[" + focused + "].concat(" + shown + ")", i=1)
    await w.check("selecting a criterion there opens no keyboard", x == [False, True, False], x)
    x = await p.ev(tab + "[" + focused + "].concat(" + shown + ")", i=1)
    await w.check("the Notiz tab swaps the keypad for the focused note", x == [True, False, True], x)

    await p.type("a-->b")
    await p.ev("window.__ta=document.activeElement;render()")
    await p.type("c")
    x = await p.ev("[window.__ta===document.activeElement," + text + ",getNote(0,'auf')]")
    await w.check("a render while typing keeps field and text", x == [True, "a→bc", "a→bc"], x)

    x = await p.ev(row + "[" + focused + "," + text + "]", i=3)
    await w.check("another criterion opens its own note", x == [True, ""], x)
    await p.type("x")
    x = await p.ev(marks)
    await w.check("a pen marks criteria with a note, Sachverstand and Urteilskraft together", x == [False, True, False, True, True], x)
    x = await p.ev("document.getElementById('next').click();[" + text + "," + marks + ".indexOf(true),getNote(0,'sacurt')]")
    await w.check("the next speech has its own notes", x == ["", -1, "x"], x)
    x = await p.ev("document.querySelector('#dockSheet .padnotefoot .btn').click();" + shown)
    await w.check("Fertig brings the keypad back", x == [True, False], x)
    x = await p.ev("document.documentElement.scrollWidth")
    await w.check("nothing widens the page", x == 390, x)

    # Team: same panel, one note per category; the low window stands in for an open keyboard
    await p.size(390, 420, mobile=True)
    await p.ev("ct=0;ctc=0;showView('team');render()")
    x = await p.ev("[document.getElementById('tpadHost').offsetHeight>0,document.getElementById('tpadHost-note').offsetHeight>0]")
    await w.check("team: the keypad shows first, whatever Reden shows", x == [True, False], x)
    await p.ev("document.querySelectorAll('#dockTeam .padtabs > button')[1].click()")
    await p.type("d")
    await p.ev("document.querySelectorAll('#tcrits .crit')[4].click()")
    await p.type("e")
    x = await p.ev("[getTeamNote(0,'eroef'),getTeamNote(0,'zfrag'),getTeamNote(1,'zfrag')]")
    await w.check("team: each category has its own note", x == ["d", "e", ""], x)
    x = await p.ev("[].map.call(document.querySelectorAll('#tcrits .notemark'),function(m){return m.offsetWidth>0})")
    await w.check("team: a pen marks categories with a note", x == [True, False, False, False, True, False, False], x)
    x = await p.until("(function(){var r=document.getElementById('tpadHost-note').getBoundingClientRect();return scrollY>0 && r.top>=0 && r.bottom<=innerHeight})()")
    await w.check("team: the note scrolls into view under the longer list", x)
    topic = "document.querySelector('#dockTeam .padnotefoot span').textContent"
    x = await p.ev(topic)
    await w.check("team: without grades only the category's name shows", x == "Zwischenfragen", x)
    await p.type(" 2+ 2")
    x = await p.ev("[" + topic + ",mid(convert(12,30))]")
    await w.check("team: the grades' average follows the name while typing", x[0] == f"Zwischenfragen: Ø 2+ ({x[1]} Pkt.)", x)
    x = await p.ev("LS.set(KEY_GRADE_FIRST_LS_KEY.team,'letters');setTeamNote(0,'zfrag','A B');render();" + topic)
    await w.check("team: letter grades count too", x.startswith("Zwischenfragen: Ø ") and "A, B" in x, x)
    await p.ev("LS.set(KEY_GRADE_FIRST_LS_KEY.team,'');setTeamNote(0,'zfrag','e');render()")
    x = await p.ev("document.getElementById('tnext').click();document.getElementById('tpadHost-note').value")
    await w.check("team: the other team has its own notes", x == "", x)

    await p.wait("(LS.get('opd.notes.'+ME.code,{})||{})['s0|auf']==='a→bc'")
    await p.size(1400, 900)
    await p.ev("cs=0;setDashboardView('blatt');render()")
    x = await p.ev("document.getElementById('blatt-note-0-auf').value")
    await w.check("the desktop sheet shows the same note", x == "a→bc", x)
    x = await p.ev("setDashboardView('teampoints');render();document.getElementById('teampoints-note-t0-zfrag').value")
    await w.check("desktop Teampunkte shows the same note", x == "e", x)


@topic
async def mobile_export(w):
    p = await w.page(390, 844, mobile=True)
    await p.create_room()
    await p.ev("write('s0','spr',12);setNote(0,'spr','gute Bilder');showView('matrix');render()")
    tab = "document.querySelectorAll('#v-matrix .dashtabs > button')[$i].click();"
    x = await p.ev("[!!document.querySelector('#v-matrix #matrix table'),!!document.querySelector('#v-matrix .notesexporttext')]")
    await w.check("Übersicht opens on the scores", x == [True, False], x)
    x = await p.ev(tab + "[document.querySelector('#v-matrix .notesexporttext').textContent===exportText(),exportText().indexOf('gute Bilder')>0]", i=1)
    await w.check("the Notizen tab shows the export text", x == [True, True], x)
    x = await p.ev("[].map.call(document.querySelectorAll('#v-matrix .notesexportbtn'),function(b){return b.textContent})")
    await w.check("with buttons to copy and to mail it", x == ["Text kopieren", "Per Mail senden"], x)
    await p.ev("window.__copied='';copyText=function(t){window.__copied=t;return Promise.resolve()}")
    x = await p.ev("document.querySelector('#v-matrix .notesexportbtn').click();window.__copied===exportText()")
    await w.check("the copy button copies all of it", x)
    x = await p.ev("document.querySelectorAll('#v-matrix .notesexportbtn')[1].click();!!document.getElementById('confirmModal')")
    await w.check("the mail button explains the steps first", x)
    await p.ev("document.querySelector('#confirmModal .btn.ghost').click()")

    options = "[].filter.call(document.querySelectorAll('#v-matrix .exportoption'),function(b){return b.checkVisibility()}).length"
    x = await p.ev(options)
    await w.check("the PDF options are folded away", x == 0, x)
    x = await p.ev("document.querySelector('#v-matrix summary').click();[" + options + ",document.documentElement.scrollWidth]")
    await w.check("unfolded, the chair gets all three within the page's width", x == [3, 390], x)
    x = await p.ev(
        "(function(){var n=0;window.print=function(){n++};document.querySelectorAll('#v-matrix .exportoption')[2].click();"
        "return [n,document.getElementById('printSheet').textContent.indexOf('gute Bilder')>0]})()"
    )
    await w.check("an option prints the notes", x == [1, True], x)

    x = await p.ev("(function(){var n=document.querySelector('#v-matrix .notesexporttext');render();return n===document.querySelector('#v-matrix .notesexporttext')})()")
    await w.check("a render without changes leaves the export alone", x)
    await p.until("document.querySelector('#v-matrix details').open && pdfExportOpen")
    x = await p.ev("write('s0','auf',9);render();[document.querySelector('#v-matrix .notesexporttext').textContent===exportText(),document.querySelector('#v-matrix details').open]")
    await w.check("a changed score updates it and keeps the options open", x == [True, True], x)
    x = await p.ev(tab + "!!document.querySelector('#v-matrix #matrix table')", i=0)
    await w.check("Wertung leads back to the scores", x)

    code = await p.ev("ME.code")
    wing = await w.page(390, 844, mobile=True)
    await wing.join_room(code)
    x = await wing.ev("showView('matrix');render();" + tab + "document.querySelector('#v-matrix summary').click();" + options, i=1)
    await w.check("a wing gets no averages before the chair shares them", x == 1, x)


@topic
async def shortcuts(w):
    p = await w.page()
    await p.create_room()
    focus = "document.activeElement.id"
    view = "effectiveDashboardView()"
    start = "lastFocusByView={};cs=$s;setDashboardView($v);render();document.getElementById($f).focus()"
    for field in ("blatt-val-0-3", "blatt-note-0-sacurt"):
        await p.ev(start, s=0, v="blatt", f=field)
        await p.press("i", alt=True)
        x = await p.ev(focus)
        await w.check(f"Alt+I from {field} opens the other team's questions", x == "teampoints-note-t1-zfrag", x)
        await p.press("i", alt=True)
        x = await p.ev(focus)
        await w.check("and returns to the same field", x == field, x)
    await p.ev(start, s=4, v="teampoints", f="teampoints-val-t0-c2")
    await p.press("i", alt=True)
    await p.press("i", alt=True)
    x = await p.ev(focus)
    await w.check("Alt+I returns to the team field during a free speech", x == "teampoints-val-t0-c2", x)

    tabs = ["namen", "blatt", "teampoints", "notes", "schnell", "dashboard", "opentab"]
    for key, order in (("PageDown", tabs[1:] + tabs[:1]), ("PageUp", tabs[::-1])):
        await p.ev("setDashboardView('namen');render()")
        seen = []
        for _ in tabs:
            await p.press(key)
            seen.append(await p.ev(view))
        await w.check(f"{key} goes through every tab and around", seen == order, seen)
    seen = []
    for n in range(1, len(tabs) + 2):
        await p.press(str(n), alt=True)
        seen.append(await p.ev(view))
    await w.check("Alt+number opens that tab, one too high does nothing", seen == tabs + tabs[-1:], seen)
    for label, there, back in (
        ("PageDown/PageUp", ("PageDown", False), ("PageUp", False)),
        ("Alt+number", ("5", True), ("2", True)),
        ("Alt+I", ("i", True), ("i", True)),
    ):
        # Leaves the field first, as a focused one isn't redrawn
        await p.ev("document.activeElement.blur();write('s0','auf',null);" + start, s=0, v="blatt", f="blatt-val-0-1")
        await p.type("17")
        await p.press(*there)
        x = await p.ev(f"[sget(0,1),{view}!=='blatt']")
        await p.press(*back)
        x.append(await p.ev(focus))
        await w.check(f"{label} saves what was being typed and returns to it", x == [17, True, "blatt-val-0-1"], x)


# Distinct codes for stored rooms, in the order they are listed
CODES = ["AAA" + c for c in "ACDEFGHJKMNPQRTUVWXY"]


@topic
async def lobby(w):
    p = await w.page()
    code = await p.create_room("Kim")
    guest = await w.page()
    await guest.open("/r/" + code, LOBBY)
    x = await guest.until("document.querySelector('#joinModal h2').textContent===i18n('lobby.joiningRoomOf',{code:'" + code + "',chair:'Kim'})")
    await w.check("the join popup names the chair", x)
    listed = "[].map.call(document.querySelectorAll('.recentrow .recentcode'),function(c){return c.textContent})"
    # Five recent rooms, four unused for 100 days (the last with an unsent change), two missing from the list and one never uploaded
    await p.open("/", LOBBY)
    await p.ev(
        """(function(){var day=864e5,now=Date.now(),list=LS.get('opd.recent',[]);
        function room(c,s){LS.set('opd.session.'+c,Object.assign({code:c,token:'t',judge_id:'j'+c,name:'N'+c,is_chair:true},s));
          LS.set('opd.scores.'+c,{'s0|spr':1,'s0|auf':2});LS.set('opd.notes.'+c,{'s0|spr':'x'})}
        $codes.forEach(function(c,i){room(c);list.push({code:c,name:'N'+c,is_chair:true,filled:2,judges:3,ts:now-(i<5?1:100)*day-i,created:now-120*day})});
        room('NNND');room('NNNE',{is_chair:false});room('BIL0',{pendingCreate:true});LS.set('opd.room.'+$codes[8],{queue:[{kind:'free',count:4}]});
        LS.set('opd.recent',list);LS.set('opd.opentab.tokens',{T:'token'})})()""",
        codes=CODES[:9],
    )
    await p.open("/", LOBBY)
    x = await p.ev(listed)
    good = x[:10] == [code] + CODES[:9] and sorted(x[10:]) == ["BIL0", "NNND", "NNNE"]
    await w.check("every stored room is listed, newest first, undated last", good, x)
    x = await p.ev(
        "[].map.call([].filter.call(document.querySelectorAll('.recentrow'),function(r){return /NNNE/.test(r.textContent)})[0].cells,function(c){return c.textContent})"
    )
    await w.check("a room missing from the old list shows what is known", x == ["NNNE", "NNNNE", "Wing", "2", "-", "-"], x)

    choose = "document.getElementById('lobbyRooms').click();"
    modal = "document.getElementById('roomsModal')"
    buttons = modal + ".querySelectorAll('.modalactions .btn')"
    old, everything = modal + ".querySelector('.juryab')", modal + ".querySelector('th input')"
    picked = "[].filter.call(document.querySelectorAll('.pickrow'),function(r){return r.querySelector('input').checked}).map(function(r){return r.querySelector('.recentcode').textContent})"
    confirm_text = "document.getElementById('confirmModal').textContent"
    await p.ev(choose)
    x = [await p.ev("document.querySelectorAll('.pickrow').length"), await p.ev(picked), await p.ev(f"[{buttons}[0].disabled,{buttons}[1].disabled]")]
    await w.check("the popup lists every room with none selected", x == [13, [], [True, True]], x)
    await p.ev("document.querySelectorAll('.pickrow')[1].cells[2].click();document.querySelectorAll('.pickrow input')[2].click()")
    x = [await p.ev(picked), await p.ev(f"[{buttons}[0].disabled,{buttons}[1].disabled,{everything}.indeterminate]")]
    await w.check("a click on row or checkbox selects a room", x == [CODES[:2], [False, False, True]], x)
    await p.ev(everything + ".click()")
    x = [len(await p.ev(picked))]
    await p.ev(everything + ".click()")
    x.append(len(await p.ev(picked)))
    await w.check("the header checkbox selects all or none", x == [13, 0], x)
    await p.ev(f"{old}.click();{buttons}[1].click()")
    x = await p.ev(confirm_text)
    await w.check("deleting old rooms says how many", ": 5." in x, x)
    await p.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
    x = [await p.ev("!document.getElementById('confirmModal')"), len(await p.ev(picked)), len(await p.ev(listed))]
    await w.check("Escape only cancels the confirmation and keeps the selection", x == [True, 5, 13], x)
    await p.ev(f"{buttons}[1].click();" + CONFIRM)
    x = await p.ev(listed)
    good = x[:6] == [code] + CODES[:5] and sorted(x[6:]) == sorted([CODES[8], "BIL0"])
    await w.check("old rooms are gone, recent and unsent ones stay", good, x)
    x = await p.ev("Object.keys(localStorage).filter(function(k){return k.indexOf($a)>0||k.indexOf('NNND')>0})", a=CODES[5])
    await w.check("with all their data", x == [], x)
    x = await p.ev(f"{choose}!{old}")
    await w.check("the shortcut disappears when nothing is old", x is True, x)
    await p.ev(f"document.querySelectorAll('.pickrow input')[1].click();{buttons}[1].click();" + CONFIRM)
    x = await p.ev(listed)
    await w.check("a single selected room is deleted", len(x) == 7 and CODES[0] not in x, x)
    await p.ev(f"{choose}{everything}.click();{buttons}[1].click()")
    x = await p.ev(confirm_text)
    await w.check("deleting all names rooms with unsent entries", ": 7." in x and ": 2." in x, x)
    await p.ev(CONFIRM)
    x = await p.ev(
        "[Object.keys(localStorage).filter(function(k){return /\\.[A-Z0-9]{4}$/.test(k)}),LS.get('opd.opentab.tokens'),!!LS.get('opd.client_id'),document.getElementById('ltRecent').classList.contains('hide')]"
    )
    await w.check("all rooms go, settings, OpenTab logins and the way to a backup stay", x == [[], {"T": "token"}, True, False], x)

    code = await p.create_room("Kim")
    judge = await p.ev("ME.judge_id")
    await p.ev("write('s0','spr',13);setNote(0,'spr','old room')")
    await p.wait(SYNCED + " && (LS.get('opd.notes.'+ME.code)||{})['s0|spr']")
    join = "document.getElementById('nm').value='Kim';document.getElementById('rc').value=$c;document.getElementById('btnJoinCode').click()"
    for label, expected in (
        ("rejoining a room keeps its data", [True, "old room", 13]),
        ("a reused code starts empty", [False, "", None]),
    ):
        await p.open("/", LOBBY)
        if not expected[0]:
            w.sql("DELETE FROM judges WHERE id=?", judge)
        await p.ev(join, c=code)
        await p.wait("ME && online")
        x = await p.ev("[ME.judge_id===$j,getNote(0,'spr'),mine['s0|spr']||null]", j=judge)
        await w.check(label, x == expected, x)

    for view, expected in (("settings", "namen"), ("blatt", "blatt")):
        await p.ev("setDashboardView($v);leaveRoom();rejoinRecentRoom($c)", v=view, c=code)
        await p.wait("ME && online")
        x = await p.ev("dashboardView")
        await w.check(f"leaving from {view} and rejoining opens {expected}", x == expected, x)
    await p.ev("setDashboardView('settings');0")
    await p.open("/r/" + code, "window.ME && ME && online")
    x = await p.ev("dashboardView")
    await w.check("a reload stays in the settings", x == "settings", x)


@topic
async def backup(w):
    p = await w.page()
    code = await p.create_room("Kim")
    await p.ev("write('s0','spr',9);write('s0','auf',8);setNote(0,'spr','my note');setName(0,'Ada')")
    await p.wait(SYNCED + " && LS.get('opd.notes.'+ME.code) && LS.get('opd.names.'+ME.code)")
    client = await p.ev("CLIENT_ID")
    await p.open("/", LOBBY)
    modal = "document.getElementById('lobbyRooms').click();"
    buttons = "document.querySelectorAll('#roomsModal .modalactions .btn')"
    # A second room that is left out of the backup
    await p.ev("LS.set('opd.session.AAAA',{code:'AAAA',token:'t',judge_id:'j',name:'N'})")
    await p.ev("window.__files=[];URL.createObjectURL=function(b){__files.push(b);return 'blob:x'};HTMLAnchorElement.prototype.click=function(){__files.push(this.download)};0")
    await p.ev(modal + "document.querySelector('.pickrow input').click();" + buttons + "[0].click()")
    name = await p.ev("__files[1]")
    text = await p.ev("__files[0].text()")
    saved = json.loads(text)
    good = re.fullmatch(r"mittelmass-raeume-\d{4}-\d\d-\d\d\.json", name) and [r["code"] for r in saved["rooms"]] == [code]
    await w.check("the backup is downloaded with only the selected room", good, name)

    # Changes after the backup, then everything on the device is lost
    await p.open("/r/" + code, ROOM)
    await p.ev("write('s0','spr',12);write('s0','auf',null);write('s0','urt',7)")
    await p.wait(SYNCED)
    await p.open("/", LOBBY)
    await p.ev("localStorage.clear()")
    await p.open("/", LOBBY)
    await p.ev("document.getElementById('ltRecent').click()")
    x = await p.ev("[document.getElementById('lobbyRecentList').textContent===i18n('lobby.recentEmpty'),document.getElementById('lobbyRooms').offsetWidth>0]")
    await w.check("without rooms the tab still offers the backup", x == [True, True], x)
    x = await p.ev(modal + "[" + buttons + ".length,document.querySelectorAll('.pickrow').length]")
    await w.check("but only to restore one", x == [2, 0], x)
    restore = (
        "(function(){var d=new DataTransfer();d.items.add(new File([$text],'b.json'));document.getElementById('roomsModal')||openRoomsModal();"
        "var i=document.querySelector('#roomsModal input[type=file]');i.files=d.files;i.dispatchEvent(new Event('change'))})()"
    )
    done = INFO + ".indexOf(i18n('lobby.restore'))===0"
    store = "JSON.stringify(Object.keys(localStorage).sort().map(function(k){return [k,localStorage.getItem(k)]}))"
    before = await p.ev(store)
    for label, bad in (("a file that isn't JSON", "nope"), ("another app's file", '{"rooms":[]}')):
        await p.ev(restore, text=bad)
        x = await p.until(INFO + ".indexOf(i18n('lobby.restoreInvalid'))!==-1") and await p.ev(store) == before
        await w.check(label + " is refused and changes nothing", x)
        await p.ev("closeModal('infoModal')")
    damaged = dict(saved, rooms=saved["rooms"] + [{"code": "../x", "data": {}}, {"code": "ABCD", "data": {"session": {"code": "ABCD"}}}])
    await p.ev(restore, text=json.dumps(damaged))
    await p.wait(done)
    x = [await p.ev(INFO), await p.ev("storedRooms().map(function(r){return r.code+r.name})")]
    await w.check("rooms come back, damaged entries are skipped and counted", ": 1." in x[0] and ": 2." in x[0] and x[1] == [code + "Kim"], x)
    await w.check("the device is the same judge again", await p.ev("CLIENT_ID===$c && LS.get('opd.client_id')===$c", c=client))

    await p.ev("closeModal('infoModal');document.querySelector('.recentrow').click()")
    await p.wait("ME && online && !ME.restored")
    x = await p.ev("[getNote(0,'spr'),getName(0),mine]")
    await w.check("notes and names are back, newer server scores win", x == ["my note", "Ada", {"s0|spr": 12, "s0|urt": 7}], x)
    await p.ev("write('s0','spr',14);write('s0','auf',6)")
    await p.wait(SYNCED)
    x = await p.ev(SNAPSHOT + ".then(function(s){var o={};s.scores.forEach(function(r){o[r.criterion]=r.points});return o})")
    await w.check("new scores still reach the server", x == {"spr": 14, "auf": 6, "urt": 7}, x)

    await p.ev("setNote(0,'spr','newer')")
    await p.wait("LS.get('opd.notes.'+ME.code)['s0|spr']==='newer'")
    await p.open("/", LOBBY)
    await p.ev(restore, text=text)
    await p.wait(done)
    x = await p.ev("[LS.get('opd.notes.'+$c)['s0|spr'],storedRooms().length]", c=code)
    await w.check("rooms already on the device aren't overwritten", x == ["newer", 1], x)

    # The room is gone from the server, but its backup still opens
    await p.ev("localStorage.clear()")
    w.sql("DELETE FROM rooms WHERE code=?", code)
    await p.open("/", LOBBY)
    await p.ev(restore, text=text)
    await p.wait(done)
    await p.ev("closeModal('infoModal');rejoinRecentRoom($c)", c=code)
    await p.wait("ME && ME.gone")
    x = await p.ev("[mine,getNote(0,'spr')]")
    await w.check("a room deleted on the server opens from the backup", x == [{"s0|spr": 9, "s0|auf": 8}, "my note"], x)

    # An empty list must not hide the join form behind a remembered tab
    await p.ev("localStorage.clear();LS.set('opd.lobbyTab','recent')")
    await p.size(360, 740, True)
    await p.open("/r/" + code, LOBBY)
    popup = "document.getElementById('joinModal')"
    x = await p.ev(f"[{popup}.querySelector('h2').textContent===i18n('lobby.joiningRoom',{{code:$c}}),{popup}.querySelectorAll('.langgrid button').length,document.documentElement.scrollWidth<=innerWidth]", c=code)
    await w.check("a room link opens the join popup", x == [True, 2, True], x)
    await p.ev("document.getElementById('joinName').value='';document.getElementById('btnJoin').click()")
    await w.check("the popup asks for a name", await p.ev(f"{popup}.querySelector('.err').textContent===i18n('lobby.errName')"))
    await p.ev(f"document.getElementById('joinName').value='Kim';document.getElementById('btnJoin').click()")
    await w.check("the popup reports a missing room", await p.until(f"{popup}.querySelector('.err').textContent===i18n('lobby.errNoRoom',{{code:'{code}'}})"))
    await p.ev("LS.set('opd.lang','de');setLanguage('en')")
    await w.check("switching the language keeps popup and name", await p.until(LOBBY + " && LANG==='en' && document.getElementById('joinName').value==='Kim'"))
    await p.ev(popup + ".click()")
    x = await p.ev(f"[{popup},location.pathname,document.getElementById('nm').value,document.getElementById('rc').value]")
    await w.check("dismissing it leaves the lobby filled in", x == [None, "/", "Kim", code], x)
    await p.ev("setLobbyTab('recent')")
    await w.check("the empty list fits a phone", await p.ev("document.documentElement.scrollWidth<=innerWidth"))


@topic
async def lobby_layout(w):
    p = await w.page()

    async def with_rooms(n):
        await p.open("/", LOBBY)
        await p.ev(
            "localStorage.clear();LS.set('opd.recent',$codes.map(function(c,i){return {code:c,name:'Kim',is_chair:true,filled:2,judges:3,ts:Date.now()-i,created:Date.now()}}))",
            codes=CODES[:n],
        )
        await p.open("/", LOBBY)
        await p.ev("document.fonts.ready.then(function(){return 1})")
        await p.size(1400, 900)

    measure = """(function(){var l=document.getElementById('lobbyRecentList'),r=l.getBoundingClientRect();
      return {list:r.bottom,stack:Math.max.apply(null,[].map.call(document.querySelectorAll('.lobbycard .btn'),function(b){return b.getBoundingClientRect().bottom})),
      scrolls:l.scrollHeight>l.clientHeight+1}})()"""

    def level(m):
        return abs(m["list"] - m["stack"]) < 1.5 and m["scrolls"]

    await with_rooms(20)
    x = await p.ev(measure)
    await w.check("a long list ends level with the last button and scrolls", level(x), x)
    x = await p.ev(
        "(function(){var l=document.getElementById('lobbyRecentList');l.scrollTop=150;return [l.scrollTop,Math.abs(l.querySelector('th').getBoundingClientRect().top-l.getBoundingClientRect().top)<1.5]})()"
    )
    await w.check("its header stays while scrolling", x == [150, True], x)
    await p.size(360, 740, True)
    await p.ev("setLobbyTab('recent')")
    fits = "document.documentElement.scrollWidth<=innerWidth"
    await w.check("the list fits a phone", await p.ev(fits))
    x = await p.ev("(function(){var l=document.getElementById('lobbyRecentList');l.querySelector('.recentrow').cells[1].textContent='Maximiliane Musterfrau-Beispielhausen';return [l.scrollWidth,l.clientWidth]})()")
    await w.check("without scrolling sideways", x[0] <= x[1], x)
    x = await p.ev("(function(){openRoomsModal();var l=document.querySelector('.roompick'),b=document.querySelector('#roomsModal .modalbox');return [l.scrollWidth-l.clientWidth,b.scrollWidth-b.clientWidth,b.scrollHeight-b.clientHeight]})()")
    await w.check("the room selection fits a phone, only its table scrolls", x == [0, 0, 0], x)
    await p.ev("closeModal('roomsModal')")
    await p.size(1400, 900)
    x = await p.ev(measure)
    await w.check("and is level again on a wide screen", level(x), x)
    await with_rooms(3)
    x = await p.ev(measure)
    await w.check("a short list keeps its height", not x["scrolls"] and x["list"] < x["stack"] - 50, x)
    await p.size(360, 740, True)
    for path, ready in (("/", LOBBY), ("/datenschutz", "document.readyState==='complete' && document.querySelector('h1')")):
        await p.open(path, ready)
        await w.check(f"{path} fits a phone", await p.ev(fits))


@topic
async def storage(w):
    p = await w.page()
    code = await p.create_room()
    note = "(LS.get('opd.notes.'+ME.code)||{})['s0|spr']"
    await p.ev("setNote(0,'spr','first');setName(0,'Ada')")
    await p.wait(note + "==='first' && LS.get('opd.names.'+ME.code)")
    await p.ev(
        "window.__set=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw new DOMException('full','QuotaExceededError')};setNote(0,'spr','second')"
    )
    failed = STATUS + "===i18n('status.saveFailed')"
    await w.check("a failed save is announced", await p.until(INFO + ".indexOf(i18n('room.saveFailedTitle'))===0 && " + failed))
    await p.ev("closeModal('infoModal');write('s0','spr',12)")
    await p.wait(SYNCED)
    await w.check("only once, while the status stays", await p.ev(f"!{INFO} && {failed}"))
    await p.ev("leaveSettingIcon().click()")
    x = await p.ev("document.getElementById('confirmModal').textContent.indexOf(i18n('room.leaveUnsavedText'))!==-1")
    await w.check("leaving warns about the loss", x)
    await p.ev("closeModal('confirmModal');window.__same=true;setLanguage('en')")
    await w.check("switching the language stops instead of losing notes", await p.until(INFO) and await p.ev("window.__same && !!ME"))
    await p.ev("closeModal('infoModal');Storage.prototype.setItem=__set;setName(1,'Bo');write('s0','auf',11)")
    x = await p.ev(f"[saveFailed,{note},LS.get('opd.names.'+ME.code)['s1'],LS.get('opd.scores.'+ME.code)['s0|spr'],{failed}]")
    await w.check("the next change stores everything", x == [False, "second", "Bo", 12, False], x)
    await p.wait(SYNCED)
    await p.open("/r/" + code, ROOM)
    x = await p.ev("[getNote(0,'spr'),getName(1),sget(0,0)]")
    await w.check("and it is there after a reload", x == ["second", "Bo", 12], x)


# Runner


async def run_topic(fn, browser, devtools, tmp, slots):
    async with slots:
        w = World(fn.__name__, browser, devtools, tmp)
        try:
            await w.start_server()
            await fn(w)
        except Exception:
            await w.check("topic runs to its end", False, "\n" + traceback.format_exc(limit=-4))
            with open(os.path.join(tmp, w.name + ".log"), encoding="utf-8", errors="replace") as f:
                w.lines += ["  server: " + line.rstrip() for line in f.readlines()[-10:]]
        finally:
            await w.stop_server()
            for p in w.pages:
                await p.ws.close()
        print("\n".join([w.name] + w.lines), flush=True)
        return w


async def main(topics):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        profile = os.path.join(tmp, "browser")
        args = ["--headless=new", "--remote-debugging-port=0", f"--user-data-dir={profile}", "--no-first-run", "--no-default-browser-check"]
        if os.environ.get("CI"):
            args.append("--no-sandbox")  # Often unavailable on build machines; only local pages are opened
        process = subprocess.Popen([find_browser(), *args, "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        browser = None
        try:
            # The browser writes its port and path here once it is ready
            lines = []
            for _ in range(600):
                try:
                    with open(os.path.join(profile, "DevToolsActivePort")) as f:
                        lines = f.read().split()
                except OSError:
                    pass
                if len(lines) == 2:
                    break
                await asyncio.sleep(0.1)
            else:
                sys.exit("The browser did not start")
            devtools, path = lines
            browser = Connection(await websockets.connect(f"ws://127.0.0.1:{devtools}{path}", max_size=None))
            slots = asyncio.Semaphore(JOBS)
            return await asyncio.gather(*(run_topic(fn, browser, devtools, tmp, slots) for fn in topics))
        finally:
            if browser:
                try:
                    await browser.cmd("Browser.close")
                except Exception:
                    pass
            try:
                await in_thread(process.wait, 15)
            except subprocess.TimeoutExpired:
                process.kill()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    words = sys.argv[1:]
    chosen = [fn for fn in TOPICS if not words or any(word in fn.__name__ for word in words)]
    if not chosen:
        sys.exit("No such topic, there are: " + ", ".join(fn.__name__ for fn in TOPICS))
    for old in glob.glob(os.path.join(SHOTS, "*.png")):
        os.remove(old)
    worlds = asyncio.run(main(chosen))
    failures = sum(w.failed for w in worlds)
    print(f"\n{failures} FAILED, screenshots in {SHOTS}" if failures else "\nALL PASS")
    sys.exit(1 if failures else 0)
