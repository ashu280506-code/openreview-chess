// util.js — settings storage, saved reviews and move sounds.

const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

export const DEFAULTS = { theme: 'green', coords: true, sound: true, soundSet: 'free', soundMap: null, pieces: 'maestro', depthMode: 'quick', username: '', arrows: true, ratingStyle: 'realistic', cpu: 'balanced', autoAnalyse: true };
export const DEPTH = { quick: 16, deep: 18 };

export async function loadSettings() {
  if (hasChrome) {
    const s = await chrome.storage.sync.get('settings');
    const out = { ...DEFAULTS, ...(s.settings || {}) };
    // v1.3: switch everyone once to the new default sounds (your sound file)
    // v1.6: new capture sound (clip 13) replaces the old one once
    if (!out.capture16) { if (out.soundMap) out.soundMap.capture = 13; out.capture16 = true; await chrome.storage.sync.set({ settings: out }); }
    return out;
  }
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('settings') || '{}') }; } catch { return { ...DEFAULTS }; }
}
export async function saveSettings(s) {
  if (hasChrome) await chrome.storage.sync.set({ settings: s });
  else localStorage.setItem('settings', JSON.stringify(s));
}

// Saved reviews: we keep only the engine output, so reopening a game is instant.
export async function loadCached(key) {
  if (!hasChrome) return null;
  const r = await chrome.storage.local.get(key);
  return r[key] || null;
}
export async function saveCached(key, value) {
  if (!hasChrome) return;
  try {
    await chrome.storage.local.set({ [key]: value });
    // keep the newest 200 reviews
    const idx = (await chrome.storage.local.get('reviewIndex')).reviewIndex || [];
    const next = [key, ...idx.filter((k) => k !== key)];
    const drop = next.slice(200);
    if (drop.length) await chrome.storage.local.remove(drop);
    await chrome.storage.local.set({ reviewIndex: next.slice(0, 200) });
  } catch (e) { console.warn('Could not save review', e); }
}
export async function getStored(key) {
  if (!hasChrome) return null;
  return (await chrome.storage.local.get(key))[key] || null;
}

// ---------- sounds ----------
// Sound files are loaded once and played through the Web Audio API (no delay).
// Sets: "mine" (clips cut from your own sound file, sounds/mine), "recorded" (wooden pieces),
// "synth" (softer), "custom" (your files in sounds/custom).
export const SOUND_EVENTS = [
  ['start', 'Game start'], ['move', 'Your move'], ['moveOpp', "Opponent's move"], ['capture', 'Capture'],
  ['castle', 'Castling'], ['check', 'Check'], ['promote', 'Promotion'], ['checkmate', 'Checkmate'],
  ['draw', 'Stalemate / draw'], ['end', 'Game end (other)'],
];
export const CLIP_COUNT = 13;
// Which clip from your file is used for each event (you can change this in Settings).
export const DEFAULT_SOUND_MAP = { start: 1, move: 2, moveOpp: 3, capture: 13, castle: 5, check: 6, promote: 7, checkmate: 11, draw: 12, end: 10 };
// The built-in sets have fewer files, so some events share one.
const BUILTIN = { start: null, move: 'move', moveOpp: 'move', capture: 'capture', castle: 'castle', check: 'check', promote: 'promote', checkmate: 'end', draw: 'end', end: 'end' };

let ctx = null;
const buffers = {};
async function loadUrl(urls) {
  ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
  for (const url of urls) {
    if (url in buffers) { if (buffers[url]) return buffers[url]; continue; }
    buffers[url] = null;
    try {
      const r = await fetch(url);
      if (!r.ok) continue;
      buffers[url] = await ctx.decodeAudioData(await r.arrayBuffer());
      return buffers[url];
    } catch { /* try the next file */ }
  }
  return null;
}
export const clipUrl = (n) => `../sounds/mine/clip${String(n).padStart(2, '0')}.wav`;
function urlsFor(kind, set, map) {
  if (set === 'mine') {
    const n = (map || DEFAULT_SOUND_MAP)[kind];
    if (n) return [clipUrl(n), `../sounds/free/${kind}.wav`];
    if (n === 0) return [];                       // "no sound" chosen for this event
  }
  if (set === 'free') return [`../sounds/free/${kind}.wav`];
  const b = BUILTIN[kind];
  if (!b) return [];
  if (set === 'custom') return [`../sounds/custom/${b}.mp3`, `../sounds/custom/${b}.wav`, `../sounds/recorded/${b}.wav`];
  if (set === 'synth') return [`../sounds/synth/${b}.wav`];
  return [`../sounds/recorded/${b}.wav`];
}
export function preloadSounds(set, map) { for (const [k] of SOUND_EVENTS) loadUrl(urlsFor(k, set, map)); }
async function playBuffer(buf) {
  if (!buf) return;
  if (ctx.state === 'suspended') await ctx.resume();
  const src = ctx.createBufferSource();
  src.buffer = buf; src.connect(ctx.destination); src.start();
}
export async function playSound(kind, set = 'mine', map = null) {
  try { await playBuffer(await loadUrl(urlsFor(kind, set, map))); } catch { /* audio not available */ }
}
export async function playClip(n) {
  try { await playBuffer(await loadUrl([clipUrl(n)])); } catch { /* ignore */ }
}
// Which sound fits a move. `after` is a chess.js game after the move; `mine` = it was your move.
export function soundFor(san, after, mine = true) {
  if (after && after.isCheckmate()) return 'checkmate';
  if (after && after.isDraw()) return 'draw';
  if (san.includes('+')) return 'check';
  if (san.includes('=')) return 'promote';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('x')) return 'capture';
  return mine ? 'move' : 'moveOpp';
}

export function fmtClock(s) {
  if (s === undefined || s === null || isNaN(s)) return '';
  if (s < 20) return `0:${s.toFixed(1).padStart(4, '0')}`;
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
