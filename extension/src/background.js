// Service worker: opens the claude-cli:// or claude:// links on behalf of the popup.
// The popup may close as soon as the browser asks "Open Claude?", so the links are handed over
// here and opened one after the other, a little apart, so the OS does not drop any.
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || message.type !== 'o2c-launch' || !Array.isArray(message.urls)) return false;
  // Only links of the two Claude schemes are ever opened.
  const urls = message.urls.filter(function (u) {
    return typeof u === 'string' && /^(claude-cli:\/\/open\?|claude:\/\/code\/new\?)/.test(u);
  });
  launchAll(urls, message.tabId, message.gapMs || 1500).then(
    function (report) {
      sendResponse({ ok: true, report: report });
    },
    function (error) {
      sendResponse({ ok: false, error: String((error && error.message) || error) });
    }
  );
  return true;
});

async function launchAll(urls, tabId, gapMs) {
  const settings = await chrome.storage.local.get(['testMode', 'testLinks']);
  const report = [];
  for (let i = 0; i < urls.length; i++) {
    if (i > 0) await new Promise(function (r) {
      setTimeout(r, gapMs);
    });
    if (settings.testMode) {
      const stored = await chrome.storage.local.get('testLinks');
      await chrome.storage.local.set({ testLinks: (stored.testLinks || []).concat([urls[i]]) });
      report.push({ url: urls[i], via: 'test' });
      continue;
    }
    try {
      await chrome.tabs.update(tabId, { url: urls[i] });
      report.push({ url: urls[i], via: 'tabs.update' });
    } catch (e) {
      // Fallback: let the page itself follow the link.
      await chrome.scripting.executeScript({
        target: { tabId: tabId },
        func: function (u) {
          window.location.href = u;
        },
        args: [urls[i]],
      });
      report.push({ url: urls[i], via: 'page' });
    }
  }
  return report;
}
