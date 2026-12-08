// Options page: base folder (handle + absolute path), opening preferences, profile, remembered folders.
(function () {
  const O2C = globalThis.O2C;

  function $(id) {
    return document.getElementById(id);
  }

  function flash(text) {
    $('saved').textContent = text;
    setTimeout(function () {
      if ($('saved').textContent === text) $('saved').textContent = '';
    }, 2500);
  }

  async function save(values) {
    await O2C.settings.save(values);
    flash('Enregistré.');
  }

  async function refreshPicked() {
    const handle = await O2C.fs.loadBaseHandle().catch(function () {
      return null;
    });
    $('picked').textContent = handle ? 'Dossier autorisé : « ' + handle.name + ' »' : 'Aucun dossier choisi.';
    return handle;
  }

  async function checkPath() {
    const value = $('base-path').value;
    const out = $('path-check');
    if (!value.trim()) {
      out.textContent = 'Indique le chemin complet.';
      out.className = 'check error';
      return false;
    }
    const res = O2C.checkAbsolutePath(value);
    if (!res.ok) {
      out.textContent = res.error;
      out.className = 'check error';
      return false;
    }
    const handle = await O2C.fs.loadBaseHandle().catch(function () {
      return null;
    });
    if (handle && res.path.split(/[\\/]/).pop() !== handle.name) {
      out.textContent = 'Le chemin se termine par « ' + res.path.split(/[\\/]/).pop() + ' » mais le dossier autorisé s’appelle « ' + handle.name + ' ».';
      out.className = 'check error';
      return true;
    }
    out.textContent = 'Chemin valide.';
    out.className = 'check ok';
    return true;
  }

  async function renderProfile() {
    const stored = await O2C.settings.load();
    const active = await O2C.settings.activeProfile(stored);
    $('profile-name').textContent = active.profile.name + (active.profile.version ? ' (v' + active.profile.version + ')' : '');
    $('profile-source').textContent = active.source === 'custom' ? '(importé)' : '(standard)';
    const list = $('profile-messages');
    list.textContent = '';
    active.problems.forEach(function (p) {
      const li = document.createElement('li');
      li.className = 'warn';
      li.textContent = p;
      list.appendChild(li);
    });
  }

  async function renderRemembered() {
    const stored = await O2C.settings.load();
    const list = $('remembered');
    list.textContent = '';
    const keys = Object.keys(stored.remembered || {}).sort();
    if (!keys.length) {
      const li = document.createElement('li');
      li.className = 'muted';
      li.textContent = 'Aucun.';
      list.appendChild(li);
      return;
    }
    keys.forEach(function (key) {
      const li = document.createElement('li');
      li.textContent = key + ' → ' + stored.remembered[key];
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Oublier';
      button.addEventListener('click', async function () {
        const current = await O2C.settings.load();
        delete current.remembered[key];
        await save({ remembered: current.remembered });
        renderRemembered();
      });
      li.appendChild(button);
      list.appendChild(li);
    });
  }

  async function main() {
    const stored = await O2C.settings.load();
    $('base-path').value = stored.basePath;
    document.querySelectorAll('input[name="mode"]').forEach(function (r) {
      r.checked = r.value === stored.defaultMode;
      r.addEventListener('change', function () {
        if (r.checked) save({ defaultMode: r.value });
      });
    });
    $('open-tabs').checked = stored.openTabs !== false;
    $('open-tabs').addEventListener('change', function () {
      save({ openTabs: $('open-tabs').checked });
    });
    $('max-records').value = stored.maxRecords;
    $('max-records').addEventListener('change', function () {
      const n = Math.max(1, Math.min(20, parseInt($('max-records').value, 10) || 5));
      $('max-records').value = n;
      save({ maxRecords: n });
    });
    $('retention').value = stored.retentionDays;
    $('retention').addEventListener('change', function () {
      const n = Math.max(0, Math.min(365, parseInt($('retention').value, 10) || 0));
      $('retention').value = n;
      save({ retentionDays: n });
    });
    $('base-path').addEventListener('change', async function () {
      const ok = await checkPath();
      const res = O2C.checkAbsolutePath($('base-path').value);
      if (ok && res.ok) save({ basePath: res.path });
    });

    $('pick').addEventListener('click', async function () {
      if (typeof window.showDirectoryPicker !== 'function') {
        $('picked').textContent = 'Ce navigateur ne permet pas de choisir un dossier (Chrome, Edge, Brave ou Arc récents nécessaires).';
        return;
      }
      try {
        const handle = await window.showDirectoryPicker({ id: 'odoo-to-claude-base', mode: 'readwrite' });
        await O2C.fs.saveBaseHandle(handle);
        await refreshPicked();
        await checkPath();
        flash('Dossier enregistré.');
      } catch (e) {
        if (e && e.name !== 'AbortError') $('picked').textContent = 'Échec : ' + e.message;
      }
    });

    $('test-access').addEventListener('click', async function () {
      const out = $('access-result');
      const handle = await O2C.fs.loadBaseHandle().catch(function () {
        return null;
      });
      if (!handle) {
        out.textContent = 'Choisis d’abord le dossier.';
        return;
      }
      const current = await O2C.settings.load();
      const state = await O2C.fs.ensurePermission(handle, current.testSimulatePermission);
      if (state !== 'granted') {
        out.textContent = 'Accès non accordé (' + state + ').';
        return;
      }
      try {
        const folders = await O2C.fs.listFolders(handle);
        out.textContent = 'Accès OK : ' + folders.length + ' dossier(s) de projet.';
      } catch (e) {
        out.textContent = 'Dossier introuvable : ' + e.message;
      }
    });

    $('profile-file').addEventListener('change', async function () {
      const list = $('profile-messages');
      list.textContent = '';
      const file = $('profile-file').files[0];
      if (!file) return;
      const add = function (text, kind) {
        const li = document.createElement('li');
        li.className = kind;
        li.textContent = text;
        list.appendChild(li);
      };
      if (file.size > 2 * 1024 * 1024) return add('Fichier trop gros (2 Mo maximum).', 'error');
      let profile;
      try {
        profile = JSON.parse(await file.text());
      } catch (e) {
        return add('JSON illisible : ' + e.message, 'error');
      }
      const check = O2C.validateProfile(profile);
      if (!check.ok) {
        check.errors.forEach(function (err) {
          add(err, 'error');
        });
        add('Profil non importé.', 'error');
        return;
      }
      await save({ customProfile: profile });
      await renderProfile();
      check.warnings.forEach(function (w) {
        add(w, 'warn');
      });
      add('Profil « ' + profile.name + ' » importé.', '');
      $('profile-file').value = '';
    });

    $('profile-reset').addEventListener('click', async function () {
      await chrome.storage.local.remove('customProfile');
      await renderProfile();
      flash('Profil standard rétabli.');
    });

    await refreshPicked();
    if (stored.basePath) await checkPath();
    await renderProfile();
    await renderRemembered();
  }

  main();
})();
