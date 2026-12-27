// German texts, the default language and the fallback for others; look texts up with i18n(key, params), or data-i18n* attributes in index.html
// {name} parts are placeholders filled in by the app, so keep them when translating but move them freely
var STRINGS_DE = {
  // Shared words
  "app.name": "Mittelmaß 2.0",
  "common.ok": "OK",
  "common.cancel": "Abbrechen",
  "common.close": "Schließen",
  "common.save": "Speichern",
  "common.remove": "Entfernen",
  "common.undo": "Rückgängig",
  "common.name": "Name",
  "common.role": "Rolle",
  "common.speech": "Rede",
  "common.speeches": "Reden",
  "common.speaker": "Redner:in",
  "common.team": "Team",
  "common.teamPoints": "Teampunkte",
  "common.teamPointsOf": "Teampunkte {team}",
  "common.speakerPoints": "Redepunkte",
  "common.points": "Punkte",
  "common.category": "Kategorie",
  "common.total": "Gesamt",
  "common.totalOf": "Gesamt {team}",
  "common.totalPoints": "Gesamtpunkte",
  "common.sum": "Summe",
  "common.sumOf": "Summe {group}",
  "common.max": "(max {max})",
  "common.avg": "Ø",
  "common.avgPoints": "Ø Punkte",
  "common.avgTeam": "Ø Team",
  "common.spread": "Spread",
  "common.ballot": "Ballot",
  "common.jury": "Jury",
  "common.offline": "Offline",
  "common.notAvailable": "n.a.",
  "common.previousSpeech": "Vorherige Rede",
  "common.nextSpeech": "Nächste Rede",
  // Locale passed to toLocaleDateString()
  "common.dateLocale": "de-DE",

  // Teams and roles
  "team.gov": "Regierung",
  "team.opp": "Opposition",
  "team.free": "Fraktionsfrei",
  "role.chair": "Chair",
  "role.wing": "Wing",
  "role.trainee": "Trainee",

  // Speeches; the labels must contain the speech and team names verbatim, since narrow views swap those for the short forms
  "speech.opening": "Eröffnungsrede",
  "speech.supplement": "Ergänzungsrede",
  "speech.closing": "Schlussrede",
  "speech.free": "Fraktionsfreie Rede",
  "speech.teamLabel": "{speech} {team}",
  "speech.freeLabel": "{n}. {speech}",
  "speech.openingShort": "Eröff.",
  "speech.supplementShort": "Ergän.",
  "speech.closingShort": "Schluss",
  "speech.freeShort": "FFR",
  "team.govShort": "Reg",
  "team.oppShort": "Opp",

  // Speech criteria
  "criterion.spr": "Sprachkraft",
  "criterion.sprShort": "Spr",
  "criterion.auf": "Auftreten",
  "criterion.aufShort": "Auf",
  "criterion.kon": "Kontaktfähigkeit",
  "criterion.konShort": "Kon",
  "criterion.sac": "Sachverstand",
  "criterion.sacShort": "Sac",
  "criterion.urt": "Urteilskraft",
  "criterion.urtShort": "Urt",
  "criterion.sacurt": "Sachverstand & Urteilskraft",

  // Team categories and their groups; group names must differ from each other
  "teamcat.zreden": "Zwischenreden",
  "teamcat.zredenShort": "Zw.-Red.",
  "teamcat.zfrag": "Zwischenfragen",
  "teamcat.zfragShort": "Zw.-Fr.",
  "teamcat.zrufe": "Zwischenrufe",
  "teamcat.zrufeShort": "Zw.-Ruf",
  "teamcat.ueber": "Überzeugungskraft",
  "teamcat.ueberShort": "Überz.",
  "teamgroup.strategy": "Strategie",
  "teamgroup.interaction": "Interaktion",
  "teamgroup.persuasion": "Überzeugungskraft",

  // Notenskala: band name and description
  "grade.perfect": "Perfekt",
  "grade.perfectDesc": "Internationale Spitzenleistung",
  "grade.excellent": "Exzellent",
  "grade.excellentDesc": "Nationale Spitzenleistung",
  "grade.veryGood": "Sehr gut",
  "grade.veryGoodDesc": "Schwächen kaum erkennbar",
  "grade.good": "Gut",
  "grade.goodDesc": "Stärken überwiegen",
  "grade.solid": "Solide",
  "grade.solidDesc": "Ausgewogen",
  "grade.sufficient": "Ausreichend",
  "grade.sufficientDesc": "Schwächen überwiegen",
  "grade.poor": "Mangelhaft",
  "grade.poorDesc": "Deutliche Schwächen",
  "grade.none": "Keine Leistung",
  "grade.pointsHint": "{n} Punkte",
  "grade.notesAverage": "Schnitt der Noten in Notizen: {grade} ({points} Pkt.)",
  "grade.notesAverageShort": "{topic}: Ø {grade} ({points} Pkt.)",
  // Added to the average when the notes contain grades without + or -
  "grade.notesLetterOne": "„{letter}“ wird als Note gezählt",
  "grade.notesLetterMany": "{letters} werden als Noten gezählt",

  // Deductions and excluding one's own scores
  "deduction.title": "Abzüge",
  "deduction.none": "Keine",
  "deduction.small": "Klein (-3)",
  "deduction.big": "Groß (-15)",
  "deduction.single": "Abzug",
  "deduction.short": "Ab",
  "deduction.change": "Abzüge ändern",
  "deduction.printed": "{speech} (Abzug: -{points})",
  "exclude.off": "Meine Wertung nicht zählen",
  "exclude.on": "Meine Wertung wieder zählen",
  "exclude.teamOff": "Meine Wertung nicht zählen",
  "exclude.teamOn": "Meine Wertung wieder zählen",

  // Lobby
  "lobby.join": "Raum beitreten",
  "lobby.tabNew": "Neuer Raum",
  "lobby.tabRecent": "Vorherige Räume",
  "lobby.tabOpentab": "Opentab",
  // Named in the other language, for those who can't read this one
  "lobby.tabLanguage": "Language",
  "lobby.joiningRoom": "Raum {code} beitreten",
  "lobby.joiningRoomOf": "Raum {code} von {chair} beitreten",
  "lobby.yourName": "Dein Name",
  "lobby.roomCode": "Raumcode",
  "lobby.roomCodeFor": "Raumcode für Runde {n}",
  "lobby.roomCodeExample": "z. B. K7QM",
  "lobby.joinButton": "Beitreten",
  "lobby.createButton": "Neuen Raum erstellen",
  "lobby.install": "Als App installieren",
  "lobby.installNote":
    'Öffne das Browsermenü und wähle "Zum Startbildschirm hinzufügen" bzw. "App installieren".',
  "lobby.recentHeading": "Vorherige Räume",
  "lobby.recentCode": "Code",
  "lobby.recentJudges": "Jurierende",
  "lobby.recentCreated": "Erstellt",
  "lobby.recentEmpty":
    "Auf diesem Gerät sind keine früheren Räume gespeichert.",
  "lobby.backup": "Räume sichern / wiederherstellen",
  "lobby.backupNote":
    "Die Sicherung enthält alle Räume auf diesem Gerät mit Punkten, Notizen und Namen. Gib diese Datei nicht weiter.",
  "lobby.backupSave": "Sicherung herunterladen",
  "lobby.backupFile": "mittelmass-raeume-{date}.json",
  "lobby.restore": "Sicherung wiederherstellen",
  "lobby.restoreInvalid": "Diese Datei ist keine gültige Mittelmaß-Sicherung.",
  "lobby.restoreDone": "Wiederhergestellte Räume: {n}.",
  "lobby.restoreKept":
    "Schon auf diesem Gerät und deshalb nicht verändert: {n}.",
  "lobby.restoreFailed":
    "Nicht wiederhergestellt, weil der Eintrag beschädigt oder der Speicher voll ist: {n}.",
  "lobby.deleteRooms": "Räume löschen",
  "lobby.deleteOld": "Alte Räume löschen",
  "lobby.deleteOldTitle":
    "Räume löschen, die hier seit {n} Tagen nicht geöffnet wurden?",
  "lobby.deleteAll": "Alle Räume löschen",
  "lobby.deleteAllTitle": "Alle Räume von diesem Gerät löschen?",
  "lobby.deleteText":
    "Anzahl der Räume: {n}. Deine Notizen und die Namen der Redenden sind nur auf diesem Gerät gespeichert und können ohne Sicherung nicht wiederhergestellt werden. Auf dem Server werden die Räume dadurch nicht gelöscht.",
  "lobby.deleteUnsent":
    "Räume mit Eingaben, die noch nicht auf dem Server sind: {n}. Auch diese Eingaben gehen verloren.",
  "lobby.deleteConfirm": "Löschen",
  "lobby.reopen": "Raum {code} wieder öffnen",
  "lobby.connecting": "Verbinde …",
  "lobby.errName": "Bitte gib deinen Namen ein.",
  "lobby.errCreate": "Raum konnte nicht erstellt werden ({status}).",
  "lobby.errNoRoom": "Raum {code} gibt es nicht.",
  "lobby.errJoin": "Beitritt fehlgeschlagen.",
  "lobby.errExpired":
    "Sitzung für diesen Raum ist abgelaufen — bitte erneut beitreten.",
  "lobby.noCode":
    "Kein Raumcode eingegeben. Möchtest du einen neuen Raum erstellen?",
  "lobby.serverDownTitle": "Server nicht erreichbar",
  "lobby.serverDownText":
    "Der Server kann aktuell nicht erreicht werden. Du kannst einen Offline-Raum erstellen, der automatisch zu einem Standard-Raum wird, wenn der Server wieder erreicht wird.",
  "lobby.createOffline": "Offline-Raum erstellen",

  // Legal links
  "legal.imprint": "Impressum",
  "legal.privacy": "Datenschutz",
  "legal.license": "Lizenz",
  "legal.licenseMit": "MIT-Lizenz",
  "legal.github": "GitHub",

  // Connection status
  "status.connecting": "verbinde …",
  "status.offlineRoom":
    "Offline-Raum - wird erstellt, sobald Verbindung besteht",
  "status.pending": "{n} ausstehend",
  "status.offlinePending": "offline - {n} gespeichert",
  "status.offline": "offline",
  "status.saveFailed": "Nicht auf diesem Gerät gespeichert",
  "status.roomGone": "Raum gelöscht",
  "status.rejected":
    "Der Server hat eine Änderung abgelehnt. Sie wurde zurückgenommen.",

  // Room menu and panel
  "room.heading": "Raum",
  "room.title": "Raum {code}",
  "room.menuLabel": "Raum: {code}",
  "room.menuAria": "Raum und Einstellungen",
  "room.leave": "Raum verlassen",
  "room.leaveTitle": "Raum verlassen?",
  "room.leaveText":
    "Deine Eingaben bleiben gespeichert. Du kannst dem Raum über die Startseite wieder beitreten.",
  "room.leaveUnsavedText":
    "Deine letzten Eingaben konnten nicht auf diesem Gerät gespeichert werden. Notizen und Namen der Redenden gehen beim Verlassen verloren.",
  "room.saveFailedTitle": "Speichern fehlgeschlagen",
  "room.saveFailedText":
    "Der Browser kann auf diesem Gerät nichts mehr speichern. Neue Notizen und Namen der Redenden gehen verloren, wenn du die Seite neu lädst oder den Raum verlässt. Kopiere sie vorher an einen anderen Ort.",
  "room.copyLink": "Link kopieren",
  "room.copied": "Kopiert",
  "room.qrCode": "QR-Code",
  "room.qrAria": "QR-Code für {url}",
  "room.goneTitle": "Raum nicht mehr vorhanden",
  "room.goneText":
    "Diesen Raum gibt es auf dem Server nicht mehr. Deine Punkte und Notizen bleiben auf diesem Gerät gespeichert, werden aber nicht mehr mit anderen geteilt.",
  "room.onlineTitle": "Raum wurde online geschaltet",
  "room.onlineText":
    "Neuer Code: {code}. Bitte den Link erneut teilen, damit die anderen Jurierenden beitreten können.",

  // Navigation
  "nav.names": "Namen",
  "nav.namesTip": "Namen eingeben (lokal) und Status der Jurierenden ändern",
  "nav.speeches": "Einzelreden",
  "nav.speechesTip":
    "Notizen und Punkte für Einzelreden (digitaler Jurierbogen)",
  "nav.teamPointsTip":
    "Notizen und Punkte für Teampunkte (digitaler Jurierbogen)",
  "nav.notes": "Allgemeine Notizen",
  "nav.notesTip": "Allgemeine Notizen zu Regierung und Opposition",
  "nav.allScores": "Komplette Wertung",
  "nav.allScoresTip": "Übersicht über deine Punkte und Eingaberaster",
  "nav.dashboard": "Dashboard",
  "nav.dashboardTip": "Übersicht über Spreads und Status von Jurierenden",
  "nav.offlineTip":
    "Punktesummen für Jurierende verwalten, die die App nicht nutzen",
  "nav.export": "Export",
  "nav.exportTip":
    "Notizen als PDF oder Text exportieren; Chair: Namen aus OpenTab übernehmen und Ballot an OpenTab übermitteln",
  "nav.settings": "Einstellungen / Infos",
  "nav.overview": "Übersicht",
  "nav.tipWithShortcut": "{tip} (Alt+{n})",

  // Timer
  "timer.title": "Timer",
  "timer.toggleTip": "Timer öffnen/schließen (Alt+T)",
  "timer.typeTeam": "Teamrede",
  "timer.typeReply": "Zwischenrede",
  "timer.typeDiscussion": "Jurierdiskussion",
  "timer.replyTo": "Zwischenrede zur {n}. FFR",
  "timer.start": "{speech} starten",
  "timer.otherSpeech": "Andere Rede wählen",
  "timer.wrongSpeech": "Falsche Rede?",
  "timer.changeSpeech": "Rede ändern, die Zeit bleibt erhalten",
  "timer.pause": "Pause",
  "timer.resume": "Weiter",
  "timer.reset": "Zurücksetzen",
  "timer.back5": "-5s",
  "timer.forward5": "+5s",
  "timer.next": "Nächste: {speech}",
  "timer.nextShort": "→ {speech}",
  "timer.soundOff": "Ton: stumm",
  "timer.soundOn": "Ton: an (Glocke)",
  "timer.testSound": "Testton",
  "timer.testSoundTip":
    "Spielt einen Ton ab, um zu prüfen, ob dieses Gerät hörbar ist.",
  "timer.bellHigh": "Hoch",
  "timer.bellLow": "Tief",

  // Names view
  "names.enter": "Name eingeben",
  "names.noFree": "Keine fraktionsfreien Reden in dieser Runde",
  "names.freeSlot": "{n}. Rede",
  "names.localNote":
    "Namen sind optional, werden nur lokal gespeichert und nicht synchronisiert.",

  // Number of free speeches
  "free.change": "Anzahl FFRs ändern",
  "free.title": "Fraktionsfreie Reden",
  "free.note":
    "Standardwert 3. Entfernte FFRs werden versteckt, Punktzahlen bleiben erhalten.",
  "free.errRange": "Bitte eine Zahl zwischen 0 und {max} eingeben.",

  // Judges: wing/trainee status and the jury table
  "jury.toWing": "Zu Wing",
  "jury.toTrainee": "Zu Trainee",
  "jury.toWingTip": "Wertung wieder in den Schnitt einbeziehen",
  "jury.toTraineeTip":
    "Aus der Wertung nehmen (Punkte bleiben gespeichert, zählen aber nicht mehr zum Schnitt)",
  "jury.confirmTrainee": "{name} wirklich aus der Wertung nehmen?",
  "jury.confirmWing": "{name} wieder als Wing zur Wertung hinzufügen?",
  "jury.removedNotice":
    "Du wurdest aus der Wertung genommen. Du kannst weiter bewerten, deine Punkte zählen aber vorerst nicht mit.",
  "jury.restoredNotice": "Du wurdest wieder in die Wertung aufgenommen.",
  "jury.handOver": "Chair wechseln",
  "jury.handOverNote":
    "Wer soll den Chair übernehmen? Trainees müssen dafür erst wieder Wing sein.",
  "jury.confirmHandOver":
    "Chair wirklich an {name} übergeben? Du wirst dann Wing und kannst das nicht selbst rückgängig machen.",
  "jury.handOverFailed":
    "Der Chair konnte nicht übergeben werden. Dafür müssen eine Verbindung bestehen und alle Änderungen übertragen sein.",
  "jury.nowChairNotice": "Du bist jetzt Chair dieses Raums.",
  "jury.nameChair": "{name} ©",
  "jury.nameStatus": "{name} ({status})",
  "jury.empty": "Noch keine Jurierenden.",
  "jury.progress": "Stand",
  "jury.actions": "Aktionen",
  "jury.countOne": "{n} Jurierende:r",
  "jury.countMany": "{n} Jurierende",
  "jury.traineesOne": "{n} Trainee",
  "jury.traineesMany": "{n} Trainees",

  // Offline judges
  "offline.title": "Offline-Jurierende",
  "offline.judge": "Offline-Jurierende:r",
  "offline.judgeShort": "Offline",
  "offline.numbered": "Offline {n}",
  "offline.add": "+ Offline-Jurierende:r",
  "offline.addLong": "+ Offline-Jurierende:n hinzufügen",
  "offline.addTip": "Offline-Jurierende:n hinzufügen",
  "offline.addAnotherTip": "Weitere:n Offline-Jurierende:n hinzufügen",
  "offline.confirmRemove":
    "{name} wirklich entfernen? Die eingegebenen Punkte gehen dabei verloren.",
  "offline.order": "Eingabe",
  "offline.orderJudge": "Pro Jurierende:n",
  "offline.orderJudgeTip": "Erst alle Reden einer jurierenden Person",
  "offline.orderSpeech": "Pro Rede",
  "offline.orderSpeechTip": "Erst alle Jurierenden einer Rede",

  // Score entry on the phone
  "entry.moreValues": "Weitere Werte",
  "entry.fewerValues": "Weitere Werte ausblenden",
  "entry.note": "Notizen",
  "entry.noteDone": "Fertig",
  "entry.hasNote": "Hat Notizen",

  // Desktop speech, team point and notes sheets
  "sheet.previousTip": "Vorherige Rede (Alt+,)",
  "sheet.nextTip": "Nächste Rede (Alt+.)",
  "sheet.swapHint":
    "Alt + I, um zur Interaktion des anderen Teams zu wechseln.",
  "sheet.notesOn": "Notizen zu {topic} …",

  // Chair tab and dashboard
  "chair.tabSpreads": "Spreads",
  "chair.tabResult": "Ergebnis",
  "chair.tabOpenTab": "OpenTab",
  "chair.sortBy": "Sortieren nach",
  "chair.sortOrder": "Reihenfolge",
  "chair.trainees": "Trainees",
  "chair.traineesShow": "Anzeigen",
  "chair.traineesHide": "Verbergen",
  "chair.withTrainees": "Mit Trainees",
  "chair.withoutTrainees": "Ohne Trainees",
  "chair.dashboardShared": "Dashboard für Wings freigegeben",
  "chair.dashboardLocked": "Dashboard für Wings gesperrt",
  "chair.spreadsSpeeches": "Abweichungen - Reden",
  "chair.spreadsTeams": "Abweichungen - Teampunkte",
  "chair.noSpeechSpreads":
    "Noch keine Rede von zwei Jurierenden vollständig bewertet.",
  "chair.noTeamSpreads":
    "Noch keine Teamkategorie von zwei Jurierenden vollständig bewertet.",
  "dash.provisional":
    "Vorläufig - noch nicht alle Punkte dieses Teams eingetragen",
  "dash.showTrainees": "Trainees anzeigen",
  "dash.includeTrainees": "Spread inkl. Trainees",
  "dash.share": "Für Wings / Trainees",
  "dash.locked": "Gesperrt",
  "dash.lockedTip": "Nur der Chair sieht das Dashboard",
  "dash.shared": "Freigegeben",
  "dash.sharedTip":
    "Wings erhalten Lesezugriff auf das Dashboard (Spreads und Ballot)",
  "dash.sortTeam": "Nach Team",
  "dash.sortSpread": "Nach Spread",
  "dash.sortOrder": "Nach Redereihenfolge",
  // Team points row when the table is not grouped by team
  "dash.groupOfTeam": "{group} {team}",
  "dash.speechOrCategory": "Rede / Teamkategorie",
  "dash.notable": "Auffällig",
  "dash.tabSingle": "Einzelergebnisse",
  "dash.tabScores": "Wertung",
  "dash.panel": "Panel (Ø)",
  "dash.win": "Sieg",
  "dash.tie": "Gleichstand",
  "dash.margin": "Abstand",
  "dash.diffSpeeches": "diff. Reden",
  "dash.diffTeamPoints": "diff. Teampunkte",
  "dash.bestSpeech": "Beste Rede",
  "dash.bestSpeechNoWinner": "Beste Rede (ohne Siegerteam)",

  // Settings
  "settings.title": "Einstellungen",
  // \u2011 is a hyphen that keeps the range on one line
  "settings.inputPoints": "Punkte",
  "settings.inputGrades": "Noten (1\u20116)",
  "settings.inputLetters": "Noten (A\u2011F)",
  "settings.theme": "Design",
  "settings.themeLight": "Hell",
  "settings.themeDark": "Dunkel",
  // Language choice; the two names stay in their own language
  "settings.language": "Sprache",
  "settings.languageDe": "Deutsch",
  "settings.languageEn": "English",
  "settings.languageOffline":
    "Die Sprache kann nur gewechselt werden, wenn der Server erreichbar ist.",
  "settings.countUp": "hochzählen",
  "settings.countDown": "herunterzählen",
  "settings.bell": "Zeitsignal",
  "settings.offlineOrder": "Offline-Eingabe",
  "settings.perJudge": "pro Jurierende:n",
  "settings.perSpeech": "pro Rede",
  "settings.resetColumns": "Spaltenbreiten zurücksetzen",

  // Info tab and keyboard shortcuts
  "info.title": "Info",
  "info.about": "Über",
  "info.freeSoftware": "Mittelmaß 2.0 ist freie Software unter MIT-Lizenz.",
  "info.developedBy": "Entwickelt von:",
  "info.basedOn": "Auf Basis des {link}",
  "info.rulebook":
    "OPD-Regelwerks der OPD-Regelkommission der Streitkultur e.V.",
  "info.links": "Links",
  "shortcut.heading": "Tastenkürzel",
  "shortcut.key": "Taste",
  "shortcut.function": "Funktion",
  "shortcut.tabsKeys": "Bild ↑ / Bild ↓",
  "shortcut.tabs": "Vorherigen / nächsten Tab auswählen",
  "shortcut.tabNumberKeys": "Alt + 1 - 9",
  "shortcut.tabNumber": "Zu Tab springen",
  "shortcut.showKeys": "Alt halten",
  "shortcut.show": "Shortcuts anzeigen",
  "shortcut.speechKeys": "Alt + , / Alt + .",
  "shortcut.speech": "Vorherige / nächste Rede / Unterseite auswählen",
  "shortcut.swapKeys": "Alt + I",
  "shortcut.swap":
    "Von Einzelrede zu den Interaktionen der Gegenseite (Teampunkte) und zurück springen",
  "shortcut.timerKeys": "Alt + T",
  "shortcut.timer": "Timer öffnen/schließen",
  "shortcut.nextFieldKeys": "Tab",
  "shortcut.nextField": "Zum nächsten Textfeld springen",
  "shortcut.commitKeys": "Enter",
  "shortcut.commit": "Punkte übernehmen und zum nächsten Feld springen",
  "shortcut.arrowKeys": "↑ ↓ ← →",
  "shortcut.arrows":
    "Zwischen den Feldern der kompletten Wertung und der Offline-Jurierenden wechseln",
  "shortcut.closeKeys": "Esc",
  "shortcut.close": "Popup schließen",
  "shortcut.helpKeys": "?",
  "shortcut.help": "Diese Übersicht öffnen",

  // Notes export and print sheet
  "export.tabPdf": "Als .pdf exportieren",
  "export.withPoints": "Mit eigenen Punkten",
  "export.averageOnly": "Nur Durchschnitt",
  "export.ownOnly": "Nur eigene Punkte",
  "export.averageLocked":
    "Der Durchschnitt kann exportiert werden, sobald der Chair das Dashboard freigibt.",
  "export.tabText": "Als Text exportieren",
  "export.copy": "Text kopieren",
  "export.mail": "Per Mail senden",
  "export.mailSubject": "Mittelmaß raum {code}: Meine Notizen",
  "export.mailPaste": "Bitte den kopierten Text hier einfügen.",
  "export.mailHint":
    "Beim Öffnen wird der Text kopiert und dein Mailprogramm öffnet eine Mail an {address}. Füge den Text dort ein und sende die Mail ab.",
  "export.mailOpen": "Mail öffnen",
  "print.title": "Notizen - {name}",
  "print.myPoints": "Meine Punkte",
  "print.averageAll": "Ø Gesamt (alle Jurierenden)",
  "print.general": "Allgemein",

  // OpenTab
  "opentab.lobbyIntro":
    "Füge deinen privaten Opentab-Link ein, um deine Ballots zu sehen. Der Zugang wird nur in diesem Browser gespeichert.",
  "opentab.privateLink": "Opentab-Link",
  "opentab.addLink": "Weiteren Opentab-Link hinzufügen",
  "opentab.errPrivateLink":
    "Bitte deinen privaten Opentab-Link einfügen (…/register/…).",
  "opentab.unnamed": "Opentab-Turnier",
  "opentab.round": "Runde",
  "opentab.roundShort": "Rd.",
  "opentab.venue": "Ort",
  "opentab.room": "Raum",
  "opentab.createRoom": "Raum erstellen",
  "opentab.openRoom": "{code} öffnen",
  "opentab.enterCode": "Code eingeben",
  "opentab.unlinkRoom": "Raum entfernen",
  "opentab.unlinkRoomTitle": "Raum {code} von Runde {n} entfernen?",
  "opentab.unlinkRoomText":
    "Raum {code} bleibt mit allen Punkten bestehen und kann über die Tabelle 'zuletzt beigetreten' gefunden werden, ist aber nicht mehr mit dem Ballot verbunden.",
  "opentab.wingRoomTitle": "Raum für Runde {n} selbst erstellen?",
  "opentab.wingRoomText":
    "Gibt es für diese Debatte schon einen Raum, tritt ihm bitte per Code bei. Wenn du selbst einen erstellst, übernimmst du in Mittelmaß die Chair-Rolle und kannst das Ballot absenden.",
  "opentab.reloadRounds": "Neu laden",
  "opentab.nextRound":
    "Runde {n} erscheint, sobald die Setzung veröffentlicht ist.",
  "opentab.noBallots": "Keine Ballots für dich in diesem Turnier.",
  "opentab.confirmRemove":
    "{name} von diesem Gerät trennen? Deine Räume bleiben erhalten. Zum erneuten Verbinden brauchst du deinen privaten Link.",
  "opentab.intro":
    "Verbindet über unseren Server mit dem OpenTab-Server dieses Turniers. Zugangsdaten werden nur in diesem Browser gespeichert.",
  "opentab.needRegistration":
    "Kein gespeicherter Zugang für dieses Turnier gefunden. Bitte einmalig die Registrierungs-URL (privater Ballot-Link) einfügen.",
  "opentab.registrationUrl": "Registrierungs-URL",
  "opentab.ballotUrl": "Ballot-URL",
  "opentab.connect": "Verbinden",
  "opentab.otherBallotUrl": "Andere Ballot-URL verwenden",
  "opentab.tabRegister": "Registrierung erforderlich",
  "opentab.tabConnect": "OpenTab verbinden",
  "opentab.connected": "Verbunden mit OpenTab",
  "opentab.versus": "{gov} vs. {opp}",
  "opentab.reload": "Ballot neu laden",
  "opentab.disconnect": "Trennen",
  "opentab.speakers": "Redner:innen",
  "opentab.noSpeaker": "— keine Zuordnung —",
  "opentab.pickSpeaker": "— auswählen —",
  "opentab.pickJudge": "— Jurierende:n wählen —",
  "opentab.judgeThere": "Auf OpenTab",
  "opentab.judgeHere": "In diesem Raum",
  "opentab.president": "{name} (Vorsitz)",
  "opentab.submit": "Ballot absenden",
  "opentab.connecting": "Verbinde…",
  "opentab.refreshing": "Aktualisiere…",
  "opentab.previewTitle": "Ballot prüfen",
  "opentab.previewText": "Diese Wertungen werden an OpenTab übermittelt.",
  "opentab.missingTitle": "Wertungen fehlen",
  "opentab.missingText":
    "Diese Wertungen sind unvollständig oder zählen nicht und werden nicht übermittelt: {missing}. Trotzdem absenden?",
  "opentab.openSpeakers":
    "Für diese Reden ist niemand ausgewählt: {speeches}.",
  "opentab.sending": "Sende Ballot…",
  "opentab.sentStatus": "Ballot übermittelt ({id}).",
  "opentab.sentTitle": "Ballot übermittelt",
  "opentab.sentText": "Das Ballot wurde erfolgreich an OpenTab übermittelt.",
  "opentab.errBallotUrl":
    "Bitte eine gültige Ballot-URL einfügen (…/tournament/…/debate/…).",
  "opentab.errRegistrationUrl":
    "Bitte eine gültige Registrierungs-URL einfügen.",
  "opentab.errServerMismatch":
    "Die Registrierungs-URL gehört zu einem anderen OpenTab-Server als die Ballot-URL.",
  "opentab.errExpired":
    "Gespeicherter Zugang für dieses Turnier ist abgelaufen. Bitte Registrierungs-URL erneut einfügen.",
  "opentab.errNoAccess":
    "Kein gespeicherter Zugang mehr für dieses Turnier. Bitte Registrierungs-URL erneut einfügen.",
  "opentab.errNoJudge":
    "Bitte zuerst mindestens eine:n Jurierende:n auswählen.",
  "opentab.errSpeakerTwice":
    "{name} ist für zwei Reden eingetragen. Bitte unter „Redner:innen“ korrigieren.",
  "opentab.errUnknownServer":
    "Unbekannter OpenTab-Server. Unterstützt: {servers}.",
  "opentab.errUnknownServerHost":
    "Unbekannter OpenTab-Server ({host}). Unterstützt: {servers}.",
  "opentab.errProxy": "OpenTab-Proxy ({status}): {message}",
  "opentab.errApi": "OpenTab-API ({status}): {message}",
  "opentab.errResponse":
    "OpenTab-API: unerwartete Antwort auf {path} (API evtl. geändert)",
};
