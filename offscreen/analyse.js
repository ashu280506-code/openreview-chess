// analyse.js — a hidden page that analyses a finished chess.com game in the background,
// so the review is ready (or nearly) by the time you click "Free Review".
// Hidden pages like this can only talk to the extension through messages, so the results
// are sent to background.js, which saves them.
import * as A from '../review/analysis.js';
import { fetchChessComGame, parsePgn } from '../review/game.js';
import { analysePositions, workerCount } from '../review/runner.js';

let book = null;
const queue = [];
let busy = false;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'offscreen-analyse') return;
  queue.push(msg);
  run();
});
chrome.runtime.sendMessage({ type: 'offscreen-ready' });

async function run() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    const key = `${job.id}:${job.depth}`;
    let last = 0;
    const report = (done, total, force) => {
      if (!force && Date.now() - last < 300) return;
      last = Date.now();
      chrome.runtime.sendMessage({ type: 'job-progress', key, done, total });
    };
    try {
      report(0, 1, true);
      const alive = setInterval(() => report(-1, -1, true), 2000);   // "still working" signal
      book = book || A.makeBook(await fetch('../data/openings.json').then((r) => r.json()));
      const pgn = job.pgn || (await fetchChessComGame(job.id, job.gameType)).pgn;   // job.pgn: used by tests
      const { positions } = parsePgn(pgn);
      const ok = await analysePositions(positions, {
        depth: job.depth, workers: workerCount(job.cpu), book, maxtime: job.depth > 16 ? 6000 : 4000,
        onProgress: (done, total) => report(done, total),
      });
      clearInterval(alive);
      if (ok) chrome.runtime.sendMessage({ type: 'job-done', key, lines: positions.map((p) => p.lines) });
    } catch (e) {
      chrome.runtime.sendMessage({ type: 'job-failed', key, error: String(e.message || e) });
    }
  }
  busy = false;
  chrome.runtime.sendMessage({ type: 'offscreen-idle' });
}
