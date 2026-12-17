// background.js — opens the review page when the chess.com button is clicked, and starts
// analysing a game in the background as soon as it ends (if that setting is on).

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg) return;
  if (msg.type === 'openReview' && msg.id) {
    const url = chrome.runtime.getURL(`review/review.html?id=${encodeURIComponent(msg.id)}&type=${encodeURIComponent(msg.gameType || 'live')}`);
    chrome.tabs.create({ url, index: sender.tab ? sender.tab.index + 1 : undefined });
  } else if (msg.type === 'prefetch' && msg.id) {
    prefetch(msg.id, msg.gameType || 'live', msg.pgn);
  } else if (msg.type === 'job-progress') {
    // keep a small "how far along" note, which an open review page can follow
    chrome.storage.local.get(`job:${msg.key}`).then((r) => {
      const prev = r[`job:${msg.key}`] || { done: 0, total: 1 };
      const done = msg.done >= 0 ? msg.done : prev.done, total = msg.total >= 0 ? msg.total : prev.total;
      chrome.storage.local.set({ [`job:${msg.key}`]: { done, total, ts: Date.now() } });
    });
  } else if (msg.type === 'job-done') {
    saveReview(`rev:${msg.key}`, msg.lines).then(() => chrome.storage.local.remove(`job:${msg.key}`));
  } else if (msg.type === 'job-failed') {
    chrome.storage.local.remove(`job:${msg.key}`);
  } else if (msg.type === 'offscreen-idle') {
    if (chrome.offscreen) chrome.offscreen.closeDocument().catch(() => {});
  }
});

const DEPTH = { quick: 16, deep: 18 };
const started = new Set();

async function prefetch(id, gameType, pgn) {
  const { settings = {} } = await chrome.storage.sync.get('settings');
  if (settings.autoAnalyse === false) return;
  if (!chrome.offscreen) return;                       // browsers without hidden pages (e.g. Firefox)
  const depth = DEPTH[settings.depthMode] || DEPTH.quick;
  const key = `${id}:${depth}`;
  if (started.has(key)) return;
  const have = await chrome.storage.local.get([`rev:${key}`, `job:${key}`]);
  if (have[`rev:${key}`]) return;
  started.add(key);
  await chrome.storage.local.set({ [`job:${key}`]: { done: 0, total: 1, ts: Date.now() } });
  await ensureOffscreen();
  chrome.runtime.sendMessage({ type: 'offscreen-analyse', id, gameType, pgn, depth, cpu: settings.cpu || 'balanced' });
}

let creating = null;
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: 'offscreen/analyse.html',
      reasons: ['WORKERS'],
      justification: 'Run the Stockfish chess engine to analyse a finished game.',
    }).catch(() => {}).finally(() => { creating = null; });
    // wait until the page says it is ready to receive work
    await Promise.all([creating, new Promise((res) => {
      const h = (m) => { if (m?.type === 'offscreen-ready') { chrome.runtime.onMessage.removeListener(h); res(); } };
      chrome.runtime.onMessage.addListener(h);
      setTimeout(res, 3000);
    })]);
  } else await creating;
}

async function saveReview(key, lines) {
  await chrome.storage.local.set({ [key]: lines });
  const idx = (await chrome.storage.local.get('reviewIndex')).reviewIndex || [];
  const next = [key, ...idx.filter((k) => k !== key)];
  const drop = next.slice(200);
  if (drop.length) await chrome.storage.local.remove(drop);
  await chrome.storage.local.set({ reviewIndex: next.slice(0, 200) });
}
