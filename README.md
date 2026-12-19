# OPD Mittelmass: An offline compatible OPD judging web app

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-blue.svg)
![Docker](https://img.shields.io/badge/docker-ready-2496ED.svg?logo=docker&logoColor=white)
[![Android release](https://github.com/JKRPP/Mittelmass/actions/workflows/android-release.yml/badge.svg)](https://github.com/JKRPP/Mittelmass/actions/workflows/android-release.yml)
[![Latest release](https://img.shields.io/github/v/release/JKRPP/Mittelmass)](https://github.com/JKRPP/Mittelmass/releases/latest)
[![Last commit](https://img.shields.io/github/last-commit/JKRPP/Mittelmass)](https://github.com/JKRPP/Mittelmass/commits)

A judging app for OPD (Offene Parlamentarische Debatte) rounds: share links,
per-judge scoresheets, and a chair view that surfaces disagreement between
judges. A timer for all types of speeches is shared between all judges.
FastAPI + SQLite on the server, one static HTML/JS/CSS client.

## User perspective

Debates are judged in accordance with the [OPD Rules](https://www.streitkultur.net/debattieren/opd-service/),
in which points are given by several adjudicators to all elements of a debate
across a large number of categories. One judge is designated chair and
moderates the discussion. In the end, scores from all judges are averaged
to obtain the debates result.

### Basic procedure

1. The chair opens the site, enters their name, taps **Raum erstellen**.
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
of scores, consisting of four tabs:

- **Namen**: Entry of individual speaker names for better tracking in scoring
and discussions. Never shared with the server, only stored locally. Also lists
the jury, where chairs can add offline judges.

- **Reden**: Entry of individual speakers points using a school-grade layouted
number pad. Chairs can give deductions via buttons only available to them.

- **Team**: Entry of team points using the same layouted number pad. For fine
adjustment between grade levels, plus / minus buttons are available.

- **Übersicht**: A table giving the judge an overview over their individual
scores. Indicates if a speaker has recieved a deduction from a chair and
gives each teams total.

- **Chair**: A view for the chair to see the averaged result of the debate.
Speeches and team point categories are shown ordered by highest to lowest
spread, or in speaking order via the **Sortieren nach** toggle. Tapping an individual speech or category shows its breakdown by
judge and category. Also includes controls to make judges trainees or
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

The desktop app consists of four
screens that the user can switch through using the chrome bar on top, `alt`
+`1,2,3,4` to switch to a view directly or `pgup` / `pgdown` to cycle to the
previous/next tab:

- **Namen**: A menu to enter speaker names. Speaker names are never stored
or synced to the server and are only displayed to the user themselves for
tracking purposes.
- **Einzelreden**: One view for each individual speech, users can take notes
for each indivdual speaker category and give points. Notes are not synced to
the server and only saved in the users local storage. Users can switch to
notes for interactions from the opposing side quickly using `alt`+ `I`. Users
can switch between speeches by using either the arrow buttons on top or `alt` + `,` (previous) / `alt` + `.` (next speech).
- **Teampunkte**: A single view for both teams' team points with space for
notes. If a user swapped into interaction note-taking using `alt` + `I`, the
same shortcut can be used to switch back to the speech the user had just opened.
- **Komplette Wertung**: A table of all points accross the 59 categories. Users
can rapidly enter all their scores using the `tab` key on their keyboard. Chairs
can additionally click the dot labelled "Ab" to cycle between no deduction, small
deduction and big deduction for each speaker.
- **Allgemeine Notizen**: A space to place general notes about both teams in the
debate, does not affect scoring
- **Dashboard**: An overview for the chair to moderate the adjudication discussion.
Shows a column of the average score and spread for each speech and team point category
on the left, a column of the highest individual category spreads on the right and a large
column in the middle in which any speech or team point category selected on either column
can be inspected, showing each score from every judge. On the bottom, the complete ballot
as to be filled out and submitted to the tournament organizers can be seen live. Chairs can
unlock the dashboard view (minus the right column) for all other judges using
a button in the top chrome.
- **Offline-Jurierende**: If a user has added offline judges (judges not using the software)
via the chair or names view, they can add their complete scores in fields here. The cursor
moves on by itself once a score is complete, arrow keys move freely, and empty fields are tinted.
- **Export**: Judges can print their notes or save them as a PDF, or export all their points
and notes as plain text. The text can be copied or sent to mittelmass@krapp.io: the app opens
a mail in the judge's own mail app and copies the text, which is then pasted into the mail.
- **Opentab**: If the debate being judged is part of a tournament, the user can paste their
ballot url to automatically align and submit the ballot to opentab. Authentication tokens
are requested through the server via the users private url, but only ever stored in the users
browser memory. The Opentab function is only available to chairs. Connecting to Opentab
automatically fills free speaker names and enables dropdowns to select names as they appear
on Opentab.

The desktop version currently offers a bookmarklet to automatically export and
fill in the ballot in the Opentab software.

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
until the server confirms them.

**The timer is sent as a complete state**, not as single steps, and resent until
confirmed. If another judge changed it in the meantime, their change wins. An
unconfirmed timer change doesn't survive a reload.


**Scores stay private until shared.** Wings only receive their own scores from
the server until the chair shares the dashboard.

**Rate limits** are 300 requests per minute per judge inside a room, so judges
on one venue Wi-Fi don't block each other, and 300 per IP for joining and the
lobby. See "Rate limiting" in `server.py`.

**Rooms expire.** A room nobody has used for 90 days is deleted with everything
in it (`ROOM_MAX_AGE_DAYS` in `server.py`, also stated on `/datenschutz`). A
device that still has it open says so and keeps its own scores locally. Rooms
stored on a device stay there until the user deletes old or all rooms in the
lobby's room list. Review
`static/datenschutz.html` whenever what the server stores changes.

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
```

`target` is `s0`–`s8` for speakers and `t0`/`t1` for teams. `criterion` is a
rubric key (`spr`, `zfrag`, …). Deductions and exclusions each have their
own table. The chair view is a `GROUP BY target, criterion`.

### Rubric

Everything format-specific is in `RUBRIC`-style constants at the top of
`static/app.js`: speakers, criteria, team categories, the Notenskala, and the
Umrechnungstabelle from the OPD adjudication sheet. A rubric revision is an edit to
those constants. Points are stored, translation to grades is calculated locally.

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
(default name `proxy`, override with `PROXY_NETWORK` in `.env`. The app
listens on `OPD_PORT` (default `8000`) and keeps its SQLite database in
the `opd_data` volume, so it survives container recreation.

Tests:

```bash
pip install httpx
python3 test_sync.py
```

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
