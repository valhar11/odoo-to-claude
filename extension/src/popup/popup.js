// Popup: reads the record shown in the current tab, lets the user check the folder, writes the
// hand-off file(s) and opens Claude Code (terminal or Desktop).
(function () {
  const O2C = globalThis.O2C;
  const state = {
    settings: null,
    profile: null,
    tabId: null,
    extraction: null,
    baseHandle: null,
    permission: 'missing',
    folders: null, // null until the base folder could be listed
    choices: [], // per record: { folder, auto, key, remember }
    busy: false,
  };

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') node.textContent = attrs[k];
      else if (k === 'className') node.className = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c) node.appendChild(c);
    });
    return node;
  }

  function setStatus(text, isError) {
    const s = $('status');
    s.textContent = text;
    s.classList.toggle('error', !!isError);
  }

  function message(text, kind) {
    $('messages').appendChild(el('li', { text: text, className: kind || '' }));
  }

  function openOptions(event) {
    if (event) event.preventDefault();
    chrome.runtime.openOptionsPage();
  }

  async function findTab() {
    const params = new URLSearchParams(location.search);
    const stored = await chrome.storage.local.get('testMode');
    if (stored.testMode && params.get('tabId')) return parseInt(params.get('tabId'), 10);
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] ? tabs[0].id : null;
  }

  async function extract() {
    await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      files: ['src/lib/util.js', 'src/lib/html2md.js', 'src/lib/odoo-dom.js'],
    });
    const results = await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      func: function (profile, options) {
        return globalThis.O2C.extract(profile, options);
      },
      args: [state.profile, { openTabs: state.settings.openTabs }],
    });
    return results && results[0] ? results[0].result : null;
  }

  function folderLabel(choice) {
    if (choice.folder === '') return '(dossier de base)';
    return choice.folder || '';
  }

  function resolveAll() {
    state.choices = state.extraction.records.map(function (record, index) {
      const previous = state.choices[index];
      if (previous && previous.manual) return previous;
      const res = O2C.resolveFolder(record, state.profile, state.settings.remembered, state.folders);
      return { folder: res.folder, auto: res.folder, key: res.key, reason: res.reason, candidates: res.candidates, source: res.source, manual: false, remember: false };
    });
  }

  function reasonText(choice) {
    switch (choice.reason) {
      case 'no_key':
        return 'Aucun code ni projet lisible pour deviner le dossier : choisis-le.';
      case 'no_match':
        return 'Aucun dossier ne correspond à « ' + choice.key + ' » : choisis-le.';
      case 'ambiguous':
        return 'Plusieurs dossiers possibles pour « ' + choice.key + ' » : choisis-le.';
      case 'missing_folder':
        return (
          'Le dossier prévu (' + (choice.candidates || []).join(', ') + ') n’existe pas dans « ' + baseName() + ' » : choisis-en un autre, ou vérifie le dossier de base dans les réglages.'
        );
      case 'not_listed':
        return 'Autorise l’accès au dossier de base pour trouver le dossier de « ' + choice.key + ' ».';
      default:
        return '';
    }
  }

  function baseName() {
    return (state.baseHandle && state.baseHandle.name) || 'le dossier de base';
  }

  function renderRecords() {
    const list = $('records');
    list.textContent = '';
    state.extraction.records.forEach(function (record, index) {
      const choice = state.choices[index];
      const head = el('div', { className: 'head', text: [record.code, record.title].filter(Boolean).join(' · ') || '(sans titre)' });
      const meta = el('div', {
        className: 'meta',
        text: record.modelLabel + (record.model ? ' (' + record.model + ')' : '') + (record.id ? ' #' + record.id : ''),
      });
      const select = el('select', { 'data-index': String(index), 'aria-label': 'Dossier du projet' });
      if (!choice.folder && choice.folder !== '') select.appendChild(el('option', { value: '__none__', text: 'Choisir un dossier…' }));
      select.appendChild(el('option', { value: '', text: '(dossier de base)' }));
      const names = (state.folders || []).slice();
      if (choice.folder && names.indexOf(choice.folder) === -1) names.push(choice.folder);
      names.forEach(function (name) {
        select.appendChild(el('option', { value: name, text: name }));
      });
      select.value = choice.folder === null || choice.folder === undefined ? '__none__' : choice.folder;
      select.addEventListener('change', function () {
        const value = select.value === '__none__' ? null : select.value;
        state.choices[index] = Object.assign({}, choice, { folder: value, manual: true, remember: !!(value && choice.key && value !== choice.auto) });
        renderRecords();
        updateActions();
      });
      const notes = el('ul', { className: 'notes' });
      const reason = choice.folder === null || choice.folder === undefined ? reasonText(choice) : '';
      if (reason) notes.appendChild(el('li', { className: 'warn', text: reason }));
      if (choice.source === 'remembered') notes.appendChild(el('li', { text: 'Dossier retenu lors d’un choix précédent.' }));
      (record.warnings || []).forEach(function (w) {
        notes.appendChild(el('li', { className: 'warn', text: w }));
      });
      if (record.estimates && !record.estimates.empty) {
        Object.keys(record.estimates.byRole).forEach(function (key) {
          const r = record.estimates.byRole[key];
          if (r.lines) notes.appendChild(el('li', { text: 'Estimation ' + r.label + ' : ' + O2C.util.formatHours(r.hours) }));
        });
      }
      (record.missing || []).forEach(function (m) {
        notes.appendChild(el('li', { text: 'Non trouvé : ' + m.label + ' (' + m.reason + ')' }));
      });
      const children = [head, meta, el('label', { text: 'Dossier' }, [select])];
      if (choice.manual && choice.folder && choice.key) {
        const box = el('input', { type: 'checkbox' });
        box.checked = !!choice.remember;
        box.addEventListener('change', function () {
          state.choices[index].remember = box.checked;
        });
        children.push(el('label', { className: 'remember' }, [box, el('span', { text: 'Retenir pour « ' + choice.key + ' »' })]));
      }
      children.push(notes);
      list.appendChild(el('li', { className: 'record' }, children));
    });
  }

  function updateActions() {
    const ready =
      !state.busy &&
      (state.permission === 'granted' || state.permission === 'prompt') &&
      state.choices.length > 0 &&
      state.choices.every(function (c) {
        return c.folder !== null && c.folder !== undefined;
      });
    $('actions').hidden = !state.extraction || !state.extraction.ok;
    ['launch-cli', 'launch-desktop'].forEach(function (id) {
      const button = $(id);
      button.disabled = !ready;
      button.classList.toggle('primary', button.getAttribute('data-mode') === state.settings.defaultMode);
    });
  }

  async function loadFolders() {
    state.permission = await O2C.fs.permissionState(state.baseHandle, state.settings.testSimulatePermission);
    $('permission').hidden = state.permission !== 'prompt';
    if (state.permission === 'denied') {
      showSetup('L’accès au dossier de base a été refusé. Choisis-le à nouveau dans les réglages.');
      return;
    }
    if (state.permission !== 'granted') return;
    try {
      state.folders = await O2C.fs.listFolders(state.baseHandle);
      $('permission').hidden = true;
    } catch (e) {
      state.permission = 'missing';
      showSetup('Le dossier de base est introuvable (déplacé ou supprimé ?). Choisis-le à nouveau dans les réglages.');
    }
  }

  function showSetup(text) {
    const box = $('setup');
    box.textContent = '';
    box.appendChild(el('p', { text: text }));
    const button = el('button', { type: 'button', text: 'Ouvrir les réglages' });
    button.addEventListener('click', openOptions);
    box.appendChild(button);
    box.hidden = false;
  }

  async function grant() {
    state.permission = await O2C.fs.ensurePermission(state.baseHandle, state.settings.testSimulatePermission);
    if (state.permission !== 'granted') {
      message('Accès non accordé. Tu peux aussi le faire depuis les réglages.', 'warn');
      return;
    }
    await loadFolders();
    resolveAll();
    renderRecords();
    updateActions();
  }

  async function launch(mode) {
    if (state.busy) return;
    state.busy = true;
    updateActions();
    $('result').hidden = true;
    try {
      // The click is the user gesture the browser needs to confirm folder access.
      const permission = await O2C.fs.ensurePermission(state.baseHandle, state.settings.testSimulatePermission);
      if (permission !== 'granted') throw new Error('Accès au dossier de base non accordé.');
      if (state.folders === null) {
        // Access was confirmed by this click: list the folders and check the choices again.
        state.permission = permission;
        await loadFolders();
        resolveAll();
        renderRecords();
        if (state.folders === null) throw new Error('Le dossier de base n’a pas pu être lu.');
        const pending = state.choices.filter(function (c) {
          return c.folder === null || c.folder === undefined || (c.folder && state.folders.indexOf(c.folder) === -1);
        });
        if (pending.length) throw new Error('Dossier à choisir dans la liste, puis clique à nouveau.');
      }
      const records = state.extraction.records;
      if (records.length > state.settings.maxRecords) {
        throw new Error(records.length + ' fiches sélectionnées : le maximum réglé est ' + state.settings.maxRecords + '.');
      }
      const urls = [];
      const written = [];
      const remembered = Object.assign({}, state.settings.remembered);
      const now = new Date();
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        const choice = state.choices[i];
        // Distinct names even when two records share a code in the same second.
        const date = new Date(now.getTime() + i * 1000);
        const fileName = O2C.handoffFileName(record, date);
        const folderPath = O2C.joinPath(state.settings.basePath, choice.folder ? [choice.folder] : []);
        const filePath = O2C.joinPath(state.settings.basePath, (choice.folder ? [choice.folder] : []).concat(['.claude-handoff', fileName]));
        if (!folderPath || !filePath) throw new Error('Chemin du dossier de base invalide : corrige-le dans les réglages.');
        const markdown = O2C.buildHandoffMarkdown(record, state.extraction.page, {
          readAt: now,
          warnings: state.extraction.warnings,
          folderNote: choice.folder ? choice.folder : 'dossier de base (aucun dossier de projet choisi)',
        });
        const res = await O2C.fs.writeHandoff(state.baseHandle, choice.folder || '', fileName, markdown, {
          retentionDays: state.settings.retentionDays,
        });
        written.push(res.relativePath);
        const prompt = O2C.buildPrompt(state.profile.promptTemplate, {
          file: filePath,
          modelLabel: record.modelLabel,
          model: record.model || '',
          id: record.id || '',
          idText: record.id ? 'id ' + record.id : 'id inconnu : chercher par code ou par titre',
          code: record.code || '',
          title: record.title || '',
          folder: choice.folder || '',
          date: now.toLocaleString('fr-BE'),
        });
        const link = O2C.buildLink(mode, folderPath, prompt);
        if (!link.ok) throw new Error(link.error);
        urls.push(link.url);
        if (choice.remember && choice.key && choice.folder) remembered[O2C.util.normalizeKey(choice.key)] = choice.folder;
      }
      if (JSON.stringify(remembered) !== JSON.stringify(state.settings.remembered)) {
        await O2C.settings.save({ remembered: remembered });
        state.settings.remembered = remembered;
      }
      const response = await chrome.runtime.sendMessage({ type: 'o2c-launch', urls: urls, tabId: state.tabId });
      const box = $('result');
      box.textContent = '';
      box.className = 'box ok';
      box.appendChild(el('p', { text: written.length === 1 ? 'Contexte écrit :' : written.length + ' contextes écrits :' }));
      const ul = el('ul', { className: 'notes' });
      written.forEach(function (p) {
        ul.appendChild(el('li', {}, [el('code', { text: p })]));
      });
      box.appendChild(ul);
      box.appendChild(
        el('p', {
          text:
            (mode === 'cli' ? 'Claude Code s’ouvre dans le terminal' : 'Claude Desktop s’ouvre') +
            ' avec le prompt prérempli : vérifie-le puis appuie sur Entrée.' +
            (response && response.ok === false ? ' (Ouverture : ' + response.error + ')' : ''),
        })
      );
      box.hidden = false;
    } catch (e) {
      const box = $('result');
      box.textContent = '';
      box.className = 'box warn';
      box.appendChild(el('p', { text: 'Rien n’a été ouvert : ' + ((e && e.message) || e) }));
      box.hidden = false;
    } finally {
      state.busy = false;
      updateActions();
    }
  }

  async function main() {
    $('open-options').addEventListener('click', openOptions);
    $('grant').addEventListener('click', grant);
    $('launch-cli').addEventListener('click', function () {
      launch('cli');
    });
    $('launch-desktop').addEventListener('click', function () {
      launch('desktop');
    });
    state.settings = await O2C.settings.load();
    const active = await O2C.settings.activeProfile(state.settings);
    state.profile = active.profile;
    active.problems.forEach(function (p) {
      message(p, 'warn');
    });
    state.tabId = await findTab();
    if (state.tabId === null) {
      setStatus('Aucun onglet actif.', true);
      return;
    }
    try {
      state.extraction = await extract();
    } catch (e) {
      setStatus('Impossible de lire cet onglet (page interne du navigateur, PDF ou page protégée).', true);
      return;
    }
    if (!state.extraction) {
      setStatus('La lecture de la page n’a rien renvoyé.', true);
      return;
    }
    if (!state.extraction.ok) {
      setStatus(state.extraction.error.message, true);
      return;
    }
    const count = state.extraction.records.length;
    setStatus(count === 1 ? 'Fiche lue à l’écran.' : count + ' fiches cochées lues à l’écran.');
    (state.extraction.warnings || []).forEach(function (w) {
      message(w, 'warn');
    });
    if (count > state.settings.maxRecords) {
      message('Maximum ' + state.settings.maxRecords + ' fiches à la fois (réglable) : décoche des lignes.', 'warn');
    }
    const pathCheck = O2C.checkAbsolutePath(state.settings.basePath);
    state.baseHandle = await O2C.fs.loadBaseHandle().catch(function () {
      return null;
    });
    if (!state.baseHandle || !pathCheck.ok) {
      showSetup(
        !state.baseHandle
          ? 'Choisis d’abord le dossier qui contient tes projets, dans les réglages.'
          : 'Chemin complet du dossier de base à corriger dans les réglages : ' + pathCheck.error
      );
      state.permission = 'missing';
    } else {
      if (pathCheck.path.split(/[\\/]/).pop() !== state.baseHandle.name) {
        message(
          'Attention : le dossier autorisé (« ' + state.baseHandle.name + ' ») ne porte pas le nom de la fin du chemin saisi (' + pathCheck.path + ').',
          'warn'
        );
      }
      await loadFolders();
    }
    resolveAll();
    renderRecords();
    updateActions();
  }

  main().catch(function (e) {
    setStatus('Erreur inattendue : ' + ((e && e.message) || e), true);
  });
})();
