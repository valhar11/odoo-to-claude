// Small helpers shared by the page scripts, the popup, the options page and the service worker.
// Classic script (no modules): everything hangs on globalThis.O2C so the same file can be
// injected into an Odoo tab with chrome.scripting.executeScript and loaded by extension pages.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const util = (O2C.util = O2C.util || {});

  // Collapse runs of whitespace, drop zero-width and control characters, trim.
  util.cleanText = function (value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/[ \t\r\n]+/g, ' ')
      .trim();
  };

  // Text safe for a single-line prompt: no line breaks, no bidi or invisible control characters
  // (Claude Code rejects deep links that contain them), limited length.
  util.promptSafe = function (value, maxLength) {
    const limit = maxLength || 200;
    let text = util
      .cleanText(value)
      .replace(/[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g, '')
      .replace(/[\u2028\u2029]/g, ' ');
    if (text.length > limit) text = text.slice(0, limit - 1).trimEnd() + '…';
    return text;
  };

  // A string usable as one path segment on macOS, Linux and Windows.
  util.safeFileSegment = function (value, maxLength) {
    const limit = maxLength || 60;
    let text = util
      .cleanText(value)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^[-.]+|[-.]+$/g, '');
    if (text.length > limit) text = text.slice(0, limit).replace(/[-.]+$/g, '');
    return text || 'record';
  };

  // "06:30", "6:30", "6,5", "6.5", "6 h 30", "6h", "30 min", "1 j" (8 h) -> hours as a number,
  // or null when the text holds no understandable duration.
  util.parseHours = function (value) {
    const text = util.cleanText(value).toLowerCase();
    if (!text) return null;
    let match = text.match(/^(-)?(\d{1,4}):(\d{1,2})(?::\d{1,2})?$/);
    if (match) {
      const minutes = parseInt(match[3], 10);
      if (minutes >= 60) return null;
      const hours = parseInt(match[2], 10) + minutes / 60;
      return match[1] ? -hours : hours;
    }
    match = text.match(/^(-)?(\d+)\s*h(?:\s*(\d{1,2})\s*(?:min|m)?)?$/);
    if (match) {
      const hours = parseInt(match[2], 10) + (match[3] ? parseInt(match[3], 10) / 60 : 0);
      return match[1] ? -hours : hours;
    }
    match = text.match(/^(\d+)\s*(?:min|m)$/);
    if (match) return parseInt(match[1], 10) / 60;
    match = text.match(/^(-)?(\d+(?:[.,]\d+)?)\s*(?:h|hours?|heures?)?$/);
    if (match) {
      const hours = parseFloat(match[2].replace(',', '.'));
      return match[1] ? -hours : hours;
    }
    match = text.match(/^(\d+(?:[.,]\d+)?)\s*(?:j|d|days?|jours?)$/);
    if (match) return parseFloat(match[1].replace(',', '.')) * 8;
    return null;
  };

  // 6.5 -> "6:30"
  util.formatHours = function (hours) {
    if (hours === null || hours === undefined || Number.isNaN(hours)) return '';
    const sign = hours < 0 ? '-' : '';
    const totalMinutes = Math.round(Math.abs(hours) * 60);
    const h = Math.floor(totalMinutes / 60);
    const m = totalMinutes % 60;
    return sign + h + ':' + String(m).padStart(2, '0');
  };

  // Lowercase, no accents, single spaces: used to compare labels and role names.
  util.normalizeKey = function (value) {
    return util
      .cleanText(value)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  };

  // "{code} - {title}" with a vars object; unknown or empty variables become "".
  util.renderTemplate = function (template, vars) {
    return String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, function (_, key) {
      const value = vars && Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : '';
      return value === null || value === undefined ? '' : String(value);
    });
  };

  util.timestamp = function (date) {
    const d = date || new Date();
    const pad = function (n) {
      return String(n).padStart(2, '0');
    };
    return (
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      '-' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      pad(d.getSeconds())
    );
  };
})(globalThis);
