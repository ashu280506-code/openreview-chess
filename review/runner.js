// runner.js — runs Stockfish over a whole game (used by the review page and by the
// background auto-analysis after a chess.com game ends).

import { Chess } from '../lib/chess.js';
import { Engine } from './engine.js';

// How many engines to run at once, from the "CPU usage" setting.
export function workerCount(level = 'balanced') {
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
  if (level === 'light') return 2;
  if (level === 'max') return Math.max(2, Math.min(8, cores - 1));
  return Math.max(2, Math.min(6, Math.floor(cores / 2)));
}

// Last position (within the first 30) that is in the opening book.
export function lastBookIndex(positions, book) {
  let last = -1;
  if (!book) return last;
  for (let i = 1; i <= Math.min(positions.length - 1, 30); i++) if (book.has(positions[i].fen)) last = i;
  return last;
}

const keep = (l) => ({ type: l.type, value: l.value, pv: l.pv.slice(0, 10), depth: l.depth });

// Analyse `indices` (default: every position). Each engine takes a fixed, continuous stretch of
// the game, so the same game always gives the same result on the same computer.
export async function analysePositions(positions, { depth = 16, workers = 2, book = null, maxtime = 4000, indices = null, light = true, onProgress, shouldStop } = {}) {
  const todo = indices || positions.map((_, i) => i);
  const lastBook = light ? lastBookIndex(positions, book) : -1;
  const n = Math.max(1, Math.min(workers, todo.length));
  const engines = Array.from({ length: n }, () => new Engine());
  const chunks = engines.map((_, k) => todo.slice(Math.floor((k * todo.length) / n), Math.floor(((k + 1) * todo.length) / n)));
  let done = 0;
  try {
    await Promise.all(engines.map(async (engine, k) => {
      for (const i of chunks[k]) {
        if (shouldStop?.()) return;
        const g = new Chess(positions[i].fen);
        if (g.isGameOver()) positions[i].lines = [];
        else {
          // Opening-book positions and "only one legal move" positions just need a rough number.
          const quick = light && (i < lastBook || g.moves().length === 1);
          const lines = await engine.analyse(positions[i].fen, { depth: quick ? Math.min(10, depth) : depth, multipv: 2, maxtime, stopOnMate: true });
          positions[i].lines = lines.map(keep);
        }
        if (shouldStop?.()) return;
        done++;
        onProgress?.(done, todo.length, i);
      }
    }));
  } finally { engines.forEach((e) => e.terminate()); }
  return !shouldStop?.();
}

// The moves worth a second, much deeper look: mistakes, misses, blunders, inaccuracies,
// and moves that might be Great or Brilliant. Returns the positions to re-check.
export function keyPositions(review) {
  const set = new Set();
  for (const m of review.moves) {
    if (['inaccuracy', 'mistake', 'miss', 'blunder', 'great', 'brilliant'].includes(m.label)) { set.add(m.ply); set.add(m.ply + 1); }
  }
  return [...set].sort((a, b) => a - b);
}
