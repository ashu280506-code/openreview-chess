// icons.js — our own move-label icons (simple SVG badges) and their colours.

export const COLORS = {
  brilliant: '#1baca6', great: '#5c8bb0', book: '#a88865', best: '#81b64c', excellent: '#81b64c',
  good: '#77915f', inaccuracy: '#f7c045', mistake: '#ffa459', miss: '#ff7769', blunder: '#fa412d', forced: '#97af8b',
};

const W = '#fff';
const glyph = {
  brilliant: `<text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="900" fill="${W}" font-family="Arial">!!</text>`,
  great: `<text x="12" y="17" text-anchor="middle" font-size="14" font-weight="900" fill="${W}" font-family="Arial">!</text>`,
  inaccuracy: `<text x="12" y="16.5" text-anchor="middle" font-size="11.5" font-weight="900" fill="${W}" font-family="Arial">?!</text>`,
  mistake: `<text x="12" y="17" text-anchor="middle" font-size="14" font-weight="900" fill="${W}" font-family="Arial">?</text>`,
  blunder: `<text x="12" y="16.5" text-anchor="middle" font-size="11.5" font-weight="900" fill="${W}" font-family="Arial">??</text>`,
  best: `<path d="M12 5.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7L12 16l-4.2 2.2.8-4.7-3.4-3.3 4.7-.7z" fill="${W}"/>`,
  excellent: `<path d="M7 11h2.2v6.5H7zM10.2 17.5V11l2.6-4.6c.3-.5 1.6-.3 1.6.8l-.6 2.8h3.4c.9 0 1.4.8 1.2 1.6l-1.3 4.7c-.2.7-.8 1.2-1.5 1.2z" fill="${W}"/>`,
  good: `<path d="M7 12.3l3.2 3.2L17 8.7" stroke="${W}" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  miss: `<path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="${W}" stroke-width="2.6" stroke-linecap="round"/>`,
  book: `<path d="M5.5 8c2-.8 4.2-.6 6 .6v9c-1.8-1.1-4-1.3-6-.6zM18.5 8c-2-.8-4.2-.6-6 .6v9c1.8-1.1 4-1.3 6-.6z" fill="${W}"/>`,
  forced: `<path d="M7 12h8M12 8.5l3.5 3.5-3.5 3.5" stroke="${W}" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
};

export function labelIcon(label, size = 20) {
  if (!COLORS[label]) return '';
  return `<svg class="lbl-ico" width="${size}" height="${size}" viewBox="0 0 24 24" aria-label="${label}">
    <circle cx="12" cy="12" r="11" fill="${COLORS[label]}"/>${glyph[label]}</svg>`;
}

// Small UI icons
export const UI = {
  first: '<svg viewBox="0 0 24 24"><path d="M6 5v14M18 5l-9 7 9 7z" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>',
  prev: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5l13 7.5-13 7.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>',
  next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  last: '<svg viewBox="0 0 24 24"><path d="M18 5v14M6 5l9 7-9 7z" fill="currentColor" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/></svg>',
  bulb: '<svg viewBox="0 0 24 24"><path d="M12 3a6 6 0 00-3.5 10.9V16h7v-2.1A6 6 0 0012 3zM9.5 18h5v1.5a1.5 1.5 0 01-1.5 1.5h-2a1.5 1.5 0 01-1.5-1.5z" fill="currentColor"/></svg>',
  star: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.5l1.7 3.5 3.8.5-2.8 2.7.7 3.8L12 15.2 8.6 17l.7-3.8-2.8-2.7 3.8-.5z" fill="currentColor"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M4 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M20 12H6M11 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M19.4 13a7.6 7.6 0 000-2l2-1.6-2-3.4-2.4 1a7.3 7.3 0 00-1.7-1L15 3.5h-4l-.4 2.5a7.3 7.3 0 00-1.7 1l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 000 2l-2 1.6 2 3.4 2.4-1a7.3 7.3 0 001.7 1l.4 2.5h4l.4-2.5a7.3 7.3 0 001.7-1l2.4 1 2-3.4zM13 15.5a3.5 3.5 0 110-7 3.5 3.5 0 010 7z" fill="currentColor" transform="translate(-1 0)"/></svg>',
  flip: '<svg viewBox="0 0 24 24"><path d="M7 4v14M3.5 14.5L7 18l3.5-3.5M17 20V6M13.5 9.5L17 6l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  engine: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z" fill="currentColor"/></svg>',
  resume: '<svg viewBox="0 0 24 24"><path d="M7 4.5l13 7.5-13 7.5z" fill="currentColor"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M5 15l7-7 7 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// Our coach: a friendly owl (original drawing, not chess.com's coach).
export const COACH = `<svg viewBox="0 0 100 100" class="coach-svg">
  <ellipse cx="50" cy="96" rx="36" ry="10" fill="#1f1e1b"/>
  <path d="M18 90c0-30 10-62 32-62s32 32 32 62z" fill="#8b6b4a"/>
  <path d="M28 90c0-20 8-40 22-40s22 20 22 40z" fill="#d9c29c"/>
  <path d="M24 34l8-14 8 12M76 34l-8-14-8 12" fill="#8b6b4a"/>
  <circle cx="38" cy="44" r="12" fill="#fff"/><circle cx="62" cy="44" r="12" fill="#fff"/>
  <circle cx="39" cy="45" r="6" fill="#262421"/><circle cx="61" cy="45" r="6" fill="#262421"/>
  <circle cx="41" cy="43" r="2" fill="#fff"/><circle cx="63" cy="43" r="2" fill="#fff"/>
  <path d="M30 34h16M54 34h16" stroke="#3b2f23" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M50 52l-5 6h10z" fill="#f2a33a"/>
  <path d="M38 70l6 4 6-4 6 4 6-4" stroke="#b99d75" stroke-width="2" fill="none"/>
  <rect x="34" y="31" width="32" height="2" fill="none"/>
</svg>`;
