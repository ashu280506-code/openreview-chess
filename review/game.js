// game.js — gets a game's moves from chess.com (public data only) and turns the PGN into positions.

import { Chess } from '../lib/chess.js';

// Find a chess.com game by its ID.
// Step 1: chess.com's game page data tells us the players and date.
// Step 2: the public API's monthly archive for that player contains the full PGN (with clock times).
export async function fetchChessComGame(id, type = 'live') {
  const cb = await fetch(`https://www.chess.com/callback/${type}/game/${id}`).then((r) => {
    if (!r.ok) throw new Error('Could not find this game on chess.com (' + r.status + ')');
    return r.json();
  });
  // Never analyse a game that is still being played (that would break chess.com's fair-play rules).
  if (cb.game && cb.game.isFinished === false) throw new Error('This game is still being played. The review opens once the game has finished.');
  const h = cb.game?.pgnHeaders || {};
  const players = [h.White, h.Black].filter(Boolean);
  const date = (h.Date || '').replace(/\./g, '-');
  const months = new Set();
  if (date) {
    const d = new Date(date + 'T12:00:00Z');
    for (const off of [0, 1, -1]) {
      const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + off, 1));
      months.add(`${x.getUTCFullYear()}/${String(x.getUTCMonth() + 1).padStart(2, '0')}`);
    }
  }
  for (const p of players) for (const m of months) {
    try {
      const arch = await fetch(`https://api.chess.com/pub/player/${p.toLowerCase()}/games/${m}`).then((r) => (r.ok ? r.json() : null));
      const g = arch?.games?.find((x) => x.url && x.url.split('/').pop() === String(id));
      if (g?.pgn) return { pgn: g.pgn, white: g.white, black: g.black, url: g.url, accuracies: g.accuracies || null };
    } catch { /* try next */ }
  }
  // Fallback: rebuild the moves from chess.com's compact move code (no clock times in this case)
  if (cb.game?.moveList) {
    const pgn = tcnToPgn(cb.game.moveList, h);
    return { pgn, white: { username: h.White, rating: h.WhiteElo }, black: { username: h.Black, rating: h.BlackElo } };
  }
  throw new Error('Could not load the moves of this game.');
}

// The player's most recent games (newest first)
export async function fetchRecentGames(username, max = 20) {
  const list = await fetch(`https://api.chess.com/pub/player/${username.toLowerCase()}/games/archives`).then((r) => {
    if (!r.ok) throw new Error('Username not found on chess.com');
    return r.json();
  });
  const out = [];
  for (const url of (list.archives || []).slice().reverse()) {
    const arch = await fetch(url).then((r) => r.json());
    out.push(...(arch.games || []).slice().reverse());
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

// chess.com "TCN" move encoding -> PGN (fallback only)
const TCN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
function tcnToPgn(code, headers) {
  const sq = (i) => 'abcdefgh'[i % 8] + (Math.floor(i / 8) + 1);
  const g = new Chess();
  for (const [k, v] of Object.entries(headers)) g.setHeader(k, String(v));
  for (let i = 0; i < code.length; i += 2) {
    const from = TCN.indexOf(code[i]);
    let to = TCN.indexOf(code[i + 1]);
    let promotion;
    if (to > 63) {
      promotion = 'qnrbkp'[Math.floor((to - 64) / 3)];
      to = from + (from < 16 ? -8 : 8) + ((to - 1) % 3) - 1;
    }
    g.move({ from: sq(from), to: sq(to), promotion });
  }
  return g.pgn();
}

// PGN -> everything the review needs
export function parsePgn(pgn) {
  const g = new Chess();
  g.loadPgn(pgn);
  const headers = g.getHeaders();
  const history = g.history({ verbose: true });
  // clock times: [%clk 0:04:56.3] comments, in move order
  const clocks = [...pgn.replace(/\{[^}]*?\[%clk ([\d:.]+)\][^}]*\}/g, (m, t) => `{CLK:${t}}`).matchAll(/\{CLK:([\d:.]+)\}/g)].map((m) => toSec(m[1]));
  const start = parseTimeControl(headers.TimeControl);
  const positions = [];
  const r = new Chess(history.length ? history[0].before : undefined);
  for (let i = 0; i <= history.length; i++) {
    const m = history[i];
    positions.push({ fen: i === 0 ? (history[0]?.before || r.fen()) : history[i - 1].after, move: m ? { san: m.san, uci: m.from + m.to + (m.promotion || ''), from: m.from, to: m.to, piece: m.piece, captured: m.captured, color: m.color } : null, lines: [] });
  }
  // time spent per move
  const spent = history.map((m, i) => {
    if (clocks[i] === undefined) return null;
    const prev = i >= 2 ? clocks[i - 2] : start.base;
    return prev === undefined ? null : Math.max(0, prev - clocks[i] + (start.inc || 0));
  });
  return { headers, positions, clocks, spent, timeControl: start };
}
function toSec(t) { return t.split(':').reduce((a, b) => a * 60 + parseFloat(b), 0); }
function parseTimeControl(tc) {
  if (!tc || tc === '-') return {};
  if (tc.includes('/')) return {};
  const [b, inc] = tc.split('+');
  return { base: +b, inc: +(inc || 0) };
}
