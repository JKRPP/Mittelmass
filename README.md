# OPD Mittelmass: An offline compatible OPD judging web app

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-blue.svg)
![Docker](https://img.shields.io/badge/docker-ready-2496ED.svg?logo=docker&logoColor=white)
[![Android release](https://github.com/JKRPP/Mittelmass/actions/workflows/android-release.yml/badge.svg)](https://github.com/JKRPP/Mittelmass/actions/workflows/android-release.yml)
[![Latest release](https://img.shields.io/github/v/release/JKRPP/Mittelmass)](https://github.com/JKRPP/Mittelmass/releases/latest)
[![Last commit](https://img.shields.io/github/last-commit/JKRPP/Mittelmass)](https://github.com/JKRPP/Mittelmass/commits)

A judging app for OPD (Offene Parlamentarische Debatte) rounds: share links,
per-judge scoresheets, and a chair view that surfaces disagreement between
judges. A shared timer leads all judges through the speeches in order.
FastAPI + SQLite on the server, one static HTML/JS/CSS client.

## User perspective

Debates are judged in accordance with the [OPD Rules](https://www.streitkultur.net/debattieren/opd-service/),
in which points are given by several adjudicators to all elements of a debate
across a large number of categories. One judge is designated chair and
moderates the discussion. In the end, scores from all judges are averaged
to obtain the debates result.

### Basic procedure

1. The chair opens the site, enters their name, taps **Neuen Raum erstellen**.
2. They get a four-character code and a link at `/r/CODE`.
3. Wings and trainees (same access, just excluded from the average) open
   the link, enter their name, and are in.
4. Everyone judges on their own sheet.
5. After the round the chair opens the **Chair** tab to run the discussion —
   wings see its spreads and results, read-only, labeled **Dashboard**, once
   the chair opts to share it.
6. Judges can adjust their points if the discussion brings them to reevaluate
7. After a final result is obtained, the chair sees the result and can export
  it to the tabbing software [OpentabV2](https://github.com/julmaxi/open_tab_v2)

### Opentab on the home screen

The home screen's **Opentab** tab lists a judge's ballots. Judges paste their
private Opentab link (`…/register/…`) once per tournament; every tournament
added on the device is listed, most recently added first. For each ballot the
chair creates a room with the ballot already connected, wings enter the chair's
code, and either can reopen that room from the list later. If the chair doesn't
use Mittelmaß, a wing can create the room instead and takes the chair role in
it. **Raum entfernen** unties a room from its ballot, for example when the chair
opened one after all; the room and its scores are kept. Rounds appear once their
draw is released. Which room belongs to which ballot is only known on the
device that opened it.

### Mobile version

The mobile version of Mittelmaß is available [online](https://opd.krapp.io/) or as a bubblewrap-packaged apk for android devices on our [releases page](https://github.com/JKRPP/Mittelmass/releases)

Mobile users get a fast number-entry layout for rapid entry and comparisson
of scores. Everyone has the tabs Namen, Reden, Team and Übersicht; the others
depend on the judge's role and the room:

- **Namen**: A plan of the room with both teams, the free speakers and the jury at their
tables. Names are entered right next to their seat, and enter goes on in speaking order.
Names of speakers are never shared with the server, only
stored locally. Team names appear once OpenTab is connected. Chairs can change the number of free speeches, add offline judges, and tap a
judge's seat to make them a trainee or hand the chair role over (**Chair wechseln**, also in the
Chair tab under Jury).

- **Reden**: Entry of individual speakers points using a school-grade layouted
number pad. Chairs can give deductions via buttons only available to them.
The **Notizen** tab above the number pad swaps it for a note on the selected criterion,
with the criteria still in view to switch between notes. These are the same notes as in
Einzelreden on desktop, only saved on the device; a pen marks criteria that have one.

- **Team**: Entry of team points using the same layouted number pad. For fine
adjustment between grade levels, plus / minus buttons are available. Its **Notizen** tab
works as in Reden, holds the notes from Teampunkte on desktop and shows the average of
grades written in a note.

- **Übersicht**: A table giving the judge an overview over their individual
scores. Indicates if a speaker has recieved a deduction from a chair and
gives each teams total. The **Notizen** tab exports the judge's points and notes as
on desktop: as text to copy or mail, or as a PDF via the fold-out below it.

- **Chair**: A view for the chair to see the averaged result of the debate.
Speeches and team point categories are shown ordered by highest to lowest
spread, or in speaking order via the **Sortieren nach** toggle. Tapping an individual speech or category shows its breakdown by
judge and category, with trainees greyed out. The **Trainees** toggle hides them, the **Spread** toggle
counts them in the spreads; both only appear while the room has trainees. Also includes controls to make judges trainees or
show / hide the spreads view. Submission to Opentab has its
own tab in this view.

- **Offline**: A chair-only tab to name offline judges (judges not using the
software) and enter their complete scores. Only there while one exists. Shows
one judge or one speech at a time, switchable in the room menu ("Offline-Eingabe"), and
moves on to the next field by itself once a score is complete.

- **Dashboard**: Scaled down version of the chair view for wings and trainees,
shows the spreads and results tabs but no chair controls. View is disabled by default and can be enabled
by the chair.

### Desktop version

Desktop users use their keyboard to input data and get additional views and
functionality through their wider screen. Score and note entry can be done
entirely from the keyboard; a few secondary controls (deductions,
exclusions, the per-score +1/-1 nudge buttons) remain click-only.

The desktop app has one screen per tab in the bar on top. `alt` + `1`-`9` jumps
to a visible tab directly, `pgup` / `pgdown` cycles to the previous/next one.
Dashboard and Offline-Jurierende only appear when they are available to the
judge:

- **Namen**: The same room plan as on mobile. Speaker names are never stored
or synced to the server and are only displayed to the user themselves for
tracking purposes. Once the room is connected to Opentab, the chair picks the speakers of team speeches
from the same dropdowns as in the Opentab tab, also on mobile.
- **Einzelreden**: One view for each individual speech, users can take notes
for each indivdual speaker category and give points. Notes are not synced to
the server and only saved in the users local storage. Users can switch to
notes for interactions from the opposing side quickly using `alt`+ `I`. Users
can switch between speeches by using either the arrow buttons on top or `alt` + `,` (previous) / `alt` + `.` (next speech).
- **Teampunkte**: A single view for both teams' team points with space for
notes. If a user swapped into interaction note-taking using `alt` + `I`, the
same shortcut can be used to switch back to the speech the user had just opened.
- **Komplette Wertung**: A table of all points accross the 59 categories. Users
can rapidly enter all their scores: the cursor moves on by itself once a score is complete,
`tab` or `enter` confirm a shorter one, and arrow keys move freely within a table. Chairs
can additionally click the dot labelled "Ab" to cycle between no deduction, small
deduction and big deduction for each speaker.
- **Allgemeine Notizen**: A space to place general notes about both teams in the
debate, does not affect scoring
- **Dashboard**: An overview for the chair to moderate the adjudication discussion,
in three sub-tabs. **Einzelergebnisse** shows each judge's result and the panel's: team totals,
winner, margin and best speech. **Wertung** lists every speech and team point category with each
judge's points, average, spread and the categories judges disagree on most, sortable by team,
spread or speaking order; a row opens to show every single score. Trainees' columns are greyed out
and can be hidden with **Trainees anzeigen**, offered while the room has trainees. **Ballot** is the complete
ballot as to be submitted to the tournament organizers. All three update live. Chairs can unlock
the dashboard, read-only, for all other judges with the **Für Wings / Trainees** switch in its
top right corner.
- **Offline-Jurierende**: If a user has added offline judges (judges not using the software)
via the chair or names view, they can add their complete scores in fields here. The cursor
moves on by itself once a score is complete, arrow keys move freely, and empty fields are tinted.
- **Export**: Judges can print their notes or save them as a PDF, or export all their points
and notes as plain text. The text can be copied or sent to mittelmass@krapp.io: the app opens
a mail in the judge's own mail app and copies the text, which is then pasted into the mail.
- **Opentab** (chairs only, in the Export tab): If the debate being judged is part of a tournament,
the chair can paste their ballot url to connect the room to Opentab, match the judges and submit the
ballot directly, after confirming a table of the scores exactly as they will be sent. Authentication tokens are requested through the server via the chair's private url,
but only ever stored in the browser's `localStorage`. Free speakers' names are taken over
whenever the ballot is loaded or reloaded; the speakers of team speeches start open and are picked from dropdowns
with the rules of Opentab's own form: one speech per member, so picking someone twice swaps the two speeches, and the last
open speech is filled in.

## Basic design

### Offline first-approach

The app is constructed to remain reliable, even if offline or connection is
unsteady (improving from Mittelmaß 1.0)

**No online requirement for single users.** Every tap writes to
`localStorage` and re-renders locally. Scores compute in the browser. A judge
with no signal at all has a fully working scoresheet. Rooms can be created
as "Offline rooms" for single judges if no connection is present.

**Stability on reconnection** `GET /snapshot` returns the whole
room. Makes connection stable when one client reconnects after being offline
(f.e. when using their device for Debatekeeper)

**Stability for raceing updates** Updates to any judges score are marked in
sequence, ensuring correct values even when single updates arrive late or
are dropped.

**Everything else that affects the result is queued too.** Deductions,
exclusions, the free-speaker count, wing/trainee changes, sharing the dashboard
and the chair's entries for offline judges are saved locally and resent in order
until the server confirms them. Handing over the chair is the exception: it needs a
connection, with all of the chair's changes synced.

**The timer knows the position in the debate** (`timer_step`), so it can offer the
next speech, but a judge always starts it. Correcting the speech keeps the elapsed
time. Resetting moves on to the next speech once half the time has passed, and
otherwise stays on the current one.

**The timer is sent as a complete state**, not as single steps, and resent until
confirmed. If another judge changed it in the meantime, their change wins. An
unconfirmed timer change doesn't survive a reload.


**Scores stay private until shared.** Wings only receive their own scores from
the server until the chair shares the dashboard.

**Rate limits** are 300 requests per minute per judge inside a room, so judges
on one venue Wi-Fi don't block each other, and 300 per IP for joining and the
lobby. Requests from inside rooms are also capped at 3000 per minute per IP, and
new rooms at 60 per IP in 10 minutes. See `api_limiter` and the limiters below it
in `server.py`.

**Rooms expire.** A room nobody has used for 90 days is deleted with everything
in it (`ROOM_MAX_AGE_DAYS` in `server.py`, also stated on `/datenschutz`). A
device that still has it open says so and keeps its own scores locally. Rooms
stored on a device stay there until the user deletes them via **Räume exportieren
/ importieren / löschen** below the lobby's room list. It opens a table to select
rooms in, which can then be deleted or exported to a file, including notes and
names. The same popup imports the rooms missing on a device from such a file. An
imported room first takes over the server's newer scores, if it still exists
there. Review `static/datenschutz.html` whenever what the server stores changes.

### Identity

Judges are keyed on a client-generated UUID in `localStorage`, ensuring
double names don't overwrite each others scores.

### Data model

```
rooms       (code PK, motion, spread_open, free_speakers, created_at, last_used_at,
             timer_*)
judges      (id PK, room_code, client_id, token, display_name, is_chair, hidden, joined_at)
scores      (judge_id, target, criterion, points, seq, updated_at, deleted,
             PRIMARY KEY (judge_id, target, criterion))
deductions  (room_code, speaker_idx, level, updated_at, PRIMARY KEY (room_code, speaker_idx))
exclusions  (judge_id, target, updated_at, PRIMARY KEY (judge_id, target))
offline_judges  (id PK, room_code, name, hidden, updated_at)
offline_scores  (offline_id, target, points, updated_at, PRIMARY KEY (offline_id, target))
```

`target` is `s0`–`s15` for speakers and `t0`/`t1` for teams. `s0`–`s3` are the
opening and supplementary speeches, `s4`–`s13` are reserved for free speakers, of
which the room shows the first `free_speakers` (0 to 10, 3 by default), and `s14`/`s15` are
the closing speeches. `criterion` is a rubric key (`spr`, `zfrag`, …). Deductions and
exclusions each have their own table; offline judges only have one sum per target.
The server stores single scores only: averages, spreads and totals are calculated
in the browser (`computeChairSummary()` in `static/app.js`). A speaker's total never
goes below 0 after deductions.

### Rubric

Everything format-specific is in constants near the top of `static/app.js`:
`SPEAKERS`, `CRITERIA`, `TEAMCATS`, `NOTEN` (the Notenskala) and `UMR` (the
Umrechnungstabelle from the OPD adjudication sheet). A rubric revision is an edit to
those constants and their names in `static/strings.de.js` and `static/strings.en.js`. Points are stored, translation to grades is calculated locally.

### Texts

Every text the app shows, including the rubric's names, is in
`static/strings.de.js`, a flat list of `"key": "text"` pairs. `app.js` looks
them up with `i18n(key, params)`, which fills `{placeholders}`; static texts in
`index.html` use `data-i18n`, `data-i18n-title`, `data-i18n-placeholder` and
`data-i18n-aria-label`. The Impressum and privacy pages are not part of this.

`static/strings.en.js` holds the English texts under the same keys; a missing key
falls back to German. The language is a per-device setting (default German),
chosen in the home screen's language tab (named in the other language, so
**Language** while the app is in German) or a room's settings, and
switching it reloads the page.

## Running the app

```bash
./run.sh                       # http://localhost:8000
```

Or with Docker:

```bash
docker build -t opd .
docker run -p 8000:8000 -v opd-data:/data opd
```

Or with Docker Compose (recommended):

copy `.env.example` to `.env` and fill in the
Impressum and privacy notice fields (required by german law), then:

```bash
docker compose up -d
```

`docker-compose.yml` expects an external Docker network to publish to
(default name `proxy`, override with `PROXY_NETWORK` in `.env`). The app
listens on `OPD_PORT` (default `8000`) and keeps its SQLite database in
the `opd_data` volume, so it survives container recreation.

Tests:

```bash
pip install -r requirements.txt
python3 test_sync.py    # server
python3 test_ui.py      # app in a headless Edge or Chrome
```

`test_ui.py` finds an installed Edge or Chrome by itself (or set `BROWSER` to its
path) and uses temporary databases. `python3 test_ui.py lobby timer` runs only the
topics with these words in their name. Both scripts also run on GitHub for every
push and pull request (`.github/workflows/tests.yml`).

### Serving the app over HTTPS

Not optional. `navigator.wakeLock` requires a secure context, so on plain HTTP
judges' phones will sleep mid-speech. `localhost` counts as secure for dev.

For a venue box on the local network, put Caddy in front:

```
jurier.example.org {
    reverse_proxy localhost:8000
}
```

Caddy handles the certificate and proxies websockets without extra config.

## Known limits

- **SQLite calls run inline in async handlers.** Could become an issue if the
  app is too widely used.
