'use strict';
var PLAN = window.PLAN;

// ---------- Sauvegarde (SharedPreferences via Android, sinon localStorage) ----------
function loadState() {
  try {
    var raw = window.Android ? Android.load() : localStorage.getItem('plankyoku');
    var s = JSON.parse(raw || '{}');
    s.s = s.s || {};
    return s;
  } catch (e) { return { s: {} }; }
}
function saveState() {
  var raw = JSON.stringify(state);
  if (window.Android) Android.save(raw); else localStorage.setItem('plankyoku', raw);
}
var state = loadState();
var EMPTY = { steps: {}, items: {}, notes: '', done: null };
function st(id) { return state.s[id] || EMPTY; }
function ss(id) {
  if (!state.s[id]) state.s[id] = { steps: {}, items: {}, notes: '', done: null };
  return state.s[id];
}

// ---------- Plan ----------
var SESSIONS = [];
PLAN.weeks.forEach(function (w) {
  w.sessions.forEach(function (s) { s.week = w; SESSIONS.push(s); });
});
var KIHON_KYU = {}, KIHON_DESC = {}, KIHON_IMG = {}, KIHON_SESSIONS = {};
PLAN.kihons.forEach(function (c) { c.items.forEach(function (k) {
  KIHON_KYU[k.name] = k.kyu; KIHON_DESC[k.name] = k.desc; KIHON_IMG[k.name] = k.img || [];
}); });
SESSIONS.forEach(function (s) {
  s.steps.forEach(function (step) {
    (step.kihon || []).forEach(function (n) { (KIHON_SESSIONS[n] = KIHON_SESSIONS[n] || []).push(s.id); });
  });
});
function getSession(id) { return SESSIONS.filter(function (s) { return s.id === id; })[0]; }
function getSteps(s) {
  return s.steps.map(function (step) {
    return step.template ? Object.assign({}, PLAN.templates[step.template], step) : step;
  });
}
function countStepsDone(s) {
  var d = st(s.id).steps;
  return s.steps.filter(function (_, i) { return d[i]; }).length;
}

// ---------- Utilitaires ----------
function esc(t) {
  return String(t).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(sec) {
  var m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}
function today() { return new Date().toLocaleDateString('fr-FR'); }
function fmtRest(sec) { return sec >= 60 ? fmt(sec).replace(':00', ' min') : sec + ' s'; }

// ---------- Son + vibration ----------
var audio = null;
function unlockAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
  } catch (e) { /* pas de son */ }
}
// Joue une note : fréquence (Hz), départ (s, relatif), durée (s), volume.
function tone(freq, at, dur, vol) {
  if (!audio) return;
  var o = audio.createOscillator(), g = audio.createGain();
  var t0 = audio.currentTime + at;
  o.frequency.value = freq;
  o.connect(g); g.connect(audio.destination);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.start(t0); o.stop(t0 + dur + 0.05);
}
// Décompte 3-2-1 : bip court.
function tickBeep() { tone(660, 0, 0.15, 0.4); }
// Plus qu'une minute : double bip.
function warnBeep() { tone(880, 0, 0.15, 0.4); tone(880, 0.25, 0.15, 0.4); }
// Fin du temps = changement d'exercice : arpège montant + note longue.
function endSound() {
  tone(523, 0, 0.2, 0.5); tone(659, 0.18, 0.2, 0.5); tone(784, 0.36, 0.2, 0.5);
  tone(1047, 0.54, 0.8, 0.5);
}
// Bips de temps restant, appelés à chaque changement de seconde.
function countdownBeeps(sec, total) {
  if (sec === 60 && total >= 120000) warnBeep();
  else if (sec >= 1 && sec <= 3) tickBeep();
}
function alertEnd() {
  endSound();
  if (window.Android) Android.vibrate();
  else if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
}

// ---------- Minuteur d'étape ----------
var timer = { total: 0, left: 0, endAt: 0, running: false, alerted: false, lastSec: null, iv: null };
function initTimer(min) {
  stopTimer();
  timer.total = timer.left = min * 60000;
  timer.alerted = false;
  timer.lastSec = null;
}
function stopTimer() {
  if (timer.running) timer.left = timer.endAt - Date.now();
  timer.running = false;
  clearInterval(timer.iv);
}
function toggleTimer() {
  unlockAudio();
  if (timer.running) stopTimer();
  else {
    timer.endAt = Date.now() + timer.left;
    timer.running = true;
    timer.iv = setInterval(tick, 100);
  }
  tick();
}
function tick() {
  var el = document.getElementById('timer'), btn = document.getElementById('tbtn');
  if (!el) return;
  var left = timer.running ? timer.endAt - Date.now() : timer.left;
  var sec = Math.ceil(left / 1000);
  if (timer.running && sec !== timer.lastSec) {
    if (timer.lastSec !== null) countdownBeeps(sec, timer.total);
    timer.lastSec = sec;
  }
  if (left <= 0 && !timer.alerted && timer.running) { timer.alerted = true; alertEnd(); }
  if (left > 0) { el.textContent = fmt(Math.ceil(left / 1000)); el.className = 'timer'; }
  else { el.textContent = '+' + fmt(Math.floor(-left / 1000)); el.className = 'timer over'; }
  btn.textContent = timer.running ? 'Pause' : (left === timer.total ? 'Démarrer' : 'Reprendre');
}

// ---------- Minuteur de repos (plein écran) ----------
var rest = { active: false, endAt: 0, lastSec: null, iv: null };
var restEl = document.getElementById('rest'), restTime = document.getElementById('rest-time');
function startRest(sec) {
  unlockAudio();
  clearInterval(rest.iv);
  rest.active = true;
  rest.endAt = Date.now() + sec * 1000;
  rest.lastSec = null;
  restEl.classList.remove('hidden');
  rest.iv = setInterval(restTick, 100);
  restTick();
}
function restTick() {
  var left = Math.ceil((rest.endAt - Date.now()) / 1000);
  if (left <= 0) { stopRest(); alertEnd(); return; }
  if (left !== rest.lastSec) {
    if (rest.lastSec !== null && left <= 3) tickBeep();
    rest.lastSec = left;
  }
  restTime.textContent = fmt(left);
}
function stopRest() {
  rest.active = false;
  clearInterval(rest.iv);
  restEl.classList.add('hidden');
}
document.getElementById('rest-stop').addEventListener('click', stopRest);

// ---------- Navigation ----------
var view = { name: 'home' };
var app = document.getElementById('app');
function go(v) {
  stopTimer();
  view = v;
  render();
  window.scrollTo(0, 0);
}
window.appBack = function () {
  if (rest.active) { stopRest(); return true; }
  if (view.name === 'guide' || view.name === 'finish') { go({ name: 'session', id: view.id }); return true; }
  if (view.name === 'session' || view.name === 'revNew' || view.name === 'grades') { go({ name: 'home' }); return true; }
  if (view.name === 'revRun') { go({ name: 'revNew', rev: view.rev }); return true; }
  if (view.name === 'revEnd') { go({ name: 'revRun', rev: view.rev }); return true; }
  return false;
};

// ---------- Version web (PWA) : retour Android, écran allumé ----------
var IS_WEB = !window.Android;
var IS_INSTALLED = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
if (IS_WEB) {
  // Une entrée d'historique « tampon » : le bouton retour déclenche popstate au lieu de quitter.
  // À l'accueil, on laisse filer : un 2e appui quitte l'appli.
  history.replaceState({ pk: 'root' }, '');
  history.pushState({ pk: 'app' }, '');
  window.addEventListener('popstate', function () {
    if (window.appBack()) history.pushState({ pk: 'app' }, '');
  });
  // Garde l'écran allumé pendant l'entraînement (l'APK le fait côté Android).
  var wakeLock = null;
  var keepAwake = function () {
    if (!navigator.wakeLock || wakeLock || document.visibilityState !== 'visible') return;
    navigator.wakeLock.request('screen').then(function (l) {
      wakeLock = l;
      l.addEventListener('release', function () { wakeLock = null; });
    }).catch(function () { /* refusé : tant pis */ });
  };
  document.addEventListener('click', keepAwake);
  document.addEventListener('visibilitychange', keepAwake);
  // Demande au navigateur de ne pas effacer la progression pour libérer de la place.
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
}
// Nouvelle version téléchargée (signalée par le service worker, voir index.html).
// Le bandeau n'apparaît que sur l'accueil, pour ne jamais couper une séance en cours.
var UPDATE_READY = false;
window.pkUpdateReady = function () {
  UPDATE_READY = true;
  if (view.name === 'home') render();
};

// ---------- Écrans ----------
function renderHome() {
  var done = SESSIONS.filter(function (s) { return st(s.id).done; }).length;
  var next = SESSIONS.filter(function (s) { return !st(s.id).done; })[0];
  var h = '<h1>Plan Kyoku</h1><div class="muted">' + esc(PLAN.title) + '</div>';
  if (UPDATE_READY) {
    h += '<div class="box validation"><b>Nouvelle version disponible</b>Ta progression est conservée.' +
      '<button class="btn ok" data-a="update">Mettre à jour</button></div>';
  }
  if (IS_WEB && !IS_INSTALLED) {
    h += '<div class="box consigne"><b>Pas encore installée ?</b>Ajoute l\'appli à ton écran d\'accueil pour l\'utiliser sans internet. ' +
      '<a href="installer.html">Voir comment faire</a></div>';
  }

  h += '<div class="card"><div>' + done + ' / ' + SESSIONS.length + ' séances terminées</div>' +
    '<div class="bar"><div style="width:' + Math.round(done * 100 / SESSIONS.length) + '%"></div></div>';
  if (next) {
    h += '<div class="muted" style="margin-top:10px">Prochaine séance</div>' +
      '<h3>' + next.id + ' — ' + esc(next.title) + '</h3>' +
      '<div class="muted">Semaine ' + next.week.num + ' · ' + next.duration + ' min</div>' +
      '<button class="btn primary" data-a="open" data-id="' + next.id + '">Ouvrir la séance</button>';
  } else {
    h += '<h3>Cycle terminé 🎉</h3><div class="muted">Bravo ! Pense à faire le point avec ton bilan de la séance 4C.</div>';
  }
  h += '</div>';

  var revs = state.revisions || [];
  h += '<div class="card"><h3>Révision libre</h3><div class="muted">5 min · 1 à 4 kihons ou 1 kata, hors plan</div>' +
    '<button class="btn" data-a="revNew">+ Nouvelle révision</button>';
  if (revs.length) {
    h += '<details><summary>Historique (' + revs.length + ')</summary>' +
      revs.slice().reverse().map(function (r) {
        return '<div class="row"><div class="grow">' +
          '<div class="muted">' + fmtDate(r.date) + ' · <span class="stars-sm">' + stars(r.note) + '</span></div>' +
          '<div>' + r.items.map(esc).join(', ') + '</div>' +
          (r.comment ? '<div class="muted" style="white-space:pre-wrap">' + esc(r.comment) + '</div>' : '') +
          '</div></div>';
      }).join('') + '</details>';
  }
  h += '</div>';

  h += '<div class="row card" data-a="grades"><div class="grow"><h3>Programme des grades</h3>' +
    '<div class="muted">Du 10e kyu au Shodan</div></div><div class="muted">›</div></div>';

  h += '<div class="card"><details><summary>Priorités du cycle</summary><ul>' +
    PLAN.priorites.map(function (p) { return '<li><b>' + esc(p.label) + '</b> : ' + esc(p.text) + '</li>'; }).join('') +
    '</ul></details></div>';

  h += '<div class="card"><details><summary>Kihons (liste complète)</summary>' +
    '<p class="muted">' + KIHON_NOTE + '</p>' +
    PLAN.kihons.map(function (c) {
      return '<h3>' + esc(c.category) + '</h3><ul>' + c.items.map(function (k) {
        return kihonLi(k.name, '(' + k.kyu + 'e kyu) → ' + (KIHON_SESSIONS[k.name] || []).join(', '));
      }).join('') + '</ul>';
    }).join('') + '</details></div>';

  PLAN.weeks.forEach(function (w) {
    h += '<h2>Semaine ' + w.num + ' — ' + esc(w.title) + '</h2><div class="card">';
    w.sessions.forEach(function (s) {
      var d = st(s.id), n = countStepsDone(s), status = '';
      if (d.done) status = ' · ✓ faite le ' + d.done;
      else if (n) status = ' · ' + n + '/' + s.steps.length + ' étapes';
      h += '<div class="row" data-a="open" data-id="' + s.id + '">' +
        '<div class="badge' + (d.done ? ' done' : '') + '">' + s.id + '</div>' +
        '<div class="grow"><div>' + esc(s.title) + '</div><div class="muted">' + s.duration + ' min' + status + '</div></div>' +
        '<div class="muted">›</div></div>';
    });
    h += '</div>';
  });

  h += '<h2>Réglages</h2><button class="btn" data-a="reset" id="reset">Réinitialiser la progression du plan</button>';
  app.innerHTML = h;
}

var KIHON_NOTE = 'Touche une technique pour voir son explication. Descriptions indicatives : les détails varient selon les dojos, ton sensei fait foi.';
// Une technique dépliable : nom (+ info) puis explication au toucher.
function kihonLi(name, info) {
  var label = esc(name) + (info ? ' <span class="muted">' + info + '</span>' : '');
  if (!KIHON_DESC[name]) return '<li>' + label + '</li>';
  var imgs = KIHON_IMG[name].map(function (src, i, all) {
    return '<figure><img src="' + esc(src) + '" alt="' + esc(name) + '" loading="lazy">' +
      (all.length > 1 ? '<figcaption>' + (i + 1) + '</figcaption>' : '') + '</figure>';
  }).join('');
  return '<li class="kdl"><details class="kd"><summary>' + label + '</summary><p>' + esc(KIHON_DESC[name]) + '</p>' +
    (imgs ? '<div class="kimg">' + imgs + '</div>' : '') + '</details></li>';
}
function kihonBox(names) {
  return '<div class="box kihon"><b>Techniques du jour</b><ul>' + names.map(function (n) {
    return kihonLi(n, '(' + KIHON_KYU[n] + 'e kyu)');
  }).join('') + '</ul><div class="muted">Touche une technique pour son explication.</div></div>';
}

function renderSession() {
  var s = getSession(view.id), d = st(s.id), steps = getSteps(s);
  var first = 0;
  while (first < steps.length - 1 && d.steps[first]) first++;
  var started = countStepsDone(s) > 0;

  var h = '<button class="back" data-a="home">‹ Accueil</button>' +
    '<div class="muted">Semaine ' + s.week.num + ' · ' + esc(s.week.title) + '</div>' +
    '<h1>' + s.id + ' — ' + esc(s.title) + '</h1>' +
    '<div class="muted">' + s.duration + ' min · ' + steps.length + ' étapes</div>';
  if (d.done) h += '<div class="box validation"><b>Séance terminée</b>le ' + d.done + '</div>';
  h += '<button class="btn primary" data-a="guide" data-i="' + first + '">▶ ' +
    (started && !d.done ? 'Reprendre' : 'Démarrer') + ' le mode guidé</button>';

  h += '<div class="card">';
  steps.forEach(function (step, i) {
    var on = d.steps[i];
    h += '<div class="row"><div class="check' + (on ? ' on' : '') + '" data-a="toggleStep" data-i="' + i + '">' + (on ? '✓' : '') + '</div>' +
      '<div class="grow" data-a="guide" data-i="' + i + '"><div>' + esc(step.title) + '</div>' +
      '<div class="muted">' + step.duration + ' min</div></div><div class="muted">›</div></div>';
  });
  h += '</div>';

  h += '<h2>Notes de séance</h2>' + notesArea(s);
  h += '<button class="btn' + (d.done ? '' : ' ok') + '" data-a="toggleDone">' +
    (d.done ? 'Marquer comme non terminée' : '✓ Marquer la séance comme terminée') + '</button>';
  app.innerHTML = h;
  fillNotes();
}

function notesArea(s) {
  return '<textarea data-notes="' + s.id + '" placeholder="' +
    esc(s.notesHint || 'Ressenti, points à corriger, observations…') + '"></textarea>';
}
function fillNotes() {
  var t = app.querySelector('textarea[data-notes]');
  if (t) t.value = st(t.dataset.notes).notes || '';
}

function renderGuide() {
  var s = getSession(view.id), d = st(s.id), steps = getSteps(s), i = view.i, step = steps[i];
  var last = i === steps.length - 1;

  var h = '<button class="back" data-a="open" data-id="' + s.id + '">‹ Séance ' + s.id + '</button>' +
    '<div class="dots">' + steps.map(function (_, j) {
      return '<span class="' + (j === i ? 'cur' : (d.steps[j] ? 'on' : '')) + '"></span>';
    }).join('') + '</div>' +
    '<div class="muted">Étape ' + (i + 1) + ' / ' + steps.length + ' · ' + step.duration + ' min</div>' +
    '<h1>' + esc(step.title) + '</h1>';
  if (step.note) h += '<div class="muted">' + esc(step.note) + '</div>';

  h += '<div class="card"><div id="timer" class="timer"></div><div class="timer-btns">' +
    '<button class="btn primary" id="tbtn" data-a="timer"></button>' +
    '<button class="btn" style="flex:0 0 30%" data-a="timerReset">↺</button></div>';
  if (step.rest && step.rest.length) {
    h += '<div class="muted" style="margin-top:12px">Minuteur de repos</div>' +
      step.rest.map(function (r) {
        return '<button class="btn small" data-a="rest" data-sec="' + r + '">⏱ ' + fmtRest(r) + '</button>';
      }).join('');
  }
  h += '</div>';

  if (step.kihon) h += kihonBox(step.kihon);
  if (step.intro) h += '<p>' + esc(step.intro) + '</p>';

  h += '<div class="card"><ul class="items">' + step.items.map(function (t, j) {
    var key = i + '-' + j, on = d.items[key];
    return '<li class="' + (on ? 'on' : '') + '" data-a="toggleItem" data-k="' + key + '">' +
      '<div class="check' + (on ? ' on' : '') + '">' + (on ? '✓' : '') + '</div>' +
      '<div class="txt">' + esc(t) + '</div></li>';
  }).join('') + '</ul></div>';

  if (step.consigne) h += '<div class="box consigne"><b>Consigne</b>' + esc(step.consigne) + '</div>';
  if (step.validation) h += '<div class="box validation"><b>Validation</b>' + esc(step.validation) + '</div>';
  if (step.warning) h += '<div class="box warning"><b>Sécurité</b>' + esc(step.warning) + '</div>';

  if (step.showNotes) {
    var prev = step.showNotes.filter(function (id) { return st(id).notes; });
    h += prev.length
      ? prev.map(function (id) { return '<div class="box notes"><b>Tes notes — séance ' + id + '</b>' + esc(st(id).notes) + '</div>'; }).join('')
      : '<div class="muted">Aucune note enregistrée dans les séances précédentes.</div>';
  }
  if (step.askNotes) h += '<h2>Notes</h2>' + notesArea(s);

  h += '<div class="bottom"><button class="btn prev" data-a="prev"' + (i === 0 ? ' disabled' : '') + '>‹</button>' +
    '<button class="btn ok" data-a="next">' + (last ? '✓ Terminer la séance' : '✓ Fait — étape suivante') + '</button></div>';

  app.innerHTML = h;
  fillNotes();
  initTimer(step.duration);
  tick();
}

function renderFinish() {
  var s = getSession(view.id);
  app.innerHTML = '<h1>Séance terminée 🎉</h1>' +
    '<div class="muted">' + s.id + ' — ' + esc(s.title) + ' · ' + st(s.id).done + '</div>' +
    '<h2>Notes de séance</h2>' + notesArea(s) +
    '<button class="btn primary" data-a="home">Retour à l\'accueil</button>';
  fillNotes();
}

// ---------- Révision libre (hors plan) ----------
var REV_MAX_KIHONS = 4, REV_MINUTES = 5;
function stars(n) { var s = ''; for (var i = 1; i <= 5; i++) s += i <= n ? '★' : '☆'; return s; }
function fmtDate(iso) {
  var d = new Date(iso);
  return d.toLocaleDateString('fr-FR') + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
function pickRow(action, value, on, disabled) {
  return '<div class="row' + (disabled ? ' disabled' : '') + '"' + (disabled ? '' : ' data-a="' + action + '" data-v="' + esc(value) + '"') + '>' +
    '<div class="check' + (on ? ' on' : '') + '">' + (on ? '✓' : '') + '</div><div class="grow">' + esc(value) + '</div></div>';
}

function renderRevNew() {
  var r = view.rev, n = r.items.length;
  var h = '<button class="back" data-a="home">‹ Accueil</button><h1>Nouvelle révision</h1>' +
    '<div class="muted">' + REV_MINUTES + ' minutes, hors plan</div>' +
    '<div class="timer-btns" style="margin:12px 0">' +
    '<button class="btn' + (r.type === 'kihon' ? ' primary' : '') + '" data-a="revType" data-v="kihon">Kihons (1 à 4)</button>' +
    '<button class="btn' + (r.type === 'kata' ? ' primary' : '') + '" data-a="revType" data-v="kata">Kata</button></div>';
  if (r.type === 'kihon') {
    h += '<div class="muted">' + n + ' / ' + REV_MAX_KIHONS + ' sélectionnés</div>';
    PLAN.kihons.forEach(function (c) {
      h += '<h2>' + esc(c.category) + '</h2><div class="card">' + c.items.map(function (k) {
        var on = r.items.indexOf(k.name) >= 0;
        return pickRow('revPick', k.name, on, !on && n >= REV_MAX_KIHONS);
      }).join('') + '</div>';
    });
  } else {
    h += '<div class="card">' + PLAN.katas.map(function (k) {
      return pickRow('revPick', k, r.items[0] === k, false);
    }).join('') + '</div>';
  }
  h += '<div class="bottom"><button class="btn primary" data-a="revStart"' + (n ? '' : ' disabled') + '>▶ Commencer (' + REV_MINUTES + ' min)</button></div>';
  app.innerHTML = h;
}

function renderRevRun() {
  var r = view.rev;
  app.innerHTML = '<button class="back" data-a="revBack">‹ Modifier la sélection</button>' +
    '<h1>Révision ' + (r.type === 'kata' ? 'kata' : 'kihons') + '</h1>' +
    '<div class="card"><div id="timer" class="timer"></div><div class="timer-btns">' +
    '<button class="btn primary" id="tbtn" data-a="timer"></button>' +
    '<button class="btn" style="flex:0 0 30%" data-a="timerReset">↺</button></div></div>' +
    '<div class="box kihon"><b>' + (r.type === 'kata' ? 'Kata' : 'Kihons à réviser') + '</b><ul>' +
    r.items.map(function (t) {
      return kihonLi(t, KIHON_KYU[t] ? '(' + KIHON_KYU[t] + 'e kyu)' : '');
    }).join('') + '</ul></div>' +
    '<div class="bottom"><button class="btn ok" data-a="revEnd">✓ Terminer et noter</button></div>';
  initTimer(REV_MINUTES);
  tick();
}

function renderRevEnd() {
  var r = view.rev;
  app.innerHTML = '<button class="back" data-a="revResume">‹ Retour au minuteur</button>' +
    '<h1>Bilan de la révision</h1><div class="muted">' + r.items.map(esc).join(', ') + '</div>' +
    '<h2>Note de réussite</h2><div class="stars">' + [1, 2, 3, 4, 5].map(function (i) {
      return '<button class="' + (i <= r.note ? 'on' : '') + '" data-a="revNote" data-v="' + i + '">' + (i <= r.note ? '★' : '☆') + '</button>';
    }).join('') + '</div>' +
    '<h2>Commentaire</h2><textarea id="revcomment" placeholder="Ce qui a bien marché, ce qui reste à corriger…"></textarea>' +
    '<div class="bottom"><button class="btn ok" data-a="revSave"' + (r.note ? '' : ' disabled') + '>Enregistrer la révision</button></div>';
  document.getElementById('revcomment').value = r.comment || '';
}

// Programme des grades (livret « Passeport pédagogique Shin Kyokushinkai »).
function renderGrades() {
  var h = '<button class="back" data-a="home">‹ Accueil</button><h1>Programme des grades</h1>' +
    '<div class="muted">D\'après le passeport pédagogique Shin Kyokushinkai</div>';
  h += PLAN.grades.map(function (g) {
    return '<div class="card"><details><summary class="grade">' +
      '<span class="belt" style="background:' + esc(g.color) + '"></span>' +
      esc(g.grade) + '<span class="muted">' + esc(g.belt) + '</span></summary>' +
      (g.intro ? '<p class="muted">' + esc(g.intro) + '</p>' : '') +
      g.sections.map(function (s) {
        return '<h4>' + esc(s.title) + '</h4><ul>' +
          s.items.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>';
      }).join('') + '</details></div>';
  }).join('');
  app.innerHTML = h;
}

function render() {
  ({ home: renderHome, session: renderSession, guide: renderGuide, finish: renderFinish,
     revNew: renderRevNew, revRun: renderRevRun, revEnd: renderRevEnd, grades: renderGrades })[view.name]();
}

// ---------- Actions ----------
var resetArmed = null;
var actions = {
  home: function () { go({ name: 'home' }); },
  grades: function () { go({ name: 'grades' }); },
  update: function () { location.reload(); },
  open: function (ds) { go({ name: 'session', id: ds.id }); },
  guide: function (ds) { go({ name: 'guide', id: view.id, i: +ds.i }); },
  prev: function () { go({ name: 'guide', id: view.id, i: view.i - 1 }); },
  next: function () {
    var s = getSession(view.id), d = ss(s.id);
    d.steps[view.i] = true;
    if (view.i === s.steps.length - 1) {
      if (!d.done) d.done = today();
      saveState();
      go({ name: 'finish', id: s.id });
    } else {
      saveState();
      go({ name: 'guide', id: s.id, i: view.i + 1 });
    }
  },
  toggleStep: function (ds) {
    var d = ss(view.id);
    d.steps[ds.i] = !d.steps[ds.i];
    saveState(); render();
  },
  toggleItem: function (ds) {
    var d = ss(view.id);
    d.items[ds.k] = !d.items[ds.k];
    saveState();
    var li = app.querySelector('li[data-k="' + ds.k + '"]'), c = li.querySelector('.check');
    li.classList.toggle('on', d.items[ds.k]);
    c.classList.toggle('on', d.items[ds.k]);
    c.textContent = d.items[ds.k] ? '✓' : '';
  },
  toggleDone: function () {
    var d = ss(view.id);
    d.done = d.done ? null : today();
    saveState(); render();
  },
  timer: toggleTimer,
  timerReset: function () { initTimer(timer.total / 60000); tick(); },
  rest: function (ds) { startRest(+ds.sec); },
  revNew: function () { go({ name: 'revNew', rev: { type: 'kihon', items: [], note: 0, comment: '' } }); },
  revType: function (ds) {
    if (view.rev.type !== ds.v) { view.rev.type = ds.v; view.rev.items = []; render(); }
  },
  revPick: function (ds) {
    var r = view.rev, i = r.items.indexOf(ds.v);
    if (r.type === 'kata') r.items = [ds.v];
    else if (i >= 0) r.items.splice(i, 1);
    else if (r.items.length < REV_MAX_KIHONS) r.items.push(ds.v);
    render();
  },
  revStart: function () { go({ name: 'revRun', rev: view.rev }); },
  revBack: function () { go({ name: 'revNew', rev: view.rev }); },
  revEnd: function () { go({ name: 'revEnd', rev: view.rev }); },
  revResume: function () { go({ name: 'revRun', rev: view.rev }); },
  revNote: function (ds) { view.rev.note = +ds.v; render(); },
  revSave: function () {
    var r = view.rev;
    state.revisions = state.revisions || [];
    state.revisions.push({ date: new Date().toISOString(), type: r.type, items: r.items, note: r.note, comment: r.comment || '' });
    saveState();
    go({ name: 'home' });
  },
  reset: function () {
    var b = document.getElementById('reset');
    if (resetArmed) {
      clearTimeout(resetArmed); resetArmed = null;
      state = { s: {}, revisions: state.revisions }; saveState(); render();
      return;
    }
    b.textContent = 'Appuie encore pour confirmer';
    b.classList.add('primary');
    resetArmed = setTimeout(function () {
      resetArmed = null;
      b.textContent = 'Réinitialiser la progression du plan';
      b.classList.remove('primary');
    }, 3000);
  }
};

app.addEventListener('click', function (e) {
  var el = e.target.closest('[data-a]');
  if (el && actions[el.dataset.a]) actions[el.dataset.a](el.dataset);
});
app.addEventListener('input', function (e) {
  var id = e.target.dataset && e.target.dataset.notes;
  if (id) { ss(id).notes = e.target.value; saveState(); }
  if (e.target.id === 'revcomment') view.rev.comment = e.target.value;
});

render();
