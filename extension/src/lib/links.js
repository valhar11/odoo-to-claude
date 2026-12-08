// Deep links that open a Claude Code session.
//   CLI (terminal): claude-cli://open?cwd=<absolute path>&q=<prompt>   documented, q <= 5000 chars
//   Desktop app:    claude://code/new?folder=<absolute path>&q=<prompt>
// In both cases the prompt is only pre-filled: the user presses Enter. Nothing is sent by itself.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const util = O2C.util;

  // Checks an absolute folder path the way Claude Code does before accepting it in a link.
  // Returns { ok, path, error }.
  O2C.checkAbsolutePath = function (value) {
    const raw = String(value || '');
    if (!raw.trim()) return { ok: false, error: 'Chemin vide.' };
    if (/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/.test(raw)) {
      return { ok: false, error: 'Le chemin contient des caractères invisibles ou de contrôle.' };
    }
    const path = raw.trim();
    if (/^\\\\/.test(path) || /^\/\//.test(path)) return { ok: false, error: 'Les chemins réseau (UNC) sont refusés par Claude Code.' };
    const isPosix = path.charAt(0) === '/';
    const isWindows = /^[A-Za-z]:[\\/]/.test(path);
    if (!isPosix && !isWindows) {
      if (path.charAt(0) === '~') return { ok: false, error: 'Écris le chemin complet, sans « ~ » (ex. /Users/moi/Projets).' };
      return { ok: false, error: 'Le chemin doit être absolu (ex. /Users/moi/Projets).' };
    }
    const segments = path.split(/[\\/]+/);
    if (segments.indexOf('..') !== -1 || segments.indexOf('.') !== -1) return { ok: false, error: 'Le chemin ne doit pas contenir « . » ni « .. ».' };
    let normalized = path.replace(/[\\/]+$/, '');
    if (!normalized) normalized = '/';
    if (isWindows && /^[A-Za-z]:$/.test(normalized)) normalized += '\\';
    return { ok: true, path: normalized, separator: isWindows ? '\\' : '/' };
  };

  O2C.joinPath = function (base, parts) {
    const checked = O2C.checkAbsolutePath(base);
    if (!checked.ok) return null;
    let result = checked.path;
    (parts || []).forEach(function (part) {
      if (!part) return;
      if (/[\\/]/.test(part) || part === '.' || part === '..') throw new Error('Segment de chemin invalide : ' + part);
      result = result.replace(/[\\/]+$/, '') + checked.separator + part;
    });
    return result;
  };

  // mode: 'cli' | 'desktop'. Returns { ok, url, error, truncated }.
  O2C.buildLink = function (mode, folderPath, prompt) {
    const checked = O2C.checkAbsolutePath(folderPath);
    if (!checked.ok) return { ok: false, error: checked.error };
    const maxPrompt = mode === 'cli' ? 5000 : 14000;
    let text = util.promptSafe(prompt, maxPrompt);
    const truncated = text.length < util.cleanText(prompt).length;
    if (!text) return { ok: false, error: 'Prompt vide.' };
    let url;
    if (mode === 'cli') {
      url = 'claude-cli://open?cwd=' + encodeURIComponent(checked.path) + '&q=' + encodeURIComponent(text);
    } else if (mode === 'desktop') {
      url = 'claude://code/new?folder=' + encodeURIComponent(checked.path) + '&q=' + encodeURIComponent(text);
    } else {
      return { ok: false, error: 'Mode inconnu : ' + mode };
    }
    return { ok: true, url: url, truncated: truncated };
  };
})(globalThis);
