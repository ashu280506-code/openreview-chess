// review.js — the review page: loads a game, runs Stockfish on every position, then shows
// the summary screen and the move-by-move review (like chess.com's Game Review).

import { Chess } from '../lib/chess.js';
import { Board } from './board.js';
import { Engine } from './engine.js';
import * as A from './analysis.js';
import { labelIcon, UI, COACH, COLORS } from './icons.js';
import { fetchChessComGame, fetchRecentGames, parsePgn } from './game.js';
import { analysePositions, workerCount, keyPositions } from './runner.js';
import { loadSettings, saveSettings, loadCached, saveCached, getStored, playSound, playClip, soundFor, preloadSounds, fmtClock, esc, DEPTH, SOUND_EVENTS, CLIP_COUNT, DEFAULT_SOUND_MAP } from './util.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);

// ---------- app state ----------
const S = {
  settings: null, book: null, game: null, review: null,
  cur: 0,                 // which position is shown (0 = start, i = after move i)
  view: 'loading',        // loading | summary | review | error
  variation: null,        // free analysis line (your own moves or the "Best" line)
  explain: false, flipped: false, you: 'w', meta: { w: {}, b: {} },
  key: '', autoplay: null, runId: 0,
};
let board, liveEngine = null;

// ---------- start ----------
init().catch(showError);

async function init() {
  S.settings = await loadSettings();
  applySettings();
  $('#backBtn').innerHTML = UI.back; $('#flipBtn').innerHTML = UI.flip; $('#settingsBtn').innerHTML = UI.gear;
  $('#backBtn').onclick = () => showSummary();
  $('#flipBtn').onclick = () => flip();
  $('#settingsBtn').onclick = () => openSettings();
  board = new Board($('#board'), { onMove: onUserMove });
  board.pieceSet = S.settings.pieces;
  board.legalFor = legalTargets;
  board.setPosition(new Chess().fen());
  bindKeys();
  sizeBoard();
  window.addEventListener('resize', () => { sizeBoard(); renderGraph(); });
  preloadSounds(S.settings.soundSet, S.settings.soundMap);

  renderLoading('Loading game…');
  const bookData = await fetch('../data/openings.json').then((r) => r.json());
  S.book = A.makeBook(bookData);

  const pgn = await loadPgnFromParams();
  S.game = parsePgn(pgn);
  const h = S.game.headers;
  S.meta.w = { name: h.White || 'White', rating: h.WhiteElo || '' };
  S.meta.b = { name: h.Black || 'Black', rating: h.BlackElo || '' };
  decideYou();
  loadAvatars();
  document.title = `${S.meta.w.name} vs ${S.meta.b.name} — OpenReview Chess`;
  S.key = params.get('id') || gameKey(pgn, h);
  await analyse(S.settings.depthMode);
}

async function loadPgnFromParams() {
  if (params.get('id')) {
    renderLoading('Fetching the game from chess.com…');
    const g = await fetchChessComGame(params.get('id'), params.get('type') || 'live');
    if (g.white?.username) S.meta.wApi = g.white;
    if (g.black?.username) S.meta.bApi = g.black;
    S.ccAcc = g.accuracies;   // present only if someone already reviewed this game on chess.com
    return g.pgn;
  }
  if (params.get('pgnKey')) {
    const p = await getStored('pgn:' + params.get('pgnKey'));
    if (p) return p;
    const ss = sessionStorage.getItem('pgn:' + params.get('pgnKey'));
    if (ss) return ss;
    throw new Error('The pasted game could not be found. Please paste it again.');
  }
  if (params.get('user')) {
    renderLoading('Finding your latest game…');
    const games = await fetchRecentGames(params.get('user'), 1);
    if (!games.length) throw new Error('No games found for ' + params.get('user'));
    S.ccAcc = games[0].accuracies || null;
    return games[0].pgn;
  }
  if (params.get('demo')) return fetch('../data/demo.pgn').then((r) => r.text());
  throw new Error('No game selected. Open a game on chess.com and click "Free Review", or use the toolbar button.');
}

function gameKey(pgn, h) {
  const m = (h.Link || h.Site || '').match(/(\d{6,})/);
  if (m) return m[1];
  let x = 0; for (const c of pgn.replace(/\{[^}]*\}/g, '')) x = (x * 31 + c.charCodeAt(0)) | 0;
  return 'pgn' + (x >>> 0).toString(36);
}

function decideYou() {
  const u = (S.settings.username || params.get('me') || '').toLowerCase();
  if (u && S.meta.b.name.toLowerCase() === u) S.you = 'b';
  else S.you = 'w';
  S.flipped = S.you === 'b';
  board.setFlipped(S.flipped);
}

async function loadAvatars() {
  for (const c of ['w', 'b']) {
    const name = S.meta[c].name;
    if (!name || !/^[\w-]+$/.test(name)) continue;
    try {
      const p = await fetch(`https://api.chess.com/pub/player/${name.toLowerCase()}`).then((r) => (r.ok ? r.json() : null));
      if (p?.avatar) { S.meta[c].avatar = p.avatar; renderPlayers(); if (S.view === 'summary') showSummary(); }
    } catch { /* no avatar, show a letter */ }
  }
}

// Board size in whole pixels: fractional sizes make pieces and lines look blurry.
function sizeBoard() {
  const narrow = innerWidth < 1000;
  let sq = narrow ? Math.min((innerWidth - 80) / 8, 72) : Math.min((innerHeight - 172) / 8, (innerWidth - 560) / 8);
  sq = Math.max(36, Math.floor(sq));
  document.documentElement.style.setProperty('--sq', sq + 'px');
  document.documentElement.style.setProperty('--badge', Math.round(sq * 0.4) + 'px');
}
const pieceUrl = (code) => `../pieces/${S.settings.pieces}/${code}.svg`;

// ---------- running the engine over the whole game ----------
const DEEP_CHECK_DEPTH = 24;

async function analyse(mode) {
  const runId = ++S.runId;
  const depth = DEPTH[mode] || DEPTH.quick;
  const cacheKey = `rev:${S.key}:${depth}`;
  const positions = S.game.positions;
  let cached = await loadCached(cacheKey);
  if (!(cached && cached.length === positions.length)) {
    S.view = 'loading';
    renderAnalysing(mode, 0);
    // Maybe the extension is already analysing this game in the background (it starts as soon
    // as a chess.com game ends). If so, wait for that instead of starting again.
    cached = await waitForBackgroundJob(cacheKey, depth, positions.length, mode, runId);
  }
  if (runId !== S.runId) return;
  if (cached && cached.length === positions.length) {
    cached.forEach((lines, i) => (positions[i].lines = lines));
  } else {
    const started = performance.now();
    const ok = await analysePositions(positions, {
      depth, workers: workerCount(S.settings.cpu), book: S.book, maxtime: mode === 'deep' ? 6000 : 4000,
      shouldStop: () => runId !== S.runId,
      onProgress: (done, total, i) => {
        S.cur = i; showPosition({ quiet: true });
        const secs = (performance.now() - started) / 1000;
        renderAnalysing(mode, done / total, done > 3 ? (secs / done) * (total - done) : null);
      },
    });
    if (!ok || runId !== S.runId) return;
    saveCached(cacheKey, positions.map((p) => p.lines));
  }
  S.depth = depth; S.mode = mode;
  const elo = { w: parseInt(S.game.headers.WhiteElo) || null, b: parseInt(S.game.headers.BlackElo) || null };
  S.elo = elo;
  S.review = A.buildReview(positions, S.book, reviewInfo());
  const deep = await loadCached(`deep:${S.key}:${depth}`);
  if (deep) applyDeep(deep);
  applyChessComAccuracy();
  S.cur = 0;
  showSummary();
  if (!deep) deepCheck(runId, depth);
}

function reviewInfo() {
  return { you: S.you, result: S.game.headers.Result, termination: S.game.headers.Termination, elo: S.elo, ratingStyle: S.settings.ratingStyle };
}

// If chess.com already has accuracy numbers for this game (public data), show those exact numbers.
function applyChessComAccuracy() {
  if (S.ccAcc && typeof S.ccAcc.white === 'number' && typeof S.ccAcc.black === 'number') {
    S.review.players.w.accuracy = S.ccAcc.white; S.review.players.b.accuracy = S.ccAcc.black;
    S.review.accFromChessCom = true;
    recomputeRatings();
  }
}

function applyDeep(deep) {
  S.review = A.mergeDeep(S.review, S.game.positions, S.book, deep, reviewInfo());
  deep.idx.forEach((i, k) => (S.game.positions[i].lines = deep.lines[k]));
}

// Wait for the background analysis (if one is running for this game) and return its result.
async function waitForBackgroundJob(cacheKey, depth, total, mode, runId) {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
  const jobKey = `job:${S.key}:${depth}`;
  const fresh = (j) => j && Date.now() - j.ts < 15000;
  let job = (await chrome.storage.local.get(jobKey))[jobKey];
  if (!fresh(job)) return null;
  return new Promise((resolve) => {
    let timer;
    const check = async () => {
      if (runId !== S.runId) return finish(null);
      const r = await chrome.storage.local.get([jobKey, cacheKey]);
      if (r[cacheKey]) return finish(r[cacheKey]);
      job = r[jobKey];
      if (!fresh(job)) return finish(null);          // background job stopped: do it ourselves
      renderAnalysing(mode, job.done / Math.max(1, job.total), null);
      timer = setTimeout(check, 400);
    };
    const finish = (v) => { clearTimeout(timer); resolve(v); };
    check();
  });
}

// After the review is shown: take a much deeper look at the key moments in the background.
async function deepCheck(runId, depth) {
  const idx = keyPositions(S.review);
  if (!idx.length) return;
  const copy = S.game.positions.map((p) => ({ fen: p.fen, move: p.move, lines: p.lines }));
  setDeepStatus(0, idx.length);
  const ok = await analysePositions(copy, {
    depth: DEEP_CHECK_DEPTH, workers: 2, maxtime: 8000, indices: idx, light: false,
    shouldStop: () => runId !== S.runId,
    onProgress: (done, total) => setDeepStatus(done, total),
  });
  if (!ok || runId !== S.runId) { setDeepStatus(null); return; }
  const deep = { idx, lines: idx.map((i) => copy[i].lines) };
  saveCached(`deep:${S.key}:${depth}`, deep);
  applyDeep(deep);
  applyChessComAccuracy();
  setDeepStatus('done');
  if (S.view === 'summary') showSummary();
  else if (S.view === 'review') { renderMoveList(); showPosition({ quiet: true }); }
}

function setDeepStatus(done, total) {
  const el = $('#deepStatus');
  if (!el) return;
  if (done === null) { el.textContent = ''; return; }
  if (done === 'done') { el.textContent = `✓ Key moves double-checked at depth ${DEEP_CHECK_DEPTH}`; el.className = 'deep done'; setTimeout(() => { el.textContent = ''; }, 6000); return; }
  el.textContent = `Deep check of key moves: ${done}/${total}`;
  el.className = 'deep';
}

function recomputeRatings() {
  if (!S.review) return;
  for (const c of ['w', 'b']) S.review.players[c].rating = A.gameRating(S.review.moves, c, { accuracy: S.review.players[c].accuracy, elo: S.elo?.[c], result: S.game.headers.Result, style: S.settings.ratingStyle });
}

// ---------- views ----------
function renderLoading(text) {
  S.view = 'loading';
  $('#backBtn').classList.add('hidden');
  $('#view').innerHTML = `${coachHtml(`<div>${esc(text)}</div>`)}`;
}

function renderAnalysing(mode, frac, etaSecs = null) {
  const total = S.game.positions.length - 1;
  if (!$('#analysing')) {
    $('#view').innerHTML = `${coachHtml('<div>Analysing your game with Stockfish… This runs on your own computer.</div>')}
      <div class="loading" id="analysing">
        <div class="progress"><div></div></div>
        <div class="small-note" id="progText"></div>
        <div class="seg" id="modeSeg">
          <button data-m="quick">Quick<small>depth ${DEPTH.quick} · faster</small></button>
          <button data-m="deep">Deep<small>depth ${DEPTH.deep} · more accurate</small></button>
        </div>
      </div>`;
    $('#modeSeg').querySelectorAll('button').forEach((b) => (b.onclick = () => {
      if (b.dataset.m === mode) return;
      S.settings.depthMode = b.dataset.m; saveSettings(S.settings);
      analyse(b.dataset.m);
    }));
  }
  $('#modeSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
  $('#analysing .progress div').style.width = `${Math.round(frac * 100)}%`;
  const eta = etaSecs == null ? '' : etaSecs < 5 ? ' · almost done' : ` · about ${Math.ceil(etaSecs)}s left`;
  $('#progText').textContent = `Move ${Math.min(total, Math.round(frac * total))} of ${total}${eta}`;
}

function coachHtml(inner) {
  return `<div class="coach"><div class="owl">${COACH}</div><div class="bubble">${inner}</div></div>`;
}

function avatarHtml(c, cls = 'avatar') {
  const m = S.meta[c];
  return `<div class="${cls}${cls === 'pav' && c === S.you && S.settings.username ? ' you' : ''}">${m.avatar ? `<img src="${esc(m.avatar)}" alt="">` : esc((m.name || '?')[0].toUpperCase())}</div>`;
}

function showSummary() {
  stopAutoplay();
  S.view = 'summary'; S.variation = null;
  $('#backBtn').classList.add('hidden');
  const R = S.review, P = R.players;
  const rows = A.LABELS.map((l) => `<tr><td>${l[0].toUpperCase() + l.slice(1)}</td>
      <td class="c" style="color:${COLORS[l]}">${P.w.counts[l]}</td><td class="ico">${labelIcon(l, 30)}</td>
      <td class="c" style="color:${COLORS[l]}">${P.b.counts[l]}</td></tr>`).join('');
  const phase = (k, name) => `<tr><td>${name}</td><td class="c">${P.w.phases[k] ? labelIcon(P.w.phases[k], 28) : '<span style="color:#777">–</span>'}</td><td></td>
      <td class="c">${P.b.phases[k] ? labelIcon(P.b.phases[k], 28) : '<span style="color:#777">–</span>'}</td></tr>`;
  const op = R.opening ? `${esc(R.opening.name)} <span style="opacity:.7">(${esc(R.opening.eco)})</span>` : '';
  $('#view').innerHTML = `
    ${coachHtml(`<div>${esc(R.coach)}</div>`)}
    <div class="graph" id="graph"></div>
    <div class="scroll">
      <table class="sum-table">
        <tr class="players-row"><td>Players</td><td class="c"><div class="pname">${esc(S.meta.w.name)}</div>${avatarHtml('w', 'pav')}</td><td></td>
          <td class="c"><div class="pname">${esc(S.meta.b.name)}</div>${avatarHtml('b', 'pav')}</td></tr>
        <tr><td>Accuracy${R.accFromChessCom ? '<div style="font-size:11px;color:#a5a29d;font-weight:400">from chess.com</div>' : ''}</td><td class="c"><span class="box w">${P.w.accuracy.toFixed(1)}</span></td><td></td><td class="c"><span class="box b">${P.b.accuracy.toFixed(1)}</span></td></tr>
        <tr class="sep"><td colspan="4"></td></tr>
        ${rows}
        <tr class="sep"><td colspan="4"></td></tr>
        <tr><td>Game Rating</td><td class="c"><span class="box w">${P.w.rating}</span></td><td></td><td class="c"><span class="box b">${P.b.rating}</span></td></tr>
      </table>
      ${op ? `<div class="opening-name">📖 ${op}</div>` : ''}
      <div class="section-title">Advanced Stats</div>
      <table class="sum-table">${phase('opening', 'Opening')}${phase('tactics', 'Tactics')}${phase('strategy', 'Strategy')}${phase('endgame', 'Endgame')}</table>
      <div class="small-note">Analysed with Stockfish 18 Lite at depth ${S.depth} on your computer.
        ${S.mode === 'quick' ? '<a id="goDeep">Run a deeper analysis</a>' : '<a id="goQuick">Run a quick analysis</a>'}</div>
    </div>
    <button class="bigbtn" id="startBtn">Start Review</button>`;
  $('#startBtn').onclick = () => startReview();
  $('#goDeep') && ($('#goDeep').onclick = () => { S.settings.depthMode = 'deep'; saveSettings(S.settings); analyse('deep'); });
  $('#goQuick') && ($('#goQuick').onclick = () => { S.settings.depthMode = 'quick'; saveSettings(S.settings); analyse('quick'); });
  renderGraph();
  showPosition({ quiet: true });
}

function sfx(kind) { if (S.settings.sound) playSound(kind, S.settings.soundSet, S.settings.soundMap); }

function startReview(at = 1) {
  sfx('start');
  S.view = 'review'; S.explain = false; S.variation = null;
  $('#backBtn').classList.remove('hidden');
  $('#view').innerHTML = `
    <div class="coach"><div class="owl">${COACH}</div><div class="bubble" id="bubble"></div></div>
    <div class="btnrow" id="btns"></div>
    <div class="moves" id="moves"></div>
    <div class="graph" id="graph"></div>
    <div class="controls">
      <button id="cFirst" title="Start (↑)">${UI.first}</button><button id="cPrev" title="Back (←)">${UI.prev}</button>
      <button id="cPlay" title="Play">${UI.play}</button><button id="cNext" title="Forward (→)">${UI.next}</button>
      <button id="cLast" title="End (↓)">${UI.last}</button>
    </div>`;
  $('#cFirst').onclick = () => go(0); $('#cPrev').onclick = () => step(-1);
  $('#cNext').onclick = () => step(1); $('#cLast').onclick = () => go(S.game.positions.length - 1);
  $('#cPlay').onclick = () => toggleAutoplay();
  renderMoveList();
  go(Math.min(at, S.game.positions.length - 1));
}

// ---------- showing a position (board, eval bar, players, bubble) ----------
function currentFen() {
  const v = S.variation;
  if (v) return v.idx === 0 ? S.game.positions[v.base].fen : v.moves[v.idx - 1].fen;
  return S.game.positions[S.cur].fen;
}

function showPosition({ quiet = false } = {}) {
  const fen = currentFen();
  board.setPosition(fen, { animate: !quiet && S.view === 'review' });
  decorateBoard();
  renderEvalBar();
  renderPlayers();
  if (S.view === 'review') { renderBubble(); renderButtons(); markMoveList(); renderGraph(); }
  else if (S.view === 'summary') renderGraph();
}

function decorateBoard() {
  const R = S.review;
  let highlight = null, arrows = [];
  if (S.variation) {
    const v = S.variation;
    const mv = v.idx > 0 ? v.moves[v.idx - 1] : null;
    if (mv) highlight = { from: mv.from, to: mv.to, label: v.fromBest && v.idx === 1 ? 'best' : null };
    const top = v.lines?.[0];
    if (top && S.settings.arrows) arrows.push({ from: top.pv[0].slice(0, 2), to: top.pv[0].slice(2, 4), kind: 'blue' });
  } else if (S.cur > 0) {
    const p = S.game.positions[S.cur - 1].move;
    const m = R && S.view !== 'loading' ? R.moves[S.cur - 1] : null;
    highlight = { from: p.from, to: p.to, label: m ? m.label : null };
    if (m && S.settings.arrows && S.view === 'review' && m.bestUci && m.bestUci !== m.uci && !['best', 'book', 'forced', 'brilliant', 'great'].includes(m.label)) {
      arrows.push({ from: m.bestUci.slice(0, 2), to: m.bestUci.slice(2, 4), kind: 'best' });
    }
  }
  board.decorate({ highlight, arrows });
}

function evalNow() {
  if (S.variation) return S.variation.liveCp ?? null;
  const p = S.game.positions[S.cur];
  if (!p.lines.length && !new Chess(p.fen).isGameOver()) return null;
  return A.positionEval(p);
}

// Like chess.com's bar: straight-line scale, +4 pawns (or more) fills 95% of the bar.
function barPct(cp) { return Math.max(5, Math.min(95, 50 + (cp / 100) * 11.25)); }

function renderEvalBar() {
  const bar = $('#evalbar');
  bar.classList.toggle('flipped', S.flipped);
  const cp = evalNow();
  if (cp === null) return;
  const mate = Math.abs(cp) > 9000;
  let pct = mate ? (cp > 0 ? 100 : 0) : barPct(cp);
  const g = new Chess(currentFen());
  if (g.isCheckmate()) pct = g.turn() === 'w' ? 0 : 100;
  bar.querySelector('.fill').style.height = pct + '%';
  const num = bar.querySelector('.num');
  num.textContent = g.isCheckmate() ? (g.turn() === 'w' ? '0-1' : '1-0') : mate ? 'M' + (10000 - Math.abs(cp)) : (Math.floor(Math.abs(cp) / 10) / 10).toFixed(1);
  num.className = 'num ' + (cp >= 0 ? 'wside' : 'bside');
}

const START_COUNT = { p: 8, n: 2, b: 2, r: 2, q: 1 };
function renderPlayers() {
  const fen = currentFen();
  const cnt = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) { const l = ch.toLowerCase(); if (cnt.w[l] !== undefined) cnt[ch === l ? 'b' : 'w'][l]++; }
  const val = { p: 1, n: 3, b: 3, r: 5, q: 9 };
  const mat = (c) => Object.entries(cnt[c]).reduce((s, [k, v]) => s + v * val[k], 0);
  const side = (c) => {
    const o = c === 'w' ? 'b' : 'w';
    let imgs = '';
    for (const k of ['p', 'b', 'n', 'r', 'q']) for (let i = 0; i < Math.max(0, START_COUNT[k] - cnt[o][k]); i++) imgs += `<img src="${pieceUrl(o + k.toUpperCase())}">`;
    const adv = mat(c) - mat(o);
    // clock: time left after this player's last move
    const ply = S.variation ? S.variation.base : S.cur;
    let clock = S.game.timeControl.base;
    for (let i = 0; i < ply; i++) if (S.game.positions[i].move.color === c && S.game.clocks[i] !== undefined) clock = S.game.clocks[i];
    const turn = new Chess(fen).turn() === c;
    const m = S.meta[c];
    return `${avatarHtml(c)}<div class="who"><div class="name">${esc(m.name)} <span class="rating">${m.rating ? '(' + esc(m.rating) + ')' : ''}</span></div>
      <div class="caps">${imgs}${adv > 0 ? `<span class="adv">+${adv}</span>` : ''}</div></div>
      ${clock !== undefined ? `<div class="clock ${turn ? 'active' : ''}">${fmtClock(clock)}</div>` : ''}`;
  };
  const bottom = S.flipped ? 'b' : 'w', top = bottom === 'w' ? 'b' : 'w';
  $('#pTop').innerHTML = side(top);
  $('#pBot').innerHTML = side(bottom);
}

function pieceImg(fenBefore, san, list = false) {
  const p = /^[NBRQK]/.test(san) ? san[0] : null;
  if (!p) return '';
  const c = list ? 'w' : fenBefore.split(' ')[1];
  return `<img class="mv-piece fig" src="${pieceUrl(c + p)}" alt="">`;
}

function chip(cp) {
  return `<span class="chip ${cp < 0 ? 'neg' : ''}">${A.evalText(cp)}</span>`;
}

function renderBubble() {
  const el = $('#bubble'); if (!el) return;
  const v = S.variation;
  if (v) {
    const mv = v.idx > 0 ? v.moves[v.idx - 1] : null;
    let head;
    if (v.fromBest && v.idx === 1) head = `${labelIcon('best', 26)}${pieceImg(v.moves[0].fenBefore, mv.san)}<span class="txt">${esc(mv.san)} is best</span>${chip(S.review.moves[v.base].evalBefore)}`;
    else head = `<span class="txt">Analysis${mv ? ' · ' + esc(mv.san) : ''}</span>${v.liveCp !== undefined && v.liveCp !== null ? chip(v.liveCp) : ''}`;
    const lines = (v.lines || []).slice(0, 3).map((l) => {
      const cp = A.toWhite(l, currentFen());
      return `<div><b>${A.evalText(cp)}</b> ${esc(pvToSan(currentFen(), l.pv, 6))}</div>`;
    }).join('');
    const dep = v.lines?.[0]?.depth ? `<div style="font-size:11px;color:#8b8987;margin-top:2px">Engine depth ${v.lines[0].depth} · keeps thinking while you stay here</div>` : '';
    el.innerHTML = `<div class="head">${head}</div><div class="lines">${lines || '<div>Thinking…</div>'}</div>${dep}`;
    return;
  }
  if (S.cur === 0) {
    el.innerHTML = `<div>${esc(S.review.coach)}</div><div class="explain">Press <b>Next</b> or use the → key to go through the game.</div>`;
    return;
  }
  const m = S.review.moves[S.cur - 1];
  const text = m.label === 'forced' ? 'is the only move' : `is ${A.LABEL_TEXT[m.label]}`;
  el.innerHTML = `<div class="head">${labelIcon(m.label, 26)}${pieceImg(m.fenBefore, m.san)}<span class="txt">${esc(m.san)} ${text}</span>${chip(m.evalAfter)}</div>
    ${S.explain ? `<div class="explain">${esc(A.explain(m, S.game.positions))}</div>` : ''}`;
}

function pvToSan(fen, pv, n) {
  const g = new Chess(fen); const out = [];
  for (const u of pv.slice(0, n)) {
    try {
      const num = g.turn() === 'w' ? `${g.moveNumber()}. ` : out.length === 0 ? `${g.moveNumber()}… ` : '';
      out.push(num + g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
    } catch { break; }
  }
  return out.join(' ');
}

function renderButtons() {
  const el = $('#btns'); if (!el) return;
  if (S.variation) {
    el.innerHTML = `<button class="btn green" id="bResume">${UI.resume} Resume</button>`;
    $('#bResume').onclick = () => resume();
    return;
  }
  const m = S.cur > 0 ? S.review.moves[S.cur - 1] : null;
  const showBest = m && m.bestUci && m.bestUci !== m.uci && !['best', 'book', 'forced', 'brilliant', 'great'].includes(m.label);
  const atEnd = S.cur >= S.game.positions.length - 1;
  el.innerHTML = `${m ? `<button class="btn ${S.explain ? 'active' : ''}" id="bExplain">${UI.bulb} Explain</button>` : ''}
    ${showBest ? `<button class="btn" id="bBest">${UI.star} Best</button>` : ''}
    <button class="btn green" id="bNext">${UI.arrow} ${atEnd ? 'Summary' : 'Next'}</button>`;
  $('#bExplain') && ($('#bExplain').onclick = () => { S.explain = !S.explain; renderBubble(); renderButtons(); });
  $('#bBest') && ($('#bBest').onclick = () => showBestLine());
  $('#bNext').onclick = () => (atEnd ? showSummary() : step(1));
}

// icons shown in the move list (only for moves worth noticing, like chess.com)
function listIcon(m) {
  const R = S.review;
  if (['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(m.label)) return m.label;
  if (m.label === 'book' && m.ply === R.lastBook - 1) return 'book';
  const prev = R.moves[m.ply - 1];
  if (m.label === 'best' && prev && ['mistake', 'blunder', 'miss'].includes(prev.label)) return 'best';
  if (m.label === 'best' && new Chess(m.fenAfter).isCheckmate()) return 'best';
  return null;
}

function renderMoveList() {
  const R = S.review, el = $('#moves');
  const spent = S.game.spent;
  const maxT = Math.max(1, ...spent.filter((x) => x != null));
  let html = '';
  for (let i = 0; i < R.moves.length; i += 2) {
    const cell = (m) => {
      if (!m) return '<span></span>';
      const ic = listIcon(m);
      const color = ic && ic !== 'book' ? COLORS[ic] : '';
      return `<span class="mcell" data-ply="${m.ply + 1}">${ic ? labelIcon(ic, 18) : '<span class="slot"></span>'}${pieceImg(m.fenBefore, m.san, true)}<span style="${color ? 'color:' + color : ''}">${esc(m.san)}</span></span>`;
    };
    const t = (k) => (spent[k] != null ? `<i style="width:${Math.max(2, (spent[k] / maxT) * 34)}px"></i>${spent[k].toFixed(1)}s` : '');
    html += `<div class="mrow" data-row="${i}"><span class="no">${i / 2 + 1}.</span>${cell(R.moves[i])}${cell(R.moves[i + 1])}
      <div class="times"><div class="tw">${t(i)}</div><div class="tb">${R.moves[i + 1] ? t(i + 1) : ''}</div></div></div>`;
  }
  const res = S.game.headers.Result;
  if (res && res !== '*') html += `<div class="mrow"><span class="no"></span><span class="mcell" style="cursor:default">${esc(res)}</span></div>`;
  el.innerHTML = html;
  el.onclick = (e) => {
    const c = e.target.closest('.mcell'); if (!c || !c.dataset.ply) return;
    if (c.dataset.var !== undefined) { S.variation.idx = +c.dataset.var; showPosition(); analyseVariation(); return; }
    S.variation = null; S.explain = false; go(+c.dataset.ply);
  };
}

function markMoveList() {
  const el = $('#moves'); if (!el) return;
  el.querySelectorAll('.varrow').forEach((x) => x.remove());
  el.querySelectorAll('.mcell.cur').forEach((x) => x.classList.remove('cur'));
  if (S.variation) {
    const v = S.variation;
    const rowIdx = Math.floor(Math.max(0, v.base - 1) / 2) * 2;
    const row = el.querySelector(`[data-row="${v.base === 0 ? 0 : rowIdx}"]`);
    const g = new Chess(S.game.positions[v.base].fen);
    let html = '';
    v.moves.forEach((mv, k) => {
      const num = g.turn() === 'w' ? `${g.moveNumber()}.` : k === 0 ? `${g.moveNumber()}…` : '';
      g.move(mv.san);
      html += `<span class="mcell ${k + 1 === v.idx ? 'cur' : ''}" data-ply="x" data-var="${k + 1}">${num} ${esc(mv.san)}</span>`;
    });
    const div = document.createElement('div');
    div.className = 'varrow'; div.innerHTML = html;
    row ? row.after(div) : el.prepend(div);
    div.scrollIntoView({ block: 'nearest' });
    return;
  }
  const c = el.querySelector(`.mcell[data-ply="${S.cur}"]`);
  if (c) { c.classList.add('cur'); c.scrollIntoView({ block: 'nearest' }); }
  else if (S.cur === 0) el.scrollTop = 0;
}

// ---------- graph ----------
function renderGraph() {
  const el = $('#graph'); if (!el || !S.review) return;
  const W = el.clientWidth || 400, H = el.clientHeight || 110;
  const ev = S.review.evals, n = ev.length - 1 || 1;
  const y = (cp) => {
    const w = Math.abs(cp) > 9000 ? (cp > 0 ? 98 : 2) : barPct(cp);
    return H - (w / 100) * H;
  };
  const pts = ev.map((cp, i) => [(i / n) * W, y(cp)]);
  const area = `M0 ${H} ` + pts.map(([x, yy]) => `L${x.toFixed(1)} ${yy.toFixed(1)}`).join(' ') + ` L${W} ${H} Z`;
  let dots = '';
  for (const m of S.review.moves) {
    if (!['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(m.label)) continue;
    const [x, yy] = pts[m.ply + 1];
    dots += `<circle cx="${x}" cy="${yy}" r="4" fill="${COLORS[m.label]}" stroke="#262522" stroke-width="1"/>`;
  }
  let marker = '';
  if (S.view === 'review') {
    const at = S.variation ? S.variation.base : S.cur;
    const m = at > 0 ? S.review.moves[at - 1] : null;
    const x = (at / n) * W;
    marker = `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${m ? COLORS[m.label] || '#aaa' : '#aaa'}" stroke-width="2"/>`;
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><path d="${area}" fill="#fff"/><line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#8b8987" stroke-width="1" opacity=".6"/>${marker}${dots}</svg>`;
  el.onclick = (e) => {
    const r = el.getBoundingClientRect();
    const ply = Math.round(((e.clientX - r.left) / r.width) * n);
    if (S.view === 'summary') startReview(ply); else { S.variation = null; go(ply); }
  };
}

// ---------- navigation ----------
function go(i, { sound = true } = {}) {
  const max = S.game.positions.length - 1;
  i = Math.max(0, Math.min(max, i));
  const moved = i !== S.cur;
  const back = i === S.cur - 1;
  // going back: the sound of the move being taken back; otherwise the move that led here
  const mv = !moved ? null : back ? S.game.positions[i].move : i > 0 ? S.game.positions[i - 1].move : null;
  const after = back ? S.game.positions[i + 1].fen : S.game.positions[i].fen;
  S.cur = i; S.explain = false;
  showPosition();
  if (sound && mv) sfx(soundFor(mv.san, back ? null : new Chess(after), mv.color === S.you));
}

function step(d) {
  if (S.variation) {
    const v = S.variation;
    if (d > 0) {
      if (v.idx < v.moves.length) v.idx++;
      else if (v.pv && v.pv.length) { const u = v.pv.shift(); addVariationMove(u.slice(0, 2), u.slice(2, 4), u[4], false); return; }
      else return;
    } else { if (v.idx === 0) return resume(); v.idx--; }
    const mv = d > 0 ? v.moves[v.idx - 1] : v.moves[v.idx];
    showPosition(); analyseVariation();
    if (mv) sfx(soundFor(mv.san, d > 0 ? new Chess(mv.fen) : null, new Chess(mv.fenBefore).turn() === S.you));
    return;
  }
  go(S.cur + d);
}

function toggleAutoplay() {
  if (S.autoplay) return stopAutoplay();
  $('#cPlay').innerHTML = UI.pause;
  S.autoplay = setInterval(() => {
    if (S.cur >= S.game.positions.length - 1 || S.variation) return stopAutoplay();
    step(1);
  }, 1200);
}
function stopAutoplay() {
  if (S.autoplay) clearInterval(S.autoplay);
  S.autoplay = null;
  if ($('#cPlay')) $('#cPlay').innerHTML = UI.play;
}

function flip() { S.flipped = !S.flipped; board.setFlipped(S.flipped); renderEvalBar(); renderPlayers(); }

function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input,select,textarea')) return;
    if (S.view !== 'review') { if (e.key === 'Enter' && S.view === 'summary') startReview(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    else if (e.key === 'ArrowUp' || e.key === 'Home') { e.preventDefault(); S.variation = null; go(0); }
    else if (e.key === 'ArrowDown' || e.key === 'End') { e.preventDefault(); S.variation = null; go(S.game.positions.length - 1); }
    else if (e.key === 'Escape') resume();
    else if (e.key === 'f') flip();
    else if (e.key === ' ') { e.preventDefault(); toggleAutoplay(); }
  });
}

// ---------- free analysis: your own moves + the "Best" line ----------
function legalTargets(sq) {
  if (S.view !== 'review') return [];
  const g = new Chess(currentFen());
  return g.moves({ square: sq, verbose: true }).map((m) => m.to);
}

function onUserMove({ from, to }) {
  const g = new Chess(currentFen());
  const piece = g.get(from);
  const promo = piece && piece.type === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined;
  // playing the actual game move just moves forward in the game
  if (!S.variation) {
    const real = S.game.positions[S.cur].move;
    if (real && real.from === from && real.to === to) { step(1); return; }
  }
  addVariationMove(from, to, promo, true);
}

function addVariationMove(from, to, promotion, byUser) {
  stopAutoplay();
  if (!S.variation) S.variation = { base: S.cur, moves: [], idx: 0, fromBest: false, pv: [] };
  const v = S.variation;
  v.moves = v.moves.slice(0, v.idx);
  if (byUser) v.pv = [];
  const fenBefore = currentFen();
  const g = new Chess(fenBefore);
  let m;
  try { m = g.move({ from, to, promotion }); } catch { return; }
  v.moves.push({ san: m.san, uci: from + to + (promotion || ''), from, to, fen: g.fen(), fenBefore });
  v.idx = v.moves.length;
  v.lines = []; v.liveCp = null;
  showPosition();
  if (S.settings.sound) sfx(soundFor(m.san, g, m.color === S.you));
  analyseVariation();
}

function showBestLine() {
  const m = S.review.moves[S.cur - 1];
  S.variation = { base: S.cur - 1, moves: [], idx: 0, fromBest: true, pv: m.bestPv.slice(1) };
  addVariationMove(m.bestUci.slice(0, 2), m.bestUci.slice(2, 4), m.bestUci[4], false);
}

function resume() {
  if (!S.variation) return;
  liveEngine?.stop();
  S.variation = null;
  showPosition();
}

let liveTimer = null, lastArrow = null;
function analyseVariation() {
  const v = S.variation; if (!v) return;
  const fen = currentFen();
  v.lines = []; v.liveCp = null; lastArrow = null;
  const g = new Chess(fen);
  if (g.isGameOver()) { v.liveCp = g.isCheckmate() ? (g.turn() === 'w' ? -10000 : 10000) : 0; renderBubble(); renderEvalBar(); return; }
  if (!liveEngine) liveEngine = new Engine();
  liveEngine.stop();
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    liveEngine.analyse(fen, {
      depth: 40, multipv: 3,
      onInfo: (lines) => {
        if (!S.variation || currentFen() !== fen) return;
        S.variation.lines = lines;
        S.variation.liveCp = A.toWhite(lines[0], fen);
        renderBubble(); renderEvalBar();
        const top = lines[0]?.pv[0];
        if (top !== lastArrow) { lastArrow = top; decorateBoard(); }
      },
    });
  }, 60);
}

// ---------- settings ----------
function applySettings() {
  document.body.className = `theme-${S.settings.theme}` + (S.settings.coords ? '' : ' no-coords');
}

// Piece styles (all free licences, see pieces/LICENSES.txt). The first one is the default.
const PIECE_SETS = [
  ['maestro', 'Maestro'], ['cardinal', 'Cardinal'], ['fresca', 'Fresca'], ['tatiana', 'Tatiana'], ['staunty', 'Staunty'],
  ['california', 'California'], ['caliente', 'Caliente'], ['gioco', 'Gioco'], ['cooke', 'Cooke'], ['merida', 'Merida'],
  ['cburnett', 'Classic'], ['chessnut', 'Chessnut'], ['icpieces', 'IC Pieces'], ['mpchess', 'MP Chess'], ['pirouetti', 'Pirouetti'],
  ['chessboart', 'Wood Carved'], ['dubrovny', 'Dubrovny'], ['celtic', 'Celtic'], ['spatial', 'Spatial'], ['fantasy', 'Fantasy'],
  ['firi', 'Firi'], ['minimal-warmth', 'Minimal'], ['kiwen-suwi', 'Kiwen-suwi'], ['rhosgfx', 'Toy'], ['pixel', 'Pixel'],
  ['horsey', 'Horsey'], ['anarcandy', 'Anarcandy'], ['shapes', 'Shapes'], ['letter', 'Letters'],
];
let testIdx = 0;
function openSettings() {
  const s = S.settings;
  const themes = { green: ['#ebecd0', '#739552'], brown: ['#f0d9b5', '#b58863'], blue: ['#dee3e6', '#8ca2ad'], gray: ['#d9d9d9', '#8f8f8f'] };
  $('#modal').innerHTML = `<div class="dialog">
    <h2>Settings</h2>
    <label>Board colours <span class="themes">${Object.entries(themes).map(([k, [l, d]]) => `<button data-t="${k}" class="${s.theme === k ? 'on' : ''}" title="${k}"><span style="background:${l}"></span><span style="background:${d}"></span><span style="background:${d}"></span><span style="background:${l}"></span></button>`).join('')}</span></label>
    <div class="setrow"><span>Pieces <b id="pName">${esc((PIECE_SETS.find((x) => x[0] === s.pieces) || PIECE_SETS[0])[1])}</b></span></div>
    <div class="piecegrid">${PIECE_SETS.map(([k, name]) => `<button data-p="${k}" class="${s.pieces === k ? 'on' : ''}" title="${name}">
      <span class="pv"><img src="../pieces/${k}/wK.svg"><img src="../pieces/${k}/wN.svg"><img src="../pieces/${k}/bQ.svg"><img src="../pieces/${k}/bP.svg"></span><span class="nm">${name}</span></button>`).join('')}</div>
    <label>Show coordinates <input type="checkbox" id="sCoords" ${s.coords ? 'checked' : ''}></label>
    <label>Move sounds <span class="soundrow"><select id="sSet"><option value="mine">My sound file</option><option value="free">Free (closest match)</option><option value="recorded">Wooden (recorded)</option><option value="synth">Wooden (soft)</option><option value="custom">sounds/custom folder</option></select>
      <button class="mini" id="sTest" title="Play a test sound">▶</button><input type="checkbox" id="sSound" ${s.sound ? 'checked' : ''}></span></label>
    <div id="sMapWrap" class="soundmap"><button class="linkbtn" id="sMapToggle">Choose which clip plays for each event ▾</button>
      <div id="sMap" hidden>${SOUND_EVENTS.map(([k, name]) => `<div class="smrow"><span>${name}</span>
        <select data-ev="${k}"><option value="0">No sound</option>${Array.from({ length: CLIP_COUNT }, (_, i) => `<option value="${i + 1}">Clip ${i + 1}</option>`).join('')}</select>
        <button class="mini" data-play="${k}" title="Play">▶</button></div>`).join('')}
        <div class="smrow"><span class="muted2">Listen to all clips:</span><span class="cliprow">${Array.from({ length: CLIP_COUNT }, (_, i) => `<button class="mini" data-clip="${i + 1}">${i + 1}</button>`).join('')}</span></div>
        <div class="smrow"><span></span><button class="linkbtn" id="sMapReset">Reset to default</button></div>
      </div></div>
    <label>Show best-move arrows <input type="checkbox" id="sArrows" ${s.arrows ? 'checked' : ''}></label>
    <label>Game Rating style <select id="sRating"><option value="realistic">Realistic (vs. your rating)</option><option value="chesscom">Like chess.com (generous)</option></select></label>
    <label>CPU usage <select id="sCpu"><option value="light">Light (2 cores)</option><option value="balanced">Balanced (half)</option><option value="max">Max (fastest)</option></select></label>
    <label>Analyse automatically when a chess.com game ends <input type="checkbox" id="sAuto" ${s.autoAnalyse ? 'checked' : ''}></label>
    <label>Default analysis <select id="sDepth"><option value="quick">Quick (depth ${DEPTH.quick})</option><option value="deep">Deep (depth ${DEPTH.deep})</option></select></label>
    <label>Your chess.com username <input type="text" id="sUser" value="${esc(s.username)}" placeholder="e.g. ashu2856"></label>
    <div class="btnrow"><button class="btn" id="sCancel">Cancel</button><button class="btn green" id="sSave">Save</button></div>
  </div>`;
  $('#sDepth').value = s.depthMode;
  $('#sRating').value = s.ratingStyle || 'realistic';
  $('#sCpu').value = s.cpu || 'balanced';
  $('#sSet').value = s.soundSet;
  let soundMap = { ...DEFAULT_SOUND_MAP, ...(s.soundMap || {}) };
  const syncMap = () => $('#modal').querySelectorAll('#sMap select').forEach((sel) => (sel.value = String(soundMap[sel.dataset.ev] ?? 0)));
  syncMap();
  const showMap = () => { $('#sMapWrap').hidden = $('#sSet').value !== 'mine'; };
  showMap(); $('#sSet').onchange = showMap;
  $('#sMapToggle').onclick = (e) => { e.preventDefault(); $('#sMap').hidden = !$('#sMap').hidden; };
  $('#modal').querySelectorAll('#sMap select').forEach((sel) => (sel.onchange = () => { soundMap[sel.dataset.ev] = +sel.value; if (+sel.value) playClip(+sel.value); }));
  $('#modal').querySelectorAll('[data-play]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); playSound(b.dataset.play, 'mine', soundMap); }));
  $('#modal').querySelectorAll('[data-clip]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); playClip(+b.dataset.clip); }));
  $('#sMapReset').onclick = (e) => { e.preventDefault(); soundMap = { ...DEFAULT_SOUND_MAP }; syncMap(); };
  $('#sTest').onclick = (e) => { e.preventDefault(); const k = ['move', 'capture', 'check', 'castle', 'checkmate'][(testIdx++) % 5]; playSound(k, $('#sSet').value, soundMap); };
  let pieces = s.pieces;
  $('#modal').querySelectorAll('.piecegrid button').forEach((b) => (b.onclick = (e) => {
    e.preventDefault(); pieces = b.dataset.p;
    $('#modal').querySelectorAll('.piecegrid button').forEach((x) => x.classList.toggle('on', x === b));
    $('#pName').textContent = b.title;
    board.setPieceSet(pieces);
  }));
  $('#modal .piecegrid button.on')?.scrollIntoView({ block: 'nearest' });
  let theme = s.theme;
  $('#modal').querySelectorAll('.themes button').forEach((b) => (b.onclick = (e) => {
    e.preventDefault(); theme = b.dataset.t;
    $('#modal').querySelectorAll('.themes button').forEach((x) => x.classList.toggle('on', x === b));
    document.body.className = `theme-${theme}` + ($('#sCoords').checked ? '' : ' no-coords');
  }));
  $('#modal').classList.add('open');
  const close = () => { $('#modal').classList.remove('open'); applySettings(); board.setPieceSet(S.settings.pieces); };
  $('#sCancel').onclick = close;
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') close(); };
  $('#sSave').onclick = async () => {
    const userChanged = $('#sUser').value.trim() !== s.username;
    Object.assign(s, { theme, pieces, soundSet: $('#sSet').value, soundMap, ratingStyle: $('#sRating').value, cpu: $('#sCpu').value, autoAnalyse: $('#sAuto').checked, coords: $('#sCoords').checked, sound: $('#sSound').checked, arrows: $('#sArrows').checked, depthMode: $('#sDepth').value, username: $('#sUser').value.trim() });
    await saveSettings(s);
    preloadSounds(s.soundSet, s.soundMap);
    recomputeRatings();
    close();
    if (userChanged && S.game) {
      decideYou();
      if (S.review) S.review.coach = A.coachLine(S.game.headers.Result, S.review.moves, S.you, S.game.headers.Termination);
      if (S.view === 'summary') showSummary(); else showPosition();
    } else if (S.view === 'summary') showSummary(); else showPosition({ quiet: true });
    if (S.view === 'review') renderMoveList(), markMoveList();
  };
}

function showError(e) {
  console.error(e);
  S.view = 'error';
  $('#view').innerHTML = `${coachHtml('<div>Something went wrong.</div>')}<div class="error">${esc(e.message || e)}</div>`;
}
