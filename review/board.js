// board.js — draws the chessboard, pieces, highlights, label badge and arrows.
// Also lets you move pieces (click or drag) for the free analysis board.

import { labelIcon, COLORS } from './icons.js';

const FILES = 'abcdefgh';

export class Board {
  constructor(el, { onMove } = {}) {
    this.el = el;
    this.onMove = onMove;          // called with {from, to} when the user moves a piece
    this.flipped = false;
    this.pieces = {};              // square -> 'wK' etc.
    this.selected = null;
    this.legalFor = () => [];      // function(square) -> list of target squares
    this.pieceSet = 'maestro';
    el.classList.add('board');
    el.innerHTML = `<div class="squares"></div><div class="pieces"></div>
      <svg class="arrows" viewBox="0 0 8 8"><defs>
        <marker id="ah-best" markerWidth="3" markerHeight="3" refX="1.6" refY="1.5" orient="auto"><path d="M0,0 L3,1.5 L0,3 z" fill="#96bc4b"/></marker>
        <marker id="ah-alt" markerWidth="3" markerHeight="3" refX="1.6" refY="1.5" orient="auto"><path d="M0,0 L3,1.5 L0,3 z" fill="#f0b941"/></marker>
        <marker id="ah-blue" markerWidth="3" markerHeight="3" refX="1.6" refY="1.5" orient="auto"><path d="M0,0 L3,1.5 L0,3 z" fill="#5ab4e6"/></marker>
      </defs><g></g></svg><div class="badges"></div>`;
    this.sqEl = el.querySelector('.squares');
    this.pcEl = el.querySelector('.pieces');
    this.arEl = el.querySelector('.arrows g');
    this.bdEl = el.querySelector('.badges');
    this.buildSquares();
    this.bindPointer();
  }

  // square name -> [col,row] on screen (0..7 from top-left)
  xy(sq) {
    const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
    return this.flipped ? [7 - f, r] : [f, 7 - r];
  }
  sqAt(col, row) {
    const f = this.flipped ? 7 - col : col, r = this.flipped ? row : 7 - row;
    return FILES[f] + (r + 1);
  }

  buildSquares() {
    let html = '';
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
      const sq = this.sqAt(col, row);
      const light = (FILES.indexOf(sq[0]) + +sq[1]) % 2 === 1;
      let coords = '';
      if (col === 0) coords += `<span class="rank">${sq[1]}</span>`;
      if (row === 7) coords += `<span class="file">${sq[0]}</span>`;
      html += `<div class="sq ${light ? 'light' : 'dark'}" data-sq="${sq}">${coords}</div>`;
    }
    this.sqEl.innerHTML = html;
  }

  setFlipped(f) { if (f !== this.flipped) { this.flipped = f; this.buildSquares(); this.render(); this.redrawDecor(); } }

  // Show a position. With animate=true the board works out which pieces moved and slides them
  // there (forward and backward), fades out captured pieces and fades in pieces that come back.
  setPosition(fen, { animate = true } = {}) {
    const rows = fen.split(' ')[0].split('/');
    const next = {};
    rows.forEach((r, i) => {
      let f = 0;
      for (const ch of r) {
        if (/\d/.test(ch)) f += +ch;
        else { next[FILES[f] + (8 - i)] = (ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase(); f++; }
      }
    });
    const prev = this.pieces;
    this.pieces = next;
    this.selected = null;
    if (!animate || !this.imgs) { this.render(); return; }
    this.animateTo(prev, next);
  }

  setPieceSet(set) { this.pieceSet = set; this.render(); }
  pieceUrl(p) { return `../pieces/${this.pieceSet}/${p}.svg`; }

  makeImg(sq, p) {
    const img = document.createElement('img');
    img.className = 'pc'; img.draggable = false; img.src = this.pieceUrl(p);
    img.dataset.sq = sq; img.dataset.p = p;
    this.place(img, sq);
    return img;
  }
  // Pieces sit on whole pixels (left/top), never on fractional % transforms, so they stay crisp.
  place(img, sq) {
    const [c, r] = this.xy(sq);
    img.style.left = `calc(var(--sq) * ${c})`; img.style.top = `calc(var(--sq) * ${r})`;
    img.dataset.sq = sq;
  }
  sqPx() { return this.el.clientWidth / 8; }

  render() {
    this.pcEl.querySelectorAll('.pc').forEach((i) => i.getAnimations().forEach((a) => a.cancel()));
    this.pcEl.innerHTML = '';
    this.imgs = {};
    for (const [sq, p] of Object.entries(this.pieces)) {
      const img = this.makeImg(sq, p);
      this.pcEl.appendChild(img); this.imgs[sq] = img;
    }
    this.showSelection();
  }

  animateTo(prev, next) {
    const gone = Object.keys(prev).filter((sq) => prev[sq] !== next[sq]);
    const came = Object.keys(next).filter((sq) => prev[sq] !== next[sq]);
    if (gone.length + came.length > 8) { this.render(); return; }     // a big jump: just redraw
    // finish anything still moving
    this.pcEl.querySelectorAll('.pc').forEach((i) => i.getAnimations().forEach((a) => a.finish()));
    this.pcEl.querySelectorAll('.pc.leaving').forEach((i) => i.remove());

    const size = this.sqPx();
    const imgs = { ...this.imgs };
    const unused = new Set(gone);
    const moves = [];
    // match each piece that appeared with the closest piece of the same kind that left
    for (const to of came) {
      let best = null, bd = 1e9;
      for (const from of unused) {
        if (prev[from] !== next[to]) continue;
        const [a, b] = this.xy(from), [c, d] = this.xy(to);
        const dist = Math.hypot(a - c, b - d);
        if (dist < bd) { bd = dist; best = from; }
      }
      if (best) { unused.delete(best); moves.push([best, to]); }
      else moves.push([null, to]);
    }
    const newImgs = {};
    for (const [sq, img] of Object.entries(imgs)) if (!gone.includes(sq)) newImgs[sq] = img;
    // pieces that disappear (captured, or "un-moved" when going back): fade out
    for (const sq of unused) {
      const img = imgs[sq]; if (!img) continue;
      img.classList.add('leaving');
      img.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out' }).onfinish = () => img.remove();
    }
    for (const [from, to] of moves) {
      if (from && imgs[from]) {
        const img = imgs[from];
        const [c0, r0] = this.xy(from), [c1, r1] = this.xy(to);
        this.place(img, to);
        newImgs[to] = img;
        // a piece you just dropped by hand only settles into the square (no slide from the start)
        const drop = this.pendingDrop && this.pendingDrop.to === to ? this.pendingDrop : null;
        const dx = drop ? drop.dx : Math.round((c0 - c1) * size), dy = drop ? drop.dy : Math.round((r0 - r1) * size);
        const dur = drop ? 90 : Math.min(260, 150 + Math.hypot(c0 - c1, r0 - r1) * 12);
        img.style.zIndex = 3;
        img.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'translate(0,0)' }],
          { duration: dur, easing: 'cubic-bezier(.22,.8,.32,1)' }).onfinish = () => { img.style.zIndex = ''; };
      } else {
        // a piece that was not on the board before (promotion, or a captured piece coming back)
        const img = this.makeImg(to, next[to]);
        this.pcEl.appendChild(img); newImgs[to] = img;
        img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' });
      }
    }
    // promotion: the moving pawn becomes a queen etc.
    for (const [sq, img] of Object.entries(newImgs)) if (img.dataset.p !== next[sq]) { img.src = this.pieceUrl(next[sq]); img.dataset.p = next[sq]; }
    this.pendingDrop = null;
    this.imgs = newImgs;
    this.showSelection();
  }

  // highlight: {from, to, label}; arrows: [{from,to,kind}]
  decorate({ highlight = null, arrows = [] } = {}) {
    this.decor = { highlight, arrows };
    this.redrawDecor();
  }

  redrawDecor() {
    const { highlight, arrows } = this.decor || {};
    this.sqEl.querySelectorAll('.sq').forEach((s) => { s.style.removeProperty('--hl'); s.classList.remove('hl'); });
    this.bdEl.innerHTML = '';
    if (highlight) {
      const col = highlight.label && COLORS[highlight.label] ? COLORS[highlight.label] : '#f5f682';
      for (const sq of [highlight.from, highlight.to]) {
        const s = this.sqEl.querySelector(`[data-sq="${sq}"]`);
        if (s) { s.classList.add('hl'); s.style.setProperty('--hl', col); }
      }
      if (highlight.label) {
        const [c, r] = this.xy(highlight.to);
        const left = c === 7 ? `calc(var(--sq) * 8 - var(--badge) * 0.9)` : `calc(var(--sq) * ${c + 1} - var(--badge) * 0.62)`;
        const top = r === 0 ? `calc(var(--badge) * -0.18)` : `calc(var(--sq) * ${r} - var(--badge) * 0.38)`;
        this.bdEl.innerHTML = `<div class="badge" style="left:${left};top:${top}">${labelIcon(highlight.label, 40)}</div>`;
      }
    }
    let g = '';
    for (const a of arrows || []) {
      const [c0, r0] = this.xy(a.from), [c1, r1] = this.xy(a.to);
      const x0 = c0 + 0.5, y0 = r0 + 0.5, x1 = c1 + 0.5, y1 = r1 + 0.5;
      const color = a.kind === 'best' ? '#96bc4b' : a.kind === 'blue' ? '#5ab4e6' : '#f0b941';
      const m = a.kind === 'best' ? 'ah-best' : a.kind === 'blue' ? 'ah-blue' : 'ah-alt';
      const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
      const ex = x1 - (dx / len) * 0.38, ey = y1 - (dy / len) * 0.38;
      const knight = Math.abs(dx) * Math.abs(dy) === 2;
      if (knight) {
        // L-shaped arrow for knight moves
        const mx = Math.abs(dx) > Math.abs(dy) ? x1 : x0, my = Math.abs(dx) > Math.abs(dy) ? y0 : y1;
        const ddx = x1 - mx, ddy = y1 - my, l2 = Math.hypot(ddx, ddy);
        g += `<path d="M${x0} ${y0} L${mx} ${my} L${x1 - (ddx / l2) * 0.38} ${y1 - (ddy / l2) * 0.38}" stroke="${color}" stroke-width="0.17" fill="none" stroke-linejoin="round" opacity="0.85" marker-end="url(#${m})"/>`;
      } else {
        g += `<line x1="${x0}" y1="${y0}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="0.17" opacity="0.85" marker-end="url(#${m})"/>`;
      }
    }
    this.arEl.innerHTML = g;
  }

  showSelection() {
    this.sqEl.querySelectorAll('.sel,.dot').forEach((s) => s.classList.remove('sel', 'dot', 'cap'));
    if (!this.selected) return;
    this.sqEl.querySelector(`[data-sq="${this.selected}"]`)?.classList.add('sel');
    for (const t of this.legalFor(this.selected)) {
      const s = this.sqEl.querySelector(`[data-sq="${t}"]`);
      if (s) { s.classList.add('dot'); if (this.pieces[t]) s.classList.add('cap'); }
    }
  }

  squareFromEvent(e) {
    const r = this.el.getBoundingClientRect();
    const col = Math.floor(((e.clientX - r.left) / r.width) * 8), row = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return this.sqAt(col, row);
  }

  // Click a piece then a square, or drag it. While dragging, the piece stays exactly where you
  // grabbed it (no jump), the square under it is outlined, and after the drop it just settles in.
  bindPointer() {
    let drag = null;
    const hover = (sq) => {
      this.sqEl.querySelectorAll('.hover').forEach((x) => x.classList.remove('hover'));
      if (sq) this.sqEl.querySelector(`[data-sq="${sq}"]`)?.classList.add('hover');
    };
    this.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const sq = this.squareFromEvent(e);
      if (!sq) return;
      // second click of a click-click move
      if (this.selected && this.selected !== sq && this.legalFor(this.selected).includes(sq)) {
        const from = this.selected; this.selected = null; this.showSelection();
        this.onMove?.({ from, to: sq });
        return;
      }
      if (this.pieces[sq] && this.legalFor(sq).length) {
        const wasSelected = this.selected === sq;
        this.selected = sq; this.showSelection();
        const img = this.imgs?.[sq];
        if (img) {
          img.getAnimations().forEach((a) => a.finish());
          drag = { sq, img, x0: e.clientX, y0: e.clientY, moved: false, wasSelected };
          this.el.setPointerCapture(e.pointerId);
        }
      } else { this.selected = null; this.showSelection(); }
    });
    this.el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;   // tiny wobble while clicking is not a drag
      drag.moved = true;
      drag.img.classList.add('dragging');
      drag.img.style.transform = `translate(${dx}px,${dy}px)`;
      const over = this.squareFromEvent(e);
      hover(over && this.legalFor(drag.sq).includes(over) ? over : null);
    });
    const end = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      hover(null);
      d.img.classList.remove('dragging');
      if (!d.moved) {
        // plain click on an already selected piece = unselect it
        if (d.wasSelected) { this.selected = null; this.showSelection(); }
        return;
      }
      const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      d.img.style.transform = '';
      const to = e.type === 'pointerup' ? this.squareFromEvent(e) : null;
      if (to && to !== d.sq && this.legalFor(d.sq).includes(to)) {
        // where the piece is now, measured from the target square, so it can settle in smoothly
        const size = this.sqPx();
        const [c0, r0] = this.xy(d.sq), [c1, r1] = this.xy(to);
        this.pendingDrop = { to, dx: Math.round((c0 - c1) * size + dx), dy: Math.round((r0 - r1) * size + dy) };
        this.selected = null;
        this.onMove?.({ from: d.sq, to });
      } else {
        // not a legal square: glide back
        d.img.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'translate(0,0)' }], { duration: 150, easing: 'cubic-bezier(.22,.8,.32,1)' });
      }
    };
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  }
}
