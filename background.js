// background.js — opens the review page when the chess.com button is clicked.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'openReview' && msg.id) {
    const url = chrome.runtime.getURL(`review/review.html?id=${encodeURIComponent(msg.id)}&type=${encodeURIComponent(msg.gameType || 'live')}`);
    chrome.tabs.create({ url, index: sender.tab ? sender.tab.index + 1 : undefined });
  }
});
