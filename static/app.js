// Browser storage, first because the language choice is needed to look up any text
var LS = {
  get: function (k, d) {
    try {
      var v = localStorage.getItem(k);
      return v === null ? d : JSON.parse(v);
    } catch (e) {
      return d;
    }
  },
  // Returns whether it worked; storage can be full or blocked
  set: function (k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch (e) {
      return false;
    }
  },
  del: function (k) {
    try {
      localStorage.removeItem(k);
    } catch (e) {}
  },
};
// Chosen per device; texts not translated yet fall back to German
var LANG = LS.get("opd.lang", "de") === "en" ? "en" : "de";
var STRINGS =
  LANG === "en" ? Object.assign({}, STRINGS_DE, STRINGS_EN) : STRINGS_DE;
document.documentElement.lang = LANG;
// Text for key in the chosen language with its {name} placeholders filled from params; an unknown key shows as itself
function i18n(key, params) {
  var text = STRINGS[key];
  if (text === undefined) return key;
  return text.replace(/\{(\w+)\}/g, function (slot, name) {
    return params && params[name] !== undefined ? String(params[name]) : slot;
  });
}
// Appends a text with a DOM node in place of one {slot}, so a translation can move it within the sentence; params fill the others
function appendI18nWithNode(parent, key, slot, node, params) {
  var parts = i18n(key, params).split("{" + slot + "}");
  parent.appendChild(document.createTextNode(parts[0]));
  parent.appendChild(node);
  parent.appendChild(document.createTextNode(parts[1] || ""));
}
// Fills the static texts of index.html from their data-i18n* attributes
function applyStaticStrings() {
  [].forEach.call(document.querySelectorAll("[data-i18n]"), function (e) {
    e.textContent = i18n(e.getAttribute("data-i18n"));
  });
  ["title", "placeholder", "aria-label"].forEach(function (attr) {
    var source = "data-i18n-" + attr;
    [].forEach.call(
      document.querySelectorAll("[" + source + "]"),
      function (e) {
        e.setAttribute(attr, i18n(e.getAttribute(source)));
      },
    );
  });
}
applyStaticStrings();

var MAX_FREE_SPEAKERS = 10;
var FREE_START = 4;
var TEAMS = [i18n("team.gov"), i18n("team.opp")];
var SPEAKERS = (function () {
  function teamSpeech(speech, team) {
    return {
      label: i18n("speech.teamLabel", { speech: speech, team: TEAMS[team] }),
      team: team,
    };
  }
  var arr = [
    teamSpeech(i18n("speech.opening"), 0),
    teamSpeech(i18n("speech.opening"), 1),
    teamSpeech(i18n("speech.supplement"), 0),
    teamSpeech(i18n("speech.supplement"), 1),
  ];
  for (var i = 1; i <= MAX_FREE_SPEAKERS; i++) {
    arr.push({
      label: i18n("speech.freeLabel", { n: i, speech: i18n("speech.free") }),
      team: null,
    });
  }
  arr.push(teamSpeech(i18n("speech.closing"), 1));
  arr.push(teamSpeech(i18n("speech.closing"), 0));
  return arr;
})();
// Active free-speaker slots, set by the chair (default 3)
var freeSpeakerCount = 3;
// A stored or received count, or the default if there is none; 0 is a valid count
function freeCountOr3(n) {
  return typeof n === "number" ? n : 3;
}
function isActiveSpeaker(s) {
  if (s < FREE_START || s >= FREE_START + MAX_FREE_SPEAKERS) return true;
  return s - FREE_START < freeSpeakerCount;
}
function activeSpeakerIndices() {
  var out = [];
  for (var s = 0; s < SPEAKERS.length; s++) if (isActiveSpeaker(s)) out.push(s);
  return out;
}
function activeSpeakerCount() {
  return activeSpeakerIndices().length;
}
function activeOrdinal(s) {
  return activeSpeakerIndices().indexOf(s) + 1;
}
function nextActiveSpeaker(s) {
  for (var i = s + 1; i < SPEAKERS.length; i++)
    if (isActiveSpeaker(i)) return i;
  return -1;
}
function prevActiveSpeaker(s) {
  for (var i = s - 1; i >= 0; i--) if (isActiveSpeaker(i)) return i;
  return -1;
}
// Snaps cs onto the nearest active speaker after freeSpeakerCount changes
function snapToActiveSpeaker() {
  if (isActiveSpeaker(cs)) return;
  var p = prevActiveSpeaker(cs);
  cs = p !== -1 ? p : nextActiveSpeaker(cs);
}

// Timer rubric: duration and protected (no-interjection) [from, to) windows in ms;
// durationMs must match TIMER_DURATIONS_MS in server.py
var TIMER_TYPES = {
  team: {
    label: i18n("timer.typeTeam"),
    durationMs: 7 * 60 * 1000,
    protected: [
      [0, 60 * 1000],
      [6 * 60 * 1000, 7 * 60 * 1000],
    ],
  },
  ffr: {
    label: i18n("speech.free"),
    durationMs: 3 * 60 * 1000 + 30 * 1000,
    protected: [
      [0, 60 * 1000],
      [3 * 60 * 1000, 3 * 60 * 1000 + 30 * 1000],
    ],
  },
  reply: {
    label: i18n("timer.typeReply"),
    durationMs: 60 * 1000,
    protected: [[0, 60 * 1000]],
  },
  // Judges' deliberation: no protected windows or grace, just explicit 1x and 2x cues
  discussion: {
    label: i18n("timer.typeDiscussion"),
    durationMs: 20 * 60 * 1000,
    protected: [],
    signals: [
      { ms: 15 * 60 * 1000, times: 1 },
      { ms: 20 * 60 * 1000, times: 2 },
    ],
  },
};
var OVERDRAW_GRACE_MS = 15 * 1000;
// Every timer step in debate order: "s"+s for a speech, "r"+s for the reply to free speech s, then "discussion"
var TIMER_STEPS = (function () {
  var out = [];
  SPEAKERS.forEach(function (sp, s) {
    out.push("s" + s);
    if (sp.team === null) out.push("r" + s);
  });
  out.push("discussion");
  return out;
})();
function timerStepType(step) {
  if (step === "discussion") return "discussion";
  if (step.charAt(0) === "r") return "reply";
  return teamOf(+step.slice(1)) === null ? "ffr" : "team";
}
function timerStepLabel(step) {
  var type = timerStepType(step);
  if (type === "discussion") return TIMER_TYPES.discussion.label;
  var s = +step.slice(1);
  if (type === "reply") return i18n("timer.replyTo", { n: s - FREE_START + 1 });
  return SPEAKERS[s].label;
}
function isActiveTimerStep(step) {
  return step === "discussion" || isActiveSpeaker(+step.slice(1));
}
// First active step after the given one, or null after the last
function nextTimerStep(step) {
  for (var i = TIMER_STEPS.indexOf(step) + 1; i < TIMER_STEPS.length; i++)
    if (isActiveTimerStep(TIMER_STEPS[i])) return TIMER_STEPS[i];
  return null;
}
function teamOf(s) {
  return SPEAKERS[s].team;
}
// Accent class for a team index, including null (free speaker)
function teamClass(team) {
  return team === 0 ? "team-gov" : team === 1 ? "team-opp" : "team-free";
}
function setTeamAccent(card, team) {
  card.classList.remove("team-gov", "team-opp", "team-free");
  card.classList.add(teamClass(team));
}
var CRITERIA = [
  {
    key: "spr",
    label: i18n("criterion.spr"),
    short: i18n("criterion.sprShort"),
  },
  {
    key: "auf",
    label: i18n("criterion.auf"),
    short: i18n("criterion.aufShort"),
  },
  {
    key: "kon",
    label: i18n("criterion.kon"),
    short: i18n("criterion.konShort"),
  },
  {
    key: "sac",
    label: i18n("criterion.sac"),
    short: i18n("criterion.sacShort"),
  },
  {
    key: "urt",
    label: i18n("criterion.urt"),
    short: i18n("criterion.urtShort"),
  },
];
// .short is a compact name for tight spots, like CRITERIA's .short
var TEAMCATS = [
  {
    key: "eroef",
    label: i18n("speech.opening"),
    short: i18n("speech.openingShort"),
    max: 25,
    grp: i18n("teamgroup.strategy"),
  },
  {
    key: "ergae",
    label: i18n("speech.supplement"),
    short: i18n("speech.supplementShort"),
    max: 25,
    grp: i18n("teamgroup.strategy"),
  },
  {
    key: "schlu",
    label: i18n("speech.closing"),
    short: i18n("speech.closingShort"),
    max: 25,
    grp: i18n("teamgroup.strategy"),
  },
  {
    key: "zreden",
    label: i18n("teamcat.zreden"),
    short: i18n("teamcat.zredenShort"),
    max: 30,
    grp: i18n("teamgroup.interaction"),
  },
  {
    key: "zfrag",
    label: i18n("teamcat.zfrag"),
    short: i18n("teamcat.zfragShort"),
    max: 30,
    grp: i18n("teamgroup.interaction"),
  },
  {
    key: "zrufe",
    label: i18n("teamcat.zrufe"),
    short: i18n("teamcat.zrufeShort"),
    max: 15,
    grp: i18n("teamgroup.interaction"),
  },
  {
    key: "ueber",
    label: i18n("teamcat.ueber"),
    short: i18n("teamcat.ueberShort"),
    max: 50,
    grp: i18n("teamgroup.persuasion"),
  },
];
// TEAMCATS grouped by .grp, used by Schnelleingabe's Teampunkte header
var TEAMGROUPS_INFO = (function () {
  var groups = [];
  TEAMCATS.forEach(function (c, i) {
    var g = groups.filter(function (g) {
      return g.label === c.grp;
    })[0];
    if (!g) {
      g = { label: c.grp, cats: [] };
      groups.push(g);
    }
    g.cats.push(i);
  });
  return groups;
})();

var UMR = {
  20: [
    [15, 15],
    [25, 25],
    [30, 30],
    [50, 50],
  ],
  19: [
    [14, 14],
    [24, 24],
    [28, 29],
    [47, 49],
  ],
  18: [
    [14, 14],
    [22, 23],
    [27, 27],
    [44, 46],
  ],
  17: [
    [13, 13],
    [21, 21],
    [25, 26],
    [42, 43],
  ],
  16: [
    [12, 12],
    [20, 20],
    [24, 24],
    [39, 41],
  ],
  15: [
    [11, 11],
    [19, 19],
    [22, 23],
    [37, 38],
  ],
  14: [
    [11, 11],
    [17, 18],
    [21, 21],
    [34, 36],
  ],
  13: [
    [10, 10],
    [16, 16],
    [19, 20],
    [32, 33],
  ],
  12: [
    [9, 9],
    [15, 15],
    [18, 18],
    [29, 31],
  ],
  11: [
    [8, 8],
    [14, 14],
    [16, 17],
    [27, 28],
  ],
  10: [
    [8, 8],
    [12, 13],
    [15, 15],
    [24, 26],
  ],
  9: [
    [7, 7],
    [11, 11],
    [13, 14],
    [22, 23],
  ],
  8: [
    [6, 6],
    [10, 10],
    [12, 12],
    [19, 21],
  ],
  7: [
    [5, 5],
    [9, 9],
    [10, 11],
    [17, 18],
  ],
  6: [
    [5, 5],
    [7, 8],
    [9, 9],
    [14, 16],
  ],
  5: [
    [4, 4],
    [6, 6],
    [7, 8],
    [12, 13],
  ],
  4: [
    [3, 3],
    [5, 5],
    [6, 6],
    [9, 11],
  ],
  3: [
    [2, 2],
    [4, 4],
    [4, 5],
    [7, 8],
  ],
  2: [
    [2, 2],
    [2, 3],
    [3, 3],
    [4, 6],
  ],
  1: [
    [1, 1],
    [1, 1],
    [1, 2],
    [1, 3],
  ],
  0: [
    [0, 0],
    [0, 0],
    [0, 0],
    [0, 0],
  ],
};
var SCALEIDX = { 15: 0, 25: 1, 30: 2, 50: 3 };
var NOTEN = [
  {
    a: i18n("grade.perfect"),
    b: i18n("grade.perfectDesc"),
    cells: [19, 20],
    marks: [" ", " "],
  },
  {
    a: i18n("grade.excellent"),
    b: i18n("grade.excellentDesc"),
    cells: [16, 17, 18],
    marks: [" ", " ", " "],
  },
  {
    a: i18n("grade.veryGood"),
    b: i18n("grade.veryGoodDesc"),
    cells: [13, 14, 15],
    marks: ["1-", "1", "1+"],
  },
  {
    a: i18n("grade.good"),
    b: i18n("grade.goodDesc"),
    cells: [10, 11, 12],
    marks: ["2-", "2", "2+"],
  },
  {
    a: i18n("grade.solid"),
    b: i18n("grade.solidDesc"),
    cells: [7, 8, 9],
    marks: ["3-", "3", "3+"],
  },
  {
    a: i18n("grade.sufficient"),
    b: i18n("grade.sufficientDesc"),
    cells: [4, 5, 6],
    marks: ["4-", "4", "4+"],
  },
  {
    a: i18n("grade.poor"),
    b: i18n("grade.poorDesc"),
    cells: [1, 2, 3],
    marks: ["5-", "5", "5+"],
  },
  { a: i18n("grade.none"), b: "", cells: [0], marks: ["6"] },
];
var TOPROWS = 2;
var BOTTOMROWS = 1;

// Grade band name and mark for a 0-20 Notenskala value
function markOf(v) {
  for (var i = 0; i < NOTEN.length; i++) {
    var n = NOTEN[i],
      j = n.cells.indexOf(v);
    if (j >= 0) return { name: n.a, mark: n.marks[j] };
  }
  return { name: "", mark: "" };
}
// Point range [lo, hi] on a team category's scale for a 0-20 Notenskala value
function convert(v, max) {
  return max === 20 ? [v, v] : UMR[v][SCALEIDX[max]];
}
// Midpoint of a [lo, hi] range
function mid(r) {
  return Math.floor((r[0] + r[1]) / 2);
}
// 0-20 Notenskala value for points on a team category's scale, the reverse of convert()
function katOf(pts, max) {
  if (max === 20) return pts;
  var si = SCALEIDX[max];
  for (var v = 20; v >= 0; v--) {
    var r = UMR[v][si];
    if (pts >= r[0] && pts <= r[1]) return v;
  }
  return null;
}
// Grade mark (e.g. "2+") to 0-20 points, the reverse of markOf()
var GRADE_TO_POINTS = (function () {
  var map = {};
  NOTEN.forEach(function (n) {
    n.cells.forEach(function (v, j) {
      var mark = n.marks[j];
      if (mark && mark.trim()) map[mark] = v;
    });
  });
  return map;
})();
// Letters for the school grades 1-6, used by the "letters" grade mode
var GRADE_LETTERS = "ABCDEF";
// A 1-6 mark as the grade mode writes it, e.g. "2+" as "B+" for "letters"
function styledMark(mark, mode) {
  if (mode !== "letters") return mark;
  return mark.replace(/[1-6]/, function (d) {
    return GRADE_LETTERS.charAt(d - 1);
  });
}
// Grade mark shown in a grade-mode input; team categories go through katOf, ungraded bands show the number
function gradeMarkFor(v, mode, max) {
  if (v === null) return "";
  var kat = max && max !== 20 ? katOf(v, max) : v;
  var mk = markOf(kat).mark;
  return mk && mk.trim() ? styledMark(mk, mode) : String(v);
}
// 0-20 Notenskala value of a mark in either style, or undefined if it isn't a recognized mark
function markValue(mark) {
  return GRADE_TO_POINTS[
    mark.replace(/[A-F]/, function (l) {
      return GRADE_LETTERS.indexOf(l) + 1;
    })
  ];
}
// Typed grade mark to points, or undefined if it isn't a recognized mark
function pointsFromGrade(mark, max) {
  var v = markValue(mark);
  if (v === undefined) return undefined;
  return max && max !== 20 ? mid(convert(v, max)) : v;
}
function gradeHintText(v) {
  return v === null ? "–" : i18n("grade.pointsHint", { n: v });
}
// Suggests an average grade and points from the grades written in a team category's notes
var NOTE_GRADE_TOKEN_RE = /[1-6][+-]?/g;
var NOTE_LETTER_TOKEN_RE = /[A-F][+-]?/g;
function noteLetterTokens(text) {
  var tokens = [];
  NOTE_LETTER_TOKEN_RE.lastIndex = 0;
  var m;
  while ((m = NOTE_LETTER_TOKEN_RE.exec(text))) {
    var tok = m[0];
    var rest = text.slice(m.index + tok.length);
    if (/[A-Za-zÀ-ÿ0-9]/.test(text.charAt(m.index - 1))) continue; // Inside a word
    if (/^[A-Za-zÀ-ÿ0-9]/.test(rest)) continue; // Start of a word, e.g. "Example"
    if (tok.length === 1 && /^[.:)'’]/.test(rest)) continue; // List marker, e.g. "A)"
    tokens.push(tok);
  }
  return tokens;
}
function noteGradeTokens(text, mode) {
  if (mode === "letters") return noteLetterTokens(text);
  var tokens = [];
  NOTE_GRADE_TOKEN_RE.lastIndex = 0;
  var m;
  while ((m = NOTE_GRADE_TOKEN_RE.exec(text))) {
    var tok = m[0];
    var before = text.charAt(m.index - 1);
    var after = text.charAt(m.index + tok.length);
    if (/[0-9]/.test(before)) continue; // Part of a bigger number, e.g. "20"
    if (tok.length === 1 && /[0-9]/.test(after)) continue; // Also part of a bigger number
    if (after === "." || after === ":") continue; // List marker, e.g. "1."
    tokens.push(tok);
  }
  return tokens;
}
// With a topic, the short form for phones that starts with it
function noteGradeAverageHint(text, max, mode, topic) {
  var tokens = noteGradeTokens(text, mode);
  if (!tokens.length) return "";
  var sum = 0;
  tokens.forEach(function (tok) {
    sum += markValue(tok);
  });
  var avg = Math.round(sum / tokens.length);
  var mark = markOf(avg).mark;
  var pts = mid(convert(avg, max));
  var params = {
    topic: topic,
    grade: mark && mark.trim() ? styledMark(mark, mode) : avg,
    points: pts,
  };
  var hint = topic
    ? i18n("grade.notesAverageShort", params)
    : i18n("grade.notesAverage", params);
  // A bare letter may just be a word ("A good point"), so say that it counts
  var bare = tokens.filter(function (tok, i) {
    return /^[A-F]$/.test(tok) && tokens.indexOf(tok) === i;
  });
  if (!bare.length) return hint;
  return (
    hint +
    " - " +
    (bare.length === 1
      ? i18n("grade.notesLetterOne", { letter: bare[0] })
      : i18n("grade.notesLetterMany", { letters: bare.sort().join(", ") }))
  );
}
// Escapes user-typed text for the result tables built as HTML strings
function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
// Number of cells in a complete Wertung for the room's current FFR count
function expectedCellCount() {
  return (
    activeSpeakerCount() * CRITERIA.length + TEAMS.length * TEAMCATS.length
  );
}
// Highest reachable team score
var TEAM_MAX = TEAMCATS.reduce(function (a, c) {
  return a + c.max;
}, 0);
function labelOf(target, criterion) {
  if (target[0] === "s") {
    var s = speakerLabel(+target.slice(1));
    if (criterion === "abz") return s + " - " + i18n("deduction.title");
    for (var i = 0; i < CRITERIA.length; i++)
      if (CRITERIA[i].key === criterion) return s + " - " + CRITERIA[i].label;
  } else {
    var t = TEAMS[+target.slice(1)];
    if (criterion === "abz") return t + " - " + i18n("deduction.title");
    for (var j = 0; j < TEAMCATS.length; j++)
      if (TEAMCATS[j].key === criterion) return t + " - " + TEAMCATS[j].label;
  }
  return target + "/" + criterion;
}

// Storage and sync
function uuid() {
  if (crypto && crypto.randomUUID) return crypto.randomUUID();
  return (
    "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 12)
  );
}
var CLIENT_ID = LS.get("opd.client_id", null);
if (!CLIENT_ID) {
  CLIENT_ID = uuid();
  LS.set("opd.client_id", CLIENT_ID);
}

// pushState throws a SecurityError on file:// pages (a saved copy), and the URL is only a nicety, so never let it fail the caller
function setHistoryUrl(method, state, url) {
  if (!history[method]) return;
  try {
    history[method](state, "", url);
  } catch (e) {}
}

// Offline room codes only use characters server codes never contain (see new_code() in server.py), so they can't collide
var OFFLINE_CODE_ALPHABET = "BILOSZ01258";
function genOfflineCode() {
  var code;
  do {
    code = "";
    for (var i = 0; i < 4; i++) {
      code += OFFLINE_CODE_ALPHABET.charAt(
        Math.floor(Math.random() * OFFLINE_CODE_ALPHABET.length),
      );
    }
  } while (LS.get("opd.session." + code, null));
  return code;
}

var ME = null; // {code, token, judge_id, name, is_chair}
var mine = {}; // "target|criterion" -> points (own scores, authoritative locally)
var peers = {}; // judge_id -> {name,is_chair,hidden,filled,online}
var remote = {}; // judge_id -> {"target|criterion": points}
// Cells cleared here, so a snapshot requested before that can't bring them back (see resync())
var clearedCells = {};
var queue = {}; // "target|criterion" -> {target,criterion,points,seq}
var seq = 0;
// Blatt's local-only notes, keyed "s{s}|{groupKey}" (Sac and Urt share one)
var notes = {};
var notesSaveTimer = null;
// Local-only speaker names, keyed "s{s}"
var speakerNames = {};
var namesSaveTimer = null;
// Chair-only OpenTab state, browser-local and per room; judgeMap maps adjudicator uuids to room judge ids ("off:<id>" if offline)
var otState = {
  debateId: "",
  tournamentId: "",
  ballot: null,
  judgeMap: {},
  // OpenTab member uuid per team-speech slot (0-3), sent as speeches[].speaker on submission
  teamSpeakerUuid: {},
};
var otSaveTimer = null;
function saveOtState() {
  clearTimeout(otSaveTimer);
  otSaveTimer = setTimeout(function () {
    saveRoomData("opentab", otState);
  }, 150);
}
// OpenTab registration tokens by tournament_id, shared across rooms so later rounds reuse them
function otLoadTokens() {
  return LS.get("opd.opentab.tokens", {}) || {};
}
function otSaveToken(tournamentId, token) {
  var all = otLoadTokens();
  all[tournamentId] = token;
  LS.set("opd.opentab.tokens", all);
}
function otForgetToken(tournamentId) {
  var all = otLoadTokens();
  delete all[tournamentId];
  LS.set("opd.opentab.tokens", all);
}
// Tournaments registered on this device by tournament_id: {apiBase, participantId, added, name, person, rounds, nextRound, ballots, loaded}
function otLoadTournaments() {
  return LS.get("opd.opentab.tournaments", {}) || {};
}
function otSaveTournament(tournamentId, changes) {
  var all = otLoadTournaments();
  all[tournamentId] = Object.assign({}, all[tournamentId], changes);
  LS.set("opd.opentab.tournaments", all);
}
function otForgetTournament(tournamentId) {
  var all = otLoadTournaments();
  delete all[tournamentId];
  LS.set("opd.opentab.tournaments", all);
  otForgetToken(tournamentId);
}
// Keeps a registration's token and lists its tournament in the lobby
function otSaveRegistration(apiBase, reg) {
  otSaveToken(reg.tournament_id, reg.token);
  if (!reg.participant_id) return;
  otSaveTournament(reg.tournament_id, {
    apiBase: apiBase,
    participantId: reg.participant_id,
    added: Date.now(),
  });
}
// Ties a room to an OpenTab debate before it is opened; loadLocal() fills in the missing fields
function otLinkRoom(code, link) {
  var key = "opd.opentab." + code;
  if (!link || (LS.get(key, null) || {}).debateId) return;
  LS.set(key, link);
  if (link.ballot)
    LS.set(
      "opd.names." + code,
      Object.assign(
        LS.get("opd.names." + code, {}) || {},
        otFreeNames(link.ballot),
      ),
    );
}
// Code of the room on this device that belongs to an OpenTab debate, or null; the most recently opened one wins
function otRoomForDebate(debateId) {
  var lastOpened = {};
  (LS.get("opd.recent", []) || []).forEach(function (r) {
    lastOpened[r.code] = r.ts;
  });
  var codes = [];
  try {
    Object.keys(localStorage).forEach(function (k) {
      var m = k.match(/^opd\.opentab\.([A-Z0-9]{4})$/);
      if (m) codes.push(m[1]);
    });
  } catch (e) {}
  codes = codes.filter(function (code) {
    return (
      (LS.get("opd.opentab." + code, null) || {}).debateId === debateId &&
      (LS.get("opd.session." + code, null) || {}).token
    );
  });
  codes.sort(function (a, b) {
    return (lastOpened[b] || 0) - (lastOpened[a] || 0);
  });
  return codes[0] || null;
}
// Tournament of a pasted ballot URL without a saved token, so the view shows the registration step (never persisted)
var otPendingTournamentId = null;
var otPendingDebateId = null;
// API base of the OpenTab server the pending ballot URL came from
var otPendingApiBase = null;
var ws = null,
  wsTries = 0,
  wsTimer = null,
  flushTimer = null;
var online = false,
  pending = 0;

// Room-wide debate timer anchored to the server clock; startedAt is in server epoch seconds, null unless running
var timer = {
  type: null, // null | "team" | "ffr" | "reply" | "discussion"
  step: null, // One of TIMER_STEPS, the upcoming one while idle; null if unknown (set by an older app.js)
  status: "idle", // idle | running | paused
  durationMs: 0,
  elapsedMs: 0,
  startedAt: null,
};
var serverTimeOffsetMs = 0;
// updated_at of the last server timer state applied here
var timerSeenAt = 0;
// Own timer change not yet confirmed; timerRev counts them, to notice one made while a push is under way
var timerUnsent = false,
  timerRev = 0,
  timerInFlight = false;
// Signal thresholds (ms into the speech) that already rang, so repaints and pause/resume don't ring again
var timerFired = {};
var timerAudioCtx = null;
// Cached .bar widget children, so the 250ms repaint only rewrites text
var timerWidgetParts = null;

// Score map key for a target and criterion
function kk(t, c) {
  return t + "|" + c;
}
function saveLocal() {
  if (!ME) return;
  LS.set("opd.seq", seq);
  saveRoomData("scores", mine);
  saveRoomData("queue", queue);
}
function loadLocal() {
  mine = LS.get("opd.scores." + ME.code, {}) || {};
  queue = LS.get("opd.queue." + ME.code, {}) || {};
  seq = LS.get("opd.seq", 0) || 0;
  var room = LS.get("opd.room." + ME.code, null) || {};
  offlineJudges = room.judges || {};
  offlineScores = room.scores || {};
  deductions = room.deductions || {};
  myExclusions = room.exclusions || {};
  remoteExclusions[ME.judge_id] = Object.assign({}, myExclusions);
  freeSpeakerCount = freeCountOr3(room.freeSpeakers);
  roomQueue = room.queue || [];
  roomInFlight = null;
  roomAcked = [];
  applyRoomOps(roomQueue); // Unsent changes not saved above, e.g. the shared dashboard
  clearedCells = {};
  Object.keys(queue).forEach(function (k) {
    if (queue[k].points === null) clearedCells[k] = true;
  });
  notes = LS.get("opd.notes." + ME.code, {}) || {};
  speakerNames = LS.get("opd.names." + ME.code, {}) || {};
  otState = LS.get("opd.opentab." + ME.code, null) || {};
  otState.debateId = otState.debateId || "";
  otState.tournamentId = otState.tournamentId || "";
  otState.ballot = otState.ballot || null;
  otState.judgeMap = otState.judgeMap || {};
  otState.teamSpeakerUuid = otState.teamSpeakerUuid || {};
  // Connections saved before multi-server support were all to debateresult.com
  otState.apiBase = otState.apiBase || OPENTAB_DEFAULT_API;
  // Don't let a pending registration step leak in from a previously open room
  otPendingTournamentId = null;
  otPendingDebateId = null;
  otPendingApiBase = null;
}
function getName(s) {
  return speakerNames["s" + s] || "";
}
function setName(s, text) {
  speakerNames["s" + s] = text;
  clearTimeout(namesSaveTimer);
  namesSaveTimer = setTimeout(function () {
    saveRoomData("names", speakerNames);
  }, 300);
}
// SPEAKERS[s].label with the typed speaker name appended in parentheses
function speakerLabel(s) {
  var nm = getName(s);
  return SPEAKERS[s].label + (nm ? " (" + nm + ")" : "");
}
function noteKey(s, groupKey) {
  return "s" + s + "|" + groupKey;
}
function getNote(s, groupKey) {
  return notes[noteKey(s, groupKey)] || "";
}
function setNote(s, groupKey, text) {
  notes[noteKey(s, groupKey)] = text;
  clearTimeout(notesSaveTimer);
  notesSaveTimer = setTimeout(function () {
    saveRoomData("notes", notes);
  }, 300);
}
function teamNoteKey(t, groupKey) {
  return "t" + t + "|" + groupKey;
}
function getTeamNote(t, groupKey) {
  return notes[teamNoteKey(t, groupKey)] || "";
}
function setTeamNote(t, groupKey, text) {
  notes[teamNoteKey(t, groupKey)] = text;
  clearTimeout(notesSaveTimer);
  notesSaveTimer = setTimeout(function () {
    saveRoomData("notes", notes);
  }, 300);
}

// Everything stored per room, as "opd.<kind>.<code>"
var ROOM_LS_KINDS = [
  "session",
  "scores",
  "queue",
  "room",
  "notes",
  "names",
  "opentab",
  "view",
  "dashboardView",
];
// Forgets a room on this device, including its entry in the recent list
function deleteStoredRoom(code) {
  ROOM_LS_KINDS.forEach(function (kind) {
    LS.del("opd." + kind + "." + code);
  });
  LS.set(
    "opd.recent",
    (LS.get("opd.recent", []) || []).filter(function (r) {
      return r.code !== code;
    }),
  );
}
// Whether the open room's latest state couldn't be stored; the notice shows once per visit
var saveFailed = false,
  saveFailNotified = false;
function setSaveFailed(failed) {
  if (failed === saveFailed) return;
  saveFailed = failed;
  paintBar();
  if (failed && !saveFailNotified) {
    saveFailNotified = true;
    openInfoModal(i18n("room.saveFailedTitle"), i18n("room.saveFailedText"));
  }
}
// Stores one part of the open room; after a failure every part is retried, as any of them may be outdated
function saveRoomData(kind, value) {
  if (!ME) return;
  var ok = LS.set("opd." + kind + "." + ME.code, value);
  if (!ok || saveFailed) setSaveFailed(!saveWholeRoom());
}
// Returns whether every part was stored; only valid once loadLocal() has run
function saveWholeRoom() {
  var parts = {
    session: ME,
    scores: mine,
    queue: queue,
    room: roomState(),
    notes: notes,
    names: speakerNames,
    opentab: otState,
  };
  var ok = LS.set("opd.seq", seq);
  Object.keys(parts).forEach(function (kind) {
    if (!LS.set("opd." + kind + "." + ME.code, parts[kind])) ok = false;
  });
  return ok;
}

// OpenTab judge-ballot API (see JUDGE_BALLOT_API.md)

// Judge-facing OpenTab host to API base; must match OPENTAB_ALLOWED_HOSTS in server.py, which keeps the proxy from being an open relay
var OPENTAB_SERVERS = {
  "tabs.debateresult.com": "https://api.debateresult.com",
  "tabs.opentab2.limperg.de": "https://api.opentab2.limperg.de",
};
var OPENTAB_DEFAULT_API = "https://api.debateresult.com";
// API base for a pasted OpenTab URL, or null for an unknown host
function otApiBaseFor(url) {
  try {
    var host = new URL(url).hostname.toLowerCase();
    return Object.prototype.hasOwnProperty.call(OPENTAB_SERVERS, host)
      ? OPENTAB_SERVERS[host]
      : null;
  } catch (e) {
    return null;
  }
}
function otUnknownServerMsg(url) {
  var host = "";
  try {
    host = new URL(url).hostname;
  } catch (e) {}
  return i18n(
    host ? "opentab.errUnknownServerHost" : "opentab.errUnknownServer",
    { host: host, servers: Object.keys(OPENTAB_SERVERS).join(", ") },
  );
}
// The registration secret is the last path segment of the judge's private ballot URL
function otExtractSecret(url) {
  try {
    var parts = new URL(url).pathname.split("/").filter(Boolean);
    return parts.length ? parts[parts.length - 1] : "";
  } catch (e) {
    return "";
  }
}
function otExtractDebateId(url) {
  var m = String(url).match(
    /\/debate\/([0-9a-fA-F-]{8}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{12})/,
  );
  return m ? m[1] : "";
}
function otExtractTournamentId(url) {
  var m = String(url).match(
    /\/tournament\/([0-9a-fA-F-]{8}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{4}-[0-9a-fA-F-]{12})/,
  );
  return m ? m[1] : "";
}
// OpenTab requests go through our /opentab/proxy, since OpenTab's CORS disallows the Authorization header;
// non-2xx responses and missing fields throw instead of being guessed at.
// The lobby has no room to authorize with and uses a proxy limited to registering and reading
function otRequest(method, url, body, token) {
  var proxy =
    ME && ME.is_chair && !ME.pendingCreate
      ? "/api/rooms/" + ME.code + "/opentab/proxy?token=" + ME.token
      : "/api/opentab/proxy";
  return fetch(proxy, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      method: method,
      url: url,
      body: body === undefined ? null : body,
      bearer: token || null,
    }),
  }).then(function (resp) {
    if (!resp.ok) {
      return resp.text().then(function (text) {
        throw new Error(
          i18n("opentab.errProxy", { status: resp.status, message: text }),
        );
      });
    }
    return resp.json().then(function (envelope) {
      var status = envelope.status;
      var data = envelope.data;
      if (status < 200 || status >= 300) {
        var msg = (data && data.message) || JSON.stringify(data) || status;
        var err = new Error(
          i18n("opentab.errApi", { status: status, message: msg }),
        );
        err.otStatus = status;
        throw err;
      }
      return data;
    });
  });
}
function otRegister(apiBase, secret) {
  return otRequest("POST", apiBase + "/api/register", {
    secret: secret,
    link_current_user: false,
  }).then(function (data) {
    if (!data || !data.token || !data.tournament_id) {
      throw new Error(i18n("opentab.errResponse", { path: "/api/register" }));
    }
    return data;
  });
}
function otGetParticipant(apiBase, token, participantId) {
  return otRequest(
    "GET",
    apiBase + "/api/participant/" + participantId,
    undefined,
    token,
  ).then(function (data) {
    if (!data || !Array.isArray(data.rounds)) {
      throw new Error(
        i18n("opentab.errResponse", { path: "/api/participant/:id" }),
      );
    }
    return data;
  });
}
function otGetDebate(apiBase, token, debateId) {
  return otRequest(
    "GET",
    apiBase + "/api/debate/" + debateId,
    undefined,
    token,
  ).then(function (data) {
    if (!data || !data.ballot) {
      throw new Error(i18n("opentab.errResponse", { path: "/api/debate/:id" }));
    }
    return data.ballot;
  });
}
function otSubmit(apiBase, token, debateId, ballot) {
  return otRequest(
    "POST",
    apiBase + "/api/debate/" + debateId + "/submissions",
    { ballot: ballot },
    token,
  ).then(function (data) {
    if (!data || !data.submission_id) {
      throw new Error(i18n("opentab.errResponse", { path: "/submissions" }));
    }
    return data;
  });
}

// Saves locally first, then pushes; null clears the cell instead of storing a 0 that others would count
function write(target, criterion, points) {
  var k = kk(target, criterion);
  if (!remote[ME.judge_id]) remote[ME.judge_id] = {};
  if (points === null) {
    delete mine[k];
    delete remote[ME.judge_id][k];
    clearedCells[k] = true;
  } else {
    delete clearedCells[k];
    mine[k] = points;
    remote[ME.judge_id][k] = points;
  }
  seq += 1;
  // Keyed by cell, so a long offline period queues at most one entry per cell
  queue[k] = {
    target: target,
    criterion: criterion,
    points: points,
    seq: seq,
  };
  saveLocal();
  touchRecentRoom();
  scheduleFlush(150);
}

function scheduleFlush(ms) {
  if (flushTimer) return;
  flushTimer = setTimeout(function () {
    flushTimer = null;
    flush();
  }, ms);
}

// Unconfirmed changes: own scores, the room queue and the timer
function pendingCount() {
  return Object.keys(queue).length + roomQueue.length + (timerUnsent ? 1 : 0);
}
// fetch() that gives up after 15s, since a hung request would block whatever waits for it
function fetchWithTimeout(url, opts) {
  var abort = window.AbortController ? new AbortController() : null;
  if (abort) opts.signal = abort.signal;
  var abortTimer = setTimeout(function () {
    if (abort) abort.abort();
  }, 15000);
  return fetch(url, opts).then(
    function (r) {
      clearTimeout(abortTimer);
      return r;
    },
    function (err) {
      clearTimeout(abortTimer);
      throw err;
    },
  );
}
// Whether the server refused a change for good, e.g. as the judge was removed on another device; retrying would block the queue
function isRejected(r) {
  return [400, 403, 404, 422].indexOf(r.status) !== -1;
}
// Stops syncing once the server no longer knows the room (deleted, or its code reused); everything entered stays on the device
function checkRoomGone(r, session) {
  if (r.status !== 401 || ME !== session || ME.gone) return;
  ME.gone = true;
  if (ws) ws.close();
  online = false;
  paintBar();
  openInfoModal(i18n("room.goneTitle"), i18n("room.goneText"));
}
// A refused change is already applied here, so say so and go back to the server's state
function handleRejected() {
  openInfoModal(null, i18n("status.rejected"));
  resync();
}
// Pushes queued score writes to the server
function flush() {
  if (!ME || ME.gone) return;
  flushRoomOps();
  flushTimerState();
  var keys = Object.keys(queue);
  if (!keys.length) {
    pending = pendingCount();
    paintBar();
    return;
  }
  pending = pendingCount();
  paintBar();
  if (ME.pendingCreate) return; // Offline room, nothing to push to yet
  var batch = keys.slice(0, 200).map(function (k) {
    return queue[k];
  });
  var session = ME;
  fetch(
    "/api/rooms/" + ME.code + "/patches?token=" + encodeURIComponent(ME.token),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patches: batch }),
    },
  )
    .then(function (r) {
      checkRoomGone(r, session);
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    })
    .then(function () {
      batch.forEach(function (p) {
        var k = kk(p.target, p.criterion);
        // Only clear if the cell hasn't been edited again since sending
        if (queue[k] && queue[k].seq === p.seq) delete queue[k];
      });
      saveLocal();
      pending = pendingCount();
      paintBar();
      if (Object.keys(queue).length) scheduleFlush(200);
    })
    .catch(function () {
      pending = pendingCount();
      paintBar();
      scheduleFlush(3000); // Retry after a failed sync
    });
}

// Debate timer

// Per-device mute, never synced, so only one device in the room rings the bell
function timerMuted() {
  return !!LS.get("opd.timerMuted", false);
}
function toggleTimerMuted() {
  LS.set("opd.timerMuted", !timerMuted());
  paintTimer();
}

// Per-device display choice: count up from 0 (default) or down from the duration
function timerCountUp() {
  return LS.get("opd.timerCountUp", true) !== false;
}
// The ms value to render, given the count direction
function timerDisplayMs(elapsedMs, durationMs) {
  return timerCountUp() ? elapsedMs : durationMs - elapsedMs;
}

// Per-device bell voice, since whoever holds the bell picks what carries best in their room
function bellVoice() {
  return LS.get("opd.bellVoice", "hoch") === "tief" ? "tief" : "hoch";
}

// Created and resumed inside a user gesture so autoplay policies don't block the bell
function timerAudioCtx_() {
  if (!timerAudioCtx) {
    try {
      timerAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) {
      return null;
    }
  }
  if (timerAudioCtx.state === "suspended") {
    timerAudioCtx.resume().catch(function () {});
  }
  return timerAudioCtx;
}
// The two bell voices: sine partials with fast attack and exponential decay plus a noise strike;
// "hoch" is short and bright, "tief" rings longer for big halls
var BELL_VOICES = {
  hoch: {
    label: i18n("timer.bellHigh"),
    fundamental: 1630,
    partials: [
      { ratio: 1, gain: 1 },
      { ratio: 2, gain: 0.37 },
      { ratio: 3, gain: 0.24 },
    ],
    gapSec: 0.38, // Between successive rings of a 2x/3x signal
    attackSec: 0.005,
    decaySec: 0.9,
    gain: 0.9,
    bite: 0, // Square-wave blend at the fundamental; 0 = none
    noiseSec: 0.012,
    noiseGain: 0.19,
  },
  tief: {
    label: i18n("timer.bellLow"),
    fundamental: 420,
    partials: [
      { ratio: 1, gain: 1 },
      { ratio: 2, gain: 0.21 },
    ],
    gapSec: 0.31,
    attackSec: 0.004,
    decaySec: 2.12,
    gain: 0.85,
    bite: 0.02,
    noiseSec: 0.03,
    noiseGain: 0.19,
  },
};
function playBellTones(times) {
  var ctx = timerAudioCtx_();
  if (!ctx) return;
  var v = BELL_VOICES[bellVoice()];
  for (var i = 0; i < times; i++) {
    var t0 = ctx.currentTime + i * v.gapSec;
    var end = t0 + v.attackSec + v.decaySec + 0.05;

    var master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, t0);
    master.gain.exponentialRampToValueAtTime(v.gain, t0 + v.attackSec);
    master.gain.exponentialRampToValueAtTime(
      0.0001,
      t0 + v.attackSec + v.decaySec,
    );
    master.connect(ctx.destination);

    v.partials.forEach(function (p) {
      var osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = v.fundamental * p.ratio;
      var g = ctx.createGain();
      g.gain.value = p.gain;
      osc.connect(g);
      g.connect(master);
      osc.start(t0);
      osc.stop(end);
    });

    if (v.bite > 0) {
      var bite = ctx.createOscillator();
      bite.type = "square";
      bite.frequency.value = v.fundamental;
      var biteGain = ctx.createGain();
      biteGain.gain.value = v.bite;
      bite.connect(biteGain);
      biteGain.connect(master);
      bite.start(t0);
      bite.stop(end);
    }

    var bufferSize = Math.round(ctx.sampleRate * v.noiseSec);
    var buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    var data = buffer.getChannelData(0);
    for (var n = 0; n < bufferSize; n++) data[n] = Math.random() * 2 - 1;
    var noise = ctx.createBufferSource();
    noise.buffer = buffer;
    var noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(v.noiseGain, t0);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t0 + v.noiseSec);
    noise.connect(noiseGain);
    noiseGain.connect(master);
    noise.start(t0);
  }
}
// Rings `times` bell tones in a row; muted devices stay silent
function ringBell(times) {
  if (timerMuted()) return;
  playBellTones(times);
}
function testBell() {
  playBellTones(1);
}

// Elapsed ms in the current speech from the last server state and clock offset, so it never drifts
function timerElapsedMs() {
  if (!timer.type) return 0;
  var e = timer.elapsedMs || 0;
  if (timer.status === "running" && timer.startedAt) {
    e += Date.now() + serverTimeOffsetMs - timer.startedAt * 1000;
  }
  return e;
}
// Signal instants (ms) and ring counts for a timer type; Zwischenrede only gets the 2x/3x signals
function timerSignalPoints(type) {
  var t = TIMER_TYPES[type];
  if (!t) return [];
  // An explicit signals list (Jurierdiskussion) replaces the speech pattern
  if (t.signals) return t.signals;
  var pts = [];
  if (t.protected.length === 2) {
    pts.push({ ms: t.protected[0][1], times: 1 }); // Open window starts
    pts.push({ ms: t.protected[1][0], times: 1 }); // Open window ends
  }
  pts.push({ ms: t.durationMs, times: 2 }); // Nominal time ends
  pts.push({ ms: t.durationMs + OVERDRAW_GRACE_MS, times: 3 }); // Grace ends
  return pts;
}
function timerStateClass(type, elapsedMs) {
  var d = TIMER_TYPES[type].durationMs;
  if (elapsedMs >= d + OVERDRAW_GRACE_MS) return "danger";
  if (elapsedMs >= d - 30000) return "warn";
  return "live";
}
function fmtTimerClock(ms) {
  var neg = ms < 0;
  var s = Math.floor(Math.abs(ms) / 1000);
  var m = Math.floor(s / 60);
  s = s % 60;
  return (neg ? "+" : "") + m + ":" + (s < 10 ? "0" : "") + s;
}
// The modal's signal rail runs to the end of the overdraw grace so every mark is visible
function timerBarMax(type) {
  var t = TIMER_TYPES[type];
  var max = t.durationMs + OVERDRAW_GRACE_MS;
  timerSignalPoints(type).forEach(function (sig) {
    if (sig.ms > max) max = sig.ms;
  });
  return max;
}

// Updates the server clock offset; an unconfirmed start was measured with the old one, so it moves along
function syncServerClock(serverTime) {
  var old = serverTimeOffsetMs;
  serverTimeOffsetMs = serverTime * 1000 - Date.now();
  if (timerUnsent && timer.startedAt)
    timer.startedAt += (serverTimeOffsetMs - old) / 1000;
}
// Applies a server timer payload (snapshot, broadcast or answer) and rebuilds fired signals from the actual elapsed time,
// since this also runs on every resync
function applyTimerState(t) {
  if ((t.updated_at || 0) <= timerSeenAt) return; // Known already, or requested before a newer change
  // An own older change must not undo an unconfirmed one, but someone else's newer change wins, as in set_timer in server.py
  if (timerUnsent && t.updated_by === ME.judge_id) return;
  timerUnsent = false;
  timerSeenAt = t.updated_at;
  timer = {
    type: t.type || null,
    step: t.step || null,
    status: t.status || "idle",
    durationMs: t.duration_ms || 0,
    elapsedMs: t.elapsed_ms || 0,
    startedAt: t.started_at || null,
  };
  rebuildTimerFired();
  paintTimer();
  refreshTimerModalControls();
}
// Index of the 3x repeat after the overdraw grace (one every OVERDRAW_GRACE_MS), or -1 before the first;
// discussion never repeats
function overtimeIntervalIndex(type, elapsedMs) {
  var t = TIMER_TYPES[type];
  if (!t || t.signals) return -1;
  var sinceGraceEnd = elapsedMs - (t.durationMs + OVERDRAW_GRACE_MS);
  if (sinceGraceEnd < OVERDRAW_GRACE_MS) return -1;
  return Math.floor(sinceGraceEnd / OVERDRAW_GRACE_MS) - 1;
}
// Marks every past signal as rung; a threshold moved back into the future rings again
function rebuildTimerFired() {
  timerFired = {};
  if (!timer.type) return;
  var elapsed = timerElapsedMs();
  timerSignalPoints(timer.type).forEach(function (sig) {
    if (elapsed >= sig.ms) timerFired[sig.ms] = true;
  });
  timerFired.overtimeIdx = overtimeIntervalIndex(timer.type, elapsed);
}
function setTimerStep(step) {
  timer.step = step;
  timer.type = timerStepType(step);
  timer.durationMs = TIMER_TYPES[timer.type].durationMs;
}
// Applies an action instantly, also offline; returns whether it changed anything
function applyTimerActionLocally(action, extra) {
  var nowServer = (Date.now() + serverTimeOffsetMs) / 1000;
  if (action === "start") {
    timer = { status: "running", elapsedMs: 0, startedAt: nowServer };
    setTimerStep(extra.step);
  } else if (action === "switch") {
    // Corrects the speech and keeps the clock; rebuildTimerFired() below keeps past signals silent
    setTimerStep(extra.step);
  } else if (action === "pause") {
    if (timer.status !== "running") return false;
    timer.elapsedMs = timerElapsedMs(); // Before startedAt is cleared
    timer.startedAt = null;
    timer.status = "paused";
  } else if (action === "resume") {
    if (timer.status !== "paused") return false;
    timer.startedAt = nowServer;
    timer.status = "running";
  } else if (action === "reset") {
    // Past half its time a speech counts as held, so the next one is up; before that it was a false start
    if (timer.step && timerElapsedMs() >= timer.durationMs / 2)
      setTimerStep(nextTimerStep(timer.step) || timer.step);
    timer.elapsedMs = 0;
    timer.startedAt = null;
    timer.status = "idle";
  } else if (action === "adjust") {
    if (!timer.type) return false;
    if (timer.status === "running") {
      // Moving startedAt earlier adds elapsed time; capped so it never goes below zero
      timer.startedAt = Math.min(
        timer.startedAt - extra.delta_ms / 1000,
        nowServer + timer.elapsedMs / 1000,
      );
    } else {
      timer.elapsedMs = Math.max(0, timer.elapsedMs + extra.delta_ms);
    }
  } else {
    return false;
  }
  rebuildTimerFired();
  paintTimer();
  refreshTimerModalControls();
  return true;
}
// Local-first like write(): apply now, push after
function timerActionRequest(action, extra) {
  if (!ME || !applyTimerActionLocally(action, extra)) return;
  timerUnsent = true;
  timerRev++;
  pending = pendingCount();
  paintBar();
  flushTimerState();
}
// Pushes the complete timer state rather than the action, so a retry can't apply twice or start the clock late
function flushTimerState() {
  if (!ME || ME.pendingCreate || ME.gone || !timerUnsent || timerInFlight)
    return;
  var session = ME;
  var rev = timerRev;
  var elapsed = timerElapsedMs();
  timerInFlight = true;
  fetchWithTimeout(
    "/api/rooms/" + ME.code + "/timer?token=" + encodeURIComponent(ME.token),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "set",
        type: timer.type,
        step: timer.step,
        status: timer.status,
        elapsed_ms: Math.max(0, Math.round(elapsed)),
        started_at: (Date.now() + serverTimeOffsetMs - elapsed) / 1000,
        base: Math.max(0, timerSeenAt),
      }),
    },
  )
    .then(function (r) {
      checkRoomGone(r, session);
      if (isRejected(r)) return null;
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    })
    .then(function (res) {
      if (ME !== session) return; // Left the room meanwhile
      timerInFlight = false;
      if (!res) {
        timerUnsent = false;
        timerSeenAt = -1; // Lets the snapshot replace the refused state
        handleRejected();
      } else {
        syncServerClock(res.server_time);
        var overruled = !res.ok && res.timer.updated_at > timerSeenAt;
        // Changed again since sending otherwise, so that state still has to go out
        if (overruled || rev === timerRev) {
          timerUnsent = false;
          applyTimerState(res.timer);
        }
      }
      pending = pendingCount();
      paintBar();
      flushTimerState();
    })
    .catch(function () {
      if (ME !== session) return;
      timerInFlight = false;
      scheduleFlush(3000); // Retry after a failed sync
    });
}
function startTimer(step) {
  timerAudioCtx_();
  timerActionRequest("start", { step: step });
}
function switchTimer(step) {
  timerActionRequest("switch", { step: step });
}
// Step offered while idle
function upcomingTimerStep() {
  var step = timer.step;
  if (!step)
    // Only the type is known, so its first speech is the best guess
    step = TIMER_STEPS.filter(function (st) {
      return !timer.type || timerStepType(st) === timer.type;
    })[0];
  return isActiveTimerStep(step) ? step : nextTimerStep(step);
}
// Step after the current one, or null if there is none or the current one is unknown
function followingTimerStep() {
  return timer.step ? nextTimerStep(timer.step) : null;
}
function startNextTimer() {
  var step = followingTimerStep();
  if (!step) return;
  closeTimerModal();
  startTimer(step);
}
function pauseTimer() {
  timerActionRequest("pause");
}
function resumeTimer() {
  timerAudioCtx_();
  timerActionRequest("resume");
}
function resetTimer() {
  timerActionRequest("reset");
}
function adjustTimer(deltaMs) {
  timerActionRequest("adjust", { delta_ms: deltaMs });
}

// Only touches the DOM when a value changed, since rewriting on every tick makes the digits stutter
function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}
function setCls(node, cls) {
  if (node && node.className !== cls) node.className = cls;
}

// Updates the open modal's clock and signal bar; the rest is built once in openTimerModal()
function refreshTimerModal() {
  var clock = document.getElementById("timerBigClock");
  if (!clock || !timer.type) return;
  var elapsed = timerElapsedMs();
  var cls = timerStateClass(timer.type, elapsed);
  setCls(clock, "timerbigclock " + cls);
  setText(clock, fmtTimerClock(timerDisplayMs(elapsed, timer.durationMs)));
  var fill = document.getElementById("timerBarFill");
  if (fill) {
    setCls(fill, "timerbarfill " + cls);
    var w =
      Math.max(0, Math.min(100, (elapsed / timerBarMax(timer.type)) * 100)) +
      "%";
    if (fill.style.width !== w) fill.style.width = w;
  }
}

// The modal is only rebuilt when this shape changes, so ±5s taps don't recreate buttons under the finger
function timerModalShape() {
  return [
    !timer.type || timer.status === "idle" ? "pick" : "run",
    timer.type,
    timer.step,
    freeSpeakerCount,
  ].join("|");
}
function refreshTimerModalControls() {
  var m = document.getElementById("timerModal");
  if (!m) return;
  if (m.dataset.shape !== timerModalShape()) {
    openTimerModal(true); // Controls changed, so rebuild once
    return;
  }
  var pr = document.getElementById("timerPauseResume");
  setText(
    pr,
    timer.status === "running" ? i18n("timer.pause") : i18n("timer.resume"),
  );
  var nextRow = document.getElementById("timerNextRow");
  if (nextRow) nextRow.classList.toggle("hide", timer.status !== "paused");
  refreshTimerModal();
}

// Runs every 250ms: repaints the widget and rings any signal crossed since the last tick
function tickTimer() {
  if (!ME || !timer.type) return;
  paintTimer();
  refreshTimerModalControls();
  if (timer.status !== "running") return;
  var elapsed = timerElapsedMs();
  timerSignalPoints(timer.type).forEach(function (sig) {
    if (elapsed >= sig.ms && !timerFired[sig.ms]) {
      timerFired[sig.ms] = true;
      ringBell(sig.times);
    }
  });
  var overtimeIdx = overtimeIntervalIndex(timer.type, elapsed);
  // Not "|| -1", since a stored 0 is a valid index and would otherwise ring every tick
  var lastOvertimeIdx =
    typeof timerFired.overtimeIdx === "number" ? timerFired.overtimeIdx : -1;
  if (overtimeIdx > lastOvertimeIdx) {
    timerFired.overtimeIdx = overtimeIdx;
    ringBell(3);
  }
}
setInterval(tickTimer, 250);

// Shared modal pattern: a backdrop that closes on outside click or Escape around one .modalbox
var modalEscHandlers = {};
function closeModal(id) {
  var m = document.getElementById(id);
  if (m) m.remove();
  if (modalEscHandlers[id]) {
    document.removeEventListener("keydown", modalEscHandlers[id]);
    delete modalEscHandlers[id];
  }
}
// build(box) fills the box, onDismiss runs after an outside click or Escape; returns the backdrop so callers can store state on it or focus into it
function openModal(id, build, onDismiss) {
  closeModal(id);
  function dismiss() {
    closeModal(id);
    if (onDismiss) onDismiss();
  }
  var backdrop = el("div", "modalbackdrop");
  backdrop.id = id;
  backdrop.addEventListener("click", function (e) {
    if (e.target === backdrop) dismiss();
  });
  var box = el("div", "modalbox");
  build(box);
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);
  var esc = function (e) {
    // With a confirmation on top of another modal, only the top one closes
    var open = document.querySelectorAll(".modalbackdrop");
    if (e.key === "Escape" && open[open.length - 1] === backdrop) dismiss();
  };
  modalEscHandlers[id] = esc;
  document.addEventListener("keydown", esc);
  return backdrop;
}
// One-button notice in the app's modal style, replacing alert()
function openInfoModal(title, text) {
  openModal("infoModal", function (box) {
    if (title) box.appendChild(el("h2", null, title));
    box.appendChild(el("p", "note", text));
    var actions = el("div", "modalactions");
    var okBtn = el("button", "btn", i18n("common.ok"));
    okBtn.type = "button";
    okBtn.addEventListener("click", function () {
      closeModal("infoModal");
    });
    actions.appendChild(okBtn);
    box.appendChild(actions);
  });
}
// Abbrechen/confirm modal replacing confirm(); opts: {title, text, content, confirmLabel, cancelLabel, onConfirm}; content is an element that widens the modal
function openConfirmModal(opts) {
  openModal("confirmModal", function (box) {
    if (opts.title) box.appendChild(el("h2", null, opts.title));
    box.appendChild(el("p", "note", opts.text));
    if (opts.content) {
      box.classList.add("wide");
      box.appendChild(opts.content);
    }
    var actions = el("div", "modalactions");
    var cancelBtn = el(
      "button",
      "btn ghost",
      opts.cancelLabel || i18n("common.cancel"),
    );
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", function () {
      closeModal("confirmModal");
    });
    var confirmBtn = el("button", "btn", opts.confirmLabel);
    confirmBtn.type = "button";
    confirmBtn.addEventListener("click", function () {
      closeModal("confirmModal");
      opts.onConfirm();
    });
    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    box.appendChild(actions);
  });
}
// Single "Schließen"/"OK" action row ending most modals
function modalCloseRow(id, label) {
  var row = el("div", "modalactions");
  var btn = el("button", "btn ghost", label);
  btn.type = "button";
  btn.addEventListener("click", function () {
    closeModal(id);
  });
  row.appendChild(btn);
  return row;
}

function closeTimerModal() {
  closeModal("timerModal");
}
// Visible, enabled focusables in the timer modal, for Tab trapping and initial focus
function timerModalFocusables() {
  var m = document.getElementById("timerModal");
  if (!m) return [];
  return [].slice
    .call(
      m.querySelectorAll(
        'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])',
      ),
    )
    .filter(function (e) {
      return !e.disabled && e.offsetParent !== null;
    });
}
// Timer modal: pick a speech type, control the shared clock or mute this device;
// isRefresh rebuilds in place without stealing focus
function openTimerModal(isRefresh) {
  var backdrop = openModal("timerModal", function (box) {
    buildTimerModalBox(box);
  });
  backdrop.dataset.shape = timerModalShape();
  if (!isRefresh) {
    var focusables = timerModalFocusables();
    if (focusables.length) focusables[0].focus();
  }
}
// Dropdown of all steps of this room; an unknown or no longer active current step shows as a leading entry
function timerStepSelect(box, label, current, onPick) {
  var wrap = el("label", "timerpick");
  wrap.appendChild(el("span", "note", label));
  var select = el("select", "modalinput");
  var steps = TIMER_STEPS.filter(isActiveTimerStep);
  if (steps.indexOf(current) === -1) {
    var blank = el(
      "option",
      null,
      current ? timerStepLabel(current) : TIMER_TYPES[timer.type].label,
    );
    blank.value = "";
    blank.disabled = true;
    select.appendChild(blank);
  }
  steps.forEach(function (step) {
    var opt = el("option", null, timerStepLabel(step));
    opt.value = step;
    select.appendChild(opt);
  });
  select.value = steps.indexOf(current) === -1 ? "" : current;
  select.addEventListener("change", function () {
    onPick(select.value);
  });
  wrap.appendChild(select);
  box.appendChild(wrap);
}
function buildTimerModalBox(box) {
  box.appendChild(el("h2", null, i18n("timer.title")));

  if (!timer.type || timer.status === "idle") {
    var picked = upcomingTimerStep();
    var startRow = el("div", "modalactions");
    var startBtn = el("button", "btn");
    startBtn.id = "timerStart";
    startBtn.type = "button";
    function paintStart() {
      startBtn.textContent = i18n("timer.start", {
        speech: timerStepLabel(picked),
      });
    }
    paintStart();
    startBtn.addEventListener("click", function () {
      closeTimerModal();
      startTimer(picked);
    });
    startRow.appendChild(startBtn);
    box.appendChild(startRow);
    timerStepSelect(box, i18n("timer.otherSpeech"), picked, function (step) {
      picked = step;
      paintStart();
    });
  } else {
    box.appendChild(
      el(
        "p",
        "note",
        timer.step ? timerStepLabel(timer.step) : TIMER_TYPES[timer.type].label,
      ),
    );

    var bigClock = el("div", "timerbigclock");
    bigClock.id = "timerBigClock";
    box.appendChild(bigClock);

    var bar = el("div", "timerbar");
    var fill = el("div", "timerbarfill");
    fill.id = "timerBarFill";
    bar.appendChild(fill);
    timerSignalPoints(timer.type).forEach(function (sig) {
      var mark = el("div", "timerbarmark");
      mark.style.left = (sig.ms / timerBarMax(timer.type)) * 100 + "%";
      bar.appendChild(mark);
    });
    box.appendChild(bar);
    refreshTimerModal();

    // Nudges a mistimed clock without closing the modal; fired signals are recomputed from the resulting broadcast
    var adjustRow = el("div", "modalactions");
    var minusBtn = el("button", "btn ghost", i18n("timer.back5"));
    minusBtn.type = "button";
    minusBtn.addEventListener("click", function () {
      adjustTimer(-5000);
    });
    adjustRow.appendChild(minusBtn);
    var plusBtn = el("button", "btn ghost", i18n("timer.forward5"));
    plusBtn.type = "button";
    plusBtn.addEventListener("click", function () {
      adjustTimer(5000);
    });
    adjustRow.appendChild(plusBtn);
    box.appendChild(adjustRow);

    // Pause/resume/reset keep the modal open, since correcting a start usually takes several taps
    var actions = el("div", "modalactions");
    var pb = el(
      "button",
      "btn",
      timer.status === "running" ? i18n("timer.pause") : i18n("timer.resume"),
    );
    pb.id = "timerPauseResume";
    pb.type = "button";
    pb.addEventListener("click", function () {
      if (timer.status === "running") pauseTimer();
      else resumeTimer();
    });
    actions.appendChild(pb);
    var xb = el("button", "btn ghost", i18n("timer.reset"));
    xb.type = "button";
    xb.addEventListener("click", function () {
      resetTimer();
    });
    actions.appendChild(xb);
    box.appendChild(actions);

    // Built once and toggled by refreshTimerModalControls(), since a running speech shouldn't offer the next one here
    var following = followingTimerStep();
    if (following) {
      var nextRow = el(
        "div",
        "modalactions" + (timer.status === "paused" ? "" : " hide"),
      );
      nextRow.id = "timerNextRow";
      var nb = el(
        "button",
        "btn",
        i18n("timer.next", { speech: timerStepLabel(following) }),
      );
      nb.id = "timerNext";
      nb.type = "button";
      nb.addEventListener("click", startNextTimer);
      nextRow.appendChild(nb);
      box.appendChild(nextRow);
    }
    var fix = el("details", "timerfix");
    fix.appendChild(el("summary", null, i18n("timer.wrongSpeech")));
    timerStepSelect(
      fix,
      i18n("timer.changeSpeech"),
      timer.step,
      switchTimer,
    );
    box.appendChild(fix);
  }

  var soundRow = el("div", "modalactions");
  var muteBtn = el(
    "button",
    "btn ghost timermute" + (timerMuted() ? "" : " on"),
    timerMuted() ? i18n("timer.soundOff") : i18n("timer.soundOn"),
  );
  muteBtn.type = "button";
  muteBtn.addEventListener("click", function () {
    toggleTimerMuted();
    muteBtn.textContent = timerMuted()
      ? i18n("timer.soundOff")
      : i18n("timer.soundOn");
    muteBtn.classList.toggle("on", !timerMuted());
  });
  soundRow.appendChild(muteBtn);
  var testBtn = el("button", "btn ghost", i18n("timer.testSound"));
  testBtn.type = "button";
  testBtn.title = i18n("timer.testSoundTip");
  testBtn.addEventListener("click", testBell);
  soundRow.appendChild(testBtn);
  box.appendChild(soundRow);

  box.appendChild(modalCloseRow("timerModal", i18n("common.close")));
}

// Compact name for the widget; replies and unknown steps only show their type
function timerShortLabel(step, type) {
  if (!step || type === "reply") return TIMER_TYPES[type].label;
  return shortLabel(timerStepLabel(step));
}
// Repaints the compact .bar widget (mobile top bar and desktop header)
function paintTimer() {
  var host = document.getElementById("timerWidget");
  if (!host) return;
  if (!ME) {
    host.classList.add("hide");
    return;
  }
  host.classList.remove("hide");

  // Built once and then only updated, since rebuilding every tick stutters the digits and drops in-progress taps
  if (!timerWidgetParts || timerWidgetParts.host !== host) {
    host.textContent = "";
    host.appendChild(tabIcon("timer"));
    var clock = el("span", "timerclock");
    var label = el("span", "timerlabel");
    var next = el("button", "timernext");
    next.type = "button";
    next.addEventListener("click", function (e) {
      e.stopPropagation();
      startNextTimer();
    });
    host.appendChild(clock);
    host.appendChild(label);
    host.appendChild(next);
    host.onclick = function () {
      openTimerModal();
    };
    timerWidgetParts = { host: host, clock: clock, label: label, next: next };
  }
  var p = timerWidgetParts;

  // Without a type, or after a reset, the widget collapses to its idle tab; a reset clock nudged with +5s stays expanded
  if (!timer.type || (timer.status === "idle" && !timer.elapsedMs)) {
    setCls(host, "timerwidget idle");
    setText(p.clock, i18n("timer.title"));
    p.label.classList.add("hide");
    p.next.classList.add("hide");
    return;
  }

  var elapsed = timerElapsedMs();
  setCls(
    host,
    "timerwidget " +
      timerStateClass(timer.type, elapsed) +
      (timer.status !== "running" ? " paused" : ""),
  );
  setText(
    p.clock,
    fmtTimerClock(timerDisplayMs(elapsed, TIMER_TYPES[timer.type].durationMs)),
  );
  setText(p.label, timerShortLabel(timer.step, timer.type));
  p.label.classList.remove("hide");
  var following = followingTimerStep();
  if (following)
    setText(
      p.next,
      i18n("timer.nextShort", {
        speech: timerShortLabel(following, timerStepType(following)),
      }),
    );
  p.next.classList.toggle("hide", !following || elapsed < timer.durationMs);
}

function connect() {
  if (!ME) return;
  if (ME.pendingCreate || ME.gone) return; // Nothing to connect to
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  var proto = location.protocol === "https:" ? "wss" : "ws";
  try {
    ws = new WebSocket(
      proto +
        "://" +
        location.host +
        "/ws/" +
        ME.code +
        "?token=" +
        encodeURIComponent(ME.token),
    );
  } catch (e) {
    scheduleReconnect();
    return;
  }

  var opened = false;
  ws.onopen = function () {
    opened = true;
    wsTries = 0;
    online = true;
    paintBar();
    resync();
    flush();
  };
  ws.onmessage = function (ev) {
    var m;
    try {
      m = JSON.parse(ev.data);
    } catch (e) {
      return;
    }
    if (m.type === "patches") {
      if (!remote[m.judge_id]) remote[m.judge_id] = {};
      m.patches.forEach(function (p) {
        var k = kk(p.target, p.criterion);
        if (p.points === null) delete remote[m.judge_id][k];
        else remote[m.judge_id][k] = p.points;
      });
      renderPeerScores();
    } else if (m.type === "judges") {
      peers = {};
      m.judges.forEach(function (j) {
        peers[j.id] = j;
      });
      applyRoomOps(roomQueue);
      if (peers[ME.judge_id] && applyChairRole(peers[ME.judge_id].is_chair)) {
        resync(); // The server sends the chair more scores than a wing
        render();
        return;
      }
      if (view === "chair" || view === "namen" || isDesktopWidth()) render();
    } else if (m.type === "deductions") {
      deductions[m.speaker_idx] = m.level;
      applyRoomOps(roomQueue); // Newer unsent edits win over the echo
      saveRoomState();
      render();
    } else if (m.type === "exclusions") {
      applyExclusion(m.judge_id, m.target, m.excluded);
      applyRoomOps(roomQueue);
      saveRoomState();
      render();
    } else if (m.type === "offline_judges") {
      offlineJudges[m.id] = { name: m.name, hidden: !!m.hidden };
      applyRoomOps(roomQueue);
      saveRoomState();
      render();
    } else if (m.type === "offline_judges_removed") {
      delete offlineJudges[m.id];
      delete offlineScores[m.id];
      dropJudgeOps(m.id);
      saveRoomState();
      render();
    } else if (m.type === "offline_scores") {
      if (!offlineScores[m.offline_id]) offlineScores[m.offline_id] = {};
      if (m.points === null) delete offlineScores[m.offline_id][m.target];
      else offlineScores[m.offline_id][m.target] = m.points;
      applyRoomOps(roomQueue);
      saveRoomState();
      render();
    } else if (m.type === "removed") {
      handleRemoved();
    } else if (m.type === "restored") {
      handleRestored();
    } else if (m.type === "spread_open") {
      spreadOpen = m.open;
      applyRoomOps(roomQueue);
      updateChairTab();
      if (!ME.is_chair) resync(); // The server sends wings the others' scores only while shared
      if (view === "chair" || isDesktopWidth()) render();
    } else if (m.type === "free_speakers") {
      freeSpeakerCount = m.count;
      applyRoomOps(roomQueue);
      snapToActiveSpeaker();
      saveRoomState();
      render();
    } else if (m.type === "timer") {
      applyTimerState(m.timer);
      pending = pendingCount();
    }
  };
  ws.onclose = function () {
    online = false;
    paintBar();
    if (!opened) resync(); // A refused socket gives no reason, but the snapshot tells whether the room is gone
    scheduleReconnect();
  };
  ws.onerror = function () {
    try {
      ws.close();
    } catch (e) {}
  };
}

// Repaints only what shows other judges' scores, so an incoming score doesn't rebuild an unrelated view
function renderPeerScores() {
  if (!isDesktopWidth()) {
    if (view === "chair") render();
  } else if (effectiveDashboardView() === "dashboard") render();
  else if (roomPanelOpen()) renderRoomPanel();
}

function scheduleReconnect() {
  if (wsTimer) return;
  var wait = Math.min(30000, 1000 * Math.pow(2, Math.min(wsTries, 5)));
  wsTries++;
  wsTimer = setTimeout(function () {
    wsTimer = null;
    connect();
  }, wait);
}

// Reloads the full room snapshot from the server
function resync() {
  if (!ME) return;
  if (ME.pendingCreate || ME.gone) return; // Nothing to sync with
  var session = ME;
  var queuedBefore = Object.assign({}, queue);
  var ackedBefore = roomAcked.length;
  fetch(
    "/api/rooms/" + ME.code + "/snapshot?token=" + encodeURIComponent(ME.token),
  )
    .then(function (r) {
      checkRoomGone(r, session);
      if (!r.ok) throw new Error(r.status);
      return r.json();
    })
    .then(function (s) {
      if (ME !== session) return; // Left the room meanwhile
      peers = {};
      s.judges.forEach(function (j) {
        peers[j.id] = j;
      });
      remote = {};
      s.scores.forEach(function (r) {
        if (!remote[r.judge_id]) remote[r.judge_id] = {};
        remote[r.judge_id][kk(r.target, r.criterion)] = r.points;
      });
      if (ME.restored) adoptServerScores(s.scores, queuedBefore);
      // Local state always wins over server state
      remote[ME.judge_id] = Object.assign({}, remote[ME.judge_id] || {}, mine);
      Object.keys(clearedCells).forEach(function (k) {
        delete remote[ME.judge_id][k];
      });
      applyChairRole(s.me.is_chair);
      spreadOpen = !!s.spread_open;
      freeSpeakerCount = freeCountOr3(s.free_speakers);
      syncServerClock(s.server_time);
      applyTimerState(s.timer || {});
      pending = pendingCount();

      deductions = {};
      (s.deductions || []).forEach(function (d) {
        deductions[d.speaker_idx] = d.level;
      });

      remoteExclusions = {};
      myExclusions = {};
      (s.exclusions || []).forEach(function (x) {
        applyExclusion(x.judge_id, x.target, true);
      });

      offlineJudges = {};
      (s.offline_judges || []).forEach(function (j) {
        offlineJudges[j.id] = { name: j.name, hidden: !!j.hidden };
      });
      offlineScores = {};
      (s.offline_scores || []).forEach(function (r) {
        if (!offlineScores[r.offline_id]) offlineScores[r.offline_id] = {};
        offlineScores[r.offline_id][r.target] = r.points;
      });
      applyRoomOps(roomAcked.slice(ackedBefore).concat(roomQueue));
      updateChairTab();
      snapToActiveSpeaker(); // Only now, since an unsent free-speaker count may still apply
      saveRoomState();

      render();
      paintBar();
    })
    .catch(function () {});
}

// A room restored from a backup may be older than the server, so here its scores win, except over unsent newer ones
function adoptServerScores(rows, queuedBefore) {
  var own = {},
    seqs = {};
  rows.forEach(function (r) {
    if (r.judge_id !== ME.judge_id) return;
    own[kk(r.target, r.criterion)] = r.points;
    seqs[kk(r.target, r.criterion)] = r.seq;
  });
  [queuedBefore, queue].forEach(function (q) {
    Object.keys(q).forEach(function (k) {
      if (seqs[k] >= q[k].seq) return;
      if (q[k].points === null) delete own[k];
      else own[k] = q[k].points;
    });
  });
  mine = own;
  delete ME.restored;
  LS.set("opd.session." + ME.code, ME);
  saveLocal();
}

function setDeduction(speakerIdx, level) {
  if (!ME || !ME.is_chair) return;
  writeRoomOp({ kind: "deduction", target: speakerIdx, level: level });
  render();
}

function setExclusion(target, excluded) {
  if (!ME) return;
  writeRoomOp({ kind: "exclusion", target: target, excluded: excluded });
  render();
}
// Own exclusions are kept in both maps
function applyExclusion(judgeId, target, excluded) {
  if (!remoteExclusions[judgeId]) remoteExclusions[judgeId] = {};
  var maps = [remoteExclusions[judgeId]];
  if (judgeId === ME.judge_id) maps.push(myExclusions);
  maps.forEach(function (m) {
    if (excluded) m[target] = true;
    else delete m[target];
  });
}

// Unsent changes to the room other than own scores, oldest first; offline judges are managed and scored only by the chair
// {kind: "deduction", target, level}, {kind: "exclusion", target, excluded}, {kind: "judge", id, name}, {kind: "hidden", id, hidden},
// {kind: "score", id, target, points}, {kind: "remove", id}, {kind: "free", count},
// {kind: "share", open}, {kind: "trainee", id, hidden}
var roomQueue = [];
var roomInFlight = null;
// Confirmed changes of this session, so a snapshot requested before a confirmation can't undo it (see resync())
var roomAcked = [];
function roomState() {
  return {
    judges: offlineJudges,
    scores: offlineScores,
    deductions: deductions,
    exclusions: myExclusions,
    freeSpeakers: freeSpeakerCount,
    queue: roomQueue,
  };
}
function saveRoomState() {
  saveRoomData("room", roomState());
}
// Applies changes to the local state, on entry and again over whatever the server sends
function applyRoomOps(ops) {
  ops.forEach(function (op) {
    if (op.kind === "deduction") {
      deductions[op.target] = op.level;
    } else if (op.kind === "exclusion") {
      applyExclusion(ME.judge_id, op.target, op.excluded);
    } else if (op.kind === "free") {
      freeSpeakerCount = op.count;
    } else if (op.kind === "share") {
      spreadOpen = op.open;
    } else if (op.kind === "trainee") {
      if (peers[op.id]) peers[op.id].hidden = op.hidden;
    } else if (op.kind === "judge") {
      var old = offlineJudges[op.id];
      offlineJudges[op.id] = { name: op.name, hidden: !!(old && old.hidden) };
    } else if (op.kind === "remove") {
      delete offlineJudges[op.id];
      delete offlineScores[op.id];
    } else if (!offlineJudges[op.id]) {
      return; // Removed meanwhile
    } else if (op.kind === "hidden") {
      offlineJudges[op.id].hidden = op.hidden;
    } else {
      if (!offlineScores[op.id]) offlineScores[op.id] = {};
      if (op.points === null) delete offlineScores[op.id][op.target];
      else offlineScores[op.id][op.target] = op.points;
    }
  });
}
function dropJudgeOps(id) {
  roomQueue = roomQueue.filter(function (op) {
    return op.id !== id;
  });
}
// Saves locally first, then pushes; a repeated edit takes its predecessor's place, so a judge stays ahead of their scores
function writeRoomOp(op) {
  applyRoomOps([op]);
  if (op.kind === "remove") dropJudgeOps(op.id);
  var at = -1;
  roomQueue.forEach(function (q, i) {
    if (q.kind === op.kind && q.id === op.id && q.target === op.target) at = i;
  });
  if (at === -1) roomQueue.push(op);
  else roomQueue[at] = op;
  saveRoomState();
  pending = pendingCount();
  paintBar();
  flushRoomOps();
}
function roomOpRequest(op) {
  var path = "/offline-judges",
    query = "",
    method = "POST",
    body = null;
  if (op.kind === "deduction") {
    path = "/deductions";
    body = { speaker_idx: op.target, level: op.level };
  } else if (op.kind === "exclusion") {
    path = "/exclusions";
    body = { target: op.target, excluded: op.excluded };
  } else if (op.kind === "free") {
    path = "/free_speakers";
    query = "count=" + op.count + "&";
  } else if (op.kind === "share") {
    path = "/spread_open";
    query = "open=" + op.open + "&";
  } else if (op.kind === "trainee") {
    path = "/judges/" + encodeURIComponent(op.id) + "/hidden";
    query = "hidden=" + op.hidden + "&";
  } else if (op.kind === "judge") body = { id: op.id, name: op.name };
  else if (op.kind === "score") {
    path = "/offline-scores";
    body = { offline_id: op.id, target: op.target, points: op.points };
  } else {
    path += "/" + encodeURIComponent(op.id);
    if (op.kind === "remove") method = "DELETE";
    else {
      path += "/hidden";
      query = "hidden=" + op.hidden + "&";
    }
  }
  var opts = { method: method };
  if (body) {
    opts.headers = { "Content-Type": "application/json" };
    opts.body = JSON.stringify(body);
  }
  return {
    url:
      "/api/rooms/" +
      ME.code +
      path +
      "?" +
      query +
      "token=" +
      encodeURIComponent(ME.token),
    opts: opts,
  };
}
// Pushes queued changes one at a time, since a score needs its judge to exist on the server
function flushRoomOps() {
  if (!ME || ME.pendingCreate || ME.gone || roomInFlight || !roomQueue.length)
    return;
  var session = ME;
  var op = roomQueue[0];
  roomInFlight = op;
  var req = roomOpRequest(op);
  fetchWithTimeout(req.url, req.opts)
    .then(function (r) {
      checkRoomGone(r, session);
      var rejected = isRejected(r);
      if (!r.ok && !rejected) throw new Error("http " + r.status);
      if (roomInFlight !== op) return; // Left the room meanwhile
      roomInFlight = null;
      if (r.ok) roomAcked.push(op);
      // Gone from the queue already if edited again since sending
      var at = roomQueue.indexOf(op);
      if (at !== -1) roomQueue.splice(at, 1);
      saveRoomState();
      pending = pendingCount();
      paintBar();
      if (rejected) handleRejected();
      flushRoomOps();
    })
    .catch(function () {
      if (roomInFlight !== op) return;
      roomInFlight = null;
      scheduleFlush(3000); // Retry after a failed sync
    });
}
function randomOfflineId() {
  return "off" + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
function addOfflineJudge(name) {
  if (!ME || !ME.is_chair) return;
  commitActiveInput(); // iOS keeps a field focused on button taps, which would block the render below
  var id = randomOfflineId();
  dashSectionByView.offlinem = id; // Opens the new judge's tab in the mobile view
  writeRoomOp({ kind: "judge", id: id, name: name });
  render();
  return id;
}
function renameOfflineJudge(id, name) {
  if (!ME || !ME.is_chair || !offlineJudges[id]) return;
  // No render() here: this fires on blur while Tab moves into a score field, and rebuilding would strand focus
  writeRoomOp({ kind: "judge", id: id, name: name });
}
function removeOfflineJudge(id) {
  if (!ME || !ME.is_chair) return;
  writeRoomOp({ kind: "remove", id: id });
  render();
}
function setOfflineHidden(offlineId, hidden) {
  if (!ME || !ME.is_chair || !offlineJudges[offlineId]) return;
  writeRoomOp({ kind: "hidden", id: offlineId, hidden: hidden });
  render();
}
function setOfflineScore(offlineId, target, points) {
  if (!ME || !ME.is_chair) return;
  writeRoomOp({ kind: "score", id: offlineId, target: target, points: points });
}

// Takes over the role the server reports for this judge; true if it changed
function applyChairRole(isChair) {
  if (ME.is_chair === isChair) return false;
  ME.is_chair = isChair;
  LS.set("opd.session." + ME.code, ME);
  recordRecentRoom(ME.code, ME.name, isChair);
  updateChairTab();
  renderMenuBody();
  if (isChair) openInfoModal(null, i18n("jury.nowChairNotice"));
  return true;
}
// Sent directly instead of queued: it needs a connection, and the chair's unsent changes would be refused afterwards
function handOverChair(id) {
  if (!ME || !ME.is_chair) return;
  if (!online || ME.pendingCreate || roomQueue.length) {
    openInfoModal(null, i18n("jury.handOverFailed"));
    return;
  }
  var session = ME;
  fetchWithTimeout(
    "/api/rooms/" +
      ME.code +
      "/judges/" +
      encodeURIComponent(id) +
      "/chair?token=" +
      encodeURIComponent(ME.token),
    { method: "POST" },
  )
    .then(function (r) {
      checkRoomGone(r, session);
      if (ME !== session || ME.gone) return;
      if (isRejected(r)) handleRejected();
      else if (!r.ok) throw new Error("http " + r.status);
      else resync(); // In case the live update got lost
    })
    .catch(function () {
      if (ME === session) openInfoModal(null, i18n("jury.handOverFailed"));
    });
}

function handleRemoved() {
  if (!ME) return;
  openInfoModal(null, i18n("jury.removedNotice"));
}
function handleRestored() {
  if (!ME) return;
  openInfoModal(null, i18n("jury.restoredNotice"));
}

function resetRoomState() {
  // Leaving goes through the settings, so rejoining would nearly always land there; reloads still do
  if (dashboardView === "settings") setDashboardView("namen");
  if (ws) {
    try {
      ws.close();
    } catch (e) {}
    ws = null;
  }
  if (wsTimer) {
    clearTimeout(wsTimer);
    wsTimer = null;
  }
  ME = null;
  peers = {};
  remote = {};
  mine = {};
  queue = {};
  notes = {};
  speakerNames = {};
  namenMenu = null;
  deductions = {};
  myExclusions = {};
  remoteExclusions = {};
  offlineJudges = {};
  offlineScores = {};
  roomQueue = [];
  roomInFlight = null;
  roomAcked = [];
  hist = [];
  thist = [];
  cs = 0;
  cc = 0;
  ct = 0;
  ctc = 0;
  SHEET_NOTES.open = false;
  TEAM_NOTES.open = false;
  timer = {
    type: null,
    step: null,
    status: "idle",
    durationMs: 0,
    elapsedMs: 0,
    startedAt: null,
  };
  timerFired = {};
  timerSeenAt = 0;
  timerUnsent = false;
  timerInFlight = false;
  timerWidgetParts = null;
  serverTimeOffsetMs = 0;
  online = false;
  pending = 0;
  // Reset server-owned room settings so the next room doesn't briefly show this one's
  spreadOpen = false;
  freeSpeakerCount = 3;
  // Reset per-room view state (expanded spreads, picked rows, dashboard selection)
  openSpread = {};
  pickedRow = {};
  dashboardSelected = { kind: "speaker", s: 0 };
  dashShowTrainees = true;
  dashIncludeTrainees = false;
  lastFocusByView = {};
  promotingOffline = false;
  saveFailed = false;
  saveFailNotified = false;
  paintTimer();
  showView("namen");
}
function leaveRoom() {
  if (!ME) return;
  recordRecentRoom(ME.code, ME.name, ME.is_chair); // Capture the final filled count
  resetRoomState();
  // Keeps a back-button escape hatch, since opd.session.<code> survives leaving
  setHistoryUrl("pushState", { left: true }, "/");
  showLobby();
}

// Always starts light regardless of system setting; only the Design setting switches to dark
function applyTheme(t) {
  document.documentElement.setAttribute("data-theme", t || "light");
}
function setTheme(t) {
  LS.set("opd.theme", t);
  applyTheme(t);
}

// Reloads, since the rubric names are built once at load; needs the server, since without a service worker the page can't load offline
function setLanguage(lang) {
  commitActiveInput();
  fetch("/healthz", { cache: "no-store" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      // Names, notes and OpenTab state are saved with a delay the reload would cut off
      if (ME) {
        if (!saveWholeRoom()) {
          setSaveFailed(true);
          openInfoModal(
            i18n("room.saveFailedTitle"),
            i18n("room.saveFailedText"),
          );
          return;
        }
      } else {
        // A name already typed in the lobby or join popup survives the reload
        var typedName = lobbyNameField().value.trim();
        if (typedName) LS.set("opd.lastname", typedName);
      }
      LS.set("opd.lang", lang);
      location.reload();
    })
    .catch(function () {
      openInfoModal(
        i18n("settings.language"),
        i18n("settings.languageOffline"),
      );
    });
}

// Grade mode from a stored setting: "" (points), "numbers" (1-6) or "letters" (A-F); older versions stored true for 1-6
function gradeModeOf(stored) {
  return stored === "letters" ? "letters" : stored ? "numbers" : "";
}
// Per-device preference to type school grades (e.g. "2+") instead of points, set separately for Redepunkte and Teampunkte
var GRADE_INPUT_LS_KEY = {
  speaker: "opd.gradeInputSpeaker",
  team: "opd.gradeInputTeam",
};
function gradeInputMode(kind) {
  return gradeModeOf(LS.get(GRADE_INPUT_LS_KEY[kind], ""));
}
function setGradeInputMode(kind, mode) {
  LS.set(GRADE_INPUT_LS_KEY[kind], mode);
}
// Per-device choice whether the mobile keypad shows grades or points, set separately for Reden and Team; the old shared key seeds both
var KEY_GRADE_FIRST_LS_KEY = {
  speaker: "opd.keyGradeFirstSpeaker",
  team: "opd.keyGradeFirstTeam",
};
function keyGradeMode(kind) {
  return gradeModeOf(
    LS.get(KEY_GRADE_FIRST_LS_KEY[kind], LS.get("opd.keyGradeFirst", "")),
  );
}
function toggleTimerCountUp() {
  LS.set("opd.timerCountUp", !timerCountUp());
  paintTimer();
  refreshTimerModal();
}
// Resumes a session when a judge reconnects
function resume() {
  if (!ME) return;
  if (ME.pendingCreate) {
    promoteOfflineRoom();
    return;
  }
  wsTries = 0;
  if (wsTimer) {
    clearTimeout(wsTimer);
    wsTimer = null;
  }
  connect();
  flush();
  if (ws && ws.readyState === 1) resync();
  acquireWakeLock();
}
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "visible") resume();
});
window.addEventListener("online", resume);
window.addEventListener("pageshow", resume);
window.addEventListener("focus", resume);
var resizeTimer = null;
window.addEventListener("resize", function () {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(function () {
    if (ME) render();
    else renderLobbyTabs();
  }, 150);
});
setInterval(function () {
  if (!ME) return;
  if (ME.pendingCreate) {
    promoteOfflineRoom();
    return;
  }
  if (ws && ws.readyState === 1) {
    try {
      ws.send("ping");
    } catch (e) {}
  } else connect();
  if (pendingCount()) flush();
}, 20000);

var wakeLock = null;
// Keeps the screen on during a round where supported
function acquireWakeLock() {
  if (!("wakeLock" in navigator)) return;
  navigator.wakeLock
    .request("screen")
    .then(function (l) {
      wakeLock = l;
      l.addEventListener("release", function () {
        wakeLock = null;
      });
    })
    .catch(function () {});
}

// "x ausstehend" only shows once writes have been unconfirmed for this long
var PENDING_TEXT_DELAY_MS = 100;
var pendingSince = 0,
  pendingTextTimer = null;
function pendingTextDue() {
  if (!pending) {
    pendingSince = 0;
    clearTimeout(pendingTextTimer);
    pendingTextTimer = null;
    return false;
  }
  if (!pendingSince) {
    pendingSince = Date.now();
    pendingTextTimer = setTimeout(function () {
      pendingTextTimer = null;
      paintBar();
    }, PENDING_TEXT_DELAY_MS);
  }
  return Date.now() - pendingSince >= PENDING_TEXT_DELAY_MS;
}
function paintBar() {
  var d = document.getElementById("cdot"),
    s = document.getElementById("cstate");
  if (!d) return;
  d.className = "dot " + (online ? "on" : "off");
  var showPending = pendingTextDue();
  // Fully synced shows no text (the green dot says it); text only appears for slow pending writes or a lost connection
  s.textContent = saveFailed
    ? i18n("status.saveFailed")
    : ME && ME.pendingCreate
      ? i18n("status.offlineRoom")
      : ME && ME.gone
        ? i18n("status.roomGone")
        : online
          ? showPending
            ? i18n("status.pending", { n: pending })
            : ""
          : pending
            ? i18n("status.offlinePending", { n: pending })
            : i18n("status.offline");
  document.getElementById("menuBtnLabel").textContent = ME
    ? i18n("room.menuLabel", { code: ME.code })
    : "";
  paintTimer();
}

// Scoring state for the local judge
var NC = CRITERIA.length,
  NT = TEAMCATS.length;
var view = "namen",
  cs = 0,
  cc = 0,
  ct = 0,
  ctc = 0,
  topOpen = false;
var hist = [];
var thist = [];

// Deductions
var deductions = {};
var DED_POINTS = { "": 0, small: 3, big: 15 };
function deductionLevel(s) {
  return deductions[s] || "";
}
function deductionPoints(s) {
  return DED_POINTS[deductionLevel(s)] || 0;
}
// Whether the mobile Reden card's Abzüge options are expanded (UI only)
var deduOpen = false;

// Judge exclusions
var myExclusions = {}; // target -> true
var remoteExclusions = {}; // judge_id -> {target: true}

// Offline judges: chair-entered sums for judges not using the app
var offlineJudges = {}; // id -> {name}
var offlineScores = {}; // id -> {target: points}

// Own score for speaker s, criterion index c, or null
function sget(s, c) {
  var v = mine[kk("s" + s, CRITERIA[c].key)];
  return v === undefined ? null : v;
}
// Own score for team t, category index c, or null
function tget(t, c) {
  var v = mine[kk("t" + t, TEAMCATS[c].key)];
  return v === undefined ? null : v;
}
// Sum of the criteria scored so far for speaker s
function zwischensumme(s) {
  var t = 0,
    any = false;
  for (var c = 0; c < NC; c++) {
    var v = sget(s, c);
    if (v !== null) {
      t += v;
      any = true;
    }
  }
  return any ? t : null;
}
function personPunkte(s) {
  var z = zwischensumme(s);
  return z === null ? 0 : Math.max(0, z - deductionPoints(s));
}
function teamPunkte(t) {
  var sum = 0;
  for (var c = 0; c < NT; c++) {
    var v = tget(t, c);
    if (v !== null) sum += v;
  }
  return Math.max(0, sum);
}
// Totals for any room judge id (including offline ones), never below 0, for the chair's results and OpenTab ballots;
// null until fully scored, to tell "not done" from zero
function personPunkteFor(judgeId, s) {
  if (isOfflineId(judgeId)) {
    var v = (offlineScores[offlineRealId(judgeId)] || {})["s" + s];
    return v === undefined ? null : v;
  }
  var sum = 0;
  for (var c = 0; c < NC; c++) {
    var cv = (remote[judgeId] || {})[kk("s" + s, CRITERIA[c].key)];
    if (cv === undefined) return null;
    sum += cv;
  }
  return Math.max(0, sum - deductionPoints(s));
}
function teamPunkteFor(judgeId, t) {
  if (isOfflineId(judgeId)) {
    var v = (offlineScores[offlineRealId(judgeId)] || {})["t" + t];
    return v === undefined ? null : v;
  }
  var sum = 0;
  for (var c = 0; c < NT; c++) {
    var tv = (remote[judgeId] || {})[kk("t" + t, TEAMCATS[c].key)];
    if (tv === undefined) return null;
    sum += tv;
  }
  return Math.max(0, sum);
}
// Display name for any room judge id, including offline judges
function roomJudgeName(id) {
  if (isOfflineId(id)) {
    var oj = offlineJudges[offlineRealId(id)];
    return (oj && oj.name) || i18n("offline.judge");
  }
  return peers[id] ? peers[id].name : id;
}
// Speaker indices of a team in speaking order
function speakersOfTeam(t) {
  var out = [];
  SPEAKERS.forEach(function (sp, s) {
    if (sp.team === t) out.push(s);
  });
  return out;
}
function firstEmptyS(s) {
  for (var c = 0; c < NC; c++) if (sget(s, c) === null) return c;
  return -1;
}
// Own team points plus own speakers' totals, shared by Übersicht and Schnelleingabe
function myTeamGrand(t) {
  var teamSpeakers = speakersOfTeam(t);
  var speakerSum = 0,
    scoredCount = 0;
  teamSpeakers.forEach(function (s) {
    if (firstEmptyS(s) !== -1) return; // Not fully scored yet
    speakerSum += personPunkte(s);
    scoredCount++;
  });
  return {
    speakerSum: speakerSum,
    scoredCount: scoredCount,
    total: teamSpeakers.length,
    partial: scoredCount < teamSpeakers.length,
    grand: teamPunkte(t) + speakerSum,
  };
}
function firstEmptyT(t) {
  for (var c = 0; c < NT; c++) if (tget(t, c) === null) return c;
  return -1;
}
// Creates an element with an optional class and text
function el(tag, cls, txt) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt !== undefined) e.textContent = txt;
  return e;
}
// Rows come from chairSpreadsSection(): shown are the judges with a column, judges the ones counted in the spread
function spreadDetailTable(total, catCells) {
  var columns = [],
    seen = {};
  [total].concat(catCells).forEach(function (x) {
    x.shown.forEach(function (j) {
      if (seen[j.id]) return;
      seen[j.id] = true;
      columns.push(j);
    });
  });
  var tbl = el("table", "dtbl");
  var head = el("tr");
  head.appendChild(el("th", "l", ""));
  columns.forEach(function (j) {
    head.appendChild(el("th", isTraineeId(j.id) ? "trainee" : null, j.name));
  });
  head.appendChild(el("th", null, "±"));
  tbl.appendChild(head);
  function addRow(label, x, cls) {
    var byId = {},
      counted = {};
    x.shown.forEach(function (j) {
      byId[j.id] = j.v;
    });
    var vals = x.judges.map(function (j) {
      counted[j.id] = true;
      return j.v;
    });
    var hi = Math.max.apply(null, vals),
      lo = Math.min.apply(null, vals);
    var tr = el("tr", cls);
    tr.appendChild(el("td", "l", label));
    columns.forEach(function (j) {
      var v = byId[j.id];
      var mark =
        !counted[j.id] || !x.spread
          ? null
          : v === hi
            ? "hi"
            : v === lo
              ? "lo"
              : null;
      var cls = [mark, isTraineeId(j.id) && "trainee"].filter(Boolean).join(" ");
      tr.appendChild(el("td", cls, v === undefined ? "–" : String(v)));
    });
    tr.appendChild(el("td", "mt", String(x.spread)));
    tbl.appendChild(tr);
  }
  catCells.forEach(function (x) {
    addRow(x.label.split(" - ").pop(), x);
  });
  addRow(i18n("common.total"), total, "dsum");
  var scroll = el("div");
  scroll.style.overflowX = "auto";
  scroll.appendChild(tbl);
  return scroll;
}

function buildPad(host, kind, scaleMax, onPick) {
  host.innerHTML = "";
  (topOpen ? NOTEN : NOTEN.slice(TOPROWS, NOTEN.length - BOTTOMROWS)).forEach(
    function (n) {
      var row = el("div", "noterow"),
        lbl = el("div", "notelbl");
      lbl.appendChild(el("div", "a", n.b || n.a));
      row.appendChild(lbl);
      // Rows with fewer than 3 keys stretch them to fill the width
      var keys = el(
        "div",
        "notekeys" + (n.cells.length < 3 ? " notekeys-fill" : ""),
      );
      var mode = keyGradeMode(kind);
      n.cells.forEach(function (v, j) {
        var b = el("button", "key");
        var pts = String(mid(convert(v, scaleMax)));
        var mark = (n.marks[j] || "").trim();
        // Only the chosen value is shown; a cell without a grade mark falls back to its points
        b.appendChild(el("div", "n", mode && mark ? styledMark(mark, mode) : pts));
        b.addEventListener("click", function () {
          onPick(v);
        });
        keys.appendChild(b);
      });
      row.appendChild(keys);
      host.appendChild(row);
    },
  );
  var t = el(
    "button",
    "wide",
    topOpen ? i18n("entry.fewerValues") : i18n("entry.moreValues"),
  );
  t.addEventListener("click", function () {
    topOpen = !topOpen;
    render();
  });
  host.appendChild(t);
}

function pickSpeaker(v) {
  var prev = sget(cs, cc);
  var wasEmpty = prev === null;
  hist.push({ s: cs, c: cc, prev: prev });
  write("s" + cs, CRITERIA[cc].key, v);
  if (wasEmpty) {
    var nx = firstEmptyS(cs);
    if (nx === -1) {
      var na = nextActiveSpeaker(cs);
      if (na !== -1) {
        cs = na;
        cc = Math.max(0, firstEmptyS(cs));
      }
    } else cc = nx;
  }
  render();
}
// Note group (see BLATT_GROUPS) of a speaker criterion
function noteGroupOf(c) {
  return BLATT_GROUPS.filter(function (g) {
    return g.critIdx.indexOf(c) !== -1;
  })[0];
}
// Pen beside a criterion's name, shown by paintNoteMarks() once it has a note
function noteMark() {
  var mark = el("span", "notemark");
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", i18n("entry.hasNote"));
  mark.appendChild(tabIcon("pen"));
  return mark;
}
// Notes in place of the mobile keypad on Reden and Team; get, set and label take a row of the criteria list, open is UI only; average is optional
var SHEET_NOTES = {
  padId: "padHost",
  rowsId: "crits",
  open: false,
  row: function () {
    return cc;
  },
  label: function (c) {
    return noteGroupOf(c).label;
  },
  get: function (c) {
    return getNote(cs, noteGroupOf(c).key);
  },
  set: function (c, text) {
    setNote(cs, noteGroupOf(c).key, text);
  },
};
var TEAM_NOTES = {
  padId: "tpadHost",
  rowsId: "tcrits",
  open: false,
  row: function () {
    return ctc;
  },
  label: function (c) {
    return TEAMCATS[c].label;
  },
  get: function (c) {
    return getTeamNote(ct, TEAMCATS[c].key);
  },
  set: function (c, text) {
    setTeamNote(ct, TEAMCATS[c].key, text);
  },
  average: function (c) {
    var cat = TEAMCATS[c];
    var mode = keyGradeMode("team");
    return noteGradeAverageHint(this.get(c), cat.max, mode, cat.label);
  },
};
function paintNoteMarks(f) {
  [].forEach.call(
    document.querySelectorAll("#" + f.rowsId + " .notemark"),
    function (mark, c) {
      mark.classList.toggle("hide", !f.get(c).trim());
    },
  );
}
// Category name below the note, followed by the average of the grades in it
function paintNoteTopic(f) {
  var c = f.row();
  f.topic.textContent = (f.average && f.average(c)) || f.label(c);
}
// Built once, so other judges' updates don't interrupt typing
function buildPadNotes(f) {
  var pad = document.getElementById(f.padId);
  f.tabs = el("div", "dashtabs padtabs");
  [i18n("common.points"), i18n("entry.note")].forEach(function (label, i) {
    var b = el("button", null, label);
    b.addEventListener("click", function () {
      f.open = i === 1;
      render();
      if (f.open) focusPadNote(f);
    });
    f.tabs.appendChild(b);
  });
  pad.parentNode.insertBefore(f.tabs, pad);

  f.panel = el("div");
  f.ta = el("textarea", "padnote");
  f.ta.id = f.padId + "-note";
  f.ta.rows = 3;
  f.ta.addEventListener("input", function () {
    applyNoteAutoReplace(f.ta);
    f.set(f.row(), f.ta.value);
    paintNoteMarks(f);
    paintNoteTopic(f);
  });
  f.panel.appendChild(f.ta);
  var foot = el("div", "padnotefoot");
  f.topic = el("span");
  foot.appendChild(f.topic);
  var done = el("button", "btn", i18n("entry.noteDone"));
  done.addEventListener("click", function () {
    f.open = false;
    render();
  });
  foot.appendChild(done);
  f.panel.appendChild(foot);
  pad.parentNode.appendChild(f.panel);
}
function renderPadNotes(f) {
  if (!f.ta) buildPadNotes(f);
  var label = f.label(f.row());
  var text = f.get(f.row());
  if (f.ta.value !== text) f.ta.value = text;
  f.ta.placeholder = i18n("sheet.notesOn", { topic: label });
  f.ta.setAttribute("aria-label", f.ta.placeholder);
  paintNoteTopic(f);
  document.getElementById(f.padId).classList.toggle("hide", f.open);
  f.panel.classList.toggle("hide", !f.open);
  [].forEach.call(f.tabs.children, function (b, i) {
    b.setAttribute("aria-pressed", String((i === 1) === f.open));
  });
  paintNoteMarks(f);
}
// Must run within the tap itself, otherwise iOS keeps the keyboard closed
function focusPadNote(f) {
  f.ta.focus();
  f.ta.selectionStart = f.ta.selectionEnd = f.ta.value.length;
  // Once the keyboard is up, shows the criteria from the top, or as many as fit above the note
  setTimeout(function () {
    if (document.activeElement !== f.ta) return;
    var vv = window.visualViewport;
    var top = vv ? vv.offsetTop : 0;
    var height = vv ? vv.height : window.innerHeight;
    var rowsTop = document.getElementById(f.rowsId).getBoundingClientRect().top;
    var noteEnd = f.ta.getBoundingClientRect().bottom + 8;
    window.scrollBy(0, Math.max(rowsTop - top, noteEnd - top - height));
  }, 350);
}
function renderSheet() {
  // Speech as the title, the speaker's name on its own line below
  document.getElementById("spkName").textContent = SPEAKERS[cs].label;
  var person = document.getElementById("spkPerson");
  person.textContent = getName(cs);
  person.classList.toggle("hide", !getName(cs));
  setTeamAccent(document.querySelector("#v-sheet .card"), teamOf(cs));
  document.getElementById("prev").disabled = prevActiveSpeaker(cs) === -1;
  document.getElementById("next").disabled = nextActiveSpeaker(cs) === -1;

  var host = document.getElementById("crits");
  host.innerHTML = "";
  CRITERIA.forEach(function (cr, i) {
    var v = sget(cs, i),
      m = v === null ? null : markOf(v);
    var row = el(
      "div",
      "crit" + (v === null ? " empty" : "") + (i === cc ? " live" : ""),
    );
    row.tabIndex = 0;
    row.appendChild(el("span", "nm", cr.label));
    row.appendChild(noteMark());
    var rt = el("span", "rt");
    rt.appendChild(el("span", "mk", m ? m.name : ""));
    rt.appendChild(el("span", "vl", v === null ? "—" : String(v)));
    row.appendChild(rt);
    row.addEventListener("click", function () {
      cc = i;
      render();
      if (SHEET_NOTES.open) focusPadNote(SHEET_NOTES);
    });
    host.appendChild(row);
  });
  renderPadNotes(SHEET_NOTES);
  var deduRow = document.getElementById("deduRow");
  deduRow.classList.toggle("hide", !ME.is_chair);
  var lvl = deductionLevel(cs);
  var lvlLabel = "";
  [].forEach.call(deduRow.querySelectorAll(".dedopt"), function (b) {
    b.classList.toggle("on", b.dataset.lvl === lvl);
    if (lvl && b.dataset.lvl === lvl) lvlLabel = b.textContent;
  });
  document.getElementById("deduState").textContent = lvlLabel;
  document.getElementById("deduOpts").classList.toggle("hide", !deduOpen);
  document
    .getElementById("deduToggle")
    .setAttribute("aria-expanded", String(deduOpen));
  document.getElementById("spkTot").textContent = String(personPunkte(cs));
  var spkDed = document.getElementById("spkDed");
  spkDed.textContent = lvl ? "(−" + deductionPoints(cs) + ")" : "";
  spkDed.classList.toggle("hide", !lvl);

  var excluded = !!myExclusions["s" + cs];
  var eb = document.getElementById("exclBtn");
  eb.textContent = excluded ? i18n("exclude.on") : i18n("exclude.off");
  eb.classList.toggle("on", excluded);
  document
    .querySelector("#v-sheet .card")
    .classList.toggle("excluded", excluded);

  buildPad(document.getElementById("padHost"), "speaker", 20, pickSpeaker);

  document
    .getElementById("undoBtn")
    .classList.toggle("hide", hist.length === 0);
}

function pickTeam(v) {
  var prev = tget(ct, ctc);
  var wasEmpty = prev === null;
  thist.push({ t: ct, c: ctc, prev: prev });
  write("t" + ct, TEAMCATS[ctc].key, mid(convert(v, TEAMCATS[ctc].max)));
  if (wasEmpty) {
    var nx = firstEmptyT(ct);
    ctc = nx === -1 ? ctc : nx;
  }
  render();
}
function nudgeTeam(i, d) {
  var v = tget(ct, i);
  if (v === null) return;
  thist.push({ t: ct, c: i, prev: v });
  write(
    "t" + ct,
    TEAMCATS[i].key,
    Math.max(0, Math.min(TEAMCATS[i].max, v + d)),
  );
  render();
}
function renderTeam() {
  document.getElementById("tmName").textContent = TEAMS[ct];
  setTeamAccent(document.querySelector("#v-team .card"), ct);
  document.getElementById("tprev").disabled = ct === 0;
  document.getElementById("tnext").disabled = ct === 1;

  var host = document.getElementById("tcrits");
  host.innerHTML = "";
  var grp = null;
  TEAMCATS.forEach(function (cat, i) {
    if (cat.grp !== grp) {
      grp = cat.grp;
      host.appendChild(el("div", "grp", grp));
    }
    var v = tget(ct, i);
    var row = el(
      "div",
      "crit" + (v === null ? " empty" : "") + (i === ctc ? " live" : ""),
    );
    row.appendChild(el("span", "nm", cat.label));
    row.appendChild(noteMark());
    var rt = el("span", "rt");
    if (v === null) {
      rt.appendChild(el("span", "mk", ""));
      rt.appendChild(el("span", "vl", "—"));
    } else {
      rt.appendChild(el("span", "mk", markOf(katOf(v, cat.max)).name));
      var m = el("button", "adj", "−"),
        p = el("button", "adj", "+");
      m.disabled = v <= 0;
      p.disabled = v >= cat.max;
      m.addEventListener("click", function (e) {
        e.stopPropagation();
        nudgeTeam(i, -1);
      });
      p.addEventListener("click", function (e) {
        e.stopPropagation();
        nudgeTeam(i, 1);
      });
      rt.appendChild(m);
      rt.appendChild(el("span", "vl", String(v)));
      rt.appendChild(p);
    }
    row.appendChild(rt);
    row.addEventListener("click", function () {
      ctc = i;
      render();
      if (TEAM_NOTES.open) focusPadNote(TEAM_NOTES);
    });
    host.appendChild(row);
  });
  renderPadNotes(TEAM_NOTES);
  document.getElementById("tmTot").textContent = String(teamPunkte(ct));
  document.getElementById("tmMax").textContent = String(TEAM_MAX);

  var texcluded = !!myExclusions["t" + ct];
  var teb = document.getElementById("texclBtn");
  teb.textContent = texcluded
    ? i18n("exclude.teamOn")
    : i18n("exclude.teamOff");
  teb.classList.toggle("on", texcluded);
  document
    .querySelector("#v-team .card")
    .classList.toggle("excluded", texcluded);

  buildPad(
    document.getElementById("tpadHost"),
    "team",
    TEAMCATS[ctc].max,
    pickTeam,
  );

  document
    .getElementById("tundoBtn")
    .classList.toggle("hide", thist.length === 0);
}

// Phone-width wording for speech and team labels, e.g. "Eröff. Reg", "Opp - Strategie"
function shortLabel(text) {
  return text
    .replace(i18n("speech.opening"), i18n("speech.openingShort"))
    .replace(i18n("speech.supplement"), i18n("speech.supplementShort"))
    .replace(i18n("speech.closing"), i18n("speech.closingShort"))
    .replace(i18n("speech.free"), i18n("speech.freeShort"))
    .replace(i18n("team.gov"), i18n("team.govShort"))
    .replace(i18n("team.opp"), i18n("team.oppShort"));
}
// Read-only mobile counterpart of the desktop Komplette Wertung tables (same schnellgrid look, short headers)
function buildMatrixTables() {
  var h = [
    '<table class="schnelltable schnellgrid matrixgrid"><tr><th class="l">' +
      esc(i18n("common.speech")) +
      "</th>",
  ];
  CRITERIA.forEach(function (c) {
    h.push("<th>" + esc(c.short) + "</th>");
  });
  h.push(
    '<th class="schnellsum schnellgstart">' +
      esc(i18n("deduction.short")) +
      "</th>",
  );
  h.push('<th class="schnellsum">Σ</th></tr>');
  activeSpeakerIndices().forEach(function (s) {
    var sp = SPEAKERS[s];
    var lbl = shortLabel(sp.label);
    // The name goes on a second line so the criteria columns keep their width
    var nm = getName(s);
    h.push(
      '<tr class="' +
        (deductionPoints(s) ? "deducted" : "") +
        '"><td class="l ' +
        teamClass(sp.team) +
        '">' +
        esc(lbl) +
        (nm ? '<span class="matrixname">' + esc(nm) + "</span>" : "") +
        "</td>",
    );
    for (var c = 0; c < NC; c++) {
      var v = sget(s, c);
      h.push(
        '<td class="' +
          (v === null ? "mt" : "") +
          '">' +
          (v === null ? "-" : v) +
          "</td>",
      );
    }
    var z = zwischensumme(s);
    h.push(
      '<td class="mt schnellsum schnellgstart">' +
        (deductionPoints(s) || "-") +
        "</td>",
    );
    h.push(
      '<td class="schnellsum ' +
        (z === null ? "mt" : "tot") +
        '">' +
        (z === null ? "-" : personPunkte(s)) +
        "</td></tr>",
    );
  });
  h.push("</table>");
  h.push(
    '<table class="schnelltable schnellgrid matrixgrid matrixteams"><tr><th class="l">' +
      esc(i18n("common.team")) +
      "</th><th>" +
      esc(i18n("common.teamPoints")) +
      '</th><th class="schnellsum schnellgstart">' +
      esc(i18n("common.total")) +
      "</th></tr>",
  );
  TEAMS.forEach(function (t, i) {
    var g = myTeamGrand(i);
    h.push(
      '<tr><td class="l ' +
        teamClass(i) +
        '">' +
        esc(t) +
        '</td><td class="tot">' +
        teamPunkte(i) +
        " / " +
        TEAM_MAX +
        '</td><td class="tot schnellsum schnellgstart">' +
        g.grand +
        (g.partial ? " *" : "") +
        "</td></tr>",
    );
  });
  h.push("</table>");
  var tables = el("div");
  tables.id = "matrix";
  tables.innerHTML = h.join("");
  return tables;
}
// Whether the PDF options below the mobile text export are unfolded (UI only)
var pdfExportOpen = false;
// Mobile counterpart of the desktop Export view's text and PDF tabs
function buildMobileExport() {
  var wrap = buildTextExportSection();
  var pdf = el("details", "pdfexport");
  pdf.open = pdfExportOpen;
  pdf.addEventListener("toggle", function () {
    pdfExportOpen = pdf.open;
  });
  pdf.appendChild(el("summary", null, i18n("export.tabPdf")));
  pdf.appendChild(buildNotesExportSection());
  wrap.appendChild(pdf);
  return wrap;
}
var mobileExportShown = ""; // What the open export was built from
// Mobile Übersicht: own scores and the notes export as folder tabs
function renderMatrix() {
  var root = document.getElementById("v-matrix");
  // Other judges' updates leave an unchanged export alone, so they don't reset its scrolling or a text selection
  var shown =
    dashSectionByView.matrix === "notes"
      ? JSON.stringify([ME.code, canSeeRoomResults(), exportText()])
      : "";
  if (shown && shown === mobileExportShown) return;
  mobileExportShown = shown;
  root.innerHTML = "";
  root.appendChild(
    dashTabbedSheet(
      "matrix",
      [
        {
          key: "scores",
          label: i18n("dash.tabScores"),
          build: buildMatrixTables,
        },
        { key: "notes", label: i18n("entry.note"), build: buildMobileExport },
      ],
      null,
      renderMatrix,
    ),
  );
  applyPickedRow(root);
}

// Tap-to-highlight in mobile Übersicht/Chair, kept as table class + first-cell text across rebuilds; per view "main" and "sub" (breakdown) slots
var pickedRow = {};
function inBreakdown(tr) {
  return !!tr.closest(".chairspreaddetail");
}
// A breakdown row's key is prefixed with its spread row's key, so "Spr" is marked in one breakdown only
function pickRowKey(tr) {
  var table = tr.closest("table");
  var first = tr.cells[0];
  if (!table || !first) return null;
  var key = table.className + "|" + first.textContent;
  if (!inBreakdown(tr)) return key;
  var owner = tr.closest(".chairspreaddetail").previousElementSibling;
  return (owner ? pickRowKey(owner) : "") + ">" + key;
}
// Body rows only: no header rows, separators or the breakdown's holder row; nested tables only inside a spread breakdown
function pickableRow(tr) {
  if (!tr || !tr.querySelector("td")) return false;
  if (tr.classList.contains("tsep") || tr.classList.contains("chairspreaddetail"))
    return false;
  var table = tr.closest("table");
  if (!table) return false;
  return !table.parentElement.closest("table") || inBreakdown(tr);
}
function applyPickedRow(root) {
  if (!root) return;
  var picks = pickedRow[root.id] || {};
  [].forEach.call(root.querySelectorAll("tr"), function (tr) {
    var ok = pickableRow(tr);
    var key = ok && picks[inBreakdown(tr) ? "sub" : "main"];
    tr.classList.toggle("rowpick", !!key && pickRowKey(tr) === key);
  });
}
["v-matrix", "v-chair"].forEach(function (id) {
  var root = document.getElementById(id);
  // Bubbles after a row's own handler, which may already have re-rendered; the key still reads from the detached row
  root.addEventListener("click", function (e) {
    if (e.target.closest("button, input, a")) return;
    var tr = e.target.closest("tr");
    if (!pickableRow(tr)) return;
    var picks = pickedRow[id] || (pickedRow[id] = {});
    var slot = inBreakdown(tr) ? "sub" : "main";
    var key = pickRowKey(tr);
    picks[slot] = picks[slot] === key ? null : key;
    applyPickedRow(root);
  });
});

// Chair
var openSpread = {};
var spreadOpen = false;
// Room-wide results (spreads, dashboard, averages) are for the chair, or everyone once the chair shares them
function canSeeRoomResults() {
  return !!(ME && (ME.is_chair || spreadOpen));
}
function updateChairTab() {
  var tab = document.getElementById("tabChair");
  var show = canSeeRoomResults();
  tab.classList.toggle("hide", !show);
  document.getElementById("tabChairLabel").textContent = ME.is_chair
    ? i18n("role.chair")
    : i18n("nav.dashboard");
}
// Shown only while an offline judge exists; effectiveMobileView() leaves the view along with it
function updateOfflineTab() {
  document
    .getElementById("tabOffline")
    .classList.toggle(
      "hide",
      !ME.is_chair || !Object.keys(offlineJudges).length,
    );
}
function hiddenToggleMessage(name, goingHidden) {
  return goingHidden
    ? i18n("jury.confirmTrainee", { name: name })
    : i18n("jury.confirmWing", { name: name });
}
// Shared by the mobile chair view and the dashboard's judge chips; handles offline judges via their own endpoint
function confirmHiddenToggle(id, name, goingHidden) {
  openConfirmModal({
    text: hiddenToggleMessage(name, goingHidden),
    confirmLabel: goingHidden ? i18n("jury.toTrainee") : i18n("jury.toWing"),
    onConfirm: function () {
      if (isOfflineId(id)) {
        setOfflineHidden(offlineRealId(id), goingHidden);
        return;
      }
      writeRoomOp({ kind: "trainee", id: id, hidden: goingHidden });
      render();
    },
  });
}
// Wings the chair role can go to; trainees have to be made wings first
function handOverCandidates() {
  return activeJudges().filter(function (id) {
    return !peers[id].is_chair;
  });
}
// "Chair übergeben" button for both jury lists, or null if this judge can't hand over
function handOverButton(cls) {
  if (!ME.is_chair || !handOverCandidates().length) return null;
  var b = el("button", cls, i18n("jury.handOver"));
  b.type = "button";
  b.addEventListener("click", openHandOverModal);
  return b;
}
function confirmHandOver(id) {
  openConfirmModal({
    text: i18n("jury.confirmHandOver", { name: peers[id].name }),
    confirmLabel: i18n("jury.handOver"),
    onConfirm: function () {
      handOverChair(id);
    },
  });
}
function openHandOverModal() {
  openModal("handOverModal", function (box) {
    box.appendChild(el("h2", null, i18n("jury.handOver")));
    box.appendChild(el("p", "note", i18n("jury.handOverNote")));
    handOverCandidates().forEach(function (id) {
      var b = el("button", "btn ghost handoverpick", peers[id].name);
      b.type = "button";
      b.addEventListener("click", function () {
        closeModal("handOverModal");
        confirmHandOver(id);
      });
      box.appendChild(b);
    });
    box.appendChild(modalCloseRow("handOverModal", i18n("common.cancel")));
  });
}
function activeJudges() {
  return Object.keys(peers).filter(function (id) {
    return !peers[id].hidden;
  });
}
// The chair's column always comes first in a ballot comparison table
function chairFirstIds(ids) {
  return ids.slice().sort(function (a, b) {
    return (
      (peers[b] && peers[b].is_chair ? 1 : 0) -
      (peers[a] && peers[a].is_chair ? 1 : 0)
    );
  });
}
// Mean of a list, or null when empty so callers can render "-" directly
function mean(vals) {
  if (!vals.length) return null;
  var sum = vals.reduce(function (a, b) {
    return a + b;
  }, 0);
  return sum / vals.length;
}
function avgRound(vals) {
  var m = mean(vals);
  return m === null ? null : Math.round(m * 100) / 100;
}
// Offline ids are prefixed so they never collide with real judge ids
var OFFLINE_ID_PREFIX = "off:";
function isOfflineId(id) {
  return id.indexOf(OFFLINE_ID_PREFIX) === 0;
}
function offlineRealId(id) {
  return id.slice(OFFLINE_ID_PREFIX.length);
}
// Shared chair math for the mobile chair view and the desktop dashboard; includeHidden also counts trainees
function computeChairSummary(includeHidden) {
  var offlineIds = Object.keys(offlineJudges)
    .filter(function (id) {
      return includeHidden || !offlineJudges[id].hidden;
    })
    .map(function (id) {
      return OFFLINE_ID_PREFIX + id;
    });
  var ids = (includeHidden ? Object.keys(peers) : activeJudges()).concat(
    offlineIds,
  );
  // Offline judges only have sums, so they have no per-criterion detail and can't be excluded per target
  function includedFor(id, target) {
    if (isOfflineId(id)) return true;
    return !(remoteExclusions[id] && remoteExclusions[id][target]);
  }
  function nameOf(id) {
    if (isOfflineId(id)) {
      var oj = offlineJudges[offlineRealId(id)];
      return (oj && oj.name) || i18n("offline.judgeShort");
    }
    return peers[id] ? peers[id].name : id;
  }
  function remoteTeamTotal(id, t) {
    if (isOfflineId(id)) {
      var v = (offlineScores[offlineRealId(id)] || {})["t" + t];
      return v === undefined ? 0 : v;
    }
    var sum = 0;
    for (var c = 0; c < NT; c++) {
      var v = (remote[id] || {})[kk("t" + t, TEAMCATS[c].key)];
      if (v !== undefined) sum += v;
    }
    return sum;
  }
  // Whether the judge has entered any team points for team t
  function teamEntered(id, t) {
    if (isOfflineId(id))
      return (offlineScores[offlineRealId(id)] || {})["t" + t] !== undefined;
    var r = remote[id] || {};
    return TEAMCATS.some(function (c) {
      return r[kk("t" + t, c.key)] !== undefined;
    });
  }
  // Averages only count judges who scored every category, like a speech's total
  function teamComplete(id, t) {
    return teamPunkteFor(id, t) !== null;
  }

  function judgeValue(j) {
    return j.v;
  }

  var cells = [];
  function scan(target, criterion, label) {
    var vals = [],
      judges = [];
    ids.forEach(function (id) {
      if (!includedFor(id, target)) return;
      var v = (remote[id] || {})[kk(target, criterion)];
      if (v !== undefined) {
        vals.push(v);
        judges.push({ id: id, name: peers[id].name, v: v });
      }
    });
    if (!vals.length) return;
    var mx = Math.max.apply(null, vals),
      mn = Math.min.apply(null, vals);
    cells.push({
      label: label,
      spread: mx - mn,
      avg: mean(vals),
      n: vals.length,
      judges: judges,
      key: target + "/" + criterion,
    });
  }
  activeSpeakerIndices().forEach(function (s) {
    CRITERIA.forEach(function (c) {
      scan("s" + s, c.key, labelOf("s" + s, c.key));
    });
  });
  TEAMS.forEach(function (_, t) {
    TEAMCATS.forEach(function (c) {
      scan("t" + t, c.key, labelOf("t" + t, c.key));
    });
  });
  cells.sort(function (a, b) {
    return b.spread - a.spread;
  });

  function scanGroup(target, keys, label) {
    var vals = [],
      judges = [];
    ids.forEach(function (id) {
      if (!includedFor(id, target)) return;
      var sum = 0,
        complete = true;
      keys.forEach(function (k) {
        var v = (remote[id] || {})[kk(target, k)];
        if (v === undefined) {
          complete = false;
          return;
        }
        sum += v;
      });
      if (!complete) return;
      vals.push(sum);
      judges.push({ id: id, name: peers[id].name, v: sum });
    });
    if (!vals.length) return null;
    return {
      label: label,
      spread: Math.max.apply(null, vals) - Math.min.apply(null, vals),
      avg: mean(vals),
      n: vals.length,
      judges: judges,
      key: target + "/grp-" + label,
      catKeys: keys.map(function (k) {
        return target + "/" + k;
      }),
    };
  }
  var TEAMGROUPS = TEAMGROUPS_INFO.map(function (g) {
    return g.label;
  });
  var groupCells = [];
  TEAMS.forEach(function (tm, t) {
    TEAMGROUPS.forEach(function (g) {
      var keys = TEAMCATS.filter(function (c) {
        return c.grp === g;
      }).map(function (c) {
        return c.key;
      });
      var gc = scanGroup("t" + t, keys, tm + " - " + g);
      if (gc) {
        gc.order = groupCells.length;
        groupCells.push(gc);
      }
    });
  });
  groupCells.sort(function (a, b) {
    return b.spread - a.spread;
  });

  // Each speech's totals from the judges counted for it, the single source for every speaker average below
  var speakerJudges = SPEAKERS.map(function (_, s) {
    var judges = [];
    ids.forEach(function (id) {
      if (!includedFor(id, "s" + s)) return;
      var v = personPunkteFor(id, s);
      if (v !== null) judges.push({ id: id, name: nameOf(id), v: v });
    });
    return judges;
  });
  // Full result overview in speaking order
  var speakerRows = speakerJudges.map(function (judges, s) {
    return {
      label: speakerLabel(s),
      avg: mean(judges.map(judgeValue)),
      n: judges.length,
    };
  });

  // Sorted by spread
  var totals = [];
  activeSpeakerIndices().forEach(function (s) {
    var judges = speakerJudges[s];
    if (!judges.length) return;
    var vals = judges.map(judgeValue);
    totals.push({
      label: speakerRows[s].label,
      spread: Math.max.apply(null, vals) - Math.min.apply(null, vals),
      avg: speakerRows[s].avg,
      n: judges.length,
      judges: judges,
      key: "s" + s,
      order: s,
    });
  });
  totals.sort(function (a, b) {
    return b.spread - a.spread;
  });

  // An inactive free speaker's stale average must not win best speech
  var bestSpeakerAvg = speakerRows.reduce(function (m, r, s) {
    return isActiveSpeaker(s) && r.avg !== null && r.avg > m ? r.avg : m;
  }, -Infinity);

  // A team's Ø total is the sum of averages (team points plus each speech), used by every result view
  var teamRows = TEAMS.map(function (tm, t) {
    var vals = [],
      teamPartial = false;
    ids.forEach(function (id) {
      if (!includedFor(id, "t" + t) || !teamEntered(id, t)) return;
      if (teamComplete(id, t)) vals.push(remoteTeamTotal(id, t));
      else teamPartial = true;
    });
    var teamAvg = mean(vals);
    var teamSpeakers = speakersOfTeam(t);
    var speakerSum = 0,
      scoredCount = 0;
    teamSpeakers.forEach(function (s) {
      var avg = speakerRows[s].avg;
      if (avg === null) return;
      speakerSum += avg;
      scoredCount++;
    });
    var grand =
      teamAvg !== null && scoredCount > 0 ? teamAvg + speakerSum : null;
    var partial =
      grand !== null && (teamPartial || scoredCount < teamSpeakers.length);
    return {
      label: tm,
      teamAvg: teamAvg,
      grand: grand,
      partial: partial,
    };
  });
  var bestGrand = teamRows.reduce(function (m, r) {
    return r.grand !== null && r.grand > m ? r.grand : m;
  }, -Infinity);
  var teamsComparable = teamRows.every(function (r) {
    return r.grand !== null;
  });

  return {
    ids: ids,
    includedFor: includedFor,
    nameOf: nameOf,
    remoteTeamTotal: remoteTeamTotal,
    teamEntered: teamEntered,
    teamComplete: teamComplete,
    cells: cells,
    groupCells: groupCells,
    teamGroups: TEAMGROUPS,
    totals: totals,
    speakerRows: speakerRows,
    bestSpeakerAvg: bestSpeakerAvg,
    teamRows: teamRows,
    bestGrand: bestGrand,
    teamsComparable: teamsComparable,
  };
}

// Speaker and team result tables for the mobile Chair's Ergebnis tab, in the schnellgrid look
function finalResultHTML(summary) {
  var fh = [
    '<table class="schnelltable schnellgrid finalTbl"><tr><th class="l">' +
      esc(i18n("common.speech")) +
      '</th><th class="schnellsum schnellgstart">' +
      esc(i18n("common.avgPoints")) +
      "</th></tr>",
  ];
  summary.speakerRows.forEach(function (r, s) {
    if (!isActiveSpeaker(s)) return;
    var isBest = r.avg !== null && r.avg === summary.bestSpeakerAvg;
    fh.push(
      '<tr class="' +
        (deductionPoints(s) ? "deducted" : "") +
        '"><td class="l ' +
        teamClass(SPEAKERS[s].team) +
        (isBest ? " best" : "") +
        '">' +
        esc(shortLabel(r.label)) +
        '</td><td class="schnellsum schnellgstart ' +
        (r.avg === null ? "mt" : "tot") +
        (isBest ? " best" : "") +
        '">' +
        (r.avg === null ? "-" : r.avg.toFixed(1)) +
        "</td></tr>",
    );
  });

  fh.push(
    '</table><table class="schnelltable schnellgrid finalTbl"><tr><th class="l">' +
      esc(i18n("common.team")) +
      "</th><th>" +
      esc(i18n("common.avgTeam")) +
      '</th><th class="schnellsum schnellgstart">' +
      esc(i18n("common.total")) +
      "</th></tr>",
  );
  summary.teamRows.forEach(function (r, t) {
    var isBest =
      summary.teamsComparable &&
      r.grand !== null &&
      r.grand === summary.bestGrand;
    var grandLabel =
      r.grand === null ? "-" : r.grand.toFixed(1) + (r.partial ? " *" : "");
    fh.push(
      '<tr><td class="l ' +
        teamClass(t) +
        (isBest ? " best" : "") +
        '">' +
        esc(r.label) +
        '</td><td class="' +
        (r.teamAvg === null ? "mt" : "") +
        '">' +
        (r.teamAvg === null ? "-" : r.teamAvg.toFixed(1)) +
        '</td><td class="schnellsum schnellgstart ' +
        (r.grand === null ? "mt" : "tot") +
        (isBest ? " best" : "") +
        '">' +
        grandLabel +
        "</td></tr>",
    );
  });
  fh.push("</table>");
  return fh.join("");
}

// Ballot: one column per adjudicator (chair first), one row per speaker plus team totals
function ballotSepRow(ncols) {
  var tr = el("tr", "tsep");
  var td = el("td");
  td.setAttribute("colspan", String(ncols));
  tr.appendChild(td);
  return tr;
}

// Ballot in the schnellgrid look (desktop dashboard and mobile Chair); short: phone-width speech labels
function fullBallotTable(summary, short) {
  var chairFirst = chairFirstIds(summary.ids);
  var ncols = chairFirst.length + 2;
  var table = el("table", "ballottable schnelltable schnellgrid");
  var head = el("tr");
  head.appendChild(el("th", "l", i18n("common.speech")));
  chairFirst.forEach(function (id) {
    head.appendChild(el("th", null, summary.nameOf(id)));
  });
  head.appendChild(el("th", "schnellsum schnellgstart", i18n("common.avg")));
  table.appendChild(head);

  // Row metadata, so best speech and best team can be marked once every row exists
  var speakerMeta = [];
  activeSpeakerIndices().forEach(function (s) {
    var tr = el("tr", deductionLevel(s) ? "deducted" : null);
    tr.appendChild(
      el(
        "td",
        "l " + teamClass(SPEAKERS[s].team),
        short ? shortLabel(speakerLabel(s)) : speakerLabel(s),
      ),
    );
    var vals = [],
      tds = [];
    chairFirst.forEach(function (id) {
      var v = personPunkteFor(id, s);
      var td = el("td", null, v === null ? "-" : String(v));
      tr.appendChild(td);
      vals.push(summary.includedFor(id, "s" + s) ? v : null);
      tds.push(td);
    });
    var scored = vals.filter(function (v) {
      return v !== null;
    });
    var avg = avgRound(scored);
    var avgTd = el(
      "td",
      "tot schnellsum schnellgstart",
      avg === null ? "-" : String(avg),
    );
    tr.appendChild(avgTd);
    table.appendChild(tr);
    speakerMeta.push({ vals: vals, avg: avg, tds: tds, avgTd: avgTd, tr: tr });
  });
  markColumnBest(speakerMeta, chairFirst.length);

  table.appendChild(ballotSepRow(ncols));

  TEAMS.forEach(function (tm, t) {
    var tr = el("tr");
    tr.appendChild(
      el(
        "td",
        "l tot " + teamClass(t),
        i18n("common.teamPointsOf", { team: shortLabel(tm) }),
      ),
    );
    var vals = [];
    chairFirst.forEach(function (id) {
      var entered = summary.teamEntered(id, t);
      var v = summary.remoteTeamTotal(id, t);
      var complete = summary.teamComplete(id, t);
      // "*" marks unfinished team points, which the average leaves out
      tr.appendChild(
        el("td", "tot", entered ? v + (complete ? "" : " *") : "-"),
      );
      if (complete && summary.includedFor(id, "t" + t)) vals.push(v);
    });
    var avg = avgRound(vals);
    tr.appendChild(
      el(
        "td",
        "tot schnellsum schnellgstart",
        avg === null ? "-" : String(avg),
      ),
    );
    table.appendChild(tr);
  });

  table.appendChild(ballotSepRow(ncols));

  // Each team's grand total per judge (team points plus own speakers), to mark the better team
  var teamMeta = [];
  TEAMS.forEach(function (tm, t) {
    var teamSpeakers = speakersOfTeam(t);
    var tr = el("tr", "grandtot");
    tr.appendChild(
      el(
        "td",
        "l tot " + teamClass(t),
        i18n("common.totalOf", { team: shortLabel(tm) }),
      ),
    );
    var vals = [],
      tds = [];
    chairFirst.forEach(function (id) {
      var teamPts = summary.remoteTeamTotal(id, t);
      var speakerSum = 0,
        complete = true;
      teamSpeakers.forEach(function (s) {
        var v = personPunkteFor(id, s);
        if (v === null) {
          complete = false;
          return;
        }
        speakerSum += v;
      });
      var grand = complete ? teamPts + speakerSum : null;
      var td = el("td", "tot", grand === null ? "-" : String(grand));
      tr.appendChild(td);
      vals.push(summary.includedFor(id, "t" + t) ? grand : null);
      tds.push(td);
    });
    // Ø is the sum of averages, so judges still count for what they finished; "*" while a speech is unscored or team points are unfinished
    var row = summary.teamRows[t];
    var avg = row.grand === null ? null : Math.round(row.grand * 100) / 100;
    var avgTd = el(
      "td",
      "tot schnellsum schnellgstart",
      avg === null ? "-" : String(avg) + (row.partial ? " *" : ""),
    );
    if (row.partial) avgTd.title = i18n("dash.provisional");
    tr.appendChild(avgTd);
    table.appendChild(tr);
    teamMeta.push({ vals: vals, avg: avg, tds: tds, avgTd: avgTd, tr: tr });
  });
  markColumnBest(teamMeta, chairFirst.length);

  return table;
}

// Marks the strictly highest row per column; ties get no mark
function markColumnBest(rows, ncols) {
  for (var col = 0; col < ncols; col++) {
    var best = null,
      bestRow = null,
      tie = false;
    rows.forEach(function (r) {
      var v = r.vals[col];
      if (v === null) return;
      if (best === null || v > best) {
        best = v;
        bestRow = r;
        tie = false;
      } else if (v === best) {
        tie = true;
      }
    });
    if (bestRow && !tie) bestRow.tds[col].classList.add("best");
  }
  var bestAvg = null,
    bestAvgRow = null,
    avgTie = false;
  rows.forEach(function (r) {
    if (r.avg === null) return;
    if (bestAvg === null || r.avg > bestAvg) {
      bestAvg = r.avg;
      bestAvgRow = r;
      avgTie = false;
    } else if (r.avg === bestAvg) {
      avgTie = true;
    }
  });
  if (bestAvgRow && !avgTie) {
    bestAvgRow.avgTd.classList.add("best");
    bestAvgRow.tr.classList.add("rowbest");
  }
}

// Mobile spread grids sort by "spread" (largest first) or "order" (speaking order), remembered on this device
// Switch showing every option side by side, the current one highlighted; choices: [{label, value, title}]
// folder: the desktop look, small folder tabs standing on the rule of a .dashtabs strip
function choiceToggle(label, choices, current, onPick, folder) {
  var wrap = el("div", "choicetoggle" + (folder ? " folder" : ""));
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-label", label);
  wrap.appendChild(el("span", null, label));
  choices.forEach(function (c) {
    var b = el("button", null, c.label);
    b.type = "button";
    if (folder) b.tabIndex = -1;
    if (c.title) b.title = c.title;
    b.setAttribute("aria-pressed", String(c.value === current));
    b.addEventListener("click", function () {
      if (c.value !== current) onPick(c.value);
    });
    wrap.appendChild(b);
  });
  return wrap;
}
function chairSpreadSort() {
  return LS.get("opd.spreadSort", "spread") === "order" ? "order" : "spread";
}
function chairSpreadSortToggle() {
  return choiceToggle(
    i18n("chair.sortBy"),
    [
      { label: i18n("common.spread"), value: "spread" },
      { label: i18n("chair.sortOrder"), value: "order" },
    ],
    chairSpreadSort(),
    function (v) {
      LS.set("opd.spreadSort", v);
      renderChair();
    },
  );
}
// Mobile counterparts of the Wertung table's trainee checkboxes, sharing their state
function chairTraineeToggle() {
  return choiceToggle(
    i18n("chair.trainees"),
    [
      { label: i18n("chair.traineesShow"), value: true },
      { label: i18n("chair.traineesHide"), value: false },
    ],
    dashShowTrainees,
    function (v) {
      dashShowTrainees = v;
      renderChair();
    },
  );
}
function chairSpreadTraineeToggle() {
  return choiceToggle(
    i18n("common.spread"),
    [
      { label: i18n("chair.withTrainees"), value: true },
      { label: i18n("chair.withoutTrainees"), value: false },
    ],
    dashIncludeTrainees,
    function (v) {
      dashIncludeTrainees = v;
      renderChair();
    },
  );
}
// Mobile spread grid (Rede/Team | Ø | n | ±), sorted by chairSpreadSort(); a tap opens the criteria breakdown as a row below
function chairSpreadTable(rows, headLabel, teamOfRow, detailCells) {
  var table = el("table", "schnelltable schnellgrid chairspreads");
  var head = el("tr");
  head.appendChild(el("th", "l", headLabel));
  head.appendChild(el("th", null, i18n("common.avg")));
  head.appendChild(el("th", null, "n"));
  head.appendChild(el("th", "schnellsum schnellgstart", "±"));
  table.appendChild(head);
  // The summary's rows already come sorted by spread
  if (chairSpreadSort() === "order")
    rows = rows.slice().sort(function (a, b) {
      return a.order - b.order;
    });
  rows.forEach(function (c) {
    var open = !!openSpread[c.key];
    var tr = el("tr", "chairspreadrow" + (c.spread >= 5 ? " hot" : ""));
    var lbl = el("td", "l " + teamClass(teamOfRow(c)));
    lbl.appendChild(el("span", "dashcaret", open ? "▾" : "▸"));
    lbl.appendChild(document.createTextNode(shortLabel(c.label)));
    tr.appendChild(lbl);
    // Trainees never count here, even when the spread includes them
    var avg = c.wings ? c.wings.avg.toFixed(1).replace(".", ",") : "-";
    tr.appendChild(el("td", null, avg));
    tr.appendChild(el("td", "mt", String(c.wings ? c.wings.n : 0)));
    tr.appendChild(el("td", "tot schnellsum schnellgstart", String(c.spread)));
    tr.addEventListener("click", function () {
      openSpread[c.key] = !openSpread[c.key];
      renderChair();
    });
    table.appendChild(tr);
    if (open) {
      var dtr = el("tr", "chairspreaddetail");
      var dtd = el("td");
      dtd.setAttribute("colspan", "4");
      dtd.appendChild(spreadDetailTable(c, detailCells(c)));
      dtr.appendChild(dtd);
      table.appendChild(dtr);
    }
  });
  return table;
}
// Spreads for speeches and team groups; the chair also gets the Freigeben switch on top
function chairSpreadsSection(summary) {
  var wrap = el("div");
  if (ME.is_chair) {
    var rel = el(
      "button",
      "btn ghost chairrelease" + (spreadOpen ? " on" : ""),
      spreadOpen
        ? i18n("chair.dashboardShared")
        : i18n("chair.dashboardLocked"),
    );
    rel.type = "button";
    rel.addEventListener("click", toggleSpreadOpen);
    wrap.appendChild(rel);
  }
  var toggles = el("div", "chairtoggles");
  toggles.appendChild(chairSpreadSortToggle());
  if (hasTrainees()) {
    toggles.appendChild(chairTraineeToggle());
    toggles.appendChild(chairSpreadTraineeToggle());
  }
  wrap.appendChild(toggles);
  var everyone = computeChairSummary(true);
  var spreadSummary = dashIncludeTrainees ? everyone : summary;
  // A spread needs two judges to mean anything here, while the Wertung table also shows single scores;
  // each row gets its judges to show and, for Ø and n, its counterpart without trainees
  function compared(list) {
    function rowOf(source, key) {
      return source[list].filter(function (x) {
        return x.key === key;
      })[0];
    }
    return spreadSummary[list]
      .filter(function (c) {
        return c.n >= 2;
      })
      .map(function (c) {
        c.wings = rowOf(summary, c.key);
        c.shown = rowOf(everyone, c.key).judges.filter(function (j) {
          return dashShowTrainees || !isTraineeId(j.id);
        });
        return c;
      });
  }
  var cells = compared("cells");
  var totals = compared("totals");
  var groupCells = compared("groupCells");
  wrap.appendChild(el("h2", "chairsubhead", i18n("chair.spreadsSpeeches")));
  if (!totals.length) {
    wrap.appendChild(el("p", "note", i18n("chair.noSpeechSpreads")));
  } else {
    wrap.appendChild(
      chairSpreadTable(
        totals,
        i18n("common.speech"),
        function (c) {
          return SPEAKERS[+c.key.slice(1)].team;
        },
        function (c) {
          return cells.filter(function (x) {
            return x.key.indexOf(c.key + "/") === 0;
          });
        },
      ),
    );
  }
  wrap.appendChild(el("h2", "chairsubhead", i18n("chair.spreadsTeams")));
  if (!groupCells.length) {
    wrap.appendChild(el("p", "note", i18n("chair.noTeamSpreads")));
  } else {
    wrap.appendChild(
      chairSpreadTable(
        groupCells,
        i18n("common.team"),
        function (c) {
          return +c.key.charAt(1);
        },
        // Categories with fewer than 2 judges have no cell
        function (c) {
          return cells
            .filter(function (x) {
              return c.catKeys.indexOf(x.key) !== -1;
            })
            .sort(function (a, b) {
              return c.catKeys.indexOf(a.key) - c.catKeys.indexOf(b.key);
            });
        },
      ),
    );
  }
  return wrap;
}
// One jury table row: online dot + name, Chair/Wing/Trainee, filled count, and (with actions) the Wing/Trainee switch
function chairJuryRow(spec, actions) {
  var tr = el("tr");
  var name = el("td", "l");
  name.appendChild(el("span", "dot " + (spec.online ? "on" : "off")));
  name.appendChild(document.createTextNode(" " + spec.name));
  if (spec.offline)
    name.appendChild(el("span", "matrixname", i18n("common.offline")));
  tr.appendChild(name);
  tr.appendChild(
    el(
      "td",
      spec.hidden ? "mt" : null,
      spec.isChair
        ? i18n("role.chair")
        : spec.hidden
          ? i18n("role.trainee")
          : i18n("role.wing"),
    ),
  );
  tr.appendChild(
    el(
      "td",
      "schnellsum schnellgstart" + (spec.filled < spec.expected ? " mt" : ""),
      spec.filled + "/" + spec.expected,
    ),
  );
  if (!actions) return tr;
  var act = el("td");
  if (!spec.isChair) {
    var b = el(
      "button",
      "x",
      spec.hidden ? i18n("jury.toWing") : i18n("jury.toTrainee"),
    );
    b.type = "button";
    b.addEventListener("click", function () {
      confirmHiddenToggle(spec.id, spec.name, !spec.hidden);
    });
    act.appendChild(b);
  }
  tr.appendChild(act);
  return tr;
}
// Cells a judge has scored, out of expectedCellCount(); counted here, since the server only reports it when the jury changes
function filledCellCount(id) {
  var scores = remote[id] || {};
  return Object.keys(scores).filter(function (k) {
    return k.charAt(0) === "t" || isActiveSpeaker(+k.slice(1).split("|")[0]);
  }).length;
}
// Jury table (Name | Rolle | Stand), plus Aktionen for the chair's Jury tab; the room menus show it read-only
function juryTable(actions) {
  var ids = Object.keys(peers);
  var offlineIds = Object.keys(offlineJudges);
  if (!ids.length && !offlineIds.length)
    return el("p", "note", i18n("jury.empty"));
  var table = el("table", "schnelltable schnellgrid chairjury");
  var head = el("tr");
  head.appendChild(el("th", "l", i18n("common.name")));
  head.appendChild(el("th", null, i18n("common.role")));
  head.appendChild(el("th", "schnellsum schnellgstart", i18n("jury.progress")));
  if (actions) head.appendChild(el("th", null, i18n("jury.actions")));
  table.appendChild(head);
  ids.forEach(function (id) {
    var j = peers[id];
    table.appendChild(
      chairJuryRow(
        {
          id: id,
          name: j.name,
          online: j.online,
          isChair: j.is_chair,
          hidden: j.hidden,
          filled: filledCellCount(id),
          expected: expectedCellCount(),
        },
        actions,
      ),
    );
  });
  offlineIds.forEach(function (id) {
    var j = offlineJudges[id];
    table.appendChild(
      chairJuryRow(
        {
          id: OFFLINE_ID_PREFIX + id,
          name: j.name,
          online: false,
          offline: true,
          hidden: j.hidden,
          filled: offlineFilledCount(id),
          expected: offlineExpectedCellCount(),
        },
        actions,
      ),
    );
  });
  return table;
}
// Room-menu heading for the jury: counted judges, then trainees if any
function juryCountLabel() {
  var n = visibleJudgeCount();
  var total = Object.keys(peers).length + Object.keys(offlineJudges).length;
  var label = i18n(n === 1 ? "jury.countOne" : "jury.countMany", { n: n });
  var trainees = total - n;
  if (trainees > 0)
    label +=
      ", " +
      i18n(trainees === 1 ? "jury.traineesOne" : "jury.traineesMany", {
        n: trainees,
      });
  return label;
}
// Chair-only jury block of both room menus (desktop room panel and mobile Raum menu)
function roomJurySection() {
  var jury = el("div", "roomsec");
  jury.appendChild(el("div", "roomlbl", juryCountLabel()));
  jury.appendChild(juryTable(false));
  return jury;
}
function chairJurySection() {
  var wrap = el("div");
  wrap.appendChild(juryTable(true));

  var ffr = el("button", "btn ghost", i18n("free.change"));
  ffr.type = "button";
  ffr.addEventListener("click", openFreeSpeakersModal);
  wrap.appendChild(ffr);
  var handOver = handOverButton("btn ghost");
  if (handOver) wrap.appendChild(handOver);
  return wrap;
}
// Mobile Chair tab: folder tabs (Spreads, Ergebnis, Ballot, Jury) for the chair; wings with the released dashboard get Spreads and Ergebnis
// Kept across rebuilds, since the OpenTab requests write their status into it when they finish
var mobileOpenTab = el("div");
mobileOpenTab.id = "v-opentabm";
function renderChair() {
  var root = document.getElementById("v-chair");
  // Don't interrupt typing a URL, but let a tap on another tab through even if the input keeps the focus
  if (dashSectionByView.chairm === "opentab" && dashEditGuard(mobileOpenTab))
    return;
  var summary = computeChairSummary();
  root.innerHTML = "";
  var sections = [
    {
      key: "spreads",
      label: i18n("chair.tabSpreads"),
      build: function () {
        return chairSpreadsSection(summary);
      },
    },
    {
      key: "result",
      label: i18n("chair.tabResult"),
      build: function () {
        var d = el("div");
        d.innerHTML = finalResultHTML(summary);
        return d;
      },
    },
  ];
  if (ME.is_chair)
    sections.push(
      {
        key: "ballot",
        label: i18n("common.ballot"),
        build: function () {
          var d = el("div");
          var scrollHost = el("div");
          scrollHost.style.overflowX = "auto";
          scrollHost.appendChild(fullBallotTable(summary, true));
          d.appendChild(scrollHost);
          return d;
        },
      },
      { key: "jury", label: i18n("common.jury"), build: chairJurySection },
      {
        key: "opentab",
        label: i18n("chair.tabOpenTab"),
        build: function () {
          return mobileOpenTab;
        },
      },
    );
  root.appendChild(dashTabbedSheet("chairm", sections, null, renderChair));
  // Filled once attached, and a no-op while another tab is open
  renderOpenTab("v-opentabm");
  applyPickedRow(root);
}

// Desktop layout for any judge above isDesktopWidth(); only the Dashboard view is chair-only,
// and every desktop view is wide and desktop-only
var dashboardSelected = { kind: "speaker", s: 0 };
var dashboardView = "namen";
// Last-focused field per view, so Alt+I returns to where you were
var lastFocusByView = {};
// Persists the desktop nav tab per room across reloads
function setDashboardView(v) {
  dashboardView = v;
  if (ME) LS.set("opd.dashboardView." + ME.code, v);
}

function isDesktopWidth() {
  return !!(ME && window.matchMedia("(min-width: 1024px)").matches);
}
function isDesktopChair() {
  return isDesktopWidth() && ME.is_chair;
}
// Falls back to "schnell" when the stored view is unreachable or no longer exists on desktop
function effectiveDashboardView() {
  if (dashboardView === "dashboard" && !ME.is_chair && !spreadOpen)
    return "schnell";
  if (
    dashboardView === "offline" &&
    (!ME.is_chair || !Object.keys(offlineJudges).length)
  )
    return "schnell";
  if (
    dashboardView === "matrix" ||
    dashboardView === "sheet" ||
    dashboardView === "team"
  )
    return "schnell";
  return dashboardView;
}
// Falls back to "namen" when the stored view is not reachable (any more)
function effectiveMobileView() {
  if (view === "chair" && !ME.is_chair && !spreadOpen) return "namen";
  // Stored by older versions, where OpenTab was a view of its own
  if (view === "opentabm") return ME.is_chair ? "chair" : "namen";
  if (
    view === "offlinem" &&
    (!ME.is_chair || !Object.keys(offlineJudges).length)
  )
    return "namen";
  return view;
}

// On desktop widths all mobile views and the dock are hidden
function applyLayoutMode() {
  var dash = isDesktopWidth();
  var app = document.getElementById("app");
  app.classList.toggle("dashboard-mode", dash);
  document.getElementById("dashNav").classList.toggle("hide", !dash);
  document.getElementById("dashJury").classList.toggle("hide", !dash);

  var ev = effectiveDashboardView();
  document
    .getElementById("v-namenroom")
    .classList.toggle("hide", !dash || ev !== "namen");
  document
    .getElementById("v-dashboard")
    .classList.toggle("hide", !dash || ev !== "dashboard");
  document
    .getElementById("v-schnell")
    .classList.toggle("hide", !dash || ev !== "schnell");
  document
    .getElementById("v-blatt")
    .classList.toggle("hide", !dash || ev !== "blatt");
  document
    .getElementById("v-teampoints")
    .classList.toggle("hide", !dash || ev !== "teampoints");
  document
    .getElementById("v-notes")
    .classList.toggle("hide", !dash || ev !== "notes");
  document
    .getElementById("v-offline")
    .classList.toggle("hide", !dash || ev !== "offline");
  document
    .getElementById("v-opentab")
    .classList.toggle("hide", !dash || ev !== "opentab");
  document
    .getElementById("v-settings")
    .classList.toggle("hide", !dash || ev !== "settings");
  // Desktop replaces the ⋮ menu with the Einstellungen tab and the Raum tab's panel
  document.getElementById("settingsTab").classList.toggle("hide", !dash);
  document.getElementById("menuBtn").classList.toggle("hide", dash);
  if (dash) closeMenu();
  else closeRoomPanel();

  if (dash) {
    [
      "v-namen",
      "v-sheet",
      "v-team",
      "v-matrix",
      "v-chair",
      "v-offlinem",
    ].forEach(function (id) {
      document.getElementById(id).classList.add("hide");
    });
    document.getElementById("dock").classList.add("hide");
    document.getElementById("dockSheet").classList.add("hide");
    document.getElementById("dockTeam").classList.add("hide");
    // Clear the mobile tab-bar spacer when widening back to desktop
    syncDockSpacer();
  } else {
    document.getElementById("tabs").classList.remove("hide");
    // Restore the dock when shrinking back to mobile, or there's no way to score
    document.getElementById("dock").classList.remove("hide");
    showView(effectiveMobileView());
    updateOfflineTab();
    syncDockSpacer();
  }
}

// Pads the viewport so the fixed mobile .tabs bar doesn't cover the last row; rerun when its height or visibility changes
function syncDockSpacer() {
  var vp = document.getElementById("viewport");
  var tabs = document.getElementById("tabs");
  if (!vp || !tabs) return;
  vp.style.paddingBottom =
    isDesktopWidth() || tabs.classList.contains("hide")
      ? ""
      : tabs.offsetHeight + 14 + "px";
}

function renderDashChrome() {
  [].forEach.call(
    document.querySelectorAll('#dashNav button[data-dv="dashboard"]'),
    function (b) {
      b.classList.toggle("hide", !ME.is_chair && !spreadOpen);
    },
  );
  [].forEach.call(
    document.querySelectorAll('#dashNav button[data-dv="offline"]'),
    function (b) {
      // Hidden until an offline judge exists (see addOfflineJudge())
      b.classList.toggle(
        "hide",
        !ME.is_chair || !Object.keys(offlineJudges).length,
      );
    },
  );

  // Show each visible tab's Alt+number shortcut in its tooltip; data-tip keeps the original title
  var visibleTabs = [].filter.call(
    document.querySelectorAll("#dashNav button[data-dv]"),
    function (b) {
      return !b.classList.contains("hide");
    },
  );
  visibleTabs.forEach(function (b, i) {
    if (b.dataset.tip === undefined) b.dataset.tip = b.title;
    b.title = i18n("nav.tipWithShortcut", { tip: b.dataset.tip, n: i + 1 });
  });

  // Raum tab: the room code, folding open into the room panel
  var jury = document.getElementById("dashJury");
  jury.innerHTML = "";
  var roomTab = el("button", "dashroom", i18n("room.title", { code: ME.code }));
  roomTab.type = "button";
  roomTab.id = "roomTab";
  roomTab.tabIndex = -1;
  roomTab.setAttribute("aria-haspopup", "true");
  roomTab.setAttribute("aria-expanded", String(roomPanelOpen()));
  roomTab.addEventListener("click", function (e) {
    e.stopPropagation();
    toggleRoomPanel();
  });
  jury.appendChild(roomTab);

  var ev = effectiveDashboardView();
  [].forEach.call(
    document.querySelectorAll("#dashNav button[data-dv], #settingsTab"),
    function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.dv === ev));
    },
  );
  // Blatt, Teampunkte and Notizen open with a team band, so the active tab takes Regierung's colour to join it
  var nav = document.getElementById("dashNav");
  nav.classList.remove("team-gov", "team-opp", "team-free");
  if (ev === "blatt") nav.classList.add(teamClass(SPEAKERS[cs].team));
  else if (ev === "teampoints" || ev === "notes")
    nav.classList.add(teamClass(0));

  // Keep an open room panel live, since the tab is rebuilt on every render()
  if (roomPanelOpen()) renderRoomPanel();
}

// Judges that count towards the averages: non-trainee online and offline judges
function visibleJudgeCount() {
  var online = Object.keys(peers).filter(function (id) {
    return !peers[id].hidden;
  }).length;
  var offline = Object.keys(offlineJudges).filter(function (id) {
    return !offlineJudges[id].hidden;
  }).length;
  return online + offline;
}

// Room panel below the Raum tab: room code and link, the jury (chairs only, as a read-only table), and leaving
// Fixed to the body rather than inside .bar, so it isn't clipped and stays put while the bar is rebuilt
function ensureRoomPanel() {
  var p = document.getElementById("roomPanel");
  if (p) return p;
  p = el("div", "roompanel hide");
  p.id = "roomPanel";
  document.body.appendChild(p);
  return p;
}
function roomPanelOpen() {
  var p = document.getElementById("roomPanel");
  return !!p && !p.classList.contains("hide");
}
function renderRoomPanel() {
  var p = ensureRoomPanel();
  p.textContent = "";

  var room = el("div", "roomsec");
  room.appendChild(el("div", "roomlbl", i18n("room.heading")));
  room.appendChild(roomLinkLine());
  p.appendChild(room);

  if (ME.is_chair) p.appendChild(roomJurySection());

  var foot = el("div", "roomfoot");
  var leave = el("button", "roomleave", i18n("room.leave"));
  leave.type = "button";
  leave.tabIndex = -1;
  leave.addEventListener("click", function () {
    closeRoomPanel();
    leaveRoom();
  });
  foot.appendChild(leave);
  p.appendChild(foot);

  // Hangs from the tab's lower edge, right-aligned with it, like a folder sheet
  var tab = document.getElementById("roomTab");
  if (tab) {
    var r = tab.getBoundingClientRect();
    p.style.top = r.bottom + "px";
    p.style.left = Math.max(8, r.right - p.offsetWidth) + "px";
  }
}
function closeRoomPanel() {
  var p = document.getElementById("roomPanel");
  if (p) p.classList.add("hide");
  var tab = document.getElementById("roomTab");
  if (tab) tab.setAttribute("aria-expanded", "false");
}
function toggleRoomPanel() {
  if (roomPanelOpen()) {
    closeRoomPanel();
    return;
  }
  ensureRoomPanel().classList.remove("hide");
  var tab = document.getElementById("roomTab");
  if (tab) tab.setAttribute("aria-expanded", "true");
  // Rendered after the tab takes its open look, so the panel lines up with its final edge
  renderRoomPanel();
}
document.addEventListener("click", function (e) {
  if (!roomPanelOpen()) return;
  if (e.target.closest("#roomPanel") || e.target.closest("#roomTab")) return;
  closeRoomPanel();
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape" && roomPanelOpen()) closeRoomPanel();
});
var DASHNAV_ICON_FROM = {
  namen: "namen",
  blatt: "sheet",
  teampoints: "team",
  schnell: "matrix",
  dashboard: "chair",
  notes: "notes",
  offline: "offline",
  opentab: "opentab",
  settings: "settings",
};
function placeholderTabIcon() {
  var NS = "http://www.w3.org/2000/svg";
  var icon = document.createElementNS(NS, "svg");
  icon.setAttribute("class", "tabicon");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  var r = document.createElementNS(NS, "rect");
  r.setAttribute("class", "tabiconph");
  r.setAttribute("x", "3.5");
  r.setAttribute("y", "3.5");
  r.setAttribute("width", "13");
  r.setAttribute("height", "13");
  r.setAttribute("rx", "1.5");
  icon.appendChild(r);
  return icon;
}
function tabIcon(name) {
  var src =
    name &&
    document.querySelector(
      '#tabs button[data-t="' +
        name +
        '"] .tabicon, #iconTemplates [data-icon="' +
        name +
        '"]',
    );
  if (!src) return placeholderTabIcon();
  var icon = src.cloneNode(true);
  icon.removeAttribute("data-icon");
  return icon;
}
function initDashNavIcons() {
  [].forEach.call(
    document.querySelectorAll("#dashNav button[data-dv], #settingsTab"),
    function (b) {
      b.insertBefore(tabIcon(DASHNAV_ICON_FROM[b.dataset.dv]), b.firstChild);
    },
  );
  var offlineTab = document.getElementById("tabOffline");
  offlineTab.insertBefore(tabIcon("offline"), offlineTab.firstChild);
  // Mobile Raum tab carries the same icon as the desktop Einstellungen tab, after the label
  document.getElementById("menuBtn").appendChild(tabIcon("settings"));
}
initDashNavIcons();
document.getElementById("dashNav").addEventListener("click", function (e) {
  var b = e.target.closest("button[data-dv]");
  if (!b) return;
  if (b.dataset.dv === "dashboard" && !ME.is_chair && !spreadOpen) return;
  if (b.dataset.dv === "offline" && !ME.is_chair) return;
  setDashboardView(b.dataset.dv);
  render();
});
function visibleNavButtons() {
  return [].slice.call(
    document.querySelectorAll("#dashNav button[data-dv]:not(.hide)"),
  );
}
// Keyboard switch to another nav view, remembering focus per view
function jumpToDashboardView(target) {
  var ae = document.activeElement;
  if (ae && ae.id) lastFocusByView[effectiveDashboardView()] = ae.id;
  commitActiveInput();
  setDashboardView(target);
  render();
  var restoreId = lastFocusByView[target];
  var restoreEl = restoreId && document.getElementById(restoreId);
  if (restoreEl) restoreEl.focus();
}
// PageUp/PageDown cycle the nav views
document.addEventListener("keydown", function (e) {
  if (!ME || !isDesktopWidth()) return;
  if (e.key !== "PageUp" && e.key !== "PageDown") return;
  var views = visibleNavButtons().map(function (b) {
    return b.dataset.dv;
  });
  if (views.length < 2) return;
  e.preventDefault();
  var idx = Math.max(0, views.indexOf(effectiveDashboardView()));
  var dir = e.key === "PageDown" ? 1 : -1;
  jumpToDashboardView(views[(idx + dir + views.length) % views.length]);
});

// Commits a pending score edit and blurs notes before a shortcut navigates,
// so dashEditGuard() doesn't mistake it for an edit in progress and skip the render
function commitActiveInput() {
  var ae = document.activeElement;
  if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) ae.blur();
}

// Alt+1..9 jump to a visible #dashNav tab
document.addEventListener("keydown", function (e) {
  if (!ME || !isDesktopWidth()) return;
  if (!e.altKey || !/^[1-9]$/.test(e.key)) return;
  var btn = visibleNavButtons()[Number(e.key) - 1];
  if (!btn) return;
  e.preventDefault();
  jumpToDashboardView(btn.dataset.dv);
});

// Holding Alt reveals key badges on the nav tabs and timer; numbers follow the visible tabs
function setAltHints(on) {
  if (on) {
    var btns = document.querySelectorAll("#dashNav button[data-dv]");
    var n = 0;
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].classList.contains("hide") || n >= 9) {
        btns[i].removeAttribute("data-hint");
      } else {
        btns[i].setAttribute("data-hint", String(++n));
      }
    }
    document.getElementById("timerWidget").setAttribute("data-hint", "T");
  }
  document.body.classList.toggle("althints", on);
}
document.addEventListener("keydown", function (e) {
  if (e.key !== "Alt" || e.repeat) return;
  if (!ME || !isDesktopWidth()) return;
  setAltHints(true);
});
document.addEventListener("keyup", function (e) {
  if (e.key !== "Alt") return;
  // Stops a lone Alt tap from moving focus to the browser's menu
  if (document.body.classList.contains("althints")) e.preventDefault();
  setAltHints(false);
});
// Alt+Tab never delivers the keyup, so clear on focus loss too
window.addEventListener("blur", function () {
  setAltHints(false);
});

// Alt+T toggles the timer modal
document.addEventListener("keydown", function (e) {
  if (!ME || !isDesktopWidth()) return;
  if (!e.altKey || e.key.toLowerCase() !== "t") return;
  e.preventDefault();
  if (document.getElementById("timerModal")) closeTimerModal();
  else openTimerModal();
});
// Traps Tab inside the timer modal while it's open
document.addEventListener("keydown", function (e) {
  if (e.key !== "Tab") return;
  var m = document.getElementById("timerModal");
  if (!m) return;
  var f = timerModalFocusables();
  if (!f.length) {
    e.preventDefault();
    return;
  }
  var first = f[0],
    last = f[f.length - 1],
    active = document.activeElement;
  if (e.shiftKey) {
    if (active === first || !m.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !m.contains(active)) {
    e.preventDefault();
    first.focus();
  }
});

// Alt+, / Alt+. step to the previous/next speech on Blatt (same field kind focused), else through the view's folder tabs
document.addEventListener("keydown", function (e) {
  if (!ME || !isDesktopWidth()) return;
  if (!e.altKey || (e.key !== "," && e.key !== ".")) return;
  var view = effectiveDashboardView();
  if (view !== "blatt") {
    var tabs = [].slice.call(
      document.querySelectorAll("#v-" + view + " .dashtabs > button"),
    );
    var cur = -1;
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].getAttribute("aria-pressed") === "true") cur = i;
    }
    var to = tabs[cur + (e.key === "." ? 1 : -1)];
    if (cur === -1 || !to) return;
    e.preventDefault();
    commitActiveInput();
    to.click();
    return;
  }
  var wasNote =
    document.activeElement &&
    document.activeElement.classList.contains("blattnotes");
  var n = e.key === "." ? nextActiveSpeaker(cs) : prevActiveSpeaker(cs);
  if (n === -1) return;
  e.preventDefault();
  commitActiveInput();
  cs = n;
  render();
  var first = document.querySelector(
    "#v-blatt " + (wasNote ? ".blattnotes" : ".blattinput"),
  );
  if (first) first.focus();
});

// Alt+I swaps between Blatt and Teampunkte to log an interjection and jump back
document.addEventListener("keydown", function (e) {
  if (!ME || !isDesktopWidth()) return;
  if (!e.altKey || e.key.toLowerCase() !== "i") return;
  var ev = effectiveDashboardView();
  if (ev !== "blatt" && ev !== "teampoints") return;
  e.preventDefault();
  var ae = document.activeElement;
  if (ae && ae.id) lastFocusByView[ev] = ae.id;
  commitActiveInput();
  var target = ev === "blatt" ? "teampoints" : "blatt";
  setDashboardView(target);
  render();
  var restoreId = lastFocusByView[target];
  // From a team speech, land on the opposing team's Zwischenfragen note; free speakers use the remembered field
  if (ev === "blatt" && target === "teampoints") {
    var spTeam = SPEAKERS[cs].team;
    if (spTeam === 0 || spTeam === 1) {
      var oppId = "teampoints-note-t" + (1 - spTeam) + "-zfrag";
      if (document.getElementById(oppId)) {
        restoreId = oppId;
        lastFocusByView.teampoints = oppId;
      }
    }
  }
  var restored = restoreId && document.getElementById(restoreId);
  var first =
    restored || document.querySelector("#v-" + target + " .blattnotes");
  if (first) first.focus();
});

// Local display toggles of the Wertung table and the mobile spreads, never persisted: trainee columns, and trainees counting in its spreads
var dashShowTrainees = true;
var dashIncludeTrainees = false;
function dashTraineeToggle(label, checked, onChange) {
  var lbl = el("label", "dashtraineetoggle");
  var cb = el("input");
  cb.type = "checkbox";
  cb.checked = checked;
  cb.addEventListener("change", function () {
    onChange(cb.checked);
    renderDashboard();
  });
  lbl.appendChild(cb);
  lbl.appendChild(document.createTextNode(" " + label));
  return lbl;
}
function isTraineeId(id) {
  return isOfflineId(id)
    ? offlineJudges[offlineRealId(id)].hidden
    : peers[id].hidden;
}
// The trainee toggles are only offered while the room has a trainee, online or offline
function hasTrainees() {
  return (
    Object.keys(peers).some(function (id) {
      return peers[id].hidden;
    }) ||
    Object.keys(offlineJudges).some(function (id) {
      return offlineJudges[id].hidden;
    })
  );
}
// Judge columns of the Wertung table and its breakdowns; offline judges only have totals, so they come last
function dashJudgeColumns() {
  var offlineIds = Object.keys(offlineJudges).map(function (id) {
    return OFFLINE_ID_PREFIX + id;
  });
  return chairFirstIds(Object.keys(peers))
    .concat(offlineIds)
    .filter(function (id) {
      return dashShowTrainees || !isTraineeId(id);
    });
}

// Whether two dashboard selections point at the same row
function dashSameTarget(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "none") return false;
  return a.kind === "speaker" ? a.s === b.s : a.t === b.t && a.grp === b.grp;
}

// Reuses spreadOpen; opening it also gives wings a read-only dashboard
function dashFreigebenToggle() {
  return choiceToggle(
    i18n("dash.share"),
    [
      {
        label: i18n("dash.locked"),
        value: false,
        title: i18n("dash.lockedTip"),
      },
      {
        label: i18n("dash.shared"),
        value: true,
        title: i18n("dash.sharedTip"),
      },
    ],
    spreadOpen,
    toggleSpreadOpen,
    true,
  );
}
// Chair-only: releases or locks the spreads for wings (desktop Freigeben tab and the mobile Spreads tab)
function toggleSpreadOpen() {
  writeRoomOp({ kind: "share", open: !spreadOpen });
  updateChairTab();
  render();
}

// Builds a desktop view as folder-tabbed sections, remembering the open tab per view;
// sections: [{key, label, build() -> node}], aside(curKey) -> node|null
var dashSectionByView = {};
function dashTabbedSheet(viewKey, sections, aside, rerender) {
  var cur = dashSectionByView[viewKey];
  var active = sections.filter(function (s) {
    return s.key === cur;
  })[0];
  if (!active) {
    active = sections[0];
    cur = active.key;
  }
  var sheet = el("div", "dashsheet");
  var strip = el("div", "dashtabs");
  var curIdx = sections.indexOf(active);
  sections.forEach(function (s, i) {
    var b = el("button", null, s.label);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("aria-pressed", String(s.key === cur));
    // Alt+, / Alt+. targets, shown as badges while Alt is held
    if (i === curIdx - 1) b.dataset.hint = ",";
    if (i === curIdx + 1) b.dataset.hint = ".";
    b.addEventListener("click", function () {
      commitActiveInput(); // iOS keeps a field focused on button taps, which would block the rebuild
      dashSectionByView[viewKey] = s.key;
      rerender();
    });
    strip.appendChild(b);
  });
  var side = aside && aside(cur);
  if (side) {
    side.classList.add("dashtabsaside");
    strip.appendChild(side);
  }
  sheet.appendChild(strip);
  // Per-section class hook for sizing rules
  var body = el("div", "dashtabbody dashtabbody-" + cur);
  body.appendChild(active.build());
  sheet.appendChild(body);
  return sheet;
}

// Dashboard aside: Freigeben for the chair
function dashDashboardAside() {
  var aside = el("div");
  if (ME.is_chair) aside.appendChild(dashFreigebenToggle());
  return aside;
}

// "Auffällig" cell: criteria and categories with a spread of 5 or more, largest first, short names unless full is set
function dashHotCats(spreadSummary, keys, full) {
  return spreadSummary.cells
    .filter(function (c) {
      return c.spread >= 5 && keys.indexOf(c.key) !== -1;
    })
    .map(function (c) {
      var k = c.key.split("/")[1];
      var cat = CRITERIA.concat(TEAMCATS).filter(function (x) {
        return x.key === k;
      })[0];
      return (cat ? (full ? cat.label : cat.short) : k) + " ±" + c.spread;
    })
    .join(", ");
}

// Row order of the Wertung table, remembered on this device: "team", "spread" (largest first) or "order" (speaking order)
function dashWertungSort() {
  var v = LS.get("opd.dashWertungSort", "team");
  return v === "spread" || v === "order" ? v : "team";
}
// Controls standing on the Wertung table: the row orders as small folder tabs, the trainee toggles on the right
function dashWertungControls() {
  var bar = el("div", "dashwcontrols");
  var group = el("div", "dashwtabs");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", i18n("chair.sortBy"));
  [
    { label: i18n("dash.sortTeam"), value: "team" },
    { label: i18n("dash.sortSpread"), value: "spread" },
    { label: i18n("dash.sortOrder"), value: "order" },
  ].forEach(function (c) {
    var b = el("button", null, c.label);
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("aria-pressed", String(c.value === dashWertungSort()));
    b.addEventListener("click", function () {
      LS.set("opd.dashWertungSort", c.value);
      renderDashboard();
    });
    group.appendChild(b);
  });
  bar.appendChild(group);
  if (!hasTrainees()) return bar;
  var toggles = el("div", "dashwtoggles");
  toggles.appendChild(
    dashTraineeToggle(
      i18n("dash.showTrainees"),
      dashShowTrainees,
      function (on) {
        dashShowTrainees = on;
      },
    ),
  );
  toggles.appendChild(
    dashTraineeToggle(
      i18n("dash.includeTrainees"),
      dashIncludeTrainees,
      function (on) {
        dashIncludeTrainees = on;
      },
    ),
  );
  bar.appendChild(toggles);
  return bar;
}

// Wertung tab: one row per speech and team group with each judge's total, Ø, spread and flagged categories;
// clicking a row toggles its Wertungsvergleich below it
function dashWertungTable(summary, spreadSummary) {
  var chairFirst = dashJudgeColumns();
  var ncols = chairFirst.length + 4;
  var table = el("table", "ballottable schnelltable schnellgrid dashwtable");
  var head = el("tr");
  head.appendChild(el("th", "l", i18n("dash.speechOrCategory")));
  chairFirst.forEach(function (id) {
    head.appendChild(
      el("th", isTraineeId(id) ? "trainee" : null, summary.nameOf(id)),
    );
  });
  head.appendChild(el("th", "schnellsum schnellgstart", i18n("common.avg")));
  head.appendChild(el("th", "schnellsum", i18n("common.spread")));
  head.appendChild(el("th", "l dashhot", i18n("dash.notable")));
  table.appendChild(head);

  function fullRow(cls, text) {
    var tr = el("tr", cls);
    var td = el("td", null, text);
    td.setAttribute("colspan", String(ncols));
    tr.appendChild(td);
    return tr;
  }
  // Trainees and judges excluded from this target are greyed out
  function judgeCls(id, target) {
    return isTraineeId(id) || !summary.includedFor(id, target)
      ? "trainee"
      : null;
  }
  // spec: {target, cls, label, cellFor(id) -> {text, cls}, avg, spread, hotKeys, detail() -> node}
  function addRow(spec) {
    var open = dashSameTarget(spec.target, dashboardSelected);
    var tr = el("tr", "dashwrow " + spec.cls + (open ? " open" : ""));
    var lbl = el("td", "l");
    lbl.appendChild(el("span", "dashcaret", open ? "▾" : "▸"));
    lbl.appendChild(el("span", "dashwname", spec.label));
    tr.appendChild(lbl);
    chairFirst.forEach(function (id) {
      var c = spec.cellFor(id);
      tr.appendChild(el("td", c.cls || null, c.text));
    });
    tr.appendChild(el("td", "tot schnellsum schnellgstart", spec.avg));
    tr.appendChild(dashSpreadCell(spec.spread));
    var hotTd = el("td", "l dashhot", dashHotCats(spreadSummary, spec.hotKeys));
    if (hotTd.textContent)
      hotTd.title = dashHotCats(spreadSummary, spec.hotKeys, true);
    tr.appendChild(hotTd);
    tr.addEventListener("click", function () {
      dashboardSelected = open ? { kind: "none" } : spec.target;
      renderDashboard();
    });
    table.appendChild(tr);
    if (open) {
      var exp = fullRow("dashwexp", "");
      exp.firstChild.appendChild(spec.detail());
      table.appendChild(exp);
    }
  }

  function speakerSpec(s) {
    var avg = summary.speakerRows[s].avg;
    return {
      target: { kind: "speaker", s: s },
      cls: teamClass(teamOf(s)) + (deductionLevel(s) ? " deducted" : ""),
      label: speakerLabel(s),
      cellFor: function (id) {
        var v = personPunkteFor(id, s);
        return {
          text: v === null ? "-" : String(v),
          cls: judgeCls(id, "s" + s),
        };
      },
      avg: avg === null ? "-" : avg.toFixed(1),
      spread: spreadOfKey(spreadSummary.totals, "s" + s),
      hotKeys: CRITERIA.map(function (c) {
        return "s" + s + "/" + c.key;
      }),
      detail: function () {
        return dashBallotTable(summary, s);
      },
    };
  }
  function teamSpec(t, g) {
    var cats = g.cats.map(function (i) {
      return TEAMCATS[i];
    });
    var key = "t" + t + "/grp-" + TEAMS[t] + " - " + g.label;
    var gc = summary.groupCells.filter(function (x) {
      return x.key === key;
    })[0];
    return {
      target: { kind: "team", t: t, grp: g.label },
      cls: teamClass(t) + " dashwteam",
      // Only the team order has a heading that names the team
      label:
        sort === "team"
          ? g.label
          : i18n("dash.groupOfTeam", { group: g.label, team: TEAMS[t] }),
      cellFor: function (id) {
        // Offline judges only have a team total
        if (isOfflineId(id))
          return {
            text: i18n("common.notAvailable"),
            cls: judgeCls(id, "t" + t),
          };
        var sum = 0,
          complete = true;
        cats.forEach(function (c) {
          var v = (remote[id] || {})[kk("t" + t, c.key)];
          if (v === undefined) complete = false;
          else sum += v;
        });
        return {
          text: complete ? String(sum) : "-",
          cls: judgeCls(id, "t" + t),
        };
      },
      avg: gc ? gc.avg.toFixed(1) : "-",
      spread: spreadOfKey(spreadSummary.groupCells, key),
      hotKeys: cats.map(function (c) {
        return "t" + t + "/" + c.key;
      }),
      detail: function () {
        return dashTeamBallotTable(summary, t, g.label);
      },
    };
  }
  function addGroup(cls, title, specs) {
    if (!specs.length) return;
    table.appendChild(fullRow("dashwgrp" + (cls ? " " + cls : ""), title));
    // Rows without a spread yet go last, ties keep the speaking order
    if (sort === "spread")
      specs.sort(function (a, b) {
        return (
          (b.spread === null ? -1 : b.spread) -
          (a.spread === null ? -1 : a.spread)
        );
      });
    specs.forEach(addRow);
  }

  var sort = dashWertungSort();
  var speakerSpecs = activeSpeakerIndices().map(speakerSpec);
  var teamSpecs = [0, 1].map(function (t) {
    return TEAMGROUPS_INFO.map(function (g) {
      return teamSpec(t, g);
    });
  });
  // Team points always stay below the speeches, whatever the order
  if (sort === "team") {
    [0, 1, null].forEach(function (t) {
      addGroup(
        teamClass(t),
        t === null ? i18n("team.free") : TEAMS[t],
        speakerSpecs.filter(function (spec) {
          return teamOf(spec.target.s) === t;
        }),
      );
    });
    [0, 1].forEach(function (t) {
      addGroup(
        teamClass(t),
        i18n("common.teamPointsOf", { team: TEAMS[t] }),
        teamSpecs[t],
      );
    });
  } else {
    addGroup("", i18n("common.speeches"), speakerSpecs);
    addGroup("", i18n("common.teamPoints"), teamSpecs[0].concat(teamSpecs[1]));
  }
  return table;
}

// Shaded like the Ø column before it (schnellgrid summary block)
function dashSpreadCell(spread) {
  return el(
    "td",
    "tot schnellsum" + (spread !== null && spread >= 5 ? " spreadhot" : ""),
    spread === null ? "-" : "±" + spread,
  );
}

// Wertungsvergleich: one row per criterion or category with every adjudicator's value, Ø and spread; trainees greyed out;
// spec: {target, rowHead, rows:[{label, key}], totalLabel, totalFor(id) -> number|null, totalSpread, extraRow(ncols) -> tr?}
function dashComparisonTable(summary, spec) {
  var chairFirst = dashJudgeColumns();
  var table = el("table", "ballottable schnelltable schnellgrid");
  var head = el("tr");
  head.appendChild(el("th", "l", spec.rowHead));
  chairFirst.forEach(function (id) {
    head.appendChild(
      el("th", isTraineeId(id) ? "trainee" : null, summary.nameOf(id)),
    );
  });
  head.appendChild(el("th", "schnellsum schnellgstart", i18n("common.avg")));
  head.appendChild(el("th", "schnellsum", i18n("common.spread")));
  table.appendChild(head);

  function counts(id) {
    return !isTraineeId(id) && summary.includedFor(id, spec.target);
  }

  spec.rows.forEach(function (r) {
    var cell = summary.cells.filter(function (x) {
      return x.key === spec.target + "/" + r.key;
    })[0];
    var tr = el("tr", cell && cell.spread >= 5 ? "hot" : null);
    tr.appendChild(el("td", "l", r.label));
    var vals = [];
    chairFirst.forEach(function (id) {
      // "n.a." for offline judges, since "-" means not yet scored
      var v = isOfflineId(id)
        ? undefined
        : (remote[id] || {})[kk(spec.target, r.key)];
      tr.appendChild(
        el(
          "td",
          isTraineeId(id) ? "trainee" : null,
          v === undefined
            ? isOfflineId(id)
              ? i18n("common.notAvailable")
              : "-"
            : String(v),
        ),
      );
      if (counts(id) && v !== undefined) vals.push(v);
    });
    var avg = avgRound(vals);
    tr.appendChild(
      el(
        "td",
        "tot schnellsum schnellgstart",
        avg === null ? "-" : String(avg),
      ),
    );
    tr.appendChild(dashSpreadCell(cell ? cell.spread : null));
    table.appendChild(tr);
  });

  var totTr = el("tr");
  totTr.appendChild(el("td", "l tot", spec.totalLabel));
  var totVals = [];
  chairFirst.forEach(function (id) {
    var v = spec.totalFor(id);
    totTr.appendChild(
      el(
        "td",
        "tot" + (isTraineeId(id) ? " trainee" : ""),
        v === null
          ? isOfflineId(id)
            ? i18n("common.notAvailable")
            : "-"
          : String(v),
      ),
    );
    if (counts(id) && v !== null) totVals.push(v);
  });
  var totAvg = avgRound(totVals);
  totTr.appendChild(
    el(
      "td",
      "tot schnellsum schnellgstart",
      totAvg === null ? "-" : String(totAvg),
    ),
  );
  totTr.appendChild(dashSpreadCell(spec.totalSpread));

  // Optional row between the criteria and the total (the speaker table's Abzug line)
  var extra = spec.extraRow && spec.extraRow(chairFirst.length);
  if (extra) table.appendChild(extra);
  table.appendChild(totTr);
  return table;
}

// Spread of one summary row, or null while nobody has scored it; a single judge gives 0
function spreadOfKey(list, key) {
  var hit = list.filter(function (x) {
    return x.key === key;
  })[0];
  return hit ? hit.spread : null;
}

function dashBallotTable(summary, s) {
  return dashComparisonTable(summary, {
    target: "s" + s,
    rowHead: i18n("common.category"),
    rows: CRITERIA,
    totalLabel: i18n("common.total"),
    totalFor: function (id) {
      return personPunkteFor(id, s);
    },
    totalSpread: spreadOfKey(summary.totals, "s" + s),
    extraRow: function (ncols) {
      if (deductionPoints(s) <= 0) return null;
      var dedTr = el("tr", "deducted");
      dedTr.appendChild(el("td", "l", i18n("deduction.single")));
      var dedFiller = el("td", null, "");
      dedFiller.setAttribute("colspan", String(ncols));
      dedTr.appendChild(dedFiller);
      dedTr.appendChild(
        el("td", "tot schnellsum schnellgstart", "−" + deductionPoints(s)),
      );
      dedTr.appendChild(el("td", "schnellsum", ""));
      return dedTr;
    },
  });
}

function dashTeamBallotTable(summary, t, grp) {
  var cats = TEAMCATS.filter(function (c) {
    return c.grp === grp;
  });
  return dashComparisonTable(summary, {
    target: "t" + t,
    rowHead: i18n("common.category"),
    rows: cats,
    totalLabel: i18n("common.sumOf", { group: grp }),
    // A group's sum only counts once every category in it is scored
    totalFor: function (id) {
      var sum = 0,
        complete = true;
      cats.forEach(function (c) {
        var v = (remote[id] || {})[kk("t" + t, c.key)];
        if (v === undefined) complete = false;
        else sum += v;
      });
      return complete ? sum : null;
    },
    totalSpread: spreadOfKey(
      summary.groupCells,
      "t" + t + "/grp-" + TEAMS[t] + " - " + grp,
    ),
  });
}

// Desktop keyboard shortcut cheat sheet
var SHORTCUTS = [
  [i18n("shortcut.tabsKeys"), i18n("shortcut.tabs")],
  [i18n("shortcut.tabNumberKeys"), i18n("shortcut.tabNumber")],
  [i18n("shortcut.showKeys"), i18n("shortcut.show")],
  [i18n("shortcut.speechKeys"), i18n("shortcut.speech")],
  [i18n("shortcut.swapKeys"), i18n("shortcut.swap")],
  [i18n("shortcut.timerKeys"), i18n("shortcut.timer")],
  [i18n("shortcut.nextFieldKeys"), i18n("shortcut.nextField")],
  [i18n("shortcut.commitKeys"), i18n("shortcut.commit")],
  [i18n("shortcut.arrowKeys"), i18n("shortcut.arrows")],
  [i18n("shortcut.closeKeys"), i18n("shortcut.close")],
  [i18n("shortcut.helpKeys"), i18n("shortcut.help")],
];
// Settings view's Info tab: shortcuts and legal links side by side
function buildInfoSection() {
  var wrap = el("div", "infocols");
  function column(title, body) {
    var col = el("div", "infocol");
    col.appendChild(el("h2", "shortcutsub", title));
    col.appendChild(body);
    wrap.appendChild(col);
  }

  // Static and read-only, so built as an HTML string in the schnellgrid look
  var h = [
    '<table class="schnelltable schnellgrid shortcuttable"><tr><th class="l">' +
      esc(i18n("shortcut.key")) +
      '</th><th class="l">' +
      esc(i18n("shortcut.function")) +
      "</th></tr>",
  ];
  SHORTCUTS.forEach(function (sc) {
    h.push(
      '<tr><td class="l"><kbd>' +
        esc(sc[0]) +
        '</kbd></td><td class="l">' +
        esc(sc[1]) +
        "</td></tr>",
    );
  });
  h.push("</table>");
  var list = el("div");
  list.innerHTML = h.join("");
  column(i18n("shortcut.heading"), list);

  function newTabLink(label, href) {
    var a = el("a", null, label);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    return a;
  }
  var about = el("div", "infocredit");
  about.appendChild(el("p", null, i18n("info.freeSoftware")));
  about.appendChild(el("p", null, i18n("info.developedBy")));
  var devs = el("ul");
  ["Jonathan Krapp"].forEach(function (name) {
    devs.appendChild(el("li", null, name));
  });
  about.appendChild(devs);
  var basis = el("p");
  appendI18nWithNode(
    basis,
    "info.basedOn",
    "link",
    newTabLink(
      i18n("info.rulebook"),
      "https://www.streitkultur.net/debattieren/opd-service/",
    ),
  );
  about.appendChild(basis);
  // Same heading style as the column titles; not first in its column, so it gets the divider above
  about.appendChild(el("h2", "shortcutsub", i18n("info.links")));
  var links = el("div", "settingslinks");
  [
    [i18n("legal.imprint"), "/impressum"],
    [i18n("legal.privacy"), "/datenschutz"],
    [i18n("legal.license"), "/license"],
    [i18n("legal.github"), "https://github.com/JKRPP/Mittelmass"],
  ].forEach(function (l) {
    links.appendChild(newTabLink(l[0], l[1]));
  });
  about.appendChild(links);
  column(i18n("info.about"), about);
  return wrap;
}

// Clickable icon of the settings grid; icons come from #iconTemplates [data-icon=name], else tabIcon's placeholder
function settingsIconButton(iconName, caption, onClick) {
  var btn = el("button", "settingsicon");
  btn.type = "button";
  btn.tabIndex = -1;
  btn.title = caption;
  btn.setAttribute("aria-label", caption);
  btn.appendChild(tabIcon(iconName));
  btn.appendChild(el("span", "settingscaption", caption));
  btn.addEventListener("click", onClick);
  return btn;
}
// Cycling icon: shows the current choice's icon, a click picks the next one; choices: [{label, value, icon}]
function settingsCycleIcon(label, choices, current, onPick) {
  var idx = 0;
  choices.forEach(function (c, i) {
    if (c.value === current) idx = i;
  });
  var cur = choices[idx];
  return settingsIconButton(cur.icon, label + ": " + cur.label, function () {
    onPick(choices[(idx + 1) % choices.length].value);
  });
}
// The three ways to enter scores, shared by the desktop input and mobile keypad settings
function gradeModeChoices() {
  return [
    { label: i18n("settings.inputPoints"), value: "", icon: "set-punkte" },
    {
      label: i18n("settings.inputGrades"),
      value: "numbers",
      icon: "set-noten",
    },
    {
      label: i18n("settings.inputLetters"),
      value: "letters",
      icon: "set-letters",
    },
  ];
}
function gradeInputModeIcon(label, kind) {
  return settingsCycleIcon(
    label,
    gradeModeChoices(),
    gradeInputMode(kind),
    function (mode) {
      setGradeInputMode(kind, mode);
      render();
    },
  );
}
// Settings icons shared by the desktop settings view and the mobile Raum menu; after() repaints whichever shows them
function themeSettingIcon(after) {
  return settingsCycleIcon(
    i18n("settings.theme"),
    [
      {
        label: i18n("settings.themeLight"),
        value: "light",
        icon: "set-theme-light",
      },
      {
        label: i18n("settings.themeDark"),
        value: "dark",
        icon: "set-theme-dark",
      },
    ],
    LS.get("opd.theme", "light"),
    function (t) {
      setTheme(t);
      after();
    },
  );
}
// Shared by the settings icon and fillLanguageGrid()
function languageChoices() {
  return [
    { label: i18n("settings.languageDe"), value: "de", icon: "set-lang-de" },
    { label: i18n("settings.languageEn"), value: "en", icon: "set-lang-en" },
  ];
}
function languageSettingIcon() {
  return settingsCycleIcon(
    i18n("settings.language"),
    languageChoices(),
    LANG,
    setLanguage,
  );
}
// Fills a grid with one icon per language, for the lobby's language tab and the join popup
function fillLanguageGrid(grid) {
  languageChoices().forEach(function (c) {
    var btn = settingsIconButton(c.icon, c.label, function () {
      if (c.value !== LANG) setLanguage(c.value);
    });
    btn.tabIndex = 0; // The settings skip their icons, but here they are the only language control
    btn.lang = c.value;
    btn.setAttribute("aria-pressed", String(c.value === LANG));
    grid.appendChild(btn);
  });
}
function timerCountSettingIcon(after) {
  return settingsCycleIcon(
    i18n("timer.title"),
    [
      { label: i18n("settings.countUp"), value: true, icon: "set-timer-up" },
      {
        label: i18n("settings.countDown"),
        value: false,
        icon: "set-timer-down",
      },
    ],
    timerCountUp(),
    function (up) {
      if (up !== timerCountUp()) toggleTimerCountUp();
      after();
    },
  );
}
function bellVoiceSettingIcon(after) {
  return settingsCycleIcon(
    i18n("settings.bell"),
    Object.keys(BELL_VOICES).map(function (k) {
      return { label: BELL_VOICES[k].label, value: k, icon: "set-bell-" + k };
    }),
    bellVoice(),
    // Rings on every pick so the new voice is heard right away
    function (v) {
      LS.set("opd.bellVoice", v);
      testBell();
      after();
    },
  );
}
// Mobile Raum menu, chair only; desktop has offlineOrderToggle() for the same setting
function offlineOrderSettingIcon(after) {
  return settingsCycleIcon(
    i18n("settings.offlineOrder"),
    [
      {
        label: i18n("settings.perJudge"),
        value: "judge",
        icon: "set-offline-judge",
      },
      { label: i18n("settings.perSpeech"), value: "speech", icon: "sheet" },
    ],
    offlineEntryOrder(),
    function (order) {
      commitActiveInput();
      LS.set("opd.offlineOrder", order);
      render();
      after();
    },
  );
}
// Confirms first, since it sits in a row of harmless toggles
function leaveSettingIcon() {
  return settingsIconButton("set-leave", i18n("room.leave"), function () {
    closeMenu();
    openConfirmModal({
      title: i18n("room.leaveTitle"),
      text: saveFailed ? i18n("room.leaveUnsavedText") : i18n("room.leaveText"),
      confirmLabel: i18n("room.leave"),
      onConfirm: leaveRoom,
    });
  });
}
// Desktop settings view (the mobile ⋮ menu keeps its own items); one sub-tab per topic
function renderSettings() {
  var root = document.getElementById("v-settings");
  if (!root) return;
  root.innerHTML = "";
  root.appendChild(
    dashTabbedSheet(
      "settings",
      [
        {
          key: "allgemein",
          label: i18n("settings.title"),
          build: function () {
            var grid = el("div", "settingsgrid");
            grid.appendChild(themeSettingIcon(render));
            grid.appendChild(languageSettingIcon());
            grid.appendChild(
              gradeInputModeIcon(i18n("common.speakerPoints"), "speaker"),
            );
            grid.appendChild(
              gradeInputModeIcon(i18n("common.teamPoints"), "team"),
            );
            grid.appendChild(timerCountSettingIcon(render));
            grid.appendChild(bellVoiceSettingIcon(render));
            // One-shot action, no state to show
            grid.appendChild(
              settingsIconButton(
                "set-colwidths",
                i18n("settings.resetColumns"),
                resetBlattColWidths,
              ),
            );
            grid.appendChild(leaveSettingIcon());
            return grid;
          },
        },
        {
          key: "info",
          label: i18n("info.title"),
          build: buildInfoSection,
        },
      ],
      null,
      renderSettings,
    ),
  );
}
function openSettings(section) {
  commitActiveInput();
  if (section) dashSectionByView.settings = section;
  setDashboardView("settings");
  render();
}
document.getElementById("settingsTab").addEventListener("click", function () {
  openSettings();
});
// "?" opens the Info page (shortcuts first) of the settings view
document.addEventListener("keydown", function (e) {
  if (!ME || !isDesktopWidth()) return;
  if (e.key !== "?") return;
  var ae = document.activeElement;
  if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return;
  e.preventDefault();
  openSettings("info");
});

// Chair-only: number of active free-speaker slots; lowering never deletes scores
function setFreeSpeakerCount(n) {
  commitActiveInput(); // A focused name field would block the render below
  writeRoomOp({ kind: "free", count: n });
  snapToActiveSpeaker();
  render();
}
function openFreeSpeakersModal() {
  var input;
  openModal("freeSpeakersModal", function (box) {
    input = buildFreeSpeakersBox(box);
  });
  input.focus();
  input.select();
}
function buildFreeSpeakersBox(box) {
  box.appendChild(el("h2", null, i18n("free.title")));
  box.appendChild(el("p", "note", i18n("free.note")));

  var input = el("input", "modalinput");
  input.type = "number";
  input.inputMode = "numeric";
  input.min = "0";
  input.max = String(MAX_FREE_SPEAKERS);
  input.step = "1";
  input.value = String(freeSpeakerCount);
  box.appendChild(input);

  var err = el("p", "err");
  box.appendChild(err);

  var actions = el("div", "modalactions");
  var saveBtn = el("button", "btn", i18n("common.save"));
  saveBtn.type = "button";
  saveBtn.addEventListener("click", function () {
    // Number("") is 0, so an empty field has to be caught separately
    var n = input.value.trim() ? Math.round(Number(input.value)) : NaN;
    if (!isFinite(n) || n < 0 || n > MAX_FREE_SPEAKERS) {
      err.textContent = i18n("free.errRange", { max: MAX_FREE_SPEAKERS });
      return;
    }
    setFreeSpeakerCount(n);
    closeModal("freeSpeakersModal");
  });
  var cancelBtn = el("button", "btn ghost", i18n("common.cancel"));
  cancelBtn.type = "button";
  cancelBtn.addEventListener("click", function () {
    closeModal("freeSpeakersModal");
  });
  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);
  box.appendChild(actions);
  return input;
}

// Einzelergebnisse tab: per judge plus a panel Ø column, the team totals, winner, margin split into speeches vs. team points,
// and best speech with and without the winning team; provisional values are marked "*"
function dashEinzelTable(summary) {
  var chairFirst = chairFirstIds(summary.ids);
  var active = activeSpeakerIndices();

  function fmt(v, dec) {
    return dec ? v.toFixed(1).replace(".", ",") : String(v);
  }
  function signed(v, dec) {
    var a = fmt(Math.abs(v), dec);
    return v > 0 ? "+" + a : v < 0 ? "−" + a : "±" + a;
  }
  // Compact wording for this table: short team names and free speeches, full team speech names
  var TEAM_ABBR = TEAMS.map(shortLabel);
  function abbr(text) {
    return text
      .replace(i18n("team.gov"), i18n("team.govShort"))
      .replace(i18n("team.opp"), i18n("team.oppShort"))
      .replace(i18n("speech.free"), i18n("speech.freeShort"));
  }
  // Highest score among the pool's speech indices, or null
  function bestOf(pool, scoreOf) {
    var best = null,
      who = [];
    pool.forEach(function (s) {
      var v = scoreOf(s);
      if (v === null) return;
      if (best === null || v > best) {
        best = v;
        who = [s];
      } else if (v === best) who.push(s);
    });
    return best === null ? null : { pts: best, who: who };
  }
  // r: {grand, partial, spk, tp, scoreOf(s), dec}; a verdict exists once both teams have a total and is provisional while anything is unscored
  function verdict(r) {
    var v = { r: r, complete: r.grand[0] !== null && r.grand[1] !== null };
    v.prov = v.complete && (r.partial[0] || r.partial[1]);
    if (v.complete) {
      var m = r.grand[0] - r.grand[1];
      v.margin = m;
      v.winner = m > 0 ? 0 : m < 0 ? 1 : null;
    }
    v.best = bestOf(active, r.scoreOf);
    v.bestEx =
      v.complete && v.winner !== null
        ? bestOf(
            active.filter(function (s) {
              return teamOf(s) !== v.winner;
            }),
            r.scoreOf,
          )
        : null;
    return v;
  }

  // A judge's team total counts what they've scored so far; partial while anything is open, "-" while nothing is scored
  var cols = chairFirst.map(function (id) {
    var grand = [],
      partial = [],
      spk = [],
      tp = [];
    [0, 1].forEach(function (t) {
      var teamPts = summary.remoteTeamTotal(id, t);
      var speakerSum = 0,
        scored = 0,
        speakers = speakersOfTeam(t);
      speakers.forEach(function (s) {
        var v = personPunkteFor(id, s);
        if (v === null) return;
        speakerSum += v;
        scored++;
      });
      var catsDone = isOfflineId(id)
        ? true
        : TEAMCATS.every(function (c) {
            return (remote[id] || {})[kk("t" + t, c.key)] !== undefined;
          });
      var anything = scored > 0 || teamPts > 0;
      grand.push(anything ? teamPts + speakerSum : null);
      partial.push(scored < speakers.length || !catsDone);
      spk.push(speakerSum);
      tp.push(teamPts);
    });
    return {
      name: summary.nameOf(id),
      v: verdict({
        grand: grand,
        partial: partial,
        spk: spk,
        tp: tp,
        dec: false,
        scoreOf: function (s) {
          return personPunkteFor(id, s);
        },
      }),
    };
  });
  var tr0 = summary.teamRows[0],
    tr1 = summary.teamRows[1];
  cols.push({
    name: i18n("dash.panel"),
    panel: true,
    v: verdict({
      // The Ballot's Gesamt Ø, partial while a team speech has no score from anyone
      grand: [tr0.grand, tr1.grand],
      partial: [tr0.partial, tr1.partial],
      spk: [tr0.grand - tr0.teamAvg, tr1.grand - tr1.teamAvg],
      tp: [tr0.teamAvg, tr1.teamAvg],
      dec: true,
      scoreOf: function (s) {
        return summary.speakerRows[s].avg;
      },
    }),
  });

  var table = el("table", "ballottable schnelltable schnellgrid dasheinzel");
  // The panel column is the table's summary block, shaded and ruled like Ø elsewhere
  var PANEL_CLS = "dashpanelcol schnellsum schnellgstart";
  var head = el("tr");
  head.appendChild(el("th", "l"));
  cols.forEach(function (c) {
    head.appendChild(el("th", c.panel ? PANEL_CLS : null, c.name));
  });
  table.appendChild(head);

  function teamSpan(t, text) {
    return el("span", "dashteamname " + teamClass(t), text);
  }
  // label and cellFor(col) return a string or node; sep starts a new group with a heavier rule
  function line(label, cellFor, sep) {
    var tr = el("tr", sep ? "dasheinzelsep" : null);
    var lbl = el("td", "l");
    lbl.appendChild(
      typeof label === "string" ? document.createTextNode(label) : label,
    );
    tr.appendChild(lbl);
    cols.forEach(function (c) {
      var td = el("td", c.panel ? PANEL_CLS : null);
      var content = cellFor(c);
      td.appendChild(
        typeof content === "string"
          ? document.createTextNode(content)
          : content,
      );
      tr.appendChild(td);
    });
    table.appendChild(tr);
  }
  // "Σ Reg": the prefix, then the team name in its colour
  function labelWithTeam(t, prefix) {
    var wrap = el("span");
    wrap.appendChild(document.createTextNode(prefix));
    wrap.appendChild(teamSpan(t, TEAM_ABBR[t]));
    return wrap;
  }
  // Best speech as position and points in team colour ("2. FFR · 70"), name in the tooltip, one line per tie
  function speechCell(b, dec) {
    if (!b) return "-";
    var wrap = el("span", "dashbestspeech");
    b.who.forEach(function (s) {
      var entry = el("span", "dashbestentry");
      entry.appendChild(teamSpan(teamOf(s), abbr(SPEAKERS[s].label)));
      entry.appendChild(document.createTextNode(" · " + fmt(b.pts, dec)));
      var name = getName(s);
      entry.title = name ? name + ", " + SPEAKERS[s].label : SPEAKERS[s].label;
      wrap.appendChild(entry);
    });
    return wrap;
  }

  [0, 1].forEach(function (t) {
    line(labelWithTeam(t, "Σ "), function (c) {
      var g = c.v.r.grand[t];
      if (g === null) return "-";
      return el(
        "span",
        "tot",
        fmt(g, c.v.r.dec) + (c.v.r.partial[t] ? " *" : ""),
      );
    });
  });
  line(
    i18n("dash.win"),
    function (c) {
      if (!c.v.complete) return "-";
      var star = c.v.prov ? " *" : "";
      if (c.v.winner === null)
        return el("span", "dashtie", i18n("dash.tie") + star);
      return el(
        "span",
        "dashwinner " + teamClass(c.v.winner),
        TEAM_ABBR[c.v.winner] + star,
      );
    },
    true,
  );
  line(i18n("dash.margin"), function (c) {
    return c.v.complete
      ? el(
          "span",
          "tot",
          fmt(Math.abs(c.v.margin), c.v.r.dec) + (c.v.prov ? " *" : ""),
        )
      : "-";
  });
  // Shown from the winner's side, Regierung's on a tie
  function part(c, key) {
    if (!c.v.complete) return "-";
    var k = c.v.winner === 1 ? -1 : 1;
    var d = (c.v.r[key][0] - c.v.r[key][1]) * k;
    return el(
      "span",
      d < 0 ? "dashneg" : null,
      signed(d, c.v.r.dec) + (c.v.prov ? " *" : ""),
    );
  }
  line(i18n("dash.diffSpeeches"), function (c) {
    return part(c, "spk");
  });
  line(i18n("dash.diffTeamPoints"), function (c) {
    return part(c, "tp");
  });
  line(
    i18n("dash.bestSpeech"),
    function (c) {
      return speechCell(c.v.best, c.v.r.dec);
    },
    true,
  );
  line(i18n("dash.bestSpeechNoWinner"), function (c) {
    return speechCell(c.v.bestEx, c.v.r.dec);
  });
  return table;
}

function renderDashboard() {
  var root = document.getElementById("v-dashboard");
  if (!root) return;
  // "none" means every Wertung row is closed; a selection that no longer exists falls back to the first speech
  var validSpeaker =
    dashboardSelected.kind === "speaker" &&
    SPEAKERS[dashboardSelected.s] &&
    isActiveSpeaker(dashboardSelected.s);
  var validTeam =
    dashboardSelected.kind === "team" &&
    TEAMS[dashboardSelected.t] !== undefined &&
    dashboardSelected.grp;
  if (dashboardSelected.kind !== "none" && !validSpeaker && !validTeam)
    dashboardSelected = { kind: "speaker", s: 0 };
  var summary = computeChairSummary();
  var spreadSummary = dashIncludeTrainees ? computeChairSummary(true) : summary;
  var scrollTop = root.firstChild ? root.firstChild.scrollTop : 0;
  root.innerHTML = "";
  // Per-judge outcomes, the round as one table, and the official Ballot
  var sheet = dashTabbedSheet(
    "dashboard",
    [
      {
        key: "einzel",
        label: i18n("dash.tabSingle"),
        build: function () {
          var scrollHost = el("div");
          scrollHost.style.overflowX = "auto";
          scrollHost.appendChild(dashEinzelTable(summary));
          return scrollHost;
        },
      },
      {
        key: "wertung",
        label: i18n("dash.tabScores"),
        build: function () {
          var wrap = el("div");
          wrap.appendChild(dashWertungControls());
          wrap.appendChild(dashWertungTable(summary, spreadSummary));
          return wrap;
        },
      },
      {
        key: "ballot",
        label: i18n("common.ballot"),
        build: function () {
          var scrollHost = el("div");
          scrollHost.style.overflowX = "auto";
          scrollHost.appendChild(fullBallotTable(summary));
          return scrollHost;
        },
      },
    ],
    dashDashboardAside,
    renderDashboard,
  );
  root.appendChild(sheet);
  // Toggling a row re-renders the sheet, so keep the scroll position
  sheet.scrollTop = scrollTop;
}

// Schnelleingabe: editable grid over the judge's own scores; Enter advances like Tab within the field's view
function focusNextNumberInput(inp) {
  var root = inp.closest('[id^="v-"]');
  if (!root) return;
  var inputs = [].slice.call(root.querySelectorAll("input.schnellinput"));
  var next = inputs[inputs.indexOf(inp) + 1];
  if (next) next.focus();
  else inp.blur(); // Commits the last field, too
}

// Whether nothing more can be typed into a score field: no further digit fits under max, or a grade already has its + or -
function isCompleteScore(value, max, grade) {
  if (grade) return value.length === 2 && pointsFromGrade(value, max) !== undefined;
  return value !== "" && Number(value) * 10 > max;
}
// Shared character filter, select-on-focus and Enter-to-next for desktop score fields, taking numbers or, given a grade mode, its grade characters;
// opts: {width, extraClass, onEnter, skipMax}, width: false leaves sizing to CSS; with skipMax, the field's maximum, a complete score moves on like Enter
function schnellNumberInput(opts, grade) {
  opts = opts || {};
  var inp = el(
    "input",
    "schnellinput" + (opts.extraClass ? " " + opts.extraClass : ""),
  );
  // type=text, since a number input reports "" for unparsable text and would look filled while committing nothing
  inp.type = "text";
  inp.inputMode = grade ? "text" : "numeric";
  if (grade) inp.autocomplete = "off";
  if (opts.width !== false) inp.style.width = opts.width || "95px";
  // Select the value on focus so typing overwrites it
  inp.addEventListener("focus", function () {
    inp.select();
  });
  inp.addEventListener("input", function (e) {
    var clean = !grade
      ? inp.value.replace(/[^0-9]/g, "")
      : grade === "letters"
        ? inp.value.toUpperCase().replace(/[^A-F+-]/g, "").slice(0, 2)
        : inp.value.replace(/[^1-6+-]/g, "").slice(0, 2);
    if (clean !== inp.value) inp.value = clean;
    if (opts.skipMax === undefined || /^delete/.test(e.inputType || "")) return;
    // Commits through the change event when focus leaves the field
    if (isCompleteScore(clean, opts.skipMax, grade))
      (opts.onEnter || focusNextNumberInput)(inp);
  });
  inp.addEventListener("keydown", function (e) {
    if (e.key === "Enter") {
      e.preventDefault();
      inp.blur(); // Commits the value (fires "change") before moving on
      if (opts.onEnter) opts.onEnter(inp);
      else focusNextNumberInput(inp);
    }
  });
  return inp;
}

// Shared commit path for desktop score fields: an emptied field clears the score, points are rounded and clamped, grades go through pointsFromGrade,
// unparsable input is reverted, and refresh() always shows the normalised value
function commitScoreField(inp, max, target, criterion, kind, refresh) {
  var raw = inp.value.trim();
  if (raw === "") {
    if (mine[kk(target, criterion)] !== undefined) write(target, criterion, null);
    refresh();
    return;
  }
  var n;
  if (gradeInputMode(kind)) {
    n = pointsFromGrade(raw, max);
  } else {
    n = Math.round(Number(raw));
    if (!isFinite(n)) n = undefined;
    else n = Math.max(0, Math.min(max, n));
  }
  if (n === undefined) {
    refresh(); // Unparsable value, restore the stored one
    return;
  }
  write(target, criterion, n);
  refresh();
}

// Speaker criteria use the 0-20 Notenskala; in grade mode the cell shows the grade mark itself
function schnellSpeakerInput(s, c) {
  var grade = gradeInputMode("speaker");
  // Grid cells size the field, so no fixed width
  var inp = schnellNumberInput({ width: false, skipMax: 20 }, grade);
  function refresh() {
    var v = sget(s, c);
    inp.value = v === null ? "" : grade ? gradeMarkFor(v, grade) : String(v);
    updateSchnellSpeakerRow(s);
  }
  refresh();
  inp.addEventListener("change", function () {
    commitScoreField(inp, 20, "s" + s, CRITERIA[c].key, "speaker", refresh);
  });
  return inp;
}

// Team categories use their own point scale (e.g. 0-25)
function schnellTeamInput(t, catIdx) {
  var cat = TEAMCATS[catIdx];
  var grade = gradeInputMode("team");
  var inp = schnellNumberInput({ width: false, skipMax: cat.max }, grade);
  function refresh() {
    var v = tget(t, catIdx);
    inp.value =
      v === null ? "" : grade ? gradeMarkFor(v, grade, cat.max) : String(v);
    updateSchnellTeamRow(t);
  }
  refresh();
  inp.addEventListener("change", function () {
    commitScoreField(inp, cat.max, "t" + t, cat.key, "team", refresh);
  });
  return inp;
}

function updateSchnellSpeakerRow(s) {
  var z = zwischensumme(s);
  var abCell = document.getElementById("schnell-ab-" + s);
  var pCell = document.getElementById("schnell-p-" + s);
  if (abCell) {
    var abVal = deductionPoints(s) || "-";
    var abBtn = abCell.querySelector(".schnellab");
    if (abBtn) {
      abBtn.textContent = abVal;
      abBtn.classList.toggle("on", !!deductionLevel(s));
    } else {
      abCell.textContent = abVal;
    }
  }
  if (pCell) pCell.textContent = z === null ? "-" : String(personPunkte(s));
  // The speaker's total also feeds their team's Reden and Gesamt columns
  var team = SPEAKERS[s].team;
  if (team !== null) updateSchnellTeamRow(team);
}

function updateSchnellTeamRow(t) {
  var sumCell = document.getElementById("schnell-tsum-" + t);
  if (sumCell) sumCell.textContent = String(teamPunkte(t));
  var g = myTeamGrand(t);
  var spkCell = document.getElementById("schnell-tspk-" + t);
  if (spkCell) spkCell.textContent = g.speakerSum + (g.partial ? " *" : "");
  var grandCell = document.getElementById("schnell-tgrand-" + t);
  if (grandCell) grandCell.textContent = g.grand + (g.partial ? " *" : "");
}

function schnellSpeakerRow(s, teamCls) {
  var tr = el("tr", deductionLevel(s) ? "deducted" : null);
  var lbl = el("td", "l", speakerLabel(s));
  if (teamCls) lbl.classList.add(teamCls);
  tr.appendChild(lbl);
  for (var c = 0; c < NC; c++) {
    var td = el("td");
    td.appendChild(schnellSpeakerInput(s, c));
    tr.appendChild(td);
  }
  var z = zwischensumme(s);
  // Ab and Σ open with a rule, like the Summe block of the Teampunkte table
  var abTd = el("td", "mt schnellsum schnellgstart");
  abTd.id = "schnell-ab-" + s;
  if (ME.is_chair) {
    var abBtn = el(
      "button",
      "schnellab" + (deductionLevel(s) ? " on" : ""),
      deductionPoints(s) || "-",
    );
    abBtn.type = "button";
    abBtn.tabIndex = -1;
    abBtn.title = i18n("deduction.change");
    abBtn.addEventListener("click", function () {
      var lvl = deductionLevel(s);
      setDeduction(s, lvl === "" ? "small" : lvl === "small" ? "big" : "");
    });
    abTd.appendChild(abBtn);
  } else {
    abTd.textContent = deductionPoints(s) || "-";
  }
  tr.appendChild(abTd);
  var pTd = el(
    "td",
    "tot schnellsum",
    z === null ? "-" : String(personPunkte(s)),
  );
  pTd.id = "schnell-p-" + s;
  tr.appendChild(pTd);
  return tr;
}

// Speeches in speaking order, no group rows; the team shows in the name's colour
function schnellSpeakerTable() {
  var table = el("table", "schnelltable schnellgrid schnelltable-speaker");
  table.addEventListener("keydown", scoreArrowKeys);
  var head = el("tr");
  head.appendChild(el("th", "l", i18n("common.speech")));
  CRITERIA.forEach(function (c) {
    head.appendChild(el("th", "schnellcrit", c.label));
  });
  // Ab = deduction; Σ = the speech's points after it
  head.appendChild(
    el("th", "schnellsum schnellgstart", i18n("deduction.short")),
  );
  head.appendChild(el("th", "schnellsum", "Σ"));
  table.appendChild(head);

  activeSpeakerIndices().forEach(function (s) {
    table.appendChild(schnellSpeakerRow(s, teamClass(SPEAKERS[s].team)));
  });

  return table;
}

function schnellTeamTable() {
  var table = el("table", "schnelltable schnellgrid");
  table.addEventListener("keydown", scoreArrowKeys);
  var head1 = el("tr");
  var teamTh = el("th", "l", i18n("common.team"));
  teamTh.setAttribute("rowspan", "2");
  head1.appendChild(teamTh);
  TEAMGROUPS_INFO.forEach(function (g) {
    var th = el("th", "schnellgstart", g.label);
    th.setAttribute("colspan", String(g.cats.length));
    head1.appendChild(th);
  });
  var summeTh = el("th", "schnellgstart schnellsum", i18n("common.sum"));
  summeTh.setAttribute("colspan", "3");
  head1.appendChild(summeTh);
  table.appendChild(head1);

  var head2 = el("tr");
  TEAMGROUPS_INFO.forEach(function (g) {
    g.cats.forEach(function (catIdx, i) {
      var cat = TEAMCATS[catIdx];
      var th = el("th", "schnellsub" + (i === 0 ? " schnellgstart" : ""));
      th.appendChild(document.createTextNode(cat.label));
      th.appendChild(el("br"));
      th.appendChild(
        document.createTextNode(i18n("common.max", { max: cat.max })),
      );
      head2.appendChild(th);
    });
  });
  head2.appendChild(
    el("th", "schnellsub schnellgstart schnellsum", i18n("common.team")),
  );
  head2.appendChild(el("th", "schnellsub schnellsum", i18n("common.speeches")));
  head2.appendChild(el("th", "schnellsub schnellsum", i18n("common.total")));
  table.appendChild(head2);

  TEAMS.forEach(function (tm, t) {
    var tr = el("tr");
    var lbl = el("td", "l " + teamClass(t), tm);
    tr.appendChild(lbl);
    TEAMGROUPS_INFO.forEach(function (g) {
      g.cats.forEach(function (catIdx, i) {
        var td = el("td", i === 0 ? "schnellgstart" : null);
        td.appendChild(schnellTeamInput(t, catIdx));
        tr.appendChild(td);
      });
    });
    var sumTd = el("td", "tot schnellgstart schnellsum", String(teamPunkte(t)));
    sumTd.id = "schnell-tsum-" + t;
    tr.appendChild(sumTd);
    var g = myTeamGrand(t);
    var speakersTd = el(
      "td",
      "tot schnellsum",
      g.speakerSum + (g.partial ? " *" : ""),
    );
    speakersTd.id = "schnell-tspk-" + t;
    tr.appendChild(speakersTd);
    var grandTd = el("td", "tot schnellsum", g.grand + (g.partial ? " *" : ""));
    grandTd.id = "schnell-tgrand-" + t;
    tr.appendChild(grandTd);
    table.appendChild(tr);
  });

  return table;
}

// True while an input, textarea or select in root has focus, so remote updates don't rebuild the DOM mid-edit
function dashEditGuard(root) {
  if (!root.firstChild) return false;
  var ae = document.activeElement;
  return !!(
    ae &&
    root.contains(ae) &&
    /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)
  );
}

function renderSchnell() {
  var root = document.getElementById("v-schnell");
  if (!root) return;
  // Inputs patch their own rows, so skipping a rebuild only risks brief staleness
  if (dashEditGuard(root)) return;
  root.innerHTML = "";
  // One page without a tab strip: speeches then team points, so Enter flows from one into the other
  var sheet = el("div", "dashsheet");
  var body = el("div", "dashtabbody");
  body.appendChild(el("h2", "dashsubhead", i18n("common.speeches")));
  body.appendChild(schnellSpeakerTable());
  body.appendChild(el("h2", "dashsubhead", i18n("common.teamPoints")));
  body.appendChild(schnellTeamTable());
  sheet.appendChild(body);
  root.appendChild(sheet);
}

function commitOfflineScoreField(inp, max, offlineId, target, refresh) {
  var raw = inp.value.trim();
  if (raw === "") {
    setOfflineScore(offlineId, target, null);
    refresh();
    return;
  }
  var n = Math.round(Number(raw));
  if (!isFinite(n)) {
    refresh(); // Unparsable value, restore the stored one
    return;
  }
  n = Math.max(0, Math.min(max, n));
  setOfflineScore(offlineId, target, n);
  refresh();
}
// Offline table's Tab/Enter order, "judge" (down each column) or "speech" (across each row); browser-local
function offlineEntryOrder() {
  return LS.get("opd.offlineOrder", "judge") === "speech" ? "speech" : "judge";
}
// Enter moves to the score field with the next tabIndex, so Enter and Tab share the chosen order
// Returns whether there was a next field
function focusNextByTabIndex(inp) {
  var root = inp.closest("table");
  if (!root) return false;
  var next = null;
  [].forEach.call(root.querySelectorAll("input.schnellinput"), function (o) {
    if (o.tabIndex > inp.tabIndex && (!next || o.tabIndex < next.tabIndex))
      next = o;
  });
  if (next) next.focus();
  return !!next;
}
// onNext runs on Enter and by itself once no further digit fits under max
function offlineScoreInput(offlineId, target, max, tabIdx, onNext) {
  var inp = schnellNumberInput({
    onEnter: onNext,
    width: false,
    skipMax: max,
  });
  inp.tabIndex = tabIdx;
  inp.placeholder = " "; // Lets CSS tint empty fields via :placeholder-shown
  function refresh() {
    var v = (offlineScores[offlineId] || {})[target];
    inp.value = v === undefined ? "" : String(v);
  }
  refresh();
  inp.addEventListener("change", function () {
    commitOfflineScoreField(inp, max, offlineId, target, refresh);
  });
  return inp;
}
// Arrow keys step between the score fields of a table, for offline judges regardless of the entry order
function scoreArrowKeys(e) {
  var step = {
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
  }[e.key];
  if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (!e.target.classList.contains("schnellinput")) return;
  e.preventDefault();
  var rows = [].filter
    .call(e.currentTarget.rows, function (tr) {
      return tr.querySelector("input.schnellinput");
    })
    .map(function (tr) {
      return [].slice.call(tr.querySelectorAll("input.schnellinput"));
    });
  rows.some(function (row, r) {
    var c = row.indexOf(e.target);
    if (c === -1) return false;
    var to = (rows[r + step[0]] || [])[c + step[1]];
    if (to) to.focus();
    return true;
  });
}
// Highest possible speaker sum, used to clamp offline totals (teams use TEAM_MAX)
function offlineSpeakerMax() {
  return NC * 20;
}
// Offline counterpart to expectedCellCount(): one cell per active speech plus one per team
function offlineExpectedCellCount() {
  return activeSpeakerIndices().length + TEAMS.length;
}
function offlineFilledCount(id) {
  return Object.keys(offlineScores[id] || {}).length;
}
function offlineAddButton() {
  var b = el("button", "offlinejudgeadd", i18n("offline.add"));
  b.type = "button";
  b.tabIndex = -1;
  b.addEventListener("click", function () {
    addOfflineJudge("");
  });
  return b;
}
function offlineNumber(id) {
  return i18n("offline.numbered", {
    n: Object.keys(offlineJudges).indexOf(id) + 1,
  });
}
function offlineJudgeName(id) {
  return (offlineJudges[id] || {}).name || offlineNumber(id);
}
function askRemoveOfflineJudge(id) {
  commitActiveInput();
  var name = (offlineJudges[id] || {}).name;
  // Nothing to lose yet, so no confirmation
  if (!name && !offlineFilledCount(id)) {
    removeOfflineJudge(id);
    return;
  }
  openConfirmModal({
    text: i18n("offline.confirmRemove", {
      name: name || i18n("offline.judge"),
    }),
    confirmLabel: i18n("common.remove"),
    onConfirm: function () {
      removeOfflineJudge(id);
    },
  });
}
// Grey head cell: frameless name field plus a remove button
function offlineJudgeHead(id, tabIdx) {
  var th = el("th", "offlinejudgehead");
  var band = el("div", "offlinejudgeband");
  var nameInp = el("input", "offlinejudgename");
  nameInp.type = "text";
  nameInp.placeholder = offlineNumber(id);
  nameInp.value = (offlineJudges[id] || {}).name || "";
  nameInp.tabIndex = tabIdx;
  nameInp.addEventListener("change", function () {
    renameOfflineJudge(id, nameInp.value.trim());
  });
  band.appendChild(nameInp);
  var del = el("button", "offlinejudgedel", "×");
  del.type = "button";
  del.tabIndex = -1;
  del.title = i18n("common.remove");
  del.setAttribute("aria-label", i18n("common.remove"));
  del.addEventListener("click", function () {
    askRemoveOfflineJudge(id);
  });
  band.appendChild(del);
  th.appendChild(band);
  return th;
}
// only: a single judge's id for the mobile view, with phone-width labels and no add column
function buildOfflineJuryTable(container, only) {
  container.innerHTML = "";
  var ids = only ? [only] : Object.keys(offlineJudges);
  function onNext(inp) {
    if (!focusNextByTabIndex(inp)) inp.blur();
  }

  var speakers = activeSpeakerIndices();
  // Rows per judge column (name, speeches, teams); row 0 is the name, tabFor numbers cells in the chosen order
  var rowsPerCol = 1 + speakers.length + TEAMS.length;
  var byJudge = offlineEntryOrder() === "judge";
  function tabFor(row, col) {
    return byJudge ? col * rowsPerCol + row + 1 : row * ids.length + col + 1;
  }

  var table = el("table", "schnelltable schnellgrid offlinejurytable");

  var head = el("tr");
  head.appendChild(
    el("th", "l", only ? i18n("common.speech") : i18n("offline.title")),
  );
  ids.forEach(function (id, col) {
    head.appendChild(offlineJudgeHead(id, tabFor(0, col)));
  });
  // Full-height add column right of the last judge: one cell spanning every row (head, speeches, separator, teams)
  if (!only) {
    var addTh = el("th", "offlinejudgeaddcol", i18n("offline.add"));
    addTh.rowSpan = 1 + speakers.length + 1 + TEAMS.length;
    addTh.setAttribute("role", "button");
    addTh.tabIndex = -1;
    addTh.title = i18n("offline.addAnotherTip");
    addTh.addEventListener("click", function () {
      addOfflineJudge("");
    });
    head.appendChild(addTh);
  }
  table.appendChild(head);

  speakers.forEach(function (s, r) {
    var tr = el("tr", deductionLevel(s) ? "deducted" : null);
    var lbl = el(
      "td",
      "l",
      only ? shortLabel(speakerLabel(s)) : speakerLabel(s),
    );
    var teamCls = teamClass(SPEAKERS[s].team);
    if (teamCls) lbl.classList.add(teamCls);
    tr.appendChild(lbl);
    ids.forEach(function (id, col) {
      var td = el("td");
      td.appendChild(
        offlineScoreInput(
          id,
          "s" + s,
          offlineSpeakerMax(),
          tabFor(1 + r, col),
          onNext,
        ),
      );
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });

  // Label and judge columns only; the add column's cell already spans this row
  table.appendChild(ballotSepRow(ids.length + 1));

  TEAMS.forEach(function (tm, t) {
    var tr = el("tr");
    tr.appendChild(
      el(
        "td",
        "l " + teamClass(t),
        i18n("common.teamPointsOf", { team: only ? shortLabel(tm) : tm }),
      ),
    );
    ids.forEach(function (id, col) {
      var td = el("td");
      var r = speakers.length + t;
      td.appendChild(
        offlineScoreInput(
          id,
          "t" + t,
          TEAM_MAX,
          tabFor(1 + r, col),
          onNext,
        ),
      );
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });

  // The whole row is the tap target on phones
  if (only)
    table.addEventListener("click", function (e) {
      var lbl = e.target.closest("td.l");
      if (lbl) lbl.parentNode.querySelector("input").focus();
    });
  else table.addEventListener("keydown", scoreArrowKeys);
  container.appendChild(table);
}
// Tab-strip switch for offlineEntryOrder
function offlineOrderToggle() {
  // The strip turns this wrapper into its flex aside, which would split the joined buttons
  var wrap = el("div");
  wrap.appendChild(
    choiceToggle(
      i18n("offline.order"),
      [
        {
          label: i18n("offline.orderJudge"),
          value: "judge",
          title: i18n("offline.orderJudgeTip"),
        },
        {
          label: i18n("offline.orderSpeech"),
          value: "speech",
          title: i18n("offline.orderSpeechTip"),
        },
      ],
      offlineEntryOrder(),
      function (order) {
        LS.set("opd.offlineOrder", order);
        renderOfflineJudges();
      },
      true,
    ),
  );
  return wrap;
}
// Mobile Offline tab (chair only): one judge or one speech at a time, per offlineEntryOrder() in the Raum menu
function renderOfflineMobile() {
  var root = document.getElementById("v-offlinem");
  if (dashEditGuard(root)) return;
  root.innerHTML = "";
  root.appendChild(
    offlineEntryOrder() === "speech"
      ? buildOfflineSpeech()
      : buildOfflineJudgeTabs(),
  );
}
// A folder tab per judge with their progress, above that judge's scores
function buildOfflineJudgeTabs() {
  function tabLabel(id) {
    return (
      offlineJudgeName(id) +
      " · " +
      offlineFilledCount(id) +
      "/" +
      offlineExpectedCellCount()
    );
  }
  var sheet = dashTabbedSheet(
    "offlinem",
    Object.keys(offlineJudges).map(function (id) {
      return {
        key: id,
        label: tabLabel(id),
        build: function () {
          var container = el("div");
          buildOfflineJuryTable(container, id);
          // Bubbles up after the field committed; no render, since focus is moving to the next field
          container.addEventListener("change", function () {
            sheet.querySelector(
              '.dashtabs > button[aria-pressed="true"]',
            ).textContent = tabLabel(id);
          });
          return container;
        },
      };
    }),
    function () {
      var add = el("button", "dashplus", "+");
      add.type = "button";
      add.title = i18n("offline.addTip");
      add.setAttribute("aria-label", add.title);
      add.addEventListener("click", function () {
        addOfflineJudge("");
      });
      return add;
    },
    function () {
      commitActiveInput();
      renderOfflineMobile();
    },
  );
  return sheet;
}
// Everything an offline judge scores, in speaking order, team points last
function offlineTargets() {
  return activeSpeakerIndices()
    .map(function (s) {
      return {
        key: "s" + s,
        label: SPEAKERS[s].label,
        person: getName(s),
        team: SPEAKERS[s].team,
        max: offlineSpeakerMax(),
      };
    })
    .concat(
      TEAMS.map(function (tm, t) {
        return {
          key: "t" + t,
          label: i18n("common.teamPointsOf", { team: tm }),
          team: t,
          max: TEAM_MAX,
        };
      }),
    );
}
var offlineTargetKey = "s0";
// Shows another speech; focusing its first field before the old view goes keeps the phone keyboard open
function showOfflineTarget(key, focus) {
  if (!focus) commitActiveInput();
  offlineTargetKey = key;
  var root = document.getElementById("v-offlinem");
  var old = root.firstChild;
  var fresh = buildOfflineSpeech();
  root.appendChild(fresh);
  var first = fresh.querySelector("input.schnellinput");
  if (focus) first.focus({ preventScroll: true });
  root.removeChild(old);
  if (focus) first.scrollIntoView({ block: "nearest" });
}
// One speech (or team) with a row per judge
function buildOfflineSpeech() {
  var wrap = el("div", "offlinespeech");
  var ids = Object.keys(offlineJudges);
  var targets = offlineTargets();
  var idx = 0;
  targets.forEach(function (t, i) {
    if (t.key === offlineTargetKey) idx = i;
  });
  var cur = targets[idx];
  var head = el("div", "blatthead " + teamClass(cur.team));
  function navBtn(txt, label, target) {
    var b = el("button", "navbtn", txt);
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.disabled = !target;
    b.addEventListener("click", function () {
      showOfflineTarget(target.key);
    });
    return b;
  }
  head.appendChild(
    navBtn("‹", i18n("common.previousSpeech"), targets[idx - 1]),
  );
  var mid = el("div", "blattheadmid");
  mid.appendChild(el("h1", "blatttitle", cur.label));
  if (cur.person) mid.appendChild(el("div", "blattperson", cur.person));
  head.appendChild(mid);
  head.appendChild(navBtn("›", i18n("common.nextSpeech"), targets[idx + 1]));
  wrap.appendChild(head);

  var table = el("table", "schnelltable schnellgrid offlinejurytable");
  ids.forEach(function (id, row) {
    var tr = el("tr");
    tr.appendChild(offlineJudgeHead(id, ids.length + row + 1));
    var td = el("td");
    var inp = offlineScoreInput(id, cur.key, cur.max, row + 1, function (i) {
      if (focusNextByTabIndex(i)) return;
      if (targets[idx + 1]) showOfflineTarget(targets[idx + 1].key, true);
      else i.blur();
    });
    inp.setAttribute("aria-label", cur.label + ", " + offlineJudgeName(id));
    td.appendChild(inp);
    tr.appendChild(td);
    table.appendChild(tr);
  });
  wrap.appendChild(table);
  wrap.appendChild(offlineAddButton());

  return wrap;
}
function renderOfflineJudges() {
  var root = document.getElementById("v-offline");
  if (!root) return;
  if (dashEditGuard(root)) return;
  root.innerHTML = "";
  root.appendChild(
    dashTabbedSheet(
      "offline",
      [
        {
          key: "offline",
          label: i18n("offline.title"),
          build: function () {
            var container = el("div", "offlinejurywrap");
            buildOfflineJuryTable(container);
            return container;
          },
        },
      ],
      offlineOrderToggle,
      renderOfflineJudges,
    ),
  );
}

// Adjudikationsblatt: one speech at a time in 4 columns (Sac and Urt merged), sharing cs with mobile Reden
var BLATT_GROUPS = [
  { key: "spr", critIdx: [0], label: i18n("criterion.spr") },
  { key: "auf", critIdx: [1], label: i18n("criterion.auf") },
  { key: "kon", critIdx: [2], label: i18n("criterion.kon") },
  { key: "sacurt", critIdx: [3, 4], label: i18n("criterion.sacurt") },
];

// Score field shared by Blatt (speaker criteria) and Teampunkte (team categories);
// f: {label, max, kind, target, key, value(), id(part), totalId, total()}
function sheetHintText(f, v) {
  if (gradeInputMode(f.kind)) return gradeHintText(v);
  if (v === null) return "–";
  var m = markOf(katOf(v, f.max));
  return m.name ? m.name + " - " + m.mark : "–";
}

// Shows the stored value in a field's parts, {val, hint, minus, plus}
function paintSheetScore(f, parts) {
  var v = f.value();
  var grade = gradeInputMode(f.kind);
  if (parts.val)
    parts.val.value =
      v === null ? "" : grade ? gradeMarkFor(v, grade, f.max) : String(v);
  if (parts.hint) parts.hint.textContent = sheetHintText(f, v);
  if (parts.minus) parts.minus.disabled = v === null || v <= 0;
  if (parts.plus) parts.plus.disabled = v === null || v >= f.max;
}

// Looked up by id, since a render may have replaced the field in the meantime
function updateSheetScore(f) {
  var parts = {};
  ["val", "hint", "minus", "plus"].forEach(function (part) {
    parts[part] = document.getElementById(f.id(part));
  });
  paintSheetScore(f, parts);
  var totEl = document.getElementById(f.totalId);
  if (totEl) totEl.textContent = String(f.total());
}

function sheetNudgeButton(f, part, label, d) {
  var b = el("button", "blattnudge", label);
  b.type = "button";
  b.tabIndex = -1;
  b.id = f.id(part);
  b.addEventListener("click", function () {
    write(f.target, f.key, Math.max(0, Math.min(f.max, (f.value() || 0) + d)));
    updateSheetScore(f);
  });
  return b;
}

function sheetScoreField(f, tabIdx, onEnter) {
  var wrap = el("div", "blattscore");
  wrap.appendChild(el("div", "blattlbl", f.label));

  var inp = schnellNumberInput(
    { extraClass: "blattinput", width: false, onEnter: onEnter },
    gradeInputMode(f.kind),
  );
  inp.id = f.id("val");
  inp.tabIndex = tabIdx;
  inp.addEventListener("change", function () {
    commitScoreField(inp, f.max, f.target, f.key, f.kind, function () {
      updateSheetScore(f);
    });
  });
  wrap.appendChild(inp);

  var hintRow = el("div", "blatthintrow");
  var minus = sheetNudgeButton(f, "minus", "−1", -1);
  hintRow.appendChild(minus);
  var hint = el("div", "blatthint");
  hint.id = f.id("hint");
  hintRow.appendChild(hint);
  var plus = sheetNudgeButton(f, "plus", "+1", 1);
  hintRow.appendChild(plus);
  wrap.appendChild(hintRow);

  paintSheetScore(f, { val: inp, hint: hint, minus: minus, plus: plus });
  return wrap;
}

// True once every speaker criterion has a score, so Enter can jump to the next speech
function allSpeakerScoresFilled(s) {
  return CRITERIA.every(function (_, c) {
    return sget(s, c) !== null;
  });
}

// Moves to the next active speech and focuses its first score field
function advanceToNextSpeech() {
  var n = nextActiveSpeaker(cs);
  if (n === -1) return;
  cs = n;
  render();
  var first = document.querySelector("#v-blatt .blattinput");
  if (first) first.focus();
}

function blattScoreField(s, c, tabIdx) {
  return sheetScoreField(
    {
      label: CRITERIA[c].label,
      max: 20,
      kind: "speaker",
      target: "s" + s,
      key: CRITERIA[c].key,
      value: function () {
        return sget(s, c);
      },
      id: function (part) {
        return "blatt-" + part + "-" + s + "-" + c;
      },
      totalId: "blattTot",
      total: function () {
        return personPunkte(s);
      },
    },
    tabIdx,
    function (inp) {
      if (allSpeakerScoresFilled(s)) advanceToNextSpeech();
      else focusNextNumberInput(inp);
    },
  );
}

// Text shortcuts replaced with symbols in notes
var NOTE_AUTOREPLACE = [
  ["==>", "⇒"],
  ["-->", "→"],
  ["<--", "←"],
  ["<->", "↔"],
  ["...", "…"],
  ["<=", "≤"],
  [">=", "≥"],
  ["!=", "≠"],
  ["+-", "±"],
  ["-- ", "— "],
];

// Replaces text shortcuts in a notes field with their symbols
function applyNoteAutoReplace(ta) {
  var pos = ta.selectionStart;
  var text = ta.value;
  var before = text.slice(0, pos);
  for (var i = 0; i < NOTE_AUTOREPLACE.length; i++) {
    var from = NOTE_AUTOREPLACE[i][0];
    var to = NOTE_AUTOREPLACE[i][1];
    if (before.slice(-from.length) === from) {
      var newBefore = before.slice(0, -from.length) + to;
      ta.value = newBefore + text.slice(pos);
      ta.selectionStart = ta.selectionEnd = newBefore.length;
      return;
    }
  }
}

function blattNotesField(s, group, tabIdx) {
  var ta = el("textarea", "blattnotes");
  ta.placeholder = i18n("sheet.notesOn", { topic: group.label });
  ta.value = getNote(s, group.key);
  ta.tabIndex = tabIdx;
  ta.id = "blatt-note-" + s + "-" + group.key;
  ta.addEventListener("input", function () {
    applyNoteAutoReplace(ta);
    setNote(s, group.key, ta.value);
  });
  return ta;
}

// Notes come first in the DOM (not just tabIndex) so tab order works from tabindex=-1 buttons; CSS order puts scores on top
function blattColumn(s, group, scoreTabStart, noteTabIdx, width) {
  var col = el("div", "blattcol");
  if (group.critIdx.length > 1) col.classList.add("blattcol-wide");
  if (width) col.style.flex = "0 0 " + width + "px";
  col.appendChild(blattNotesField(s, group, noteTabIdx));
  var scores = el("div", "blattscores");
  group.critIdx.forEach(function (c, i) {
    scores.appendChild(blattScoreField(s, c, scoreTabStart + i));
  });
  col.appendChild(scores);
  return col;
}

// User-dragged Blatt column widths by group key; the last column always takes the remaining space
function getBlattColWidths() {
  try {
    return JSON.parse(localStorage.getItem("blattColWidths") || "{}");
  } catch (e) {
    return {};
  }
}
function setBlattColWidth(key, w) {
  var widths = getBlattColWidths();
  widths[key] = w;
  try {
    localStorage.setItem("blattColWidths", JSON.stringify(widths));
  } catch (e) {}
}

// Minimum Blatt column width; the wide last column needs double (matches .blattcol-wide in style.css)
var BLATT_COL_MIN = 150;

// Drag handle that resizes the column to its left and persists the width
function blattResizer(leftCol, groupKey) {
  var handle = el("div", "blattresizer");
  handle.addEventListener("mousedown", function (e) {
    e.preventDefault();
    var startX = e.clientX;
    var startWidth = leftCol.getBoundingClientRect().width;
    var body = leftCol.parentNode;
    var cols = body.querySelectorAll(".blattcol");
    var lastCol = cols[cols.length - 1];
    // Fixed-width columns between leftCol and the flexible last column count fully against the maximum
    var otherFixedWidth = 0;
    cols.forEach(function (c) {
      if (c !== leftCol && c !== lastCol)
        otherFixedWidth += c.getBoundingClientRect().width;
    });
    var resizers = body.querySelectorAll(".blattresizer").length;
    document.body.classList.add("blattresizing");
    function onMove(ev) {
      var maxWidth =
        body.getBoundingClientRect().width -
        otherFixedWidth -
        BLATT_COL_MIN * 2 -
        resizers * 6;
      var w = Math.min(
        Math.max(BLATT_COL_MIN, startWidth + (ev.clientX - startX)),
        maxWidth,
      );
      leftCol.style.flex = "0 0 " + w + "px";
    }
    function onUp() {
      document.body.classList.remove("blattresizing");
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      var w = leftCol.getBoundingClientRect().width;
      setBlattColWidth(groupKey, w);
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
  return handle;
}

function renderBlatt() {
  var root = document.getElementById("v-blatt");
  if (!root) return;
  if (dashEditGuard(root)) return;
  root.innerHTML = "";

  var sp = SPEAKERS[cs];
  var teamCls = teamClass(sp.team);

  var head = el("div", "blatthead " + teamCls);
  var prev = el("button", "navbtn blattnav");
  prev.appendChild(el("span", null, "‹"));
  prev.dataset.hint = ",";
  prev.tabIndex = -1;
  prev.title = i18n("sheet.previousTip");
  prev.disabled = prevActiveSpeaker(cs) === -1;
  prev.addEventListener("click", function () {
    var p = prevActiveSpeaker(cs);
    if (p !== -1) {
      cs = p;
      render();
    }
  });
  head.appendChild(prev);

  var mid = el("div", "blattheadmid");
  mid.appendChild(el("h1", "blatttitle", SPEAKERS[cs].label));
  // Second row: the speaker's name, then the Alt + I hint (shown while Alt is held)
  var sub = el("div", "sub");
  if (getName(cs)) sub.appendChild(el("span", "blattperson", getName(cs)));
  sub.appendChild(el("span", "blattswaphint", i18n("sheet.swapHint")));
  mid.appendChild(sub);
  head.appendChild(mid);

  var next = el("button", "navbtn blattnav");
  next.appendChild(el("span", null, "›"));
  next.dataset.hint = ".";
  next.tabIndex = -1;
  next.title = i18n("sheet.nextTip");
  next.disabled = nextActiveSpeaker(cs) === -1;
  next.addEventListener("click", function () {
    var n = nextActiveSpeaker(cs);
    if (n !== -1) {
      cs = n;
      render();
    }
  });
  head.appendChild(next);

  var stat = el("div", "blattstat");
  var totWrap = el("div", "blatttotwrap");
  totWrap.appendChild(el("span", "blatttotlbl", i18n("common.totalPoints")));
  var totVal = el("span", "blatttotval", String(personPunkte(cs)));
  totVal.id = "blattTot";
  totWrap.appendChild(totVal);
  var dedLvl = deductionLevel(cs);
  if (dedLvl)
    totWrap.appendChild(
      el("span", "dedbadge", "(−" + deductionPoints(cs) + ")"),
    );
  stat.appendChild(totWrap);

  var excluded = !!myExclusions["s" + cs];
  var exclBtn = el(
    "button",
    "exclbtn" + (excluded ? " on" : ""),
    excluded ? i18n("exclude.on") : i18n("exclude.off"),
  );
  exclBtn.type = "button";
  exclBtn.tabIndex = -1;
  exclBtn.addEventListener("click", function () {
    setExclusion("s" + cs, !excluded);
  });
  stat.appendChild(exclBtn);
  head.appendChild(stat);
  root.classList.toggle("excluded", excluded);
  root.appendChild(head);

  var body = el("div", "blattbody");
  // Notes get the first tab stops, scores follow
  var noteTab = 1;
  var scoreTab = 1 + BLATT_GROUPS.length;
  var savedWidths = getBlattColWidths();
  var unpinnedCols = [];
  BLATT_GROUPS.forEach(function (group, i) {
    var scoreTabStart = scoreTab;
    scoreTab += group.critIdx.length;
    var isLast = i === BLATT_GROUPS.length - 1;
    var col = blattColumn(
      cs,
      group,
      scoreTabStart,
      noteTab,
      isLast ? null : savedWidths[group.key],
    );
    if (i > 0)
      body.appendChild(blattResizer(body.lastChild, BLATT_GROUPS[i - 1].key));
    body.appendChild(col);
    if (!isLast && !savedWidths[group.key]) unpinnedCols.push(col);
    noteTab++;
  });
  root.appendChild(body);
  unpinnedCols.forEach(function (col) {
    col.style.flex = "0 0 " + col.getBoundingClientRect().width + "px";
  });

  if (ME.is_chair) {
    var dedu = el("div", "dedu");
    dedu.appendChild(el("span", "l", i18n("deduction.title")));
    var lvl = deductionLevel(cs);
    [
      { l: "", t: i18n("deduction.none") },
      { l: "small", t: i18n("deduction.small") },
      { l: "big", t: i18n("deduction.big") },
    ].forEach(function (o) {
      var b = el("button", "dedopt" + (o.l === lvl ? " on" : ""), o.t);
      b.tabIndex = -1;
      b.addEventListener("click", function () {
        setDeduction(cs, o.l); // Calls render() itself
      });
      dedu.appendChild(b);
    });
    root.appendChild(dedu);
  }
}

// Own points as [{label, v}] and the speech heading, shared by the printout and the text export
function speakerPoints(s) {
  return CRITERIA.map(function (c, ci) {
    return { label: c.label, v: sget(s, ci) };
  });
}
function teamPoints(t) {
  return TEAMCATS.map(function (cat, ci) {
    return { label: cat.label, v: tget(t, ci) };
  });
}
function printSpeakerHeading(s) {
  if (!deductionLevel(s)) return speakerLabel(s);
  return i18n("deduction.printed", {
    speech: speakerLabel(s),
    points: deductionPoints(s),
  });
}
// Non-empty notes as [{label, text}], shared by the printout and the text export
function speakerNotes(s) {
  return BLATT_GROUPS.map(function (group) {
    return { label: group.label, text: getNote(s, group.key) };
  }).filter(function (n) {
    return n.text.trim();
  });
}
function teamNotes(t) {
  return TEAMCATS.map(function (cat) {
    return { label: cat.label, text: getTeamNote(t, cat.key) };
  })
    .concat([{ label: i18n("print.general"), text: getTeamNote(t, "general") }])
    .filter(function (n) {
      return n.text.trim();
    });
}
// Own points and notes for every speech and team as plain text; "–" marks points not entered
function exportText() {
  var sections = [i18n("print.title", { name: ME.name })];
  function add(heading, cats, total, list) {
    var any = cats.some(function (c) {
      return c.v !== null;
    });
    var lines = cats
      .concat([{ label: i18n("common.total"), v: any ? total : null }])
      .map(function (c) {
        return c.label + ": " + (c.v === null ? "–" : c.v);
      });
    sections.push(
      ["== " + heading + " ==", lines.join("\n")]
        .concat(
          list.map(function (n) {
            return n.label + ":\n" + n.text.trim();
          }),
        )
        .join("\n\n"),
    );
  }
  activeSpeakerIndices().forEach(function (s) {
    add(
      printSpeakerHeading(s),
      speakerPoints(s),
      personPunkte(s),
      speakerNotes(s),
    );
  });
  TEAMS.forEach(function (tm, t) {
    add(
      i18n("common.teamPointsOf", { team: tm }),
      teamPoints(t),
      teamPunkte(t),
      teamNotes(t),
    );
  });
  return sections.join("\n\n\n");
}

var EXPORT_MAIL_TO = "mittelmass@krapp.io";
// Explains the paste step, then copies the text and opens the mail
// Windows cuts off mail links above about 2000 characters, so the text can't go into the link itself
function openExportMailModal(copyBtn, text) {
  function openMail() {
    location.href =
      "mailto:" +
      EXPORT_MAIL_TO +
      "?subject=" +
      encodeURIComponent(i18n("export.mailSubject", { code: ME.code })) +
      "&body=" +
      encodeURIComponent(i18n("export.mailPaste"));
  }
  openConfirmModal({
    title: i18n("export.mail"),
    text: i18n("export.mailHint", { address: EXPORT_MAIL_TO }),
    confirmLabel: i18n("export.mailOpen"),
    onConfirm: function () {
      // Only after copying, since the mail app takes the focus the clipboard needs
      copyWithFeedback(copyBtn, text).then(openMail);
    },
  });
}
// Export view's text tab: points and notes as text to copy or to send with the judge's own mail app
function buildTextExportSection() {
  var wrap = el("div", "otform");
  var text = exportText();
  var actions = el("div", "otactions");
  var copyBtn = el("button", "btn ghost notesexportbtn", i18n("export.copy"));
  copyBtn.type = "button";
  copyBtn.addEventListener("click", function () {
    copyWithFeedback(copyBtn, text);
  });
  actions.appendChild(copyBtn);

  var mailBtn = el("button", "btn notesexportbtn", i18n("export.mail"));
  mailBtn.type = "button";
  mailBtn.addEventListener("click", function () {
    openExportMailModal(copyBtn, text);
  });
  actions.appendChild(mailBtn);
  // Not a textarea, since focus in one would block switching tabs by shortcut (dashEditGuard)
  wrap.appendChild(el("div", "notesexporttext", text));
  wrap.appendChild(actions);
  return wrap;
}

// Export view's Notizen tab: the judge picks which points appear next to the notes on the printout
function buildNotesExportSection() {
  var wrap = el("div", "otform");
  var row = el("div", "exportoptions");
  var canAvg = canSeeRoomResults();
  [
    // [icon, caption, showOwn, showAvg]
    ["export-withpoints", i18n("export.withPoints"), true, true],
    ["export-average", i18n("export.averageOnly"), false, true],
    ["export-onlyown", i18n("export.ownOnly"), true, false],
  ]
    // Options with the average would leak it before the chair shares the dashboard
    .filter(function (o) {
      return canAvg || !o[3];
    })
    .forEach(function (o) {
      var btn = settingsIconButton(o[0], o[1], function () {
        buildPrintSheet(o[2], o[3]);
        window.print();
      });
      btn.classList.add("exportoption");
      row.appendChild(btn);
    });
  wrap.appendChild(row);
  if (!canAvg) wrap.appendChild(el("p", "note", i18n("export.averageLocked")));
  return wrap;
}

// Printout card's score table, own points and/or the average; cats: [{label, v}], avgVals: each included judge's total
function printScoreTable(cats, own, avgVals, showOwn, showAvg) {
  var table = el("table", "printscores");
  // Without own points there are no category rows, so the header would head an empty column
  if (showOwn) {
    var head = el("tr");
    head.appendChild(el("th", "l", i18n("common.category")));
    head.appendChild(el("th", null, i18n("print.myPoints")));
    table.appendChild(head);
  }
  function row(cls, label, v) {
    var tr = el("tr", cls);
    tr.appendChild(el("td", "l", label));
    tr.appendChild(el("td", null, v === null ? "–" : String(v)));
    table.appendChild(tr);
  }
  if (showOwn) {
    cats.forEach(function (c) {
      row(null, c.label, c.v);
    });
    row("tot", i18n("common.total"), own);
  }
  if (showAvg) row("tot", i18n("print.averageAll"), avgRound(avgVals));
  return table;
}

function appendPrintNotes(card, list) {
  list.forEach(function (n) {
    var noteBlock = el("div", "printnote");
    noteBlock.appendChild(el("div", "printnotelbl", n.label));
    noteBlock.appendChild(el("div", "printnotetext", n.text));
    card.appendChild(noteBlock);
  });
}

// Printable sheet with all notes for team feedback, usually saved as PDF; showOwn/showAvg pick which points appear
function buildPrintSheet(showOwn, showAvg) {
  // Re-checked here in case access was revoked after the options were drawn
  if (!canSeeRoomResults()) {
    showAvg = false;
    showOwn = true;
  }
  var root = document.getElementById("printSheet");
  root.innerHTML = "";
  var summary = computeChairSummary(false);

  root.appendChild(
    el("h1", "printtitle", i18n("print.title", { name: ME ? ME.name : "" })),
  );

  activeSpeakerIndices().forEach(function (s) {
    var card = el("div", "printspeaker");
    card.appendChild(el("h2", "printspeakerlbl", printSpeakerHeading(s)));

    var totVals = summary.ids
      .filter(function (id) {
        return summary.includedFor(id, "s" + s);
      })
      .map(function (id) {
        return personPunkteFor(id, s);
      })
      .filter(function (v) {
        return v !== null;
      });
    card.appendChild(
      printScoreTable(
        speakerPoints(s),
        personPunkte(s),
        totVals,
        showOwn,
        showAvg,
      ),
    );

    appendPrintNotes(card, speakerNotes(s));

    root.appendChild(card);
  });

  TEAMS.forEach(function (tm, t) {
    var card = el("div", "printspeaker");
    card.appendChild(
      el("h2", "printspeakerlbl", i18n("common.teamPointsOf", { team: tm })),
    );

    var totVals = summary.ids
      .filter(function (id) {
        return summary.includedFor(id, "t" + t) && summary.teamComplete(id, t);
      })
      .map(function (id) {
        return summary.remoteTeamTotal(id, t);
      });
    card.appendChild(
      printScoreTable(
        teamPoints(t),
        teamPunkte(t),
        totVals,
        showOwn,
        showAvg,
      ),
    );

    appendPrintNotes(card, teamNotes(t));

    root.appendChild(card);
  });
}

// Teampunkte: both teams' categories and notes on one screen
function teamPointsScoreField(t, catIdx, tabIdx) {
  var cat = TEAMCATS[catIdx];
  return sheetScoreField(
    {
      label: cat.label + " " + i18n("common.max", { max: cat.max }),
      max: cat.max,
      kind: "team",
      target: "t" + t,
      key: cat.key,
      value: function () {
        return tget(t, catIdx);
      },
      id: function (part) {
        return "teampoints-" + part + "-t" + t + "-c" + catIdx;
      },
      totalId: "teampointsTot-t" + t,
      total: function () {
        return teamPunkte(t);
      },
    },
    tabIdx,
  );
}

function teamPointsNotesField(t, cat, tabIdx) {
  var wrap = el("div", "teampointsnotewrap");
  var ta = el("textarea", "blattnotes");
  ta.placeholder = i18n("sheet.notesOn", { topic: cat.label });
  ta.value = getTeamNote(t, cat.key);
  ta.tabIndex = tabIdx;
  ta.id = "teampoints-note-t" + t + "-" + cat.key;
  var hint = el("div", "notegradehint");
  hint.id = "teampoints-notehint-t" + t + "-" + cat.key;
  function refreshHint() {
    hint.textContent = noteGradeAverageHint(
      ta.value,
      cat.max,
      gradeInputMode("team"),
    );
  }
  refreshHint();
  ta.addEventListener("input", function () {
    applyNoteAutoReplace(ta);
    setTeamNote(t, cat.key, ta.value);
    refreshHint();
  });
  wrap.appendChild(ta);
  wrap.appendChild(hint);
  return wrap;
}

// Notes precede the score in the DOM (see blattColumn); CSS order keeps the score on top
function teamPointsCategoryBlock(t, catIdx, tabIdx, noteTabIdx) {
  var cat = TEAMCATS[catIdx];
  var block = el("div", "teampointscatblock");
  block.appendChild(teamPointsNotesField(t, cat, noteTabIdx));
  var scoreWrap = el("div", "teampointscatscore");
  scoreWrap.appendChild(teamPointsScoreField(t, catIdx, tabIdx));
  block.appendChild(scoreWrap);
  return block;
}

// Notes come before scores in tab order, same as Blatt
function teamPointsColumn(t, group, scoreTabStart, noteTabStart) {
  var col = el("div", "blattcol teampointscol-" + group.cats.length);
  var row = el("div", "teampointscatrow");
  group.cats.forEach(function (catIdx, i) {
    row.appendChild(
      teamPointsCategoryBlock(t, catIdx, scoreTabStart + i, noteTabStart + i),
    );
  });
  col.appendChild(row);
  return col;
}

// Shared tab counters so every note field (both teams) comes before any score field
function teamPointsSection(t, noteTabStart, scoreTabStart) {
  var teamCls = teamClass(t);
  var sec = el("div", "teampointssec " + teamCls);

  var head = el("div", "teampointssechead");
  head.appendChild(el("div", "teampointssecname", TEAMS[t]));

  var right = el("div", "teampointssecright");
  var totWrap = el("div", "teampointstotwrap");
  totWrap.appendChild(
    el("span", "teampointstotlbl", i18n("common.teamPoints")),
  );
  var totVal = el("span", "teampointstotval", String(teamPunkte(t)));
  totVal.id = "teampointsTot-t" + t;
  totWrap.appendChild(totVal);
  right.appendChild(totWrap);

  var excluded = !!myExclusions["t" + t];
  var exclBtn = el(
    "button",
    "exclbtn" + (excluded ? " on" : ""),
    excluded ? i18n("exclude.on") : i18n("exclude.off"),
  );
  exclBtn.type = "button";
  exclBtn.tabIndex = -1;
  exclBtn.addEventListener("click", function () {
    setExclusion("t" + t, !excluded);
  });
  right.appendChild(exclBtn);
  head.appendChild(right);

  sec.classList.toggle("excluded", excluded);
  sec.appendChild(head);

  var body = el("div", "blattbody teampointsbody");
  var noteTab = noteTabStart;
  var scoreTab = scoreTabStart;
  TEAMGROUPS_INFO.forEach(function (group) {
    var scoreTabStartForGroup = scoreTab;
    scoreTab += group.cats.length;
    var noteTabStartForGroup = noteTab;
    noteTab += group.cats.length;
    body.appendChild(
      teamPointsColumn(t, group, scoreTabStartForGroup, noteTabStartForGroup),
    );
  });
  sec.appendChild(body);

  return { el: sec, nextNoteTab: noteTab, nextScoreTab: scoreTab, body: body };
}

function renderTeamPoints() {
  var root = document.getElementById("v-teampoints");
  if (!root) return;
  if (dashEditGuard(root)) return;
  root.innerHTML = "";

  var wrap = el("div", "teampointswrap");
  // Both teams' notes come before either team's scores in tab order
  var noteTab = 1;
  var scoreTab = 1 + 2 * TEAMCATS.length;
  for (var t = 0; t < 2; t++) {
    var sec = teamPointsSection(t, noteTab, scoreTab);
    noteTab = sec.nextNoteTab;
    scoreTab = sec.nextScoreTab;
    wrap.appendChild(sec.el);
  }
  root.appendChild(wrap);
}

// Desktop-only "Allgemeine Notizen" tab
function notesColumn(t) {
  var col = el("div", "notescol " + teamClass(t));
  col.appendChild(el("div", "notescolhead", TEAMS[t]));
  var ta = el("textarea", "notestextarea");
  ta.placeholder = i18n("sheet.notesOn", { topic: TEAMS[t] });
  ta.value = getTeamNote(t, "general");
  ta.id = "notes-t" + t;
  ta.addEventListener("input", function () {
    applyNoteAutoReplace(ta);
    setTeamNote(t, "general", ta.value);
  });
  col.appendChild(ta);
  return col;
}

function renderNotes() {
  var root = document.getElementById("v-notes");
  if (!root) return;
  if (dashEditGuard(root)) return;
  root.innerHTML = "";

  var wrap = el("div", "noteswrap");
  wrap.appendChild(notesColumn(0));
  wrap.appendChild(notesColumn(1));
  root.appendChild(wrap);
}

// Phone "Namen" tab: the room plan with a field next to every seat
function renderNamen() {
  var list = document.getElementById("namenList");
  if (!list) return;
  document.getElementById("namenTitle").textContent = i18n("room.title", {
    code: ME.code,
  });
  if (dashEditGuard(list)) return;
  list.innerHTML = "";
  list.appendChild(namenStage(false));
}
// Desktop "Namen" view: the same plan at a larger scale
function renderNamenRoom() {
  var root = document.getElementById("v-namenroom");
  if (!root) return;
  if (dashEditGuard(root)) return;
  root.innerHTML = "";

  var wrap = el("div", "roomview");
  wrap.appendChild(
    el("h1", "roomtitle", i18n("room.title", { code: ME.code })),
  );
  wrap.appendChild(namenStage(true));
  wrap.appendChild(el("p", "sub", i18n("names.localNote")));
  root.appendChild(wrap);
}

// The chair picks team speeches from OpenTab's members once a ballot is loaded
function hasSpeakerPick(s) {
  return !!(
    ME.is_chair &&
    otState.ballot &&
    teamOf(s) !== null &&
    otTeamMembers(otState.ballot, teamOf(s)).length
  );
}
// Name shown at a seat; a typed name doesn't count while the pick is still open
function seatName(s) {
  return hasSpeakerPick(s) && !otState.teamSpeakerUuid[s] ? "" : getName(s);
}
// Empty name field; a textarea, since inputs can't wrap long names
function nameInput() {
  var field = el("textarea");
  field.rows = 1;
  field.addEventListener("input", function () {
    // Pasted line breaks
    if (/[\r\n]/.test(field.value))
      field.value = field.value.replace(/[\r\n]+/g, " ");
  });
  return field;
}
// Lets a field next to a seat grow with its text, by laying it over a copy that wraps
function wrapField(field) {
  var box = el("div", "wrapfield");
  box.appendChild(el("span", "wraptext"));
  box.appendChild(field);
  field.addEventListener("input", function () {
    fillWrapText(box);
  });
  return box;
}
function fillWrapText(box) {
  var field = box.lastChild,
    text = box.firstChild;
  var shown = field.value;
  if (field.tagName === "SELECT")
    shown = shown && field.options[field.selectedIndex].text;
  text.textContent =
    shown || field.getAttribute("placeholder") || field.options[0].text;
  text.classList.toggle("empty", !shown);
  text.classList.toggle("long", shown.length > 20);
}
// Name field of a speech, or OpenTab's dropdown; Enter goes on to the next speech
function nameField(s) {
  var field;
  if (hasSpeakerPick(s)) {
    // One pick can change several speeches
    field = otSpeakerSelect(s, function () {
      activeSpeakerIndices().forEach(paintSeat);
    });
  } else {
    field = nameInput();
    field.placeholder = i18n("names.enter");
    field.value = getName(s);
    field.setAttribute("aria-label", SPEAKERS[s].label);
    field.addEventListener("input", function () {
      setName(s, field.value);
      paintSeat(s);
    });
  }
  field.tabIndex = activeOrdinal(s);
  // Phone keyboards show "next" instead of a return key
  field.enterKeyHint = "next";
  field.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    var next = nextActiveSpeaker(s);
    if (next === -1) field.blur();
    else focusNameField(next);
  });
  return field;
}
function focusNameField(key) {
  var label = document
    .getElementById(isDesktopWidth() ? "v-namenroom" : "namenList")
    .querySelector('.seatlabel[data-s="' + key + '"]');
  var field = label && label.querySelector("textarea, select");
  if (field) field.focus();
}
function offlineNameField(id) {
  var realId = offlineRealId(id);
  var field = nameInput();
  field.placeholder = offlineNumber(realId);
  field.value = (offlineJudges[realId] || {}).name || "";
  field.setAttribute("aria-label", i18n("offline.judge"));
  field.addEventListener("change", function () {
    if (!offlineJudges[realId]) return;
    renameOfflineJudge(realId, field.value.trim());
    paintSeat(id);
  });
  field.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    field.blur();
  });
  return field;
}
// Updates a seat in place, since a rebuild would swallow the click that left the field
function paintSeat(key) {
  fillSeat(document, key);
}
function fillSeat(root, key) {
  var judge = typeof key === "string";
  var name = judge ? judgeSeatName(key) : seatName(key);
  [].forEach.call(
    root.querySelectorAll('.namenstage [data-s="' + key + '"]'),
    function (e) {
      if (e.classList.contains("seatdot")) {
        e.classList.toggle("filled", judge || !!name);
        e.classList.toggle("trainee", judge && !!isTraineeId(key));
        e.setAttribute("aria-label", judge ? name : speakerLabel(key));
      }
      var box = e.querySelector(".wrapfield");
      if (box) fillWrapText(box);
      var text = e.querySelector(".seatname");
      if (!text) return;
      text.textContent = name;
      text.classList.toggle("long", name.length > 20);
    },
  );
}

// Judges in seating order: the chair next to the free speakers, offline judges at the far end
function namenJudgeIds() {
  return chairFirstIds(Object.keys(peers)).concat(
    Object.keys(offlineJudges).map(function (id) {
      return OFFLINE_ID_PREFIX + id;
    }),
  );
}
// "Name (Offline, Trainee)"; empty statuses are skipped
function nameWithStatus(name, statuses) {
  var status = statuses.filter(Boolean).join(", ");
  return status ? i18n("jury.nameStatus", { name: name, status: status }) : name;
}
function judgeSeatName(id) {
  var trainee = isTraineeId(id) && i18n("role.trainee");
  if (!isOfflineId(id))
    return peers[id].is_chair
      ? i18n("jury.nameChair", { name: peers[id].name })
      : nameWithStatus(peers[id].name, [trainee]);
  var realId = offlineRealId(id);
  return nameWithStatus(offlineJudgeName(realId), [
    offlineJudges[realId].name && i18n("common.offline"),
    trainee,
  ]);
}
// What the chair can do with a judge, for the menu of their seat
function addJudgeActions(host, id) {
  function add(label, tip, onClick) {
    var b = el("button", "btn ghost", label);
    b.type = "button";
    if (tip) b.title = tip;
    b.addEventListener("click", function () {
      closeNamenMenu();
      onClick();
    });
    host.appendChild(b);
  }
  if (!isOfflineId(id) && peers[id].is_chair) {
    var handOver = handOverButton("btn ghost");
    if (handOver) host.appendChild(handOver);
    return;
  }
  var hidden = isTraineeId(id);
  add(
    hidden ? i18n("jury.toWing") : i18n("jury.toTrainee"),
    hidden ? i18n("jury.toWingTip") : i18n("jury.toTraineeTip"),
    function () {
      confirmHiddenToggle(id, roomJudgeName(id), !hidden);
    },
  );
  if (isOfflineId(id))
    add(i18n("common.remove"), null, function () {
      askRemoveOfflineJudge(offlineRealId(id));
    });
  else if (!hidden)
    add(i18n("jury.handOver"), null, function () {
      confirmHandOver(id);
    });
}
// Menu of a judge's seat, the judge id while it is open
var namenMenu = null;
function closeNamenMenu() {
  if (namenMenu === null) return;
  namenMenu = null;
  // Removed directly, since a render waits while a name field has focus
  var menu = document.querySelector(".namenmenu");
  if (menu) menu.remove();
  [].forEach.call(
    document.querySelectorAll(".seatdot.jury.is-focus"),
    function (dot) {
      dot.classList.remove("is-focus");
    },
  );
}
document.addEventListener("click", function (e) {
  if (!e.target.closest(".namenmenu, button.seatdot, .pickable")) closeNamenMenu();
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") closeNamenMenu();
});
function pickSeat(key) {
  if (typeof key !== "string") return focusNameField(key);
  var open = namenMenu !== key;
  closeNamenMenu();
  commitActiveInput();
  if (open) namenMenu = key;
  render();
}

// Room plan measures in px, x counted from the middle of the room; benches are the angled FFR and Jury tables
var NAMEN_WIDE = {
  dot: 46,
  teamStep: 70,
  teamX: 105,
  teamXNamed: 140,
  teamHalf: 40,
  gap: 12,
  labelH: 34,
  labelW: 230,
  benchTop: 116,
  benchStep: 66,
  benchAngle: 35,
  benchSpan: 200,
  benchHalf: 32,
  benchX: 14,
  headX: 5,
  headUp: 88,
};
var NAMEN_NARROW = {
  dot: 38,
  teamStep: 50,
  teamX: 34,
  teamXNamed: 34,
  teamHalf: 26,
  gap: 7,
  labelH: 40,
  labelW: 130,
  benchTop: 78,
  benchStep: 46,
  benchAngle: 80,
  benchSpan: 24,
  benchHalf: 24,
  benchX: 8,
  headX: 8,
  headUp: 68,
};
// Hand-drawn circle of a seat, with a larger copy as its focus ring; there are 12 drawings
// Its eyes are placed as in handdrawn/Circle1Eyes.png and Circle2Eyes.png; look is the direction they look in, of length 1
function seatCircle(n, look) {
  var icon = tabIcon("circle" + ((n % 12) + 1));
  var circle = icon.querySelector("path");
  var eyes = circle.cloneNode(true),
    x = 10 + look.x * 4.3,
    y = 10 + look.y * 3.8,
    // The eye further ahead is a little higher
    tilt = (look.x < 0 ? 1 : -1) * (n % 2 ? 0.2 : 0.1);
  eyes.setAttribute("class", "eyes");
  eyes.setAttribute(
    "d",
    "M" + (x - 1.65) + " " + (y - tilt) + "h.01M" + (x + 1.65) + " " + (y + tilt) + "h.01",
  );
  icon.appendChild(eyes);
  var ring = circle.cloneNode(true);
  ring.setAttribute("class", "ring");
  ring.setAttribute("transform", "translate(-2 -2) scale(1.2)");
  icon.appendChild(ring);
  return icon;
}
// Places e beside the middle: edge is the distance of its inner side, on the left for side -1
function placeBeside(e, side, edge, top) {
  e.classList.add(side < 0 ? "left" : "right");
  e.style[side < 0 ? "right" : "left"] = "calc(50% + " + edge + "px)";
  e.style.top = top + "px";
  return e;
}
// Room plan of both Namen views: teams facing each other, Fraktionsfrei and Jury on angled benches below
function namenStage(wide) {
  var m = wide ? NAMEN_WIDE : NAMEN_NARROW;
  var room = el("div", "namenstage" + (wide ? " seatwide" : ""));
  // The headings are laid out above the plan, so long team names push the tables down
  var heads = room.appendChild(el("div", "teamheads"));
  var stage = room.appendChild(el("div", "seatplan"));
  var menuSeat = null;

  function addTable(x, y, width, height, turn, cls) {
    var t = el("div", "seattable " + cls);
    t.style.left = "calc(50% + " + (x - width / 2) + "px)";
    t.style.top = y - height / 2 + "px";
    t.style.width = width + "px";
    t.style.height = height + "px";
    if (turn) t.style.transform = "rotate(" + turn + "rad)";
    stage.appendChild(t);
  }
  function addSeat(key, x, y, cls, circle, look) {
    var judge = typeof key === "string";
    // Wings can't change judges, so those seats only show who sits there
    var dot = el(judge && !ME.is_chair ? "span" : "button", "seatdot " + cls);
    dot.appendChild(seatCircle(circle, look));
    if (!judge)
      dot.appendChild(el("span", "seatmark", String(activeOrdinal(key))));
    dot.setAttribute("data-s", key);
    dot.style.left = "calc(50% + " + (x - m.dot / 2) + "px)";
    dot.style.top = y - m.dot / 2 + "px";
    if (dot.tagName === "BUTTON") {
      dot.type = "button";
      if (wide) dot.tabIndex = -1;
      dot.addEventListener("click", function () {
        pickSeat(key);
      });
    }
    if (key === namenMenu) {
      dot.classList.add("is-focus");
      menuSeat = { x: x, y: y };
    }
    stage.appendChild(dot);
    return dot;
  }
  function addLabel(key, side, edge, top, dot) {
    var judge = typeof key === "string";
    var label = el("div", "seatlabel");
    label.setAttribute("data-s", key);
    label.style.width =
      "min(" + m.labelW + "px, calc(50% - " + Math.ceil(edge) + "px))";
    var body = el("div", "seatbody");
    body.style.height = m.labelH + "px";
    if (judge)
      body.appendChild(
        el(
          "span",
          "dot " + (!isOfflineId(key) && peers[key].online ? "on" : "off"),
        ),
      );
    if (!judge || (isOfflineId(key) && ME.is_chair)) {
      if (!judge) label.classList.add("namecard");
      var field = judge ? offlineNameField(key) : nameField(key);
      // The usual prompts are too long for a phone
      if (!judge && !wide)
        field.setAttribute("placeholder", i18n("common.name"));
      field.addEventListener("focus", function () {
        closeNamenMenu();
        dot.classList.add("is-focus");
      });
      field.addEventListener("blur", function () {
        dot.classList.remove("is-focus");
      });
      body.appendChild(wrapField(field));
      // The room around a single line belongs to the field too
      body.addEventListener("click", function (e) {
        if (e.target !== field) field.focus();
      });
    } else {
      body.appendChild(el("span", "seatname juryname"));
      if (ME.is_chair) {
        label.classList.add("pickable");
        label.addEventListener("click", function () {
          pickSeat(key);
        });
      }
    }
    label.appendChild(body);
    stage.appendChild(placeBeside(label, side, edge, top));
  }

  // Team names are only known from OpenTab's ballot; on desktop the tables move apart for them
  var ballot = otState.ballot;
  var teamX = ballot ? m.teamXNamed : m.teamX;
  if (wide)
    heads.style.gridTemplateColumns = "repeat(2, " + 2 * (teamX - m.headX) + "px)";
  var teamLen = m.teamStep * 3;
  TEAMS.forEach(function (team, t) {
    var side = t === 0 ? -1 : 1,
      cls = teamClass(t);
    var head = el("div", "teamhead " + (side < 0 ? "left " : "right ") + cls);
    head.appendChild(el("div", "namensidehead", team));
    var entry = ballot && (t === 0 ? ballot.government : ballot.opposition);
    if (entry) {
      // Zero-width spaces let "Redner:innen" wrap at the colon
      var name = el(
        "div",
        "teamname",
        entry.name.replace(/([:*_/-])(?=\S)/g, "$1\u200b"),
      );
      name.title = entry.name;
      head.appendChild(name);
    }
    heads.appendChild(head);
    addTable(side * teamX, teamLen / 2, m.teamHalf * 2, teamLen, 0, cls);
    speakersOfTeam(t).forEach(function (s, i) {
      var y = m.teamStep * (i + 0.5);
      var dot = addSeat(s, side * teamX, y, cls, t * 3 + i, {
        x: -side,
        y: 0,
      });
      addLabel(
        s,
        side,
        teamX + m.teamHalf + m.gap,
        y - m.labelH / 2,
        dot,
      );
    });
  });

  var y0 = teamLen + m.benchTop;
  var bottom = y0;
  // Free speakers start at the outer end, the chair in the middle; a longer bench stands steeper, so its names keep their room
  function addBench(keys, side, cls, circle) {
    // Never shorter than for three, so small rooms keep the same picture
    var n = Math.max(keys.length, 3);
    var len = m.benchStep * n;
    var angle = Math.max(
      (m.benchAngle * Math.PI) / 180,
      Math.acos(Math.min(1, m.benchSpan / len)),
    );
    var cos = Math.cos(angle),
      sin = Math.sin(angle);
    var last = m.benchX + (m.benchStep / 2) * cos + m.benchHalf * sin;
    var first = last + (n - 1) * m.benchStep * cos;
    addTable(
      (side * (first + last)) / 2,
      y0 + ((n - 1) * m.benchStep * sin) / 2,
      len,
      m.benchHalf * 2,
      -side * angle,
      cls,
    );
    // On a steep bench the label moves up beside its seat, and out by as much as the edge recedes there
    var lift = (m.labelH / 2) * sin * sin;
    keys.forEach(function (key, i) {
      // One or two seats are centred on the bench
      var slot =
        (side < 0 ? i : keys.length - 1 - i) + (n - keys.length) / 2;
      var x = first - slot * m.benchStep * cos,
        y = y0 + slot * m.benchStep * sin;
      var top = y + m.benchHalf * cos - lift;
      var dot = addSeat(key, side * x, y, cls, circle + i, {
        x: -side * sin,
        y: -cos,
      });
      addLabel(
        key,
        side,
        x + m.benchHalf * sin + (lift * cos) / sin + m.gap,
        top,
        dot,
      );
      bottom = Math.max(bottom, top + m.labelH);
    });
    bottom = Math.max(
      bottom,
      y0 + (n - 0.5) * m.benchStep * sin + m.benchHalf * cos,
    );
  }
  function addHead(side, cls, text, buttons) {
    var head = el("div", "benchhead " + cls);
    head.appendChild(el("div", "namensidehead", text));
    if (ME.is_chair) {
      var group = el("div", "benchbtns");
      buttons.forEach(function (x) {
        var b = el("button", "benchbtn");
        b.appendChild(tabIcon(x.icon));
        if (x.label) b.appendChild(el("span", null, x.label));
        b.type = "button";
        if (wide) b.tabIndex = -1;
        b.title = x.tip;
        b.setAttribute("aria-label", x.tip);
        b.disabled = !!x.disabled;
        b.addEventListener("click", x.onClick);
        group.appendChild(b);
      });
      head.appendChild(group);
    }
    stage.appendChild(placeBeside(head, side, m.headX, y0 - m.headUp));
  }
  var free = activeSpeakerIndices().filter(function (s) {
    return teamOf(s) === null;
  });
  addBench(free, -1, "team-free", 6);
  addHead(-1, "team-free", i18n("team.free"), [
    {
      icon: "minus",
      tip: i18n("names.fewerFree"),
      disabled: freeSpeakerCount <= 0,
      onClick: function () {
        setFreeSpeakerCount(freeSpeakerCount - 1);
      },
    },
    {
      icon: "plus",
      tip: i18n("names.moreFree"),
      disabled: freeSpeakerCount >= MAX_FREE_SPEAKERS,
      onClick: function () {
        setFreeSpeakerCount(freeSpeakerCount + 1);
      },
    },
  ]);
  addBench(namenJudgeIds(), 1, "jury", 9);
  addHead(1, "jury", i18n("common.jury"), [
    {
      icon: "plus",
      label: i18n("common.offline"),
      tip: i18n("offline.addTip"),
      onClick: function () {
        focusNameField(OFFLINE_ID_PREFIX + addOfflineJudge(""));
      },
    },
  ]);

  bottom = Math.ceil(bottom + 16);
  stage.style.height = bottom + "px";
  if (menuSeat) {
    var menu = el("div", "namenmenu");
    menu.appendChild(el("div", "namenmenuhead", judgeSeatName(namenMenu)));
    addJudgeActions(menu, namenMenu);
    menu.style.left = "calc(50% + " + (menuSeat.x - 150) + "px)";
    menu.style.bottom = bottom - menuSeat.y + m.dot / 2 + 10 + "px";
    stage.appendChild(menu);
  }
  activeSpeakerIndices()
    .concat(namenJudgeIds())
    .forEach(function (key) {
      fillSeat(room, key);
    });
  return room;
}

// Maps OpenTab's ballot.speeches[] onto SPEAKERS indices; returns {s: speech}
function otBuildSlotMap(ballot) {
  var map = {};
  var freeSpeeches = ballot.speeches
    .filter(function (sp) {
      return sp.role === "non_aligned";
    })
    .slice()
    .sort(function (a, b) {
      return a.position - b.position;
    });
  ballot.speeches.forEach(function (sp) {
    if (sp.role === "non_aligned") return;
    var s =
      sp.role === "government"
        ? sp.position === 0
          ? 0
          : sp.position === 1
            ? 2
            : 15
        : sp.position === 0
          ? 1
          : sp.position === 1
            ? 3
            : 14;
    map[s] = sp;
  });
  freeSpeeches.forEach(function (sp, i) {
    var s = FREE_START + i;
    if (s < FREE_START + MAX_FREE_SPEAKERS) map[s] = sp;
  });
  return map;
}
// Free speakers' names from a ballot, keyed like speakerNames; also for slots the room doesn't show yet
function otFreeNames(ballot) {
  var names = {};
  var slotMap = otBuildSlotMap(ballot);
  Object.keys(slotMap).forEach(function (s) {
    var speaker = slotMap[s].speaker;
    if (teamOf(s) === null && speaker) names["s" + s] = speaker.name;
  });
  return names;
}
// Runs whenever a ballot is loaded, so OpenTab's names replace typed ones
function otTakeFreeNames() {
  var names = otFreeNames(otState.ballot);
  Object.keys(names).forEach(function (key) {
    setName(+key.slice(1), names[key]);
  });
}
// OpenTab member uuid a speech is sent with, or null; team speeches only count the chair's pick, since the ballot's entry is just a default
function otSpeakerOf(slotMap, s) {
  if (teamOf(s) !== null) return otState.teamSpeakerUuid[s] || null;
  var sp = slotMap[s];
  return sp && sp.speaker ? sp.speaker.uuid : null;
}
function otTeamMembers(ballot, t) {
  var team = t === 0 ? ballot.government : ballot.opposition;
  return team ? team.members : [];
}
// Picks who gave a team speech by the rules of OpenTab's own form: one speech per member, so picking someone again swaps the two,
// and the last open speech goes to the member left over
function otPickSpeaker(ballot, slotMap, s, uuid) {
  var members = otTeamMembers(ballot, teamOf(s));
  var slots = speakersOfTeam(teamOf(s));
  function assign(slot, id) {
    var member = members.filter(function (m) {
      return m.uuid === id;
    })[0];
    otState.teamSpeakerUuid[slot] = member ? member.uuid : "";
    setName(slot, member ? member.name : "");
  }
  function slotOf(id) {
    return slots.filter(function (o) {
      return otSpeakerOf(slotMap, o) === id;
    })[0];
  }
  var before = otSpeakerOf(slotMap, s);
  var other = slotOf(uuid);
  if (other === s) return;
  assign(s, uuid);
  if (other !== undefined) assign(other, before);
  var open = slots.filter(function (o) {
    return !otSpeakerOf(slotMap, o);
  });
  var left = members.filter(function (m) {
    return slotOf(m.uuid) === undefined;
  })[0];
  if (open.length === 1 && left) assign(open[0], left.uuid);
  saveOtState();
}
// Dropdown of the team's members for a team speech, for the OpenTab tab and the Namen view; onPick runs after a choice
function otSpeakerSelect(s, onPick) {
  var ballot = otState.ballot;
  var slotMap = otBuildSlotMap(ballot);
  var select = el("select", "otspeaker");
  select.setAttribute("aria-label", SPEAKERS[s].label);
  select.setAttribute("data-s", s);
  var blank = el("option", null, i18n("opentab.pickSpeaker"));
  blank.value = "";
  blank.disabled = true;
  select.appendChild(blank);
  otTeamMembers(ballot, teamOf(s)).forEach(function (m) {
    var opt = el("option", null, m.name);
    opt.value = m.uuid;
    select.appendChild(opt);
  });
  select.value = otSpeakerOf(slotMap, s) || "";
  select.addEventListener("change", function () {
    otPickSpeaker(ballot, slotMap, s, select.value);
    // In place, since one pick can change several speeches and a rebuild waits while a dropdown has focus
    [].forEach.call(document.querySelectorAll(".otspeaker"), function (o) {
      o.value = otSpeakerOf(slotMap, +o.getAttribute("data-s")) || "";
    });
    if (onPick) onPick();
  });
  return select;
}
// Name of a member picked for two speeches, or ""; only possible with picks from older versions
function otSpeakerTwice(ballot, slotMap) {
  var name = "";
  TEAMS.forEach(function (_, t) {
    var slots = speakersOfTeam(t);
    slots.forEach(function (s, i) {
      var uuid = otSpeakerOf(slotMap, s);
      slots.slice(i + 1).forEach(function (o) {
        if (!uuid || otSpeakerOf(slotMap, o) !== uuid) return;
        name = otSpeakerName(ballot, slotMap[s] || {}, uuid);
      });
    });
  });
  return name;
}
// Drops judges and speakers no longer on the ballot, since OpenTab refuses scores from anyone else
function otDropUnlisted() {
  var adjs = otAdjudicators(otState.ballot);
  Object.keys(otState.judgeMap).forEach(function (uuid) {
    var listed = adjs.some(function (a) {
      return a.uuid === uuid;
    });
    if (!listed) delete otState.judgeMap[uuid];
  });
  Object.keys(otState.teamSpeakerUuid).forEach(function (s) {
    var uuid = otState.teamSpeakerUuid[s];
    var listed = otTeamMembers(otState.ballot, teamOf(s)).some(function (m) {
      return m.uuid === uuid;
    });
    if (uuid && !listed) delete otState.teamSpeakerUuid[s];
  });
  saveOtState();
}
// OpenTab scores for one target from every mapped judge; unfinished and excluded scores are left out rather than sent as 0
function otScoresFor(target, totalFor) {
  var scores = {};
  Object.keys(otState.judgeMap).forEach(function (uuid) {
    var rid = otState.judgeMap[uuid];
    if (!rid || (remoteExclusions[rid] || {})[target]) return;
    var pts = totalFor(rid);
    if (pts !== null) scores[uuid] = { type: "Aggregate", total: pts };
  });
  return scores;
}
// What a payload lacks per mapped judge, e.g. "Anna (Eröff. Reg, Opp)", empty when it is complete
function otMissingScores(payload, ballot, slotMap) {
  var parts = Object.keys(slotMap).map(function (s) {
    return {
      label: shortLabel(SPEAKERS[s].label),
      scores: payload.speeches[ballot.speeches.indexOf(slotMap[s])].scores,
    };
  });
  [payload.government, payload.opposition].forEach(function (team, t) {
    parts.push({
      label: i18n("common.teamPointsOf", { team: shortLabel(TEAMS[t]) }),
      scores: team.scores,
    });
  });
  return Object.keys(otState.judgeMap)
    .map(function (uuid) {
      var labels = parts
        .filter(function (p) {
          return !p.scores[uuid];
        })
        .map(function (p) {
          return p.label;
        });
      if (!labels.length) return "";
      return roomJudgeName(otState.judgeMap[uuid]) + " (" + labels.join(", ") + ")";
    })
    .filter(Boolean)
    .join("; ");
}
// Builds the OpenTab ballot payload for every mapped judge
function otBuildSubmission(ballot, slotMap) {
  var speeches = ballot.speeches.map(function (sp) {
    var sIdx = null;
    Object.keys(slotMap).forEach(function (s) {
      if (slotMap[s] === sp) sIdx = +s;
    });
    var scores =
      sIdx === null
        ? {}
        : otScoresFor("s" + sIdx, function (rid) {
            return personPunkteFor(rid, sIdx);
          });
    var ownSpeaker = sp.speaker ? sp.speaker.uuid : null;
    return {
      speaker: sIdx === null ? ownSpeaker : otSpeakerOf(slotMap, sIdx),
      role: sp.role,
      position: sp.position,
      scores: scores,
      is_opt_out: !!sp.is_opt_out,
    };
  });
  function teamPayload(team, t) {
    var scores = otScoresFor("t" + t, function (rid) {
      return teamPunkteFor(rid, t);
    });
    return { team: team ? team.uuid : null, scores: scores };
  }
  return {
    uuid: ballot.uuid,
    speeches: speeches,
    government: teamPayload(ballot.government, 0),
    opposition: teamPayload(ballot.opposition, 1),
    adjudicators: ballot.adjudicators.map(function (a) {
      return a.uuid;
    }),
    president: ballot.president ? ballot.president.uuid : null,
  };
}
// The ballot's adjudicators, including a president OpenTab doesn't list among them
function otAdjudicators(ballot) {
  var adjs = ballot.adjudicators.slice();
  if (
    ballot.president &&
    !adjs.some(function (a) {
      return a.uuid === ballot.president.uuid;
    })
  )
    adjs.push(ballot.president);
  return adjs;
}
function otAdjudicatorLabel(ballot, adj) {
  return ballot.president && ballot.president.uuid === adj.uuid
    ? i18n("opentab.president", { name: adj.name })
    : adj.name;
}
// OpenTab name of the speaker a payload speech is sent for
function otSpeakerName(ballot, speech, uuid) {
  var people = speech.speaker ? [speech.speaker] : [];
  [ballot.government, ballot.opposition].forEach(function (team) {
    if (team) people = people.concat(team.members);
  });
  var found = people.filter(function (p) {
    return p.uuid === uuid;
  })[0];
  return found ? found.name : i18n("opentab.noSpeaker");
}
// Preview of a payload under OpenTab's names: one column per adjudicator plus the average; read from the payload, so it shows what is sent
function otPreviewTable(payload, ballot, slotMap) {
  var columns = otAdjudicators(ballot).map(function (adj) {
    return { uuid: adj.uuid, label: otAdjudicatorLabel(ballot, adj) };
  });
  var table = el("table", "schnelltable schnellgrid otpreview");
  var head = el("tr");
  head.appendChild(el("th", "l", i18n("common.speech")));
  columns.forEach(function (c) {
    head.appendChild(el("th", null, c.label));
  });
  head.appendChild(el("th", "schnellsum schnellgstart", i18n("common.avg")));
  table.appendChild(head);

  function addRow(label, name, team, scores) {
    var tr = el("tr");
    var first = el("td", "l " + teamClass(team), label);
    first.appendChild(el("span", "matrixname", name));
    tr.appendChild(first);
    var vals = [];
    columns.forEach(function (c) {
      var score = scores[c.uuid];
      if (score) vals.push(score.total);
      tr.appendChild(el("td", null, score ? String(score.total) : "-"));
    });
    var avg = avgRound(vals);
    tr.appendChild(
      el(
        "td",
        "tot schnellsum schnellgstart",
        avg === null ? "-" : avg.toFixed(2),
      ),
    );
    table.appendChild(tr);
  }
  Object.keys(slotMap).forEach(function (s) {
    var sent = payload.speeches[ballot.speeches.indexOf(slotMap[s])];
    addRow(
      SPEAKERS[s].label,
      otSpeakerName(ballot, slotMap[s], sent.speaker),
      SPEAKERS[s].team,
      sent.scores,
    );
  });
  [
    [payload.government, ballot.government],
    [payload.opposition, ballot.opposition],
  ].forEach(function (x, t) {
    addRow(
      i18n("common.teamPointsOf", { team: TEAMS[t] }),
      x[1] ? x[1].name : "?",
      t,
      x[0].scores,
    );
  });
  var scroll = el("div", "otpreviewscroll");
  scroll.appendChild(table);
  return scroll;
}
function otStatusMsg(root, text, isError) {
  var s = root.querySelector(".otstatus");
  if (!s) return;
  s.textContent = text || "";
  s.classList.toggle("error", !!isError);
}
function otLabeledField(labelText, id, placeholder) {
  var row = el("div", "otfield");
  var label = el("label", "otlabel", labelText);
  label.htmlFor = id;
  row.appendChild(label);
  var input = document.createElement("input");
  input.type = "text";
  input.id = id;
  input.placeholder = placeholder || "";
  row.appendChild(input);
  return row;
}
// Drops a stale token and returns to the registration step, keeping the known debate id
function otHandleStaleToken(tournamentId, debateId, apiBase) {
  otForgetToken(tournamentId);
  otPendingTournamentId = tournamentId;
  otPendingDebateId = debateId;
  otPendingApiBase = apiBase;
  // The debate stays known, so the lobby still finds this room for its ballot
  otState = {
    debateId: debateId,
    tournamentId: tournamentId,
    apiBase: apiBase,
    ballot: null,
    judgeMap: {},
    teamSpeakerUuid: {},
  };
  saveOtState();
}
function otIsAuthError(err) {
  return err && (err.otStatus === 401 || err.otStatus === 403);
}
// Connects via a pasted ballot URL, asking for a registration URL if no working token exists
function otDoConnectFromBallotUrl(root) {
  var url = document.getElementById("otBallotUrl").value.trim();
  var debateId = otExtractDebateId(url);
  var tournamentId = otExtractTournamentId(url);
  var apiBase = otApiBaseFor(url);
  if (debateId && tournamentId && !apiBase) {
    otStatusMsg(root, otUnknownServerMsg(url), true);
    return;
  }
  if (!debateId || !tournamentId) {
    otStatusMsg(root, i18n("opentab.errBallotUrl"), true);
    return;
  }
  var saved = otLoadTokens()[tournamentId];
  if (!saved) {
    otPendingTournamentId = tournamentId;
    otPendingDebateId = debateId;
    otPendingApiBase = apiBase;
    renderOpenTab(root.id);
    return;
  }
  otStatusMsg(root, i18n("opentab.connecting"), false);
  otGetDebate(apiBase, saved, debateId)
    .then(function (ballot) {
      otState.apiBase = apiBase;
      otState.debateId = debateId;
      otState.tournamentId = tournamentId;
      otState.ballot = ballot;
      otTakeFreeNames();
      otState.judgeMap = {};
      otState.teamSpeakerUuid = {};
      saveOtState();
      renderOpenTab(root.id);
    })
    .catch(function (err) {
      if (otIsAuthError(err)) {
        otHandleStaleToken(tournamentId, debateId, apiBase);
        renderOpenTab(root.id);
        otStatusMsg(root, i18n("opentab.errExpired"), true);
        return;
      }
      otStatusMsg(root, err.message || String(err), true);
    });
}
// Registers with a pasted registration URL and saves the token
function otDoRegisterAndConnect(root) {
  var regUrl = document.getElementById("otRegUrl").value.trim();
  var secret = otExtractSecret(regUrl);
  if (!secret) {
    otStatusMsg(root, i18n("opentab.errRegistrationUrl"), true);
    return;
  }
  var tournamentId = otPendingTournamentId;
  var debateId = otPendingDebateId;
  var apiBase = otPendingApiBase || OPENTAB_DEFAULT_API;
  // Secrets only exist on the issuing server, so the registration link must match the ballot link's server
  var regBase = otApiBaseFor(regUrl);
  if (!regBase) {
    otStatusMsg(root, otUnknownServerMsg(regUrl), true);
    return;
  }
  if (regBase !== apiBase) {
    otStatusMsg(root, i18n("opentab.errServerMismatch"), true);
    return;
  }
  otStatusMsg(root, i18n("opentab.connecting"), false);
  otRegister(apiBase, secret)
    .then(function (reg) {
      otSaveRegistration(apiBase, reg);
      return otGetDebate(apiBase, reg.token, debateId);
    })
    .then(function (ballot) {
      otState.apiBase = apiBase;
      otState.debateId = debateId;
      otState.tournamentId = tournamentId;
      otState.ballot = ballot;
      otTakeFreeNames();
      otState.judgeMap = {};
      otState.teamSpeakerUuid = {};
      otPendingTournamentId = null;
      otPendingDebateId = null;
      otPendingApiBase = null;
      saveOtState();
      renderOpenTab(root.id);
    })
    .catch(function (err) {
      otStatusMsg(root, err.message || String(err), true);
    });
}
function otDoRefresh(root) {
  commitActiveInput();
  if (!otState.ballot) return;
  var saved = otLoadTokens()[otState.tournamentId];
  if (!saved) {
    otHandleStaleToken(otState.tournamentId, otState.debateId, otState.apiBase);
    renderOpenTab(root.id);
    otStatusMsg(root, i18n("opentab.errNoAccess"), true);
    return;
  }
  otStatusMsg(root, i18n("opentab.refreshing"), false);
  otGetDebate(otState.apiBase, saved, otState.debateId)
    .then(function (ballot) {
      otState.ballot = ballot;
      otTakeFreeNames();
      otDropUnlisted();
      renderOpenTab(root.id);
    })
    .catch(function (err) {
      if (otIsAuthError(err)) {
        otHandleStaleToken(
          otState.tournamentId,
          otState.debateId,
          otState.apiBase,
        );
        renderOpenTab(root.id);
        otStatusMsg(root, i18n("opentab.errExpired"), true);
        return;
      }
      otStatusMsg(root, err.message || String(err), true);
    });
}
// Disconnects this round only; the tournament's token stays saved for the next room
function otDoDisconnect(root) {
  commitActiveInput();
  otState = {
    debateId: "",
    tournamentId: "",
    ballot: null,
    judgeMap: {},
    teamSpeakerUuid: {},
  };
  saveOtState();
  renderOpenTab(root.id);
}
function otDoSubmit(root) {
  commitActiveInput();
  if (!otState.ballot) return;
  otDropUnlisted();
  if (!Object.keys(otState.judgeMap).length) {
    otStatusMsg(root, i18n("opentab.errNoJudge"), true);
    return;
  }
  var saved = otLoadTokens()[otState.tournamentId];
  if (!saved) {
    otHandleStaleToken(otState.tournamentId, otState.debateId, otState.apiBase);
    renderOpenTab(root.id);
    otStatusMsg(root, i18n("opentab.errNoAccess"), true);
    return;
  }
  var slotMap = otBuildSlotMap(otState.ballot);
  var twice = otSpeakerTwice(otState.ballot, slotMap);
  if (twice) {
    otStatusMsg(root, i18n("opentab.errSpeakerTwice", { name: twice }), true);
    return;
  }
  var payload = otBuildSubmission(otState.ballot, slotMap);
  var missing = otMissingScores(payload, otState.ballot, slotMap);
  var open = Object.keys(slotMap)
    .filter(function (s) {
      return teamOf(s) !== null && !otSpeakerOf(slotMap, s);
    })
    .map(function (s) {
      return shortLabel(SPEAKERS[s].label);
    })
    .join(", ");
  openConfirmModal({
    title: missing
      ? i18n("opentab.missingTitle")
      : i18n("opentab.previewTitle"),
    text:
      (open ? i18n("opentab.openSpeakers", { speeches: open }) + " " : "") +
      (missing
        ? i18n("opentab.missingText", { missing: missing })
        : i18n("opentab.previewText")),
    content: otPreviewTable(payload, otState.ballot, slotMap),
    confirmLabel: i18n("opentab.submit"),
    onConfirm: function () {
      otSendBallot(root, saved, payload);
    },
  });
}
function otSendBallot(root, saved, payload) {
  otStatusMsg(root, i18n("opentab.sending"), false);
  otSubmit(otState.apiBase, saved, otState.debateId, payload)
    .then(function (res) {
      otStatusMsg(
        root,
        i18n("opentab.sentStatus", { id: res.submission_id }),
        false,
      );
      openInfoModal(i18n("opentab.sentTitle"), i18n("opentab.sentText"));
    })
    .catch(function (err) {
      if (otIsAuthError(err)) {
        otHandleStaleToken(
          otState.tournamentId,
          otState.debateId,
          otState.apiBase,
        );
        renderOpenTab(root.id);
        otStatusMsg(root, i18n("opentab.errExpired"), true);
        return;
      }
      otStatusMsg(root, err.message || String(err), true);
    });
}
// Export view: notes printout and text for every judge, then chair-only OpenTab name import and ballot submission
function renderOpenTab(rootId) {
  var root = document.getElementById(rootId || "v-opentab");
  if (!root) return;
  if (dashEditGuard(root)) return;
  root.innerHTML = "";

  // Desktop shows sections as folder tabs, mobile stacks them on one page (chair-only, OpenTab part only)
  var mobile = root.id === "v-opentabm";
  function finish(sections, aside) {
    if (mobile) {
      var wrap = el("div", "otmobile");
      if (aside) wrap.appendChild(aside);
      sections.forEach(function (sec) {
        wrap.appendChild(sec.build());
      });
      root.appendChild(wrap);
      return;
    }
    root.appendChild(
      dashTabbedSheet(
        "opentab",
        [
          {
            key: "notizen",
            label: i18n("export.tabPdf"),
            build: buildNotesExportSection,
          },
          {
            key: "notiztext",
            label: i18n("export.tabText"),
            build: buildTextExportSection,
          },
        ].concat(sections),
        aside
          ? function (cur) {
              // The OpenTab connection bar has nothing to do with the notes exports
              return cur === "notizen" || cur === "notiztext" ? null : aside;
            }
          : null,
        function () {
          renderOpenTab(root.id);
        },
      ),
    );
  }

  if (!ME.is_chair) {
    finish([]);
    return;
  }

  if (!otState.ballot) {
    var form = el("div", "otform");
    form.appendChild(el("p", "otintro", i18n("opentab.intro")));

    if (otPendingTournamentId) {
      form.appendChild(el("p", "otintro", i18n("opentab.needRegistration")));
      form.appendChild(
        otLabeledField(
          i18n("opentab.registrationUrl"),
          "otRegUrl",
          "https://tabs.debateresult.com/register/…",
        ),
      );
      form.appendChild(el("div", "otstatus"));
      var registerBtn = el("button", "btn", i18n("opentab.connect"));
      registerBtn.type = "button";
      registerBtn.addEventListener("click", function () {
        otDoRegisterAndConnect(root);
      });
      form.appendChild(registerBtn);
      var cancelBtn = el("button", "juryab", i18n("opentab.otherBallotUrl"));
      cancelBtn.type = "button";
      cancelBtn.addEventListener("click", function () {
        otPendingTournamentId = null;
        otPendingDebateId = null;
        otPendingApiBase = null;
        renderOpenTab(root.id);
      });
      form.appendChild(cancelBtn);
    } else {
      form.appendChild(
        otLabeledField(
          i18n("opentab.ballotUrl"),
          "otBallotUrl",
          "https://tabs.debateresult.com/tournament/…/debate/…",
        ),
      );
      form.appendChild(el("div", "otstatus"));
      var connectBtn = el("button", "btn", i18n("opentab.connect"));
      connectBtn.type = "button";
      connectBtn.addEventListener("click", function () {
        otDoConnectFromBallotUrl(root);
      });
      form.appendChild(connectBtn);
    }

    finish([
      {
        key: "connect",
        label: otPendingTournamentId
          ? i18n("opentab.tabRegister")
          : i18n("opentab.tabConnect"),
        build: function () {
          return form;
        },
      },
    ]);
    return;
  }

  var ballot = otState.ballot;
  var versus = i18n("opentab.versus", {
    gov: ballot.government ? ballot.government.name : "?",
    opp: ballot.opposition ? ballot.opposition.name : "?",
  });
  var connBtnCls = mobile ? "otcellbtn" : "offlinejudgeadd";
  var refreshBtn = el("button", connBtnCls, i18n("opentab.reload"));
  refreshBtn.type = "button";
  refreshBtn.addEventListener("click", function () {
    otDoRefresh(root);
  });
  var disconnectBtn = el("button", connBtnCls, i18n("opentab.disconnect"));
  disconnectBtn.type = "button";
  disconnectBtn.addEventListener("click", function () {
    otDoDisconnect(root);
  });
  // A one-row table on mobile, the tab strip's right side on desktop
  var connBody;
  if (mobile) {
    connBody = el("table", "schnelltable schnellgrid otgrid");
    var connHead = el("tr");
    var connTh = el("th", "l", i18n("opentab.connected"));
    connTh.colSpan = 3;
    connHead.appendChild(connTh);
    connBody.appendChild(connHead);
    var connRow = el("tr");
    connRow.appendChild(el("td", "l", versus));
    [refreshBtn, disconnectBtn].forEach(function (btn) {
      var cell = el("td");
      cell.appendChild(btn);
      connRow.appendChild(cell);
    });
    connBody.appendChild(connRow);
  } else {
    connBody = el("div", "otactions");
    connBody.appendChild(el("span", "juryname", versus));
    connBody.appendChild(refreshBtn);
    connBody.appendChild(disconnectBtn);
  }

  // Same ordering and formatting as the Offline-Jurierende table
  var slotMap = otBuildSlotMap(ballot);
  var speechWrap = el("div");
  // On desktop each tab has its own status line for the strip's actions; mobile has one next to "Ballot absenden"
  if (!mobile) speechWrap.appendChild(el("div", "otstatus"));
  var speechTable = el("table", "schnelltable schnellgrid otgrid otspeechtable");
  var speechTableHead = el("tr");
  speechTableHead.appendChild(el("th", "l", i18n("common.speech")));
  speechTableHead.appendChild(el("th", null, i18n("common.speaker")));
  speechTable.appendChild(speechTableHead);

  var teamSpeechLabels = [];
  activeSpeakerIndices().forEach(function (s) {
    var tr = el("tr");
    var lbl = el("td", "l", speakerLabel(s));
    var teamCls = teamClass(SPEAKERS[s].team);
    if (teamCls) lbl.classList.add(teamCls);
    tr.appendChild(lbl);
    var td = el("td");
    if (SPEAKERS[s].team === null) {
      // Free speakers are pre-assigned and can't be changed
      var sp = slotMap[s];
      td.appendChild(
        el(
          "span",
          "otname",
          sp && sp.speaker ? sp.speaker.name : i18n("opentab.noSpeaker"),
        ),
      );
    } else {
      // OpenTab's team speech order isn't authoritative, so the chair picks who gave each speech
      teamSpeechLabels.push({ s: s, node: lbl });
      td.appendChild(
        otSpeakerSelect(s, function () {
          teamSpeechLabels.forEach(function (l) {
            l.node.textContent = speakerLabel(l.s);
          });
        }),
      );
    }
    tr.appendChild(td);
    speechTable.appendChild(tr);
  });
  speechWrap.appendChild(speechTable);


  // Map room judges to ballot names
  var judgePanel = el("div");
  var judgeTable = el("table", "schnelltable schnellgrid otgrid otjudgetable");
  var judgeHead = el("tr");
  judgeHead.appendChild(el("th", "l", i18n("opentab.judgeThere")));
  judgeHead.appendChild(el("th", null, i18n("opentab.judgeHere")));
  judgeTable.appendChild(judgeHead);
  var roomJudgeIds = Object.keys(peers).concat(
    Object.keys(offlineJudges).map(function (id) {
      return OFFLINE_ID_PREFIX + id;
    }),
  );
  otAdjudicators(ballot).forEach(function (adj) {
    var row = el("tr");
    var label = otAdjudicatorLabel(ballot, adj);
    row.appendChild(el("td", "l", label));
    var select = document.createElement("select");
    select.setAttribute("aria-label", label);
    var blank = document.createElement("option");
    blank.value = "";
    blank.textContent = i18n("opentab.pickJudge");
    select.appendChild(blank);
    roomJudgeIds.forEach(function (id) {
      var opt = document.createElement("option");
      opt.value = id;
      opt.textContent = roomJudgeName(id);
      if (otState.judgeMap[adj.uuid] === id) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener("change", function () {
      if (select.value) otState.judgeMap[adj.uuid] = select.value;
      else delete otState.judgeMap[adj.uuid];
      saveOtState();
    });
    var selectCell = el("td");
    selectCell.appendChild(select);
    row.appendChild(selectCell);
    judgeTable.appendChild(row);
  });
  judgePanel.appendChild(judgeTable);
  judgePanel.appendChild(el("div", "otstatus"));
  var submitBtn = el("button", "btn", i18n("opentab.submit"));
  submitBtn.type = "button";
  submitBtn.addEventListener("click", function () {
    otDoSubmit(root);
  });
  judgePanel.appendChild(submitBtn);

  finish(
    [
      {
        key: "redner",
        label: i18n("opentab.speakers"),
        build: function () {
          return speechWrap;
        },
      },
      {
        key: "ballot",
        label: i18n("opentab.submit"),
        build: function () {
          return judgePanel;
        },
      },
    ],
    connBody,
  );
}

function render() {
  if (!ME) return;
  applyLayoutMode();
  if (isDesktopWidth()) {
    renderDashChrome();
    var ev = effectiveDashboardView();
    if (ev === "namen") renderNamenRoom();
    else if (ev === "schnell") renderSchnell();
    else if (ev === "blatt") renderBlatt();
    else if (ev === "teampoints") renderTeamPoints();
    else if (ev === "notes") renderNotes();
    else if (ev === "offline") renderOfflineJudges();
    else if (ev === "opentab") renderOpenTab();
    else if (ev === "settings") renderSettings();
    else renderDashboard();
  } else {
    var mv = effectiveMobileView();
    if (mv === "namen") renderNamen();
    if (mv === "sheet") renderSheet();
    if (mv === "team") renderTeam();
    if (mv === "matrix") renderMatrix();
    if (mv === "chair") renderChair();
    if (mv === "offlinem") renderOfflineMobile();
  }
  paintBar();
}

// Lobby and session
function urlCode() {
  var m = location.pathname.match(/^\/r\/([A-Za-z0-9]{4})$/);
  return m ? m[1].toUpperCase() : null;
}
// Most-recent-first index of past rooms (opd.recent); created is when this device first joined (older entries fall back to ts)
function recordRecentRoom(code, name, isChair) {
  var list = LS.get("opd.recent", []) || [];
  var prev = list.filter(function (r) {
    return r.code === code;
  })[0];
  list = list.filter(function (r) {
    return r.code !== code;
  });
  var now = Date.now();
  list.unshift({
    code: code,
    name: name,
    is_chair: isChair,
    filled: Object.keys(mine).length,
    judges: Object.keys(peers).length,
    ts: now,
    created: prev ? prev.created || prev.ts : now,
  });
  LS.set("opd.recent", list);
}
// Called on every own score write, so the table's Punkte eingetragen stays current even if the tab is just closed
function touchRecentRoom() {
  if (!ME) return;
  var list = LS.get("opd.recent", []) || [];
  var r = list.filter(function (x) {
    return x.code === ME.code;
  })[0];
  if (!r) return;
  r.filled = Object.keys(mine).length;
  LS.set("opd.recent", list);
}
// Every room stored on this device, most recently opened first; rooms missing from opd.recent (it once kept only 8) have no date
function storedRooms() {
  var rooms = (LS.get("opd.recent", []) || []).slice();
  var known = {};
  rooms.forEach(function (r) {
    known[r.code] = true;
  });
  try {
    Object.keys(localStorage).forEach(function (k) {
      var m = k.match(/^opd\.(\w+)\.([A-Z0-9]{4})$/);
      if (!m || ROOM_LS_KINDS.indexOf(m[1]) === -1 || known[m[2]]) return;
      known[m[2]] = true;
      var sess = LS.get("opd.session." + m[2], null) || {};
      rooms.push({
        code: m[2],
        name: sess.name || "-",
        is_chair: sess.is_chair,
        filled: Object.keys(LS.get("opd.scores." + m[2], {}) || {}).length,
      });
    });
  } catch (e) {}
  return rooms.sort(function (a, b) {
    return (b.ts || 0) - (a.ts || 0);
  });
}
// Whether a stored room holds changes the server never got, or was never created there
function hasUnsentData(code) {
  return (
    !!(LS.get("opd.session." + code, null) || {}).pendingCreate ||
    Object.keys(LS.get("opd.queue." + code, {}) || {}).length > 0 ||
    ((LS.get("opd.room." + code, null) || {}).queue || []).length > 0
  );
}
// Same period as ROOM_MAX_AGE_DAYS in server.py; rooms without a date count as old, ones with unsent data never do
var ROOM_OLD_DAYS = 90;
function isOldRoom(r) {
  return (
    (r.ts || 0) < Date.now() - ROOM_OLD_DAYS * 24 * 60 * 60 * 1000 &&
    !hasUnsentData(r.code)
  );
}
function confirmDeleteRooms(rooms) {
  var unsent = rooms.filter(function (r) {
    return hasUnsentData(r.code);
  }).length;
  openConfirmModal({
    title: i18n("lobby.deleteTitle"),
    text:
      i18n("lobby.deleteText", { n: rooms.length }) +
      (unsent ? " " + i18n("lobby.deleteUnsent", { n: unsent }) : ""),
    confirmLabel: i18n("lobby.deleteConfirm"),
    onConfirm: function () {
      closeModal("roomsModal");
      rooms.forEach(function (r) {
        deleteStoredRoom(r.code);
      });
      renderRecentRooms();
      renderLobbyTabs();
    },
  });
}
// Backup file: {app, version, created, client_id, seq, rooms: [{code, recent, data: {<kind>: value}}]}
var BACKUP_VERSION = 1;
function buildBackup(rooms) {
  return {
    app: "mittelmass",
    version: BACKUP_VERSION,
    created: Date.now(),
    client_id: CLIENT_ID,
    seq: LS.get("opd.seq", 0) || 0,
    rooms: rooms.map(function (r) {
      var data = {};
      ROOM_LS_KINDS.forEach(function (kind) {
        var v = LS.get("opd." + kind + "." + r.code, null);
        if (v !== null) data[kind] = v;
      });
      return { code: r.code, recent: r, data: data };
    }),
  };
}
function downloadBackup(rooms) {
  var url = URL.createObjectURL(
    new Blob([JSON.stringify(buildBackup(rooms))], { type: "application/json" }),
  );
  var a = el("a");
  a.href = url;
  a.download = i18n("lobby.backupFile", {
    date: new Date().toISOString().slice(0, 10),
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Some browsers only start reading the file after the click
  setTimeout(function () {
    URL.revokeObjectURL(url);
  }, 60000);
}
function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
// A backup's room if it is usable, else null; the file may have been edited or damaged
function readBackupRoom(r) {
  if (!isPlainObject(r) || !/^[A-Z0-9]{4}$/.test(r.code)) return null;
  if (!isPlainObject(r.data)) return null;
  var sess = r.data.session;
  if (
    !isPlainObject(sess) ||
    sess.code !== r.code ||
    typeof sess.token !== "string" ||
    typeof sess.judge_id !== "string"
  )
    return null;
  var data = {};
  ROOM_LS_KINDS.forEach(function (kind) {
    var v = r.data[kind];
    var isView = kind === "view" || kind === "dashboardView";
    if (isView ? typeof v === "string" : isPlainObject(v)) data[kind] = v;
  });
  // An offline room isn't on the server yet, so there is nothing newer to load
  if (!sess.pendingCreate)
    data.session = Object.assign({}, sess, { restored: true });
  var recent = isPlainObject(r.recent) ? r.recent : {};
  return {
    code: r.code,
    data: data,
    recent: {
      code: r.code,
      name: String(sess.name || recent.name || "-"),
      is_chair: !!sess.is_chair,
      filled: Number(recent.filled) || 0,
      judges: Number(recent.judges) || 0,
      ts: Number(recent.ts) || 0,
      created: Number(recent.created) || 0,
    },
  };
}
// Adds a backup's rooms to this device and keeps rooms already here as they are; returns {added, kept, failed} or null for another file
function restoreBackup(text) {
  var backup;
  try {
    backup = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (
    !isPlainObject(backup) ||
    backup.app !== "mittelmass" ||
    backup.version !== BACKUP_VERSION ||
    !Array.isArray(backup.rooms)
  )
    return null;
  var known = {};
  var stored = storedRooms();
  stored.forEach(function (r) {
    known[r.code] = true;
  });
  var result = { added: 0, kept: 0, failed: 0 };
  // Far above anything written after the backup, or the server would take new scores for outdated ones
  LS.set(
    "opd.seq",
    Math.max(LS.get("opd.seq", 0) || 0, Number(backup.seq) || 0) + 10000,
  );
  backup.rooms.forEach(function (entry) {
    var r = readBackupRoom(entry);
    if (!r) {
      result.failed++;
      return;
    }
    if (known[r.code]) {
      result.kept++;
      return;
    }
    var ok = Object.keys(r.data).every(function (kind) {
      return LS.set("opd." + kind + "." + r.code, r.data[kind]);
    });
    ok =
      ok &&
      LS.set("opd.recent", (LS.get("opd.recent", []) || []).concat(r.recent));
    if (!ok) {
      deleteStoredRoom(r.code); // Storage is full, so don't leave half a room
      result.failed++;
      return;
    }
    known[r.code] = true;
    result.added++;
  });
  // On a device without rooms, stay the same judge when a restored room is joined by its code
  var id = backup.client_id;
  if (
    result.added &&
    !stored.length &&
    typeof id === "string" &&
    id.length >= 8 &&
    id.length <= 64
  ) {
    CLIENT_ID = id;
    LS.set("opd.client_id", id);
  }
  return result;
}
function restoreBackupFile(file) {
  var reader = new FileReader();
  reader.onerror = function () {
    openInfoModal(i18n("lobby.restore"), i18n("lobby.restoreInvalid"));
  };
  reader.onload = function () {
    var res = restoreBackup(String(reader.result));
    var text = i18n("lobby.restoreInvalid");
    if (res) {
      text = i18n("lobby.restoreDone", { n: res.added });
      if (res.kept) text += " " + i18n("lobby.restoreKept", { n: res.kept });
      if (res.failed)
        text += " " + i18n("lobby.restoreFailed", { n: res.failed });
    }
    renderRecentRooms();
    renderLobbyTabs();
    openInfoModal(i18n("lobby.restore"), text);
  };
  reader.readAsText(file);
}
// Table of the stored rooms with a checkbox each, to back up or delete the selected ones, plus restoring a backup file
function openRoomsModal() {
  var rooms = storedRooms();
  openModal("roomsModal", function (box) {
    box.appendChild(el("h2", null, i18n("lobby.manageRooms")));
    if (rooms.length) {
      box.classList.add("wide", "roomsbox");
      buildRoomPicker(box, rooms);
    } else box.appendChild(el("p", "note", i18n("lobby.recentEmpty")));
    var input = el("input", "hide");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", function () {
      if (!input.files.length) return;
      closeModal("roomsModal");
      restoreBackupFile(input.files[0]);
    });
    box.appendChild(input);
    var row = modalCloseRow("roomsModal", i18n("common.close"));
    var restore = el("button", "btn ghost", i18n("lobby.restore"));
    restore.type = "button";
    restore.addEventListener("click", function () {
      input.click();
    });
    row.insertBefore(restore, row.firstChild);
    box.appendChild(row);
  });
}
function buildRoomPicker(box, rooms) {
  var old = rooms.filter(isOldRoom);
  function checkbox(label, onChange) {
    var cb = el("input");
    cb.type = "checkbox";
    cb.setAttribute("aria-label", label);
    cb.addEventListener("change", onChange);
    return cb;
  }
  function selected() {
    return rooms.filter(function (r, i) {
      return boxes[i].checked;
    });
  }
  function select(wanted) {
    rooms.forEach(function (r, i) {
      boxes[i].checked = wanted.indexOf(r) !== -1;
    });
    refresh();
  }
  function action(cls, label, run) {
    var b = el("button", cls, label);
    b.type = "button";
    b.addEventListener("click", function () {
      run(selected());
    });
    return b;
  }
  function refresh() {
    var n = selected().length;
    all.checked = n === rooms.length;
    all.indeterminate = n > 0 && n < rooms.length;
    count.textContent = i18n("lobby.selected", { n: n, total: rooms.length });
    save.disabled = remove.disabled = !n;
  }

  var table = el("table", "schnelltable schnellgrid recenttable");
  var head = recentHeadRow();
  var all = checkbox(i18n("lobby.selectAll"), function () {
    select(all.checked ? rooms : []);
  });
  var allCell = el("th");
  allCell.appendChild(all);
  head.insertBefore(allCell, head.firstChild);
  table.appendChild(head);
  var boxes = rooms.map(function (r) {
    var tr = el("tr", "pickrow");
    var cb = checkbox(r.code, refresh);
    var td = el("td");
    td.appendChild(cb);
    tr.appendChild(td);
    appendRecentCells(tr, r);
    // The whole row is the target, the box alone is small on a phone
    tr.addEventListener("click", function (e) {
      if (e.target !== cb) cb.click();
    });
    table.appendChild(tr);
    return cb;
  });
  var scroll = el("div", "roompick");
  scroll.appendChild(table);
  box.appendChild(scroll);

  var foot = el("div", "lobbyrecentfoot");
  var count = el("span", "note");
  count.setAttribute("aria-live", "polite");
  foot.appendChild(count);
  if (old.length)
    foot.appendChild(
      action(
        "juryab",
        i18n("lobby.selectOld", { n: ROOM_OLD_DAYS }),
        function () {
          select(old);
        },
      ),
    );
  box.appendChild(foot);
  box.appendChild(el("p", "note", i18n("lobby.backupNote")));
  var actions = el("div", "modalactions");
  // The popup stays open, so the rooms just saved can be deleted next
  var save = action("btn", i18n("lobby.backupSave"), downloadBackup);
  var remove = action("btn", i18n("lobby.deleteSelected"), confirmDeleteRooms);
  actions.appendChild(save);
  actions.appendChild(remove);
  box.appendChild(actions);
  refresh();
}
document
  .getElementById("lobbyRooms")
  .addEventListener("click", openRoomsModal);
// Header row and cells shared by the lobby's room table and the one in openRoomsModal()
function recentHeadRow() {
  var head = el("tr");
  [
    ["l", i18n("lobby.recentCode")],
    ["l", i18n("common.name")],
    [null, i18n("common.role")],
    ["recentpoints", i18n("common.points")],
    [null, i18n("lobby.recentJudges")],
    [null, i18n("lobby.recentCreated")],
  ].forEach(function (h) {
    head.appendChild(el("th", h[0], h[1]));
  });
  return head;
}
function appendRecentCells(tr, r) {
  tr.appendChild(el("td", "l recentcode", r.code));
  tr.appendChild(el("td", "l", r.name));
  tr.appendChild(
    el("td", null, r.is_chair ? i18n("role.chair") : i18n("role.wing")),
  );
  tr.appendChild(el("td", "recentpoints", String(r.filled || 0)));
  tr.appendChild(
    el("td", r.judges ? null : "mt", r.judges ? String(r.judges) : "-"),
  );
  tr.appendChild(
    el(
      "td",
      null,
      r.created || r.ts
        ? new Date(r.created || r.ts).toLocaleDateString(
            i18n("common.dateLocale"),
          )
        : "-",
    ),
  );
}
// Lobby table of the stored rooms in the schnellgrid look; a click (or Enter) on a row rejoins that room
function renderRecentRooms() {
  var list = document.getElementById("lobbyRecentList");
  var rooms = storedRooms();
  lobbyHasRecent = rooms.length > 0;
  list.innerHTML = "";
  if (!rooms.length) {
    list.appendChild(el("p", "note", i18n("lobby.recentEmpty")));
    return;
  }
  var table = el("table", "schnelltable schnellgrid recenttable");
  table.appendChild(recentHeadRow());
  rooms.forEach(function (r) {
    var tr = el("tr", "recentrow");
    tr.tabIndex = 0;
    tr.title = i18n("lobby.reopen", { code: r.code });
    appendRecentCells(tr, r);
    tr.addEventListener("click", function () {
      rejoinRecentRoom(r.code);
    });
    tr.addEventListener("keydown", function (e) {
      if (e.key === "Enter") rejoinRecentRoom(r.code);
    });
    table.appendChild(tr);
  });
  list.appendChild(table);
}
// Caps the desktop room list at the bottom of the entry card's last visible button, where it starts to scroll
function fitRecentRooms() {
  var card = document.querySelector(".lobbycard");
  var bottom = 0;
  [].forEach.call(card.querySelectorAll(".btn"), function (b) {
    bottom = Math.max(bottom, b.getBoundingClientRect().bottom);
  });
  var height = bottom - card.getBoundingClientRect().top;
  if (height > 0)
    document
      .getElementById("lobbyRecentList")
      .style.setProperty("--lobby-stack", height + "px");
}
// Follows the card through font loading, resizing and fields being shown or hidden
if (window.ResizeObserver)
  new ResizeObserver(fitRecentRooms).observe(
    document.querySelector(".lobbycard"),
  );
// Lobby tabs: Neuer Raum (entry card), Vorherige Räume, Opentab, Sprache; desktop always shows the entry card, so only the others switch there
var lobbyTab = "new";
var lobbyHasRecent = false;
// OpenTab debate the code field is being filled in for, set by "Code eingeben" on a wing's ballot
var lobbyJoinLink = null;
function setLobbyTab(tab) {
  lobbyTab = tab;
  setLobbyJoinLink(null);
  renderLobbyTabs();
}
function setLobbyJoinLink(link, round) {
  lobbyJoinLink = link;
  document.getElementById("rcLabel").textContent = link
    ? i18n("lobby.roomCodeFor", { n: round })
    : i18n("lobby.roomCode");
}
function renderLobbyTabs() {
  var pane = lobbyTab;
  if (pane === "new" && !isMobileViewport())
    pane = lobbyHasRecent ? "recent" : "ot";
  document.getElementById("v-lobby").classList.toggle("lt-new", pane === "new");
  [].forEach.call(
    document.querySelectorAll("#lobbyTabs button[data-lt]"),
    function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.lt === pane));
    },
  );
  document
    .getElementById("lobbyRecent")
    .classList.toggle("hide", pane !== "recent");
  document
    .getElementById("lobbyOpentab")
    .classList.toggle("hide", pane !== "ot");
  document
    .getElementById("lobbyLang")
    .classList.toggle("hide", pane !== "lang");
  if (pane === "ot") {
    renderLobbyOpentab();
    otRefreshOpenTournaments();
  }
}
document.getElementById("lobbyTabs").addEventListener("click", function (e) {
  var b = e.target.closest("button[data-lt]");
  if (!b) return;
  // Not remembered for Sprache, so the reload after a switch returns to the tab before it
  if (b.dataset.lt !== "lang") LS.set("opd.lobbyTab", b.dataset.lt);
  setLobbyTab(b.dataset.lt);
});
fillLanguageGrid(document.getElementById("lobbyLang"));

// Lobby OpenTab pane: every tournament registered on this device with the judge's ballots
var otTournamentOpen = {}; // tournament_id -> true while unfolded; all start folded, so opening the pane doesn't query OpenTab
var otTournamentLoading = {};
var otTournamentError = {};
var otAddingLink = false;
var otCreatingRoom = false;
// Longest judge name the server takes, see CreateRoom in server.py
var NAME_MAX = 60;
// Unfolded tournaments older than this are reloaded when the pane is shown
var OT_STALE_MS = 60000;
function otTournamentIds() {
  var all = otLoadTournaments();
  return Object.keys(all).sort(function (a, b) {
    return all[b].added - all[a].added;
  });
}
// fetch() rejects with a TypeError when our own server can't be reached
function otErrorText(err) {
  return err instanceof TypeError
    ? i18n("lobby.serverDownTitle")
    : err.message || String(err);
}
// The judge's ballots from GET /api/participant/:id, latest round first; undrawn rounds and those without a ballot are left out
function otRoundsFrom(rounds) {
  return rounds
    .filter(function (r) {
      var role = r.participant_role;
      return (
        role &&
        (role.role === "President" || role.role === "Adjudicator") &&
        role.debate
      );
    })
    .map(function (r) {
      var debate = r.participant_role.debate;
      return {
        n: r.index + 1,
        debateId: debate.uuid,
        isChair: r.participant_role.role === "President",
        venue: debate.venue ? debate.venue.name : "",
      };
    })
    .sort(function (a, b) {
      return b.n - a.n;
    });
}
// Number of the first round whose draw isn't released yet, or null
function otNextRoundFrom(rounds) {
  var ahead = rounds
    .filter(function (r) {
      return !r.participant_role;
    })
    .map(function (r) {
      return r.index + 1;
    });
  return ahead.length ? Math.min.apply(null, ahead) : null;
}
function otRefreshOpenTournaments() {
  var all = otLoadTournaments();
  Object.keys(all).forEach(function (id) {
    // A tournament connected inside a room has no name yet, so it loads once even while folded
    if (!otTournamentOpen[id] && all[id].name) return;
    if (Date.now() - (all[id].loaded || 0) > OT_STALE_MS) otLoadRounds(id);
  });
}
// Reloads a tournament's rounds, then the ballots behind them for the team names; known ballots are only fetched again with allBallots
function otLoadRounds(id, allBallots) {
  var t = otLoadTournaments()[id];
  if (!t || otTournamentLoading[id]) return;
  var token = otLoadTokens()[id];
  if (!token) {
    otTournamentError[id] = i18n("opentab.errExpired");
    renderLobbyOpentab();
    return;
  }
  otTournamentLoading[id] = true;
  delete otTournamentError[id];
  renderLobbyOpentab();
  otGetParticipant(t.apiBase, token, t.participantId)
    .then(
      function (p) {
        // Removed while loading
        if (!otLoadTournaments()[id]) return null;
        var rounds = otRoundsFrom(p.rounds);
        otSaveTournament(id, {
          name: p.tournament_name,
          person: p.name,
          rounds: rounds,
          nextRound: otNextRoundFrom(p.rounds),
          loaded: Date.now(),
        });
        renderLobbyOpentab();
        var known = otLoadTournaments()[id].ballots || {};
        var missing = rounds.filter(function (r) {
          return allBallots || !known[r.debateId];
        });
        return Promise.all(
          missing.map(function (r) {
            return otGetDebate(t.apiBase, token, r.debateId).then(
              function (ballot) {
                var cur = otLoadTournaments()[id];
                if (!cur) return;
                var ballots = Object.assign({}, cur.ballots);
                ballots[r.debateId] = ballot;
                otSaveTournament(id, { ballots: ballots });
              },
            );
          }),
        );
      },
      function (err) {
        if (!otIsAuthError(err)) throw err;
        otForgetToken(id);
        throw new Error(i18n("opentab.errExpired"));
      },
    )
    .catch(function (err) {
      otTournamentError[id] = otErrorText(err);
    })
    .then(function () {
      delete otTournamentLoading[id];
      renderLobbyOpentab();
    });
}
// Opens a room for a ballot with the ballot connected; falls back to the last loaded ballot if OpenTab doesn't answer
function otCreateRoomFor(id, round, btn) {
  if (otCreatingRoom) return;
  otCreatingRoom = true;
  btn.disabled = true;
  delete otTournamentError[id];
  var t = otLoadTournaments()[id];
  function fail(msg) {
    otTournamentError[id] = msg;
    renderLobbyOpentab();
  }
  otGetDebate(t.apiBase, otLoadTokens()[id], round.debateId)
    .catch(function (err) {
      var cached = (t.ballots || {})[round.debateId];
      if (!cached) throw err;
      return cached;
    })
    .then(function (ballot) {
      // The judge opened another room meanwhile
      if (ME) return null;
      return createRoom(t.person.slice(0, NAME_MAX), btn, fail, {
        debateId: round.debateId,
        tournamentId: id,
        apiBase: t.apiBase,
        ballot: ballot,
      });
    })
    .catch(function (err) {
      fail(otErrorText(err));
    })
    .then(function () {
      otCreatingRoom = false;
    });
}
// Wings join by the chair's code; the link lets the list reopen that room later
function otEnterCodeFor(id, round) {
  if (isMobileViewport()) setLobbyTab("new");
  setLobbyJoinLink(
    {
      debateId: round.debateId,
      tournamentId: id,
      apiBase: otLoadTournaments()[id].apiBase,
    },
    round.n,
  );
  document.getElementById("rc").focus();
}
// For debates whose chair doesn't use the app; asks first, since the chair may already have a room
function otConfirmWingRoom(id, round, btn) {
  openConfirmModal({
    title: i18n("opentab.wingRoomTitle", { n: round.n }),
    text: i18n("opentab.wingRoomText"),
    confirmLabel: i18n("opentab.createRoom"),
    onConfirm: function () {
      otCreateRoomFor(id, round, btn);
    },
  });
}
// Unties a room from its debate on this device, e.g. when the chair opened one after all; the room itself stays
function otConfirmUnlinkRoom(code, round) {
  openConfirmModal({
    title: i18n("opentab.unlinkRoomTitle", { code: code, n: round.n }),
    text: i18n("opentab.unlinkRoomText", { code: code }),
    confirmLabel: i18n("common.remove"),
    onConfirm: function () {
      LS.del("opd.opentab." + code);
      renderLobbyOpentab();
    },
  });
}
// "Raum" cell of a ballot: reopen or unlink its room, or create one; wings can also enter the chair's code
function otRoomCell(id, round, isCurrent) {
  var cell = el("td");
  function add(label, onClick) {
    var btn = el("button", "otcellbtn", label);
    btn.type = "button";
    btn.addEventListener("click", function () {
      onClick(btn);
    });
    cell.appendChild(btn);
    return btn;
  }
  var code = otRoomForDebate(round.debateId);
  if (code) {
    add(i18n("opentab.openRoom", { code: code }), function () {
      rejoinRecentRoom(code);
    });
    cell.className = "otstack";
    add(i18n("opentab.unlinkRoom"), function () {
      otConfirmUnlinkRoom(code, round);
    }).classList.add("quiet");
  } else if (round.isChair) {
    var create = add(i18n("opentab.createRoom"), function (btn) {
      otCreateRoomFor(id, round, btn);
    });
    if (isCurrent) create.classList.add("primary");
  } else {
    cell.className = "otstack";
    add(i18n("opentab.enterCode"), function () {
      otEnterCodeFor(id, round);
    });
    add(i18n("opentab.createRoom"), function (btn) {
      otConfirmWingRoom(id, round, btn);
    });
  }
  return cell;
}
function otRoundsTable(id, t, isNewest) {
  var wide = !isMobileViewport();
  var table = el("table", "schnelltable schnellgrid otgrid otrounds");
  var head = el("tr");
  head.appendChild(
    el(
      "th",
      "otnum",
      wide ? i18n("opentab.round") : i18n("opentab.roundShort"),
    ),
  );
  head.appendChild(el("th", "l", i18n("common.ballot")));
  if (wide) {
    head.appendChild(el("th", "otrole", i18n("common.role")));
    head.appendChild(el("th", "otvenue", i18n("opentab.venue")));
  }
  head.appendChild(el("th", "otroom", i18n("opentab.room")));
  table.appendChild(head);
  t.rounds.forEach(function (round, i) {
    var ballot = (t.ballots || {})[round.debateId];
    var role = round.isChair ? i18n("role.chair") : i18n("role.wing");
    var tr = el("tr");
    tr.appendChild(el("td", null, String(round.n)));
    var name = el("td", "l");
    name.appendChild(
      el(
        "div",
        "otteams",
        ballot
          ? i18n("opentab.versus", {
              gov: ballot.government ? ballot.government.name : "?",
              opp: ballot.opposition ? ballot.opposition.name : "?",
            })
          : "…",
      ),
    );
    if (!wide) {
      name.appendChild(
        el("div", null, role + (round.venue ? " · " + round.venue : "")),
      );
    }
    tr.appendChild(name);
    if (wide) {
      tr.appendChild(el("td", null, role));
      tr.appendChild(el("td", null, round.venue || "-"));
    }
    tr.appendChild(otRoomCell(id, round, isNewest && i === 0));
    table.appendChild(tr);
  });
  return table;
}
function otTournamentSection(id, t, isNewest) {
  var open = !!otTournamentOpen[id];
  var tournamentName = t.name || i18n("opentab.unnamed");
  var sec = el("div", "ottour");
  var head = el("div", "ottourhead");
  var toggle = el("button", "ottourtoggle");
  toggle.type = "button";
  toggle.id = "ottour-" + id;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.appendChild(el("span", "otchev"));
  var title = el("span");
  title.appendChild(el("b", null, tournamentName));
  if (t.person) title.appendChild(el("span", "ottourperson", t.person));
  toggle.appendChild(title);
  toggle.addEventListener("click", function () {
    otTournamentOpen[id] = !open;
    renderLobbyOpentab();
    otRefreshOpenTournaments();
  });
  head.appendChild(toggle);
  sec.appendChild(head);
  if (!open) return sec;

  var reload = el("button", "juryab", i18n("opentab.reloadRounds"));
  reload.type = "button";
  reload.addEventListener("click", function () {
    otLoadRounds(id, true);
  });
  head.appendChild(reload);
  var remove = el("button", "juryab", i18n("opentab.disconnect"));
  remove.type = "button";
  remove.addEventListener("click", function () {
    openConfirmModal({
      text: i18n("opentab.confirmRemove", { name: tournamentName }),
      confirmLabel: i18n("opentab.disconnect"),
      onConfirm: function () {
        otForgetTournament(id);
        delete otTournamentOpen[id];
        delete otTournamentError[id];
        renderLobbyOpentab();
      },
    });
  });
  head.appendChild(remove);

  if (t.rounds && t.rounds.length)
    sec.appendChild(otRoundsTable(id, t, isNewest));
  var note = otTournamentLoading[id]
    ? i18n("opentab.refreshing")
    : t.nextRound
      ? i18n("opentab.nextRound", { n: t.nextRound })
      : t.rounds && !t.rounds.length
        ? i18n("opentab.noBallots")
        : "";
  if (note) sec.appendChild(el("div", "otstatus", note));
  if (otTournamentError[id])
    sec.appendChild(el("div", "otstatus error", otTournamentError[id]));
  return sec;
}
function renderLobbyOpentab() {
  var list = document.getElementById("otTournaments");
  // A rebuild would otherwise drop keyboard focus from the toggle that caused it
  var focused = list.contains(document.activeElement)
    ? document.activeElement.id
    : "";
  var all = otLoadTournaments();
  var ids = otTournamentIds();
  list.innerHTML = "";
  ids.forEach(function (id, i) {
    list.appendChild(otTournamentSection(id, all[id], i === 0));
  });
  if (focused && document.getElementById(focused))
    document.getElementById(focused).focus();
  var showForm = otAddingLink || !ids.length;
  document.getElementById("otLinkForm").classList.toggle("hide", !showForm);
  document.getElementById("otAddLink").classList.toggle("hide", showForm);
  document.getElementById("otCancelLink").classList.toggle("hide", !ids.length);
}
function otShowLinkForm(show) {
  otAddingLink = show;
  document.getElementById("otLinkErr").textContent = "";
  renderLobbyOpentab();
  if (show) document.getElementById("otLink").focus();
}
document.getElementById("otAddLink").addEventListener("click", function () {
  otShowLinkForm(true);
});
document.getElementById("otCancelLink").addEventListener("click", function () {
  otShowLinkForm(false);
});
document.getElementById("otLink").addEventListener("keydown", function (e) {
  if (e.key === "Enter") document.getElementById("otConnect").click();
});
// Registers with a pasted private link and puts its tournament on top of the list
document.getElementById("otConnect").addEventListener("click", function () {
  var btn = this;
  var input = document.getElementById("otLink");
  var errBox = document.getElementById("otLinkErr");
  var url = input.value.trim();
  var apiBase = otApiBaseFor(url);
  errBox.textContent = "";
  if (!/\/register\/[^/]/.test(url)) {
    errBox.textContent = i18n("opentab.errPrivateLink");
    return;
  }
  if (!apiBase) {
    errBox.textContent = otUnknownServerMsg(url);
    return;
  }
  btn.disabled = true;
  btn.textContent = i18n("opentab.connecting");
  otRegister(apiBase, otExtractSecret(url))
    .then(function (reg) {
      otSaveRegistration(apiBase, reg);
      otTournamentOpen = {};
      otTournamentOpen[reg.tournament_id] = true;
      input.value = "";
      otAddingLink = false;
      renderLobbyOpentab();
      otLoadRounds(reg.tournament_id);
    })
    .catch(function (err) {
      errBox.textContent = otErrorText(err);
    })
    .then(function () {
      btn.disabled = false;
      btn.textContent = i18n("opentab.connect");
    });
});
function rejoinRecentRoom(code) {
  var sess = LS.get("opd.session." + code, null);
  if (!sess || !sess.token) {
    document.getElementById("rc").value = code;
    lobbyErr(i18n("lobby.errExpired"));
    return;
  }
  startSession(sess);
  resync();
}
// The join popup's name field while it is open, else the lobby's
function lobbyNameField() {
  return (
    document.getElementById("joinName") || document.getElementById("nm")
  );
}
// Popup a room link opens over the lobby; dismissing it leaves the plain lobby with name and code filled in
function openJoinModal(code) {
  var name = el("input");
  openModal(
    "joinModal",
    function (box) {
      box.classList.add("joinbox");
      var head = el("h2");
      appendI18nWithNode(
        head,
        "lobby.joiningRoom",
        "code",
        el("span", "joincode", code),
      );
      box.appendChild(head);
      // Adds the chair's name once known; without it the headline stays as it is
      fetch("/api/rooms/" + code)
        .then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        })
        .then(function (room) {
          head.textContent = "";
          appendI18nWithNode(
            head,
            "lobby.joiningRoomOf",
            "code",
            el("span", "joincode", code),
            { chair: room.chair },
          );
        })
        .catch(function () {});
      name.type = "text";
      name.id = "joinName";
      name.autocomplete = "name";
      name.enterKeyHint = "go";
      name.placeholder = i18n("lobby.yourName");
      name.setAttribute("aria-label", i18n("lobby.yourName"));
      name.value = document.getElementById("nm").value;
      box.appendChild(name);
      var btn = el("button", "btn", i18n("lobby.join"));
      btn.type = "button";
      btn.id = "btnJoin";
      var err = el("div", "err");
      box.appendChild(err);
      btn.addEventListener("click", function () {
        doJoin(name.value.trim(), code, function (msg) {
          err.textContent = msg;
        });
      });
      name.addEventListener("keydown", function (e) {
        if (e.key === "Enter") btn.click();
      });
      var langs = el("div", "settingsgrid langgrid");
      fillLanguageGrid(langs);
      box.appendChild(langs);
      box.appendChild(btn);
    },
    function () {
      document.getElementById("nm").value = name.value;
      document.getElementById("rc").value = code;
      setHistoryUrl("replaceState", null, "/");
    },
  );
}
function showLobby() {
  var code = urlCode();
  document.getElementById("v-lobby").classList.remove("hide");
  document.getElementById("main").classList.add("hide");
  document.getElementById("dock").classList.add("hide");
  // render() no longer runs once ME is null, so drop the desktop class here or it stretches the lobby card
  document.getElementById("app").classList.remove("dashboard-mode");
  // Lets the desktop lobby widen past the phone column to fit the recent-rooms table
  document.getElementById("app").classList.add("lobby-mode");
  var last = LS.get("opd.lastname", "");
  if (last) document.getElementById("nm").value = last;
  renderRecentRooms();
  // An empty room list is only for restoring a backup, so never open on it
  var tab = LS.get("opd.lobbyTab", "new");
  setLobbyTab(tab === "recent" && !lobbyHasRecent ? "new" : tab);
  if (code) openJoinModal(code);
  setTimeout(function () {
    lobbyNameField().focus();
  }, 100);
}
// The server reuses codes of expired rooms, so data stored here under another judge id belongs to an earlier room
function dropReusedRoom(s) {
  var old = LS.get("opd.session." + s.code, null);
  if (old && old.judge_id !== s.judge_id) deleteStoredRoom(s.code);
}
// Opens a room just created or joined on the server; link optionally ties it to an OpenTab debate
function enterServerRoom(s, link) {
  dropReusedRoom(s);
  otLinkRoom(s.code, link);
  startSession(s);
}
function startSession(s) {
  ME = {
    code: s.code,
    token: s.token,
    judge_id: s.judge_id,
    name: s.name,
    is_chair: s.is_chair,
  };
  // Kept over a reload, or an offline room would never be promoted
  if (s.pendingCreate) ME.pendingCreate = true;
  if (s.restored) ME.restored = true; // Until the server's scores were loaded, see adoptServerScores()
  var stored = LS.set("opd.session." + s.code, ME);
  LS.set("opd.lastname", s.name);
  // Restore the last open view after a reload
  view = LS.get("opd.view." + s.code, "namen") || "namen";
  dashboardView = LS.get("opd.dashboardView." + s.code, "namen") || "namen";
  loadLocal();
  if (!stored) setSaveFailed(true);
  recordRecentRoom(s.code, s.name, s.is_chair);
  if (!remote[ME.judge_id]) remote[ME.judge_id] = {};
  Object.assign(remote[ME.judge_id], mine);
  closeModal("joinModal");
  document.getElementById("v-lobby").classList.add("hide");
  document.getElementById("app").classList.remove("lobby-mode");
  document.getElementById("main").classList.remove("hide");
  document.getElementById("dock").classList.remove("hide");
  updateChairTab();
  setHistoryUrl("replaceState", { room: ME.code }, "/r/" + ME.code);
  connect();
  acquireWakeLock();
  render();
}

// Tell the chair the new code after promotion, since wings need the real link to join
function showPromotionNotice(code) {
  openInfoModal(
    i18n("room.onlineTitle"),
    i18n("room.onlineText", { code: code }),
  );
}

// Turns a pending offline room into a server room and migrates local scores and notes;
// driven by resume() and the heartbeat rather than its own poller
var promotingOffline = false;
function promoteOfflineRoom() {
  if (!ME || !ME.pendingCreate || promotingOffline) return;
  promotingOffline = true;
  var forCode = ME.code;
  fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: ME.name, client_id: CLIENT_ID }),
  })
    .then(function (r) {
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    })
    .then(function (s) {
      // If the judge left or switched rooms meanwhile, abandon the new server room instead of migrating into it
      if (!ME || !ME.pendingCreate || ME.code !== forCode) {
        promotingOffline = false;
        return;
      }
      var oldCode = ME.code;
      var oldJudgeId = ME.judge_id;

      deleteStoredRoom(oldCode);
      dropReusedRoom(s);

      remote[s.judge_id] = Object.assign({}, remote[oldJudgeId] || {}, mine);
      delete remote[oldJudgeId];
      remoteExclusions[s.judge_id] = remoteExclusions[oldJudgeId] || {};
      delete remoteExclusions[oldJudgeId];

      ME = {
        code: s.code,
        token: s.token,
        judge_id: s.judge_id,
        name: s.name,
        is_chair: s.is_chair,
      };
      // The judge map still points at the offline room's judge id
      Object.keys(otState.judgeMap).forEach(function (uuid) {
        if (otState.judgeMap[uuid] === oldJudgeId)
          otState.judgeMap[uuid] = ME.judge_id;
      });
      setSaveFailed(!saveWholeRoom()); // Everything again under the new code
      recordRecentRoom(ME.code, ME.name, ME.is_chair);

      setHistoryUrl("replaceState", { room: ME.code }, "/r/" + ME.code);

      promotingOffline = false;
      connect();
      flush();
      resync();
      paintBar();
      showPromotionNotice(ME.code);
    })
    .catch(function () {
      promotingOffline = false; // Still offline, retried on the next resume() or heartbeat
    });
}
function lobbyErr(msg) {
  document.getElementById("lobbyErr").textContent = msg || "";
}

// Offered only when creating a room fails for lack of connectivity, not when the server rejects it
function openOfflineRoomModal(name, link) {
  openConfirmModal({
    title: i18n("lobby.serverDownTitle"),
    text: i18n("lobby.serverDownText"),
    confirmLabel: i18n("lobby.createOffline"),
    onConfirm: function () {
      createOfflineRoom(name, link);
    },
  });
}

// Fabricates a room identity shaped like POST /api/rooms' response, with a code that can't collide (see genOfflineCode())
function createOfflineRoom(name, link) {
  var code = genOfflineCode();
  otLinkRoom(code, link);
  startSession({
    code: code,
    token: "offline:" + uuid(),
    judge_id: "offline:" + uuid(),
    name: name,
    is_chair: true,
    pendingCreate: true,
  });
}

document.getElementById("btnCreate").addEventListener("click", function () {
  var name = document.getElementById("nm").value.trim();
  if (!name) {
    lobbyErr(i18n("lobby.errName"));
    return;
  }
  lobbyErr("");
  createRoom(name, this, lobbyErr);
});
// Creates a room and opens it; showErr(msg) reports a rejection, link optionally ties the room to an OpenTab debate
function createRoom(name, btn, showErr, link) {
  var label = btn.textContent;
  btn.disabled = true;
  btn.textContent = i18n("lobby.connecting");
  function restore() {
    btn.disabled = false;
    btn.textContent = label;
  }
  return fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name, client_id: CLIENT_ID }),
  })
    .then(function (r) {
      if (!r.ok) {
        restore();
        showErr(i18n("lobby.errCreate", { status: r.status }));
        return null;
      }
      return r.json();
    })
    .then(function (data) {
      if (!data) return;
      restore();
      enterServerRoom(data, link);
    })
    .catch(function () {
      // fetch() rejected: no connectivity rather than a server error
      restore();
      openOfflineRoomModal(name, link);
    });
}
// Joins a room and opens it; showErr(msg) reports a rejection, link optionally ties the room to an OpenTab debate
function doJoin(name, code, showErr, link) {
  if (!name) {
    showErr(i18n("lobby.errName"));
    return;
  }
  showErr("");
  fetch("/api/rooms/" + code + "/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: name, client_id: CLIENT_ID }),
  })
    .then(function (r) {
      if (r.status === 404)
        throw new Error(i18n("lobby.errNoRoom", { code: code }));
      if (!r.ok) throw new Error(i18n("lobby.errJoin"));
      return r.json();
    })
    .then(function (data) {
      enterServerRoom(data, link);
    })
    .catch(function (e) {
      showErr(e.message || i18n("lobby.errJoin"));
    });
}
// With no code, offer to create a room instead; creating goes through btnCreate, which checks the name itself
document.getElementById("btnJoinCode").addEventListener("click", function () {
  var code = document.getElementById("rc").value.trim().toUpperCase();
  if (!code) {
    lobbyErr("");
    openConfirmModal({
      text: i18n("lobby.noCode"),
      confirmLabel: i18n("lobby.createButton"),
      onConfirm: function () {
        document.getElementById("btnCreate").click();
      },
    });
    return;
  }
  doJoin(
    document.getElementById("nm").value.trim(),
    code,
    lobbyErr,
    lobbyJoinLink,
  );
});
document.getElementById("rc").addEventListener("input", function () {
  this.value = this.value.toUpperCase();
});
document.getElementById("nm").addEventListener("keydown", function (e) {
  if (e.key === "Enter") document.getElementById("btnCreate").click();
});
// navigator.clipboard needs https or localhost, so fall back to execCommand("copy") on plain http
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise(function (resolve, reject) {
    // A textarea, since an input would drop the line breaks
    var tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.style.position = "fixed";
    tmp.style.opacity = "0";
    document.body.appendChild(tmp);
    tmp.select();
    tmp.setSelectionRange(0, text.length);
    var ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (e) {}
    document.body.removeChild(tmp);
    if (ok) resolve();
    else reject(new Error("copy failed"));
  });
}
function roomUrl() {
  return location.origin + "/r/" + ME.code;
}
// QR code as one SVG path with the standard 4-module quiet zone; always black on white, since scanners need a light background
function roomQrSvg(text) {
  var NS = "http://www.w3.org/2000/svg";
  var qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  var n = qr.getModuleCount();
  var quiet = 4;
  var size = n + 2 * quiet;
  var d = [];
  for (var r = 0; r < n; r++) {
    for (var c = 0; c < n; c++) {
      if (qr.isDark(r, c))
        d.push("M" + (c + quiet) + " " + (r + quiet) + "h1v1h-1z");
    }
  }
  var svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "roomqr");
  svg.setAttribute("viewBox", "0 0 " + size + " " + size);
  svg.setAttribute("shape-rendering", "crispEdges");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", i18n("room.qrAria", { url: text }));
  var bg = document.createElementNS(NS, "rect");
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("fill", "#ffffff");
  svg.appendChild(bg);
  var p = document.createElementNS(NS, "path");
  p.setAttribute("d", d.join(""));
  p.setAttribute("fill", "#000000");
  svg.appendChild(p);
  return svg;
}
// Large QR code of the room link, to show on a phone or projector so others can join by scanning
function openRoomQrModal() {
  closeMenu();
  closeRoomPanel();
  var url = roomUrl();
  openModal("roomQrModal", function (box) {
    box.classList.add("roomqrbox");
    box.appendChild(el("h2", null, i18n("room.title", { code: ME.code })));
    box.appendChild(roomQrSvg(url));
    box.appendChild(el("p", "roomqrurl", url));
    box.appendChild(modalCloseRow("roomQrModal", i18n("common.close")));
  });
}
// Room code with its "Link kopieren" and "QR-Code" buttons, shared by the mobile Raum menu and the desktop room panel
function roomLinkLine() {
  var line = el("div", "roomline");
  line.appendChild(el("span", "roomlinecode", ME.code));
  var copy = el("button", "btn ghost roombtn", i18n("room.copyLink"));
  copy.type = "button";
  copy.tabIndex = -1;
  copy.addEventListener("click", function () {
    copyWithFeedback(copy, roomUrl());
  });
  line.appendChild(copy);
  var qrBtn = el("button", "btn ghost roombtn", i18n("room.qrCode"));
  qrBtn.type = "button";
  qrBtn.tabIndex = -1;
  qrBtn.addEventListener("click", openRoomQrModal);
  line.appendChild(qrBtn);
  return line;
}
// Copies text and briefly shows "Kopiert" on the button
function copyWithFeedback(btn, text) {
  var label = btn.dataset.label || btn.textContent;
  btn.dataset.label = label;
  return copyText(text).then(
    function () {
      btn.textContent = i18n("room.copied");
      setTimeout(function () {
        btn.textContent = label;
      }, 1500);
    },
    function () {},
  );
}
function resetBlattColWidths() {
  try {
    localStorage.removeItem("blattColWidths");
  } catch (e) {}
  render();
}

function showView(v) {
  view = v;
  if (ME) LS.set("opd.view." + ME.code, v);
  [].forEach.call(
    document.querySelectorAll("#tabs button[data-t]"),
    function (x) {
      x.setAttribute("aria-pressed", String(x.dataset.t === view));
    },
  );
  [
    "namen",
    "sheet",
    "team",
    "matrix",
    "chair",
    "offlinem",
  ].forEach(function (vv) {
    document.getElementById("v-" + vv).classList.toggle("hide", vv !== view);
  });
  document
    .getElementById("dockSheet")
    .classList.toggle("hide", view !== "sheet");
  document.getElementById("dockTeam").classList.toggle("hide", view !== "team");
}
document.getElementById("tabs").addEventListener("click", function (e) {
  var b = e.target.closest("button[data-t]");
  if (!b) return;
  showView(b.dataset.t);
  render();
});
document.getElementById("prev").addEventListener("click", function () {
  var p = prevActiveSpeaker(cs);
  if (p !== -1) {
    cs = p;
    cc = Math.max(0, firstEmptyS(cs));
    render();
  }
});
document.getElementById("next").addEventListener("click", function () {
  var n = nextActiveSpeaker(cs);
  if (n !== -1) {
    cs = n;
    cc = Math.max(0, firstEmptyS(cs));
    render();
  }
});
document.getElementById("tprev").addEventListener("click", function () {
  if (ct > 0) {
    ct--;
    ctc = Math.max(0, firstEmptyT(ct));
    render();
  }
});

// Swipe navigation
function addSwipe(el, onLeft, onRight) {
  var sx = 0,
    sy = 0,
    tracking = false;
  el.addEventListener(
    "touchstart",
    function (e) {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX;
      sy = e.touches[0].clientY;
      tracking = true;
    },
    { passive: true },
  );
  el.addEventListener(
    "touchend",
    function (e) {
      if (!tracking) return;
      tracking = false;
      var t = e.changedTouches[0];
      var dx = t.clientX - sx,
        dy = t.clientY - sy;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        if (dx < 0) onLeft();
        else onRight();
      }
    },
    { passive: true },
  );
}
addSwipe(
  document.getElementById("v-sheet"),
  function () {
    document.getElementById("next").click();
  },
  function () {
    document.getElementById("prev").click();
  },
);
addSwipe(
  document.getElementById("v-team"),
  function () {
    document.getElementById("tnext").click();
  },
  function () {
    document.getElementById("tprev").click();
  },
);
document.getElementById("tnext").addEventListener("click", function () {
  if (ct < 1) {
    ct++;
    ctc = Math.max(0, firstEmptyT(ct));
    render();
  }
});
// Mobile Abzüge options stay collapsed behind the toggle (deduOpen)
document.getElementById("deduRow").addEventListener("click", function (e) {
  if (e.target.closest("#deduToggle")) {
    deduOpen = !deduOpen;
    render();
    return;
  }
  var b = e.target.closest(".dedopt");
  if (!b) return;
  deduOpen = false;
  setDeduction(cs, b.dataset.lvl);
});
document.getElementById("exclBtn").addEventListener("click", function () {
  setExclusion("s" + cs, !myExclusions["s" + cs]);
});
document.getElementById("texclBtn").addEventListener("click", function () {
  setExclusion("t" + ct, !myExclusions["t" + ct]);
});
// Mobile keypad values per kind (see buildPad), the counterpart of the desktop gradeInputModeIcon
function keyGradeModeIcon(label, kind) {
  return settingsCycleIcon(
    label,
    gradeModeChoices(),
    keyGradeMode(kind),
    function (mode) {
      LS.set(KEY_GRADE_FIRST_LS_KEY[kind], mode);
      render();
      renderMenuBody();
    },
  );
}
// Mobile Raum menu: room code + link, then the settings as an icon grid like the desktop settings view
function renderMenuBody() {
  var body = document.getElementById("menuBody");
  if (!body || !ME) return;
  body.textContent = "";

  var room = el("div", "roomsec");
  room.appendChild(el("div", "roomlbl", i18n("lobby.roomCode")));
  room.appendChild(roomLinkLine());
  body.appendChild(room);
  if (ME.is_chair) body.appendChild(roomJurySection());

  // Picks rebuild the grid in place so each icon shows its new state while the menu stays open
  var sec = el("div", "roomsec");
  sec.appendChild(el("div", "roomlbl", i18n("settings.title")));
  var grid = el("div", "settingsgrid");
  grid.appendChild(themeSettingIcon(renderMenuBody));
  grid.appendChild(languageSettingIcon());
  grid.appendChild(keyGradeModeIcon(i18n("common.speakerPoints"), "speaker"));
  grid.appendChild(keyGradeModeIcon(i18n("common.teamPoints"), "team"));
  grid.appendChild(timerCountSettingIcon(renderMenuBody));
  grid.appendChild(bellVoiceSettingIcon(renderMenuBody));
  if (ME.is_chair) grid.appendChild(offlineOrderSettingIcon(renderMenuBody));
  grid.appendChild(leaveSettingIcon());
  sec.appendChild(grid);
  body.appendChild(sec);

  var links = el("div", "roomsec menulinks");
  [
    [i18n("legal.imprint"), "/impressum"],
    [i18n("legal.privacy"), "/datenschutz"],
    [i18n("legal.license"), "/license"],
  ].forEach(function (l) {
    var a = el("a", "legallink", l[0]);
    a.href = l[1];
    a.target = "_blank";
    a.rel = "noopener";
    links.appendChild(a);
  });
  body.appendChild(links);
}
function closeMenu() {
  document.getElementById("menuPanel").classList.add("hide");
  document.getElementById("menuBtn").setAttribute("aria-expanded", "false");
}
document.getElementById("menuBtn").addEventListener("click", function (e) {
  e.stopPropagation();
  var panel = document.getElementById("menuPanel");
  var open = panel.classList.toggle("hide") === false;
  if (open) renderMenuBody();
  this.setAttribute("aria-expanded", String(open));
});
// Clicks inside stay in the menu; a rebuilt grid detaches the clicked icon, which would otherwise read as an outside click
document.getElementById("menuPanel").addEventListener("click", function (e) {
  e.stopPropagation();
});
document.addEventListener("click", function (e) {
  var panel = document.getElementById("menuPanel");
  if (panel.classList.contains("hide")) return;
  if (e.target.closest("#menuPanel") || e.target.closest("#menuBtn")) return;
  closeMenu();
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape") closeMenu();
});
window.addEventListener("popstate", function () {
  var code = urlCode();
  if (code && !ME) {
    // Back-navigated to the room's URL after leaving: rejoin from the stored session
    var sess = LS.get("opd.session." + code, null);
    if (sess && sess.token) {
      startSession(sess);
      resync();
      return;
    }
  }
  if (!code && ME) {
    // Forward-navigated to the post-leave "/" entry: leave without touching history
    resetRoomState();
    showLobby();
  }
});
document.getElementById("undoBtn").addEventListener("click", function () {
  var h = hist.pop();
  if (!h) return;
  write("s" + h.s, CRITERIA[h.c].key, h.prev); // prev === null clears the cell
  cs = h.s;
  cc = h.c;
  render();
});
document.getElementById("tundoBtn").addEventListener("click", function () {
  var h = thist.pop();
  if (!h) return;
  write("t" + h.t, TEAMCATS[h.c].key, h.prev); // prev === null clears the cell
  ct = h.t;
  ctc = h.c;
  render();
});

// Install button on phone widths: Chromium uses beforeinstallprompt, other browsers get a note about "Add to Home screen"
var deferredInstallPrompt = null;
function isMobileViewport() {
  return window.matchMedia("(max-width: 1023px)").matches;
}
function isStandalone() {
  return window.matchMedia("(display-mode: standalone)").matches;
}
window.addEventListener("beforeinstallprompt", function (e) {
  e.preventDefault();
  deferredInstallPrompt = e;
});
document.getElementById("btnInstall").addEventListener("click", function () {
  if (deferredInstallPrompt) {
    var e = deferredInstallPrompt;
    deferredInstallPrompt = null;
    document.getElementById("btnInstall").classList.add("hide");
    e.prompt();
  } else {
    document.getElementById("installNote").classList.remove("hide");
  }
});
window.addEventListener("appinstalled", function () {
  document.getElementById("btnInstall").classList.add("hide");
  document.getElementById("installNote").classList.add("hide");
});

// Boot
(function () {
  if ("serviceWorker" in navigator) {
    // Registration fails for file:// copies; that just means no offline caching
    navigator.serviceWorker.register("/sw.js").catch(function () {});
  }
  if (isMobileViewport() && !isStandalone()) {
    document.getElementById("btnInstall").classList.remove("hide");
  }
  applyTheme(LS.get("opd.theme", "light"));
  // Only an explicit /r/CODE link auto-resumes a session; the bare URL always shows the lobby
  var code = urlCode();
  var sess = code ? LS.get("opd.session." + code, null) : null;
  if (sess && sess.token) {
    startSession(sess);
    resync();
  } else {
    showLobby();
  }
})();
