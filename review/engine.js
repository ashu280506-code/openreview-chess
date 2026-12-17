// engine.js — runs Stockfish 18 Lite in a background thread (Web Worker) inside the extension.
// Everything runs on your own computer; nothing is sent anywhere.

export class Engine {
  constructor() {
    this.worker = new Worker('../engine/stockfish-18-lite-single.js');
    this.handlers = new Set();
    this.worker.onmessage = (e) => { const line = typeof e.data === 'string' ? e.data : String(e.data); for (const h of [...this.handlers]) h(line); };
    this.busy = Promise.resolve();
    this.ready = this.init();
  }
  send(cmd) { this.worker.postMessage(cmd); }
  waitFor(pred) {
    return new Promise((res) => { const h = (l) => { if (pred(l)) { this.handlers.delete(h); res(l); } }; this.handlers.add(h); });
  }
  async init() {
    this.send('uci'); await this.waitFor((l) => l === 'uciok');
    this.send("setoption name Hash value 16");
    this.send('isready'); await this.waitFor((l) => l === 'readyok');
  }
  setHash(mb) { this.send(`setoption name Hash value ${mb}`); }
  setMultiPV(n) { if (this.mpv !== n) { this.send(`setoption name MultiPV value ${n}`); this.mpv = n; } }

  // Analyse one position. Resolves with [{type, value, pv, depth}, ...] best line first.
  // onInfo(lines) is called as the engine thinks (used for the live analysis board).
  analyse(fen, { depth = 16, multipv = 2, movetime = 0, maxtime = 0, stopOnMate = false, onInfo } = {}) {
    const job = this.busy.then(async () => {
      await this.ready;
      this.setMultiPV(multipv);
      const lines = [];
      let stopped = false;
      const handler = (l) => {
        if (!l.startsWith('info') || !l.includes(' pv ')) return;
        const mpv = +(l.match(/ multipv (\d+)/) || [0, 1])[1];
        const sc = l.match(/ score (cp|mate) (-?\d+)/);
        const d = +(l.match(/ depth (\d+)/) || [0, 0])[1];
        if (!sc) return;
        lines[mpv - 1] = { type: sc[1], value: +sc[2], pv: l.split(' pv ')[1].trim().split(' '), depth: d };
        onInfo?.(lines.filter(Boolean));
        // a forced mate is found: no need to search deeper
        if (stopOnMate && !stopped && mpv === 1 && sc[1] === 'mate' && d >= 12) { stopped = true; this.send('stop'); }
      };
      this.handlers.add(handler);
      this.send('position fen ' + fen);
      this.send(movetime ? `go movetime ${movetime}` : `go depth ${depth}` + (maxtime ? ` movetime ${maxtime}` : ''));
      await this.waitFor((l) => l.startsWith('bestmove'));
      this.handlers.delete(handler);
      return lines.filter(Boolean);
    });
    this.busy = job.catch(() => {});
    return job;
  }
  stop() { this.send('stop'); }
  terminate() { this.worker.terminate(); }
}
