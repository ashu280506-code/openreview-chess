// content.js — runs on chess.com pages. When you're looking at a finished game it adds a
// "Free Review" button. Clicking it opens OpenReview Chess with that game.
(() => {
  const BTN_ID = 'openreview-btn';
  const prefetched = new Set();

  // Work out the game ID from the page address (chess.com uses a few different URL styles)
  function currentGame() {
    const p = location.pathname;
    let m = p.match(/\/(?:analysis\/)?game\/(live|daily)\/(\d+)/) || p.match(/\/(live|daily)\/game\/(\d+)/);
    if (m) return { type: m[1], id: m[2] };
    m = p.match(/^\/game\/(\d+)/);
    if (m) return { type: 'live', id: m[1] };
    return null;
  }

  function makeButton(floating) {
    const b = document.createElement('button');
    b.id = BTN_ID;
    b.className = 'openreview-btn' + (floating ? ' openreview-float' : '');
    b.innerHTML = '<span class="openreview-star">★</span> Free Review';
    b.title = 'Review this game for free with OpenReview Chess';
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const g = currentGame();
      if (g) chrome.runtime.sendMessage({ type: 'openReview', id: g.id, gameType: g.type });
    });
    return b;
  }

  // Try to sit right next to chess.com's own "Game Review" button; otherwise float in the corner.
  function findReviewButton() {
    const els = document.querySelectorAll('button, a');
    for (const el of els) {
      if (el.id === BTN_ID) continue;
      const t = (el.textContent || '').trim();
      if (/^Game Review$/i.test(t) && el.offsetParent !== null) return el;
    }
    return null;
  }

  function update() {
    const g = currentGame();
    let btn = document.getElementById(BTN_ID);
    if (!g) { if (btn) btn.remove(); return; }
    const anchor = findReviewButton();
    // chess.com only shows its "Game Review" button once a game is over, so this is the moment
    // to start analysing in the background. Nothing runs while a game is still being played.
    if (anchor && !prefetched.has(g.id)) {
      prefetched.add(g.id);
      try { chrome.runtime.sendMessage({ type: 'prefetch', id: g.id, gameType: g.type }); } catch { /* extension reloaded */ }
    }
    if (anchor) {
      if (btn && btn.classList.contains('openreview-float')) { btn.remove(); btn = null; }
      if (!btn || btn.previousElementSibling !== anchor) {
        if (btn) btn.remove();
        anchor.insertAdjacentElement('afterend', makeButton(false));
      }
    } else if (!btn && /\/analysis\//.test(location.pathname)) {
      // only on finished-game pages: never during a game that is being played
      document.body.appendChild(makeButton(true));
    } else if (btn && btn.classList.contains('openreview-float') && !/\/analysis\//.test(location.pathname)) {
      btn.remove();
    }
  }

  let last = '';
  const tick = () => { if (location.href !== last) { last = location.href; } update(); };
  new MutationObserver(() => { clearTimeout(tick.t); tick.t = setTimeout(tick, 300); }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(tick, 1500);
  tick();
})();
