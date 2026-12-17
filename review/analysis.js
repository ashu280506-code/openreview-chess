// analysis.js — turns raw Stockfish output into a chess.com-style review.
// Pure logic, no page code, so it can be tested on its own.
//
// Input: `positions` = one entry per position in the game (start position first):
//   { fen, lines: [{type:'cp'|'mate', value, pv:[uci...]}, ...second best], move: {san, uci, ...} | null }
// Output: per-move labels, accuracy, counts, game rating, phase stats, coach line, explanations.

import { Chess } from '../lib/chess.js';

// ---------- tunable settings (tuned against real chess.com reviews) ----------
export const P = {
  K: 0.0045,           // steepness of the "win chance" curve
  best: 0.05,          // win% lost below this = Best (if not engine's top move)
  exc: 3,              // < 3%   Excellent
  good: 5,             // < 5%   Good
  inacc: 9,            // < 9%   Inaccuracy
  mist: 24,            // < 24%  Mistake, above = Blunder
  great: 14,           // 2nd best move must be this much worse for "Great"
  missGain: 20,        // how big the chance must be for a "Miss"
  bookMax: 5,          // a move that loses this much is never "book"
  accK: 0.0045,        // win-chance curve used for accuracy
  accA: 103.1668, accB: 0.08, accC: 3.1669, // per-move accuracy curve
  accHarm: 0.2,        // mix of harmonic mean (punishes mistakes) and normal mean
  accFloor: 10,        // lowest per-move accuracy used in the harmonic mean
  accSpread: 1.5,      // chess.com separates the two players more than a plain average does
};

export const LABELS = ['brilliant', 'great', 'book', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'];
export const LABEL_TEXT = {
  brilliant: 'brilliant', great: 'a great move', book: 'a book move', best: 'best', excellent: 'excellent',
  good: 'good', inaccuracy: 'an inaccuracy', mistake: 'a mistake', miss: 'a miss', blunder: 'a blunder', forced: 'forced',
};

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

// ---------- basic maths ----------
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-P.K * cp)) - 1);
// accuracy of one move, using its own win-chance curve
export function moveAcc(m) {
  if (m.label === 'book' || m.label === 'forced') return 100;
  const s = m.color === 'w' ? 1 : -1;
  const w = (cp) => 50 + 50 * (2 / (1 + Math.exp(-P.accK * cp)) - 1);
  return moveAccuracy(Math.max(0, w(s * m.evalBefore) - w(s * m.evalAfter)));
}
export const moveAccuracy = (loss) => Math.max(0, Math.min(100, P.accA * Math.exp(-P.accB * loss) - P.accC));

// Engine score (from side-to-move view) -> White's view in centipawns. Mates become ±(10000 - distance).
export function toWhite(line, fen) {
  const stm = fen.split(' ')[1] === 'w' ? 1 : -1;
  if (!line) return 0;
  if (line.type === 'mate') {
    if (line.value === 0) return -stm * 10000;
    return stm * (line.value > 0 ? 10000 - line.value : -10000 - line.value);
  }
  return stm * line.value;
}
const isMateScore = (cp) => Math.abs(cp) > 9000;
const mateIn = (cp) => 10000 - Math.abs(cp);

// Evaluation of a position from White's view, also handling game-over positions.
export function positionEval(pos) {
  const g = new Chess(pos.fen);
  if (g.isCheckmate()) return g.turn() === 'w' ? -10000 : 10000;
  if (g.isDraw() || g.isStalemate()) return 0;
  return toWhite(pos.lines[0], pos.fen);
}

// Human-friendly eval text, like chess.com: "+1.06", "-0.12", "M3"
export function evalText(cp) {
  if (isMateScore(cp)) {
    const n = mateIn(cp);
    if (n === 0) return cp > 0 ? '1-0' : '0-1';
    return (cp > 0 ? '' : '-') + 'M' + n;
  }
  const v = cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}

// ---------- opening book ----------
const bookKey = (fen) => fen.split(' ').slice(0, 2).join(' ');
export function makeBook(data) {
  const names = new Map(Object.entries(data.names));
  const all = new Set([...names.keys(), ...data.positions]);
  return { has: (fen) => all.has(bookKey(fen)), name: (fen) => names.get(bookKey(fen)) || null };
}

// ---------- material helpers ----------
function material(fen, color) {
  let s = 0;
  for (const ch of fen.split(' ')[0]) {
    const l = ch.toLowerCase();
    if (VAL[l] !== undefined && (ch === l) === (color === 'b')) s += VAL[l];
  }
  return s;
}
function nonPawnMaterial(fen) {
  let s = 0;
  for (const ch of fen.split(' ')[0]) { const l = ch.toLowerCase(); if ('nbrq'.includes(l)) s += VAL[l]; }
  return s;
}

// Biggest piece the side to move in `fen` can grab "for free" (sacrificed / hanging material).
function biggestHanging(fen) {
  const g = new Chess(fen);
  let best = 0, square = null;
  for (const m of g.moves({ verbose: true })) {
    if (!m.captured) continue;
    const gain = VAL[m.captured];
    // is the captured square defended by the other side? (check by making the capture)
    g.move(m);
    const defended = g.moves({ verbose: true }).some((r) => r.to === m.to);
    g.undo();
    const net = defended ? gain - VAL[m.piece] : gain;
    if (net > best) { best = net; square = m.to; }
  }
  return { gain: best, square };
}

// Play out the engine's line for a few moves and count who wins material.
function pvMaterialSwing(fen, pv, plies = 6) {
  const g = new Chess(fen);
  const me = g.turn();
  const start = material(fen, me) - material(fen, me === 'w' ? 'b' : 'w');
  let firstCapture = null;
  for (const uci of pv.slice(0, plies)) {
    try {
      const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (m.captured && !firstCapture) firstCapture = m;
    } catch { break; }
  }
  const f = g.fen();
  const end = material(f, me) - material(f, me === 'w' ? 'b' : 'w');
  return { swing: end - start, firstCapture };
}

function uciToSan(fen, uci) {
  try { const g = new Chess(fen); return g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; }
  catch { return uci; }
}

// ---------- the main classification ----------
export function classify(positions, book) {
  const moves = [];
  const n = positions.length - 1;
  const evals = positions.map(positionEval);

  // book moves: everything up to the last position found in the opening book (transpositions allowed)
  let lastBook = -1, opening = null;
  if (book) {
    for (let i = 1; i <= Math.min(n, 30); i++) {
      if (book.has(positions[i].fen)) { lastBook = i; opening = book.name(positions[i].fen) || opening; }
    }
  }

  let bookOver = false;
  for (let i = 0; i < n; i++) {
    const p = positions[i], q = positions[i + 1];
    const mover = p.fen.split(' ')[1];
    const sign = mover === 'w' ? 1 : -1;
    const bestCp = evals[i], afterCp = evals[i + 1];
    const wBefore = winPct(sign * bestCp), wAfter = winPct(sign * afterCp);
    const loss = Math.max(0, wBefore - wAfter);
    const legal = new Chess(p.fen).moves().length;
    const isTop = p.lines[0] && p.lines[0].pv[0] === p.move.uci;
    let label;

    if (i + 1 <= lastBook && !bookOver && loss < P.bookMax) label = 'book';
    else if (legal === 1) label = 'forced';
    else if (isMateScore(sign * bestCp) && sign * bestCp < 0 && isMateScore(sign * afterCp) && sign * afterCp < 0) {
      // already getting mated: only judge how much faster the mate comes
      label = isTop || mateIn(afterCp) >= mateIn(bestCp) - 1 ? 'best' : 'mistake';
      if (mateIn(afterCp) >= mateIn(bestCp) - 1 && !isTop) label = 'good';
    } else if (isMateScore(sign * bestCp) && sign * bestCp > 0 && isMateScore(sign * afterCp) && sign * afterCp > 0) {
      // has a forced mate and keeps it: fine, slower mates are just "excellent"/"good"
      const d = mateIn(afterCp) - (mateIn(bestCp) - 1);
      label = isTop || d <= 0 ? 'best' : d <= 2 ? 'excellent' : 'good';
    } else {
      if (isTop || loss < P.best) label = 'best';
      else if (loss < P.exc) label = 'excellent';
      else if (loss < P.good) label = 'good';
      else if (loss < P.inacc) label = 'inaccuracy';
      else if (loss < P.mist) label = 'mistake';
      else label = 'blunder';
      // a missed forced mate is never better than a mistake... unless the position is still totally winning
      if (isMateScore(sign * bestCp) && sign * bestCp > 0 && !isMateScore(sign * afterCp) && wAfter < 90 && ['best', 'excellent', 'good', 'inaccuracy'].includes(label)) label = 'mistake';
    }

    if (label !== 'book') bookOver = true;
    moves.push({
      ply: i, color: mover, san: p.move.san, uci: p.move.uci,
      fenBefore: p.fen, fenAfter: q.fen,
      bestUci: p.lines[0] ? p.lines[0].pv[0] : null,
      bestSan: p.lines[0] ? uciToSan(p.fen, p.lines[0].pv[0]) : null,
      bestPv: p.lines[0] ? p.lines[0].pv : [],
      evalBefore: bestCp, evalAfter: afterCp, wBefore, wAfter, loss, label,
    });
  }

  // second pass: Great, Brilliant and Miss need context from neighbouring moves
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i], p = positions[i];
    const sign = m.color === 'w' ? 1 : -1;
    const prev = moves[i - 1];

    if (m.label === 'best' || m.label === 'excellent') {
      // Brilliant: a real sacrifice (a piece is left hanging) that is still (close to) best
      const hang = biggestHanging(m.fenAfter);
      const g = new Chess(m.fenAfter);
      const capturedNow = (() => { try { const c = new Chess(m.fenBefore).move(m.san); return c.captured ? VAL[c.captured] : 0; } catch { return 0; } })();
      if (hang.gain >= 3 && hang.gain > capturedNow && m.wAfter >= 50 && m.wBefore < 95 && !g.isCheckmate() && !g.inCheck()
          && m.loss < P.exc) {
        // make sure the opponent's best reply really is taking (otherwise it is a "fake" sacrifice the engine won't take)
        m.label = 'brilliant';
      }
    }

    if (m.label === 'best' && p.lines[1] && !(prev && prev.san.includes('x') && m.san.includes('x') && m.uci.slice(2, 4) === prev.uci.slice(2, 4))) {
      const second = winPct(sign * toWhite(p.lines[1], p.fen));
      const swingsGame = m.wBefore - second >= P.great && m.wBefore < 97 && second < 60;
      const punishes = prev && ['mistake', 'blunder'].includes(prev.label) && m.wBefore - second >= P.great * 0.7;
      if (swingsGame || punishes) m.label = 'great';
    }

    // Miss: opponent just made a mistake and we did not punish it
    if (prev && ['mistake', 'blunder', 'miss'].includes(prev.label) && ['inaccuracy', 'mistake', 'blunder'].includes(m.label)) {
      const before = 100 - prev.wBefore;   // our win% before their error
      if (m.wBefore - before >= P.missGain && m.wAfter <= before + 5) m.label = 'miss';
    }
  }

  return { moves, evals, opening: opening ? { eco: opening.split('|')[0], name: opening.split('|')[1] } : null, lastBook };
}

// ---------- accuracy per player ----------
export function accuracy(moves, color) {
  const ms = moves.filter((m) => m.color === color);
  if (!ms.length) return 100;
  const acc = ms.map(moveAcc);
  const mean = acc.reduce((a, b) => a + b, 0) / acc.length;
  const harm = acc.length / acc.reduce((a, b) => a + 1 / Math.max(b, P.accFloor), 0);
  return Math.max(0, Math.min(100, P.accHarm * harm + (1 - P.accHarm) * mean));
}

export function counts(moves, color) {
  const c = Object.fromEntries(LABELS.map((l) => [l, 0]));
  for (const m of moves) if (m.color === color && c[m.label] !== undefined) c[m.label]++;
  return c;
}

// ---------- game rating (estimated performance, rounded to 50 like chess.com) ----------
// Two styles:
//  "realistic" (default): compares your accuracy with what is normal at YOUR rating. An average
//     game for your level gives about your rating, a bad game less, a great game more, and even a
//     perfect game only lifts you ~700-800 points (a 1000 player tops out around 1750).
//  "chesscom": copies chess.com's more generous scoring (fitted on 12 real chess.com Game Ratings).
export const R = { span: 900, mid: 63.3, width: 40, result: 403, a: -2035, b: 34.8, d: 8.1 };
export const RR = { span: 900, width: 30, result: 100 };
// typical accuracy at each rating (rapid/blitz, chess.com-style accuracy)
const TYPICAL = [[400, 64], [800, 70], [1000, 72.5], [1200, 75], [1500, 79], [1800, 83], [2000, 86], [2400, 91], [2800, 95]];
export function typicalAccuracy(elo) {
  if (elo <= TYPICAL[0][0]) return TYPICAL[0][1];
  for (let i = 1; i < TYPICAL.length; i++) {
    const [e1, a1] = TYPICAL[i - 1], [e2, a2] = TYPICAL[i];
    if (elo <= e2) return a1 + ((a2 - a1) * (elo - e1)) / (e2 - e1);
  }
  return TYPICAL[TYPICAL.length - 1][1];
}
export function ratingFromAccuracy(acc, elo, score, style = 'realistic') {
  if (!elo) return null;
  const r = style === 'chesscom'
    ? elo + R.span * Math.tanh((acc - R.mid) / R.width) + R.result * ((score ?? 0.5) - 0.5)
    : elo + RR.span * Math.tanh((acc - typicalAccuracy(elo)) / RR.width) + RR.result * ((score ?? 0.5) - 0.5);
  return Math.round(Math.max(100, Math.min(3200, r)) / 50) * 50;
}
export function gameRating(moves, color, info = {}) {
  const acc = info.accuracy ?? gameAccuracies(moves)[color];
  const elo = +(info.elo || 0);
  const res = info.result;
  const score = res === '1/2-1/2' ? 0.5 : res === '1-0' ? (color === 'w' ? 1 : 0) : res === '0-1' ? (color === 'b' ? 1 : 0) : 0.5;
  const fromElo = ratingFromAccuracy(acc, elo, score, info.style);
  if (fromElo) return fromElo;
  // no rating known (e.g. a pasted PGN without ratings): older formula based on accuracy and game length
  const ms = moves.filter((m) => m.color === color).length || 1;
  const r = R.a + R.b * acc + R.d * Math.min(ms, 60);
  return Math.round(Math.max(100, Math.min(3200, r)) / 50) * 50;
}

// ---------- phases: opening / middlegame / endgame accuracy ----------
export function phaseOf(fen, ply, lastBook) {
  if (nonPawnMaterial(fen) <= 26) return 'endgame';
  if (ply <= Math.max(lastBook + 8, 16)) return 'opening';
  return 'middlegame';
}
export function phaseStats(moves, color, lastBook) {
  const groups = { opening: [], tactics: [], strategy: [], endgame: [] };
  for (const m of moves) {
    if (m.color !== color) continue;
    const ph = phaseOf(m.fenBefore, m.ply, lastBook);
    const a = moveAcc(m);
    if (ph === 'opening') groups.opening.push(a);
    if (ph === 'endgame') groups.endgame.push(a);
    // tactical moment = big gap between best move and the rest, or something hanging
    const tactical = Math.abs(m.wBefore - (100 - (moves[m.ply - 1] ? moves[m.ply - 1].wBefore : 50))) > 8 || biggestHanging(m.fenBefore).gain >= 2;
    if (ph !== 'opening') (tactical ? groups.tactics : groups.strategy).push(a);
  }
  const out = {};
  for (const [k, arr] of Object.entries(groups)) {
    if (!arr.length) { out[k] = null; continue; }
    const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
    out[k] = avg >= 90 ? 'best' : avg >= 80 ? 'excellent' : avg >= 65 ? 'good' : avg >= 50 ? 'inaccuracy' : 'mistake';
  }
  return out;
}

// ---------- "Explain" text for a move ----------
export function explain(m, positions) {
  const after = positions[m.ply + 1];
  const sign = m.color === 'w' ? 1 : -1;
  const opp = new Chess(m.fenAfter);
  if (opp.isCheckmate()) return 'Checkmate! The game is over.';
  const reply = after && after.lines[0];
  const replyCp = reply ? toWhite(reply, after.fen) : 0;
  const out = [];

  if (['mistake', 'blunder', 'miss', 'inaccuracy'].includes(m.label)) {
    if (reply && isMateScore(replyCp) && sign * replyCp < 0) {
      out.push(`This allows a forced checkmate in ${mateIn(replyCp)} (starting with ${uciToSan(after.fen, reply.pv[0])}).`);
    } else if (reply) {
      const { swing, firstCapture } = pvMaterialSwing(after.fen, reply.pv);
      if (swing >= 2 && firstCapture) out.push(`This loses material: your opponent can win your ${PIECE_NAME[firstCapture.captured]} with ${uciToSan(after.fen, reply.pv[0])}.`);
    }
    if (m.label === 'miss') out.push('Your opponent had just made a mistake, but this move lets the chance slip.');
    const best = pvMaterialSwing(m.fenBefore, m.bestPv);
    if (isMateScore(m.evalBefore) && sign * m.evalBefore > 0) out.push(`${m.bestSan} was a forced checkmate in ${mateIn(m.evalBefore)}.`);
    else if (best.swing >= 2 && best.firstCapture) out.push(`${m.bestSan} was better, winning a ${PIECE_NAME[best.firstCapture.captured]}.`);
    else out.push(`${m.bestSan} was the best move here.`);
  } else if (m.label === 'brilliant') {
    out.push('A brilliant sacrifice! You give up material, but the engine confirms it works.');
  } else if (m.label === 'great') {
    out.push('A great find — this was the only move that keeps the position together (or punishes the mistake).');
  } else if (m.label === 'book') {
    out.push('A known opening move played by strong players.');
  } else {
    const me = pvMaterialSwing(m.fenBefore, [m.uci, ...(reply ? reply.pv : [])]);
    if (opp.inCheck()) out.push('This gives check and keeps the initiative.');
    if (me.swing >= 2 && me.firstCapture) out.push(`This wins a ${PIECE_NAME[me.firstCapture.captured]}.`);
    if (!out.length) out.push(m.label === 'best' ? 'This is the engine\'s top choice.' : `A solid move. ${m.bestSan} was slightly more accurate.`);
  }
  return out.join(' ');
}

// ---------- coach summary line ----------
export function coachLine(result, moves, you, termination = '') {
  const sign = you === 'w' ? 1 : -1;
  const w = moves.map((m) => winPct(sign * m.evalAfter));
  const youWon = (result === '1-0' && you === 'w') || (result === '0-1' && you === 'b');
  const youLost = (result === '1-0' && you === 'b') || (result === '0-1' && you === 'w');
  const c = counts(moves, you);
  const minW = Math.min(...w), early = w.slice(0, Math.min(30, w.length));
  if (/time/i.test(termination) && youLost) return c.brilliant + c.great > 0 ? "The clock ran out, but you had some nice tactics! Let's look at your best moves." : 'The clock ran out. Let\'s see where time could be saved.';
  if (/time/i.test(termination) && youWon) return 'You won on time — let\'s see how the position really stood.';
  if (youWon && minW < 30) return 'What a comeback! You turned a difficult position around.';
  if (youWon && c.brilliant > 0) return 'Brilliant! You found a sacrifice and converted the win.';
  if (youWon && Math.max(...early) > 75 && early.findIndex((x) => x > 75) < 20) return c.great > 0 ? 'You built a lead in the opening then played a tricky tactic!' : 'Good job building a lead and not letting up!';
  if (youWon && c.great > 0) return 'Nice eye! You found a tactic to grow your lead into a win.';
  if (youWon) return 'Well played — you converted your chances into a win.';
  if (youLost && Math.max(...w) > 70) return 'You had a winning position at one point. Let\'s find where it slipped.';
  if (youLost) return 'A tough game. Let\'s review the key moments together.';
  return 'A hard-fought draw. Let\'s look at the critical moments.';
}

// Both players' accuracy. chess.com pulls the two numbers further apart than a plain
// per-player average does (the better player scores higher, the worse one lower).
export function gameAccuracies(moves) {
  const w = accuracy(moves, 'w'), b = accuracy(moves, 'b'), mean = (w + b) / 2;
  const clamp = (x) => Math.max(0, Math.min(100, x));
  return { w: clamp(mean + P.accSpread * (w - mean)), b: clamp(mean + P.accSpread * (b - mean)) };
}

// ---------- everything at once ----------
export function buildReview(positions, book, info = {}) {
  return finishReview(classify(positions, book), info);
}

// Accuracy, counts, Game Rating, phases and coach line from already-labelled moves.
export function finishReview(r, info = {}) {
  const players = {};
  const acc = gameAccuracies(r.moves);
  for (const c of ['w', 'b']) {
    players[c] = {
      accuracy: Math.round(acc[c] * 10) / 10,
      counts: counts(r.moves, c),
      rating: gameRating(r.moves, c, { accuracy: acc[c], elo: info.elo?.[c], result: info.result, style: info.ratingStyle }),
      phases: phaseStats(r.moves, c, r.lastBook),
    };
  }
  const you = info.you || 'w';
  return { ...r, players, coach: coachLine(info.result, r.moves, you, info.termination) };
}

// Merge a deeper second look at some positions into a finished review. Only the moves whose
// position before AND after were re-checked change, so nearby moves are not disturbed.
export function mergeDeep(review, positions, book, deep, info = {}) {
  const idx = new Set(deep.idx);
  const deepPos = positions.map((p, i) => (idx.has(i) ? { ...p, lines: deep.lines[deep.idx.indexOf(i)] } : p));
  const r2 = classify(deepPos, book);
  const moves = review.moves.map((m) => (idx.has(m.ply) && idx.has(m.ply + 1) ? r2.moves[m.ply] : m));
  const evals = review.evals.map((e, i) => (idx.has(i) ? r2.evals[i] : e));
  return finishReview({ moves, evals, opening: review.opening, lastBook: review.lastBook }, info);
}
