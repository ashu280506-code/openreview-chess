// popup.js — the menu that opens when you click the extension icon in the toolbar.
import { fetchRecentGames } from '../review/game.js';
import { loadSettings, saveSettings } from '../review/util.js';

const $ = (s) => document.querySelector(s);
const open = (q) => chrome.tabs.create({ url: chrome.runtime.getURL('review/review.html?' + q) });
const settings = await loadSettings();
$('#user').value = settings.username;

// If the current tab is a chess.com game, offer to review it directly.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const m = tab?.url && (tab.url.match(/chess\.com\/(?:analysis\/)?game\/(live|daily)\/(\d+)/) || tab.url.match(/chess\.com\/(live|daily)\/game\/(\d+)/));
const m2 = !m && tab?.url && tab.url.match(/chess\.com\/game\/(\d+)/);
if (m || m2) {
  const type = m ? m[1] : 'live', id = m ? m[2] : m2[1];
  $('#thisGame').classList.remove('hidden');
  $('#thisGame').onclick = () => open(`id=${id}&type=${type}`);
}

$('#saveUser').onclick = async () => {
  settings.username = $('#user').value.trim();
  await saveSettings(settings);
  loadGames();
};
$('#user').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#saveUser').click(); });

$('#lastGame').onclick = () => {
  const u = $('#user').value.trim();
  if (!u) { $('#user').focus(); return; }
  open('user=' + encodeURIComponent(u));
};

$('#pgnGo').onclick = async () => {
  const pgn = $('#pgn').value.trim();
  if (!pgn) return;
  const key = Date.now().toString(36);
  await chrome.storage.local.set({ ['pgn:' + key]: pgn });
  open('pgnKey=' + key);
};

async function loadGames() {
  const u = settings.username;
  if (!u) return;
  $('#games').innerHTML = '<div class="muted">Loading your games…</div>';
  try {
    const games = await fetchRecentGames(u, 15);
    if (!games.length) { $('#games').innerHTML = '<div class="muted">No games found.</div>'; return; }
    $('#games').innerHTML = '';
    for (const g of games) {
      const meWhite = g.white.username.toLowerCase() === u.toLowerCase();
      const me = meWhite ? g.white : g.black, opp = meWhite ? g.black : g.white;
      const res = me.result === 'win' ? 'win' : ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(me.result) ? 'draw' : 'loss';
      const ago = timeAgo(g.end_time * 1000);
      const parts = g.url.match(/\/game\/(live|daily)\/(\d+)/) || [null, 'live', g.url.split('/').pop()];
      const row = document.createElement('div');
      row.className = 'g';
      row.innerHTML = `<span class="res ${res}">${res === 'win' ? 'W' : res === 'loss' ? 'L' : '½'}</span>
        <span class="opp">vs ${escapeHtml(opp.username)} <small>(${opp.rating})</small></span>
        <span class="meta">${escapeHtml(g.time_class)}<br>${ago}</span>`;
      row.onclick = () => open(`id=${parts[2]}&type=${parts[1]}`);
      $('#games').appendChild(row);
    }
  } catch (e) {
    $('#games').innerHTML = `<div class="muted">${e.message === 'Failed to fetch' ? "Couldn't reach chess.com. Check your internet connection." : escapeHtml(e.message)}</div>`;
  }
}
function timeAgo(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
loadGames();
