// The real extension loaded in Chromium: popup, folder, hand-off file, links, and what can go wrong.
// The base folder is an origin-private folder (same API as a folder picked by the user); links are
// recorded instead of opened (test mode), since no Claude is installed in the test browser.
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('../helpers');

function synthetic(name) {
  return h.fixture(path.join(__dirname, '..', 'fixtures', 'synthetic'), name);
}

async function start(options) {
  const opts = options || {};
  const env = await h.launchWithExtension();
  const entries = [synthetic('task_form'), synthetic('task_list')].concat(opts.entries || []);
  await h.routeFixtures(env.context, entries);
  const admin = await h.setupExtension(env, opts);
  const target = opts.target || synthetic('task_form');
  const page = await env.context.newPage();
  await page.goto(target.url, { waitUntil: 'domcontentloaded' });
  const tabId = await h.tabIdFor(env, target.url);
  return { env, admin, page, tabId };
}

async function popupFor(s) {
  const popup = await h.openPopup(s.env, s.tabId);
  await expect(popup.locator('#status')).not.toHaveText('Lecture de la page…');
  return popup;
}

async function waitLinks(admin, count) {
  await expect.poll(async () => (await h.testLinks(admin)).length, { timeout: 15000 }).toBe(count);
  return h.testLinks(admin);
}

test.describe('parcours normal', () => {
  test('Terminal : fichier écrit dans le bon dossier, lien CLI correct', async () => {
    const s = await start({ folders: ['ACME', 'Other'] });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('.record .head')).toContainText('ACME-12');
      await expect(popup.locator('.record select')).toHaveValue('ACME');
      await expect(popup.locator('#launch-cli')).toBeEnabled();
      await expect(popup.locator('#launch-cli')).toHaveClass(/primary/);
      await popup.click('#launch-cli');
      await expect(popup.locator('#result')).toContainText('Contexte écrit');
      const links = await waitLinks(s.admin, 1);
      const files = await h.readBase(s.admin);
      const names = Object.keys(files);
      const handoff = names.find((n) => /^ACME\/\.claude-handoff\/\d{8}-\d{6}-ACME-12\.md$/.test(n));
      expect(handoff).toBeTruthy();
      expect(files['ACME/.claude-handoff/.gitignore']).toContain('*');
      const md = files[handoff];
      expect(md).toContain('# Tâche ACME-12 : Export CSV');
      expect(md).toContain('**Projet** : ACME - Odoo');
      expect(md).toContain('**Assignés** : Alice, Bob');
      expect(md).toContain('## Description');
      expect(md).toContain('### Context');
      expect(md).toContain('| Date | YYYY-MM-DD |');
      expect(md).toContain('**Custom note** : Visible custom value');
      expect(md).toContain('Ne pas enregistrer ce contenu dans la mémoire');
      const url = new URL(links[0]);
      expect(links[0].startsWith('claude-cli://open?')).toBe(true);
      expect(url.searchParams.get('cwd')).toBe('/Users/test/Projects/ACME');
      const q = url.searchParams.get('q');
      expect(q).toContain('/Users/test/Projects/' + handoff);
      expect(q).toContain('ACME-12');
      expect(q).not.toMatch(/\n/);
      expect(Object.keys(files).filter((n) => n.startsWith('Other/'))).toEqual([]);
    } finally {
      await s.env.context.close();
    }
  });

  test('Desktop : lien claude://code/new avec le dossier', async () => {
    const s = await start({ folders: ['ACME'], settings: { defaultMode: 'desktop' } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#launch-desktop')).toHaveClass(/primary/);
      await popup.click('#launch-desktop');
      const links = await waitLinks(s.admin, 1);
      const url = new URL(links[0]);
      expect(links[0].startsWith('claude://code/new?')).toBe(true);
      expect(url.searchParams.get('folder')).toBe('/Users/test/Projects/ACME');
    } finally {
      await s.env.context.close();
    }
  });

  test('liste : une session par ligne cochée, espacées', async () => {
    const s = await start({ folders: ['ACME', 'BETA'], target: synthetic('task_list') });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#status')).toContainText('3 fiches');
      await expect(popup.locator('.record')).toHaveCount(3);
      const t0 = Date.now();
      await popup.click('#launch-cli');
      const links = await waitLinks(s.admin, 3);
      expect(Date.now() - t0).toBeGreaterThan(2500);
      expect(links.map((l) => new URL(l).searchParams.get('cwd'))).toEqual([
        '/Users/test/Projects/ACME',
        '/Users/test/Projects/ACME',
        '/Users/test/Projects/BETA',
      ]);
      const files = Object.keys(await h.readBase(s.admin)).filter((n) => n.endsWith('.md'));
      expect(files.length).toBe(3);
      expect(new Set(files).size).toBe(3);
    } finally {
      await s.env.context.close();
    }
  });
});

test.describe('dossier à choisir', () => {
  test('aucun dossier ne correspond : choix, mémorisation, puis automatique', async () => {
    const s = await start({ folders: ['Clients-divers', 'Zeta'] });
    try {
      let popup = await popupFor(s);
      await expect(popup.locator('.record .notes')).toContainText('choisis-le');
      await expect(popup.locator('#launch-cli')).toBeDisabled();
      await popup.selectOption('.record select', 'Zeta');
      await expect(popup.locator('.record .remember input')).toBeChecked();
      await popup.click('#launch-cli');
      await waitLinks(s.admin, 1);
      const stored = await s.admin.evaluate(async () => (await chrome.storage.local.get('remembered')).remembered);
      expect(stored).toEqual({ acme: 'Zeta' });
      expect(Object.keys(await h.readBase(s.admin)).some((n) => n.startsWith('Zeta/.claude-handoff/'))).toBe(true);
      await popup.close();
      popup = await popupFor(s);
      await expect(popup.locator('.record select')).toHaveValue('Zeta');
      await expect(popup.locator('.record .notes')).toContainText('retenu');
    } finally {
      await s.env.context.close();
    }
  });

  test('choix « dossier de base » : fichier et session à la racine', async () => {
    const s = await start({ folders: ['Zeta'] });
    try {
      const popup = await popupFor(s);
      await popup.selectOption('.record select', '');
      await popup.click('#launch-cli');
      const links = await waitLinks(s.admin, 1);
      expect(new URL(links[0]).searchParams.get('cwd')).toBe('/Users/test/Projects');
      expect(Object.keys(await h.readBase(s.admin)).some((n) => n.startsWith('.claude-handoff/'))).toBe(true);
    } finally {
      await s.env.context.close();
    }
  });

  test('dossier supprimé entre l’ouverture et le clic : rien écrit, rien ouvert', async () => {
    const s = await start({ folders: ['ACME'] });
    try {
      const popup = await popupFor(s);
      await s.admin.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const base = await root.getDirectoryHandle('Projects');
        await base.removeEntry('ACME', { recursive: true });
      });
      await popup.click('#launch-cli');
      await expect(popup.locator('#result')).toContainText('Rien n’a été ouvert');
      expect(await h.testLinks(s.admin)).toEqual([]);
      expect(Object.keys(await h.readBase(s.admin))).toEqual([]);
    } finally {
      await s.env.context.close();
    }
  });
});

test.describe('configuration manquante ou cassée', () => {
  test('dossier de base jamais choisi', async () => {
    const env = await h.launchWithExtension();
    try {
      await h.routeFixtures(env.context, [synthetic('task_form')]);
      const admin = await env.context.newPage();
      await admin.goto('chrome-extension://' + env.extensionId + '/src/options/options.html');
      await admin.evaluate(async () => chrome.storage.local.set({ testMode: true, basePath: '/Users/test/Projects' }));
      const page = await env.context.newPage();
      await page.goto(synthetic('task_form').url);
      const popup = await h.openPopup(env, await h.tabIdFor(env, synthetic('task_form').url));
      await expect(popup.locator('#setup')).toContainText('Choisis d’abord le dossier');
      await expect(popup.locator('#launch-cli')).toBeDisabled();
    } finally {
      await env.context.close();
    }
  });

  test('chemin complet absent ou relatif', async () => {
    const s = await start({ folders: ['ACME'], basePath: 'Projects' });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#setup')).toContainText('Chemin complet');
      await expect(popup.locator('#launch-cli')).toBeDisabled();
    } finally {
      await s.env.context.close();
    }
  });

  test('chemin qui ne finit pas par le nom du dossier autorisé : avertissement', async () => {
    const s = await start({ folders: ['ACME'], basePath: '/Users/test/Autre' });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#messages')).toContainText('ne porte pas le nom');
    } finally {
      await s.env.context.close();
    }
  });

  test('accès au dossier à reconfirmer (après redémarrage du navigateur)', async () => {
    const s = await start({ folders: ['ACME'], settings: { testSimulatePermission: 'prompt' } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#permission')).toBeVisible();
      await expect(popup.locator('#launch-cli')).toBeDisabled();
      await popup.click('#grant');
      await expect(popup.locator('#messages')).toContainText('Accès non accordé');
    } finally {
      await s.env.context.close();
    }
  });

  test('accès à reconfirmer, dossier connu par la table : un clic autorise, liste et ouvre', async () => {
    const customProfile = {
      id: 't', name: 'Table', version: 1, extends: 'generic',
      folderRules: [{ from: 'code', pattern: '^([A-Z]+)-\\d+$', map: 'clients' }],
      folderMaps: { clients: { ACME: 'ACME' } },
    };
    const s = await start({ folders: ['ACME', 'Other'], settings: { customProfile, testSimulatePermission: 'prompt-grant' } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#permission')).toBeVisible();
      await expect(popup.locator('.record select')).toHaveValue('ACME');
      await expect(popup.locator('.record .notes')).not.toContainText('n’existe pas');
      await expect(popup.locator('#launch-cli')).toBeEnabled();
      await popup.click('#launch-cli');
      await expect(popup.locator('#result')).toContainText('Contexte écrit');
      const [link] = await waitLinks(s.admin, 1);
      expect(new URL(link).searchParams.get('cwd')).toBe('/Users/test/Projects/ACME');
      await expect(popup.locator('#permission')).toBeHidden();
    } finally {
      await s.env.context.close();
    }
  });

  test('accès à reconfirmer, dossier de la table absent en réalité : rien n’est ouvert, le dossier de base est nommé', async () => {
    const customProfile = {
      id: 't', name: 'Table', version: 1, extends: 'generic',
      folderRules: [{ from: 'code', pattern: '^([A-Z]+)-\\d+$', map: 'clients' }],
      folderMaps: { clients: { ACME: 'Disparu' } },
    };
    const s = await start({ folders: ['Other'], settings: { customProfile, testSimulatePermission: 'prompt-grant' } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('.record select')).toHaveValue('Disparu');
      await popup.click('#launch-cli');
      await expect(popup.locator('#result')).toContainText('Dossier à choisir');
      await expect(popup.locator('.record .notes')).toContainText('Le dossier prévu (Disparu) n’existe pas dans « Projects »');
      await expect(popup.locator('#launch-cli')).toBeDisabled();
      expect(await h.testLinks(s.admin)).toEqual([]);
    } finally {
      await s.env.context.close();
    }
  });

  test('accès à reconfirmer sans table : demande d’autoriser, pas de « dossier absent »', async () => {
    const s = await start({ folders: ['ACME'], settings: { testSimulatePermission: 'prompt-grant' } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('.record .notes')).toContainText('Autorise l’accès au dossier de base');
      await expect(popup.locator('#launch-cli')).toBeDisabled();
      await popup.click('#grant');
      await expect(popup.locator('.record select')).toHaveValue('ACME');
      await expect(popup.locator('#launch-cli')).toBeEnabled();
    } finally {
      await s.env.context.close();
    }
  });

  test('accès refusé', async () => {
    const s = await start({ folders: ['ACME'], settings: { testSimulatePermission: 'denied' } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#setup')).toContainText('refusé');
      await expect(popup.locator('#launch-cli')).toBeDisabled();
    } finally {
      await s.env.context.close();
    }
  });

  test('profil importé devenu invalide : profil standard utilisé, message', async () => {
    const s = await start({ folders: ['ACME'], settings: { customProfile: { id: 'x', name: 'Cassé', models: 'pas un objet' } } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#messages')).toContainText('invalide, profil standard utilisé');
      await expect(popup.locator('.record .head')).toContainText('ACME-12');
    } finally {
      await s.env.context.close();
    }
  });

  test('trop de fiches cochées pour le maximum réglé', async () => {
    const s = await start({ folders: ['ACME', 'BETA'], target: synthetic('task_list'), settings: { maxRecords: 2 } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#messages')).toContainText('Maximum 2');
      await popup.click('#launch-cli');
      await expect(popup.locator('#result')).toContainText('maximum réglé est 2');
      expect(await h.testLinks(s.admin)).toEqual([]);
      expect(Object.keys(await h.readBase(s.admin)).filter((n) => n.endsWith('.md'))).toEqual([]);
    } finally {
      await s.env.context.close();
    }
  });
});

test.describe('pages non prises en charge', () => {
  test('site qui n’est pas Odoo', async () => {
    const other = { url: 'http://autre.test/page', html: path.join(__dirname, '..', 'fixtures', 'synthetic', 'task_list.json') };
    const s = await start({ folders: ['ACME'], entries: [{ url: other.url, html: other.html, transform: () => '<html><body><p>Bonjour</p></body></html>' }], target: { url: other.url } });
    try {
      const popup = await popupFor(s);
      await expect(popup.locator('#status')).toContainText("n'est pas une page de l'interface Odoo");
      await expect(popup.locator('#actions')).toBeHidden();
    } finally {
      await s.env.context.close();
    }
  });

  test('onglet interne du navigateur', async () => {
    const env = await h.launchWithExtension();
    try {
      const admin = await h.setupExtension(env, { folders: ['ACME'] });
      const blank = await env.context.newPage();
      await blank.goto('chrome://version');
      const tabId = await env.worker.evaluate(async () => (await chrome.tabs.query({})).filter((t) => !t.url || t.url.startsWith('chrome://'))[0].id);
      const popup = await h.openPopup(env, tabId);
      await expect(popup.locator('#status')).toContainText('Impossible de lire cet onglet');
      expect(admin).toBeTruthy();
    } finally {
      await env.context.close();
    }
  });
});

test.describe('fichiers de contexte', () => {
  test('nettoyage : vieux fichiers de l’extension supprimés, le reste jamais', async () => {
    const s = await start({ folders: ['ACME'], settings: { retentionDays: 7 } });
    try {
      await s.admin.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const dir = await (await (await root.getDirectoryHandle('Projects')).getDirectoryHandle('ACME')).getDirectoryHandle('.claude-handoff', { create: true });
        for (const [name, text] of [
          ['20200101-000000-OLD-1.md', 'vieux'],
          ['notes.md', 'à moi'],
          ['20200101-000000-OLD-2.txt', 'autre extension'],
          ['.gitignore', '# mon ignore\n*\n'],
        ]) {
          const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
          await w.write(text);
          await w.close();
        }
      });
      const popup = await popupFor(s);
      await popup.click('#launch-cli');
      await waitLinks(s.admin, 1);
      const files = await h.readBase(s.admin);
      expect(files['ACME/.claude-handoff/20200101-000000-OLD-1.md']).toBeUndefined();
      expect(files['ACME/.claude-handoff/notes.md']).toBe('à moi');
      expect(files['ACME/.claude-handoff/20200101-000000-OLD-2.txt']).toBe('autre extension');
      expect(files['ACME/.claude-handoff/.gitignore']).toBe('# mon ignore\n*\n');
    } finally {
      await s.env.context.close();
    }
  });

  test('double clic : une seule session', async () => {
    const s = await start({ folders: ['ACME'] });
    try {
      const popup = await popupFor(s);
      await popup.locator('#launch-cli').dblclick();
      await waitLinks(s.admin, 1);
      await popup.waitForTimeout(2000);
      expect((await h.testLinks(s.admin)).length).toBe(1);
      expect(Object.keys(await h.readBase(s.admin)).filter((n) => n.endsWith('.md')).length).toBe(1);
    } finally {
      await s.env.context.close();
    }
  });

  test('le service worker refuse tout lien qui n’est pas Claude', async () => {
    const s = await start({ folders: ['ACME'] });
    try {
      const res = await s.admin.evaluate(async (tabId) =>
        chrome.runtime.sendMessage({ type: 'o2c-launch', tabId, urls: ['https://evil.test/', 'javascript:alert(1)', 'file:///etc/passwd', 'claude-cli://open?cwd=%2Fa&q=ok'] }),
        s.tabId
      );
      expect(res.ok).toBe(true);
      expect(await waitLinks(s.admin, 1)).toEqual(['claude-cli://open?cwd=%2Fa&q=ok']);
    } finally {
      await s.env.context.close();
    }
  });
});

test.describe('réglages', () => {
  test('import de profil : JSON cassé, profil invalide, profil valide, retour au standard', async () => {
    const env = await h.launchWithExtension();
    try {
      const page = await h.setupExtension(env, { folders: [] });
      await page.reload();
      const upload = async (name, content) =>
        page.setInputFiles('#profile-file', { name, mimeType: 'application/json', buffer: Buffer.from(content) });
      await upload('casse.json', '{ pas du json');
      await expect(page.locator('#profile-messages')).toContainText('JSON illisible');
      await upload('invalide.json', JSON.stringify({ id: 'x', name: 'X', promptTemplate: 'sans fichier' }));
      await expect(page.locator('#profile-messages')).toContainText('{file}');
      await expect(page.locator('#profile-name')).toContainText('Odoo standard');
      await upload('ok.json', JSON.stringify({ id: 'acme', name: 'Acme', version: 2, extends: 'generic', models: {} }));
      await expect(page.locator('#profile-name')).toContainText('Acme (v2)');
      await expect(page.locator('#profile-source')).toContainText('importé');
      await page.click('#profile-reset');
      await expect(page.locator('#profile-name')).toContainText('Odoo standard');
    } finally {
      await env.context.close();
    }
  });

  test('chemin du dossier de base : validation et enregistrement', async () => {
    const env = await h.launchWithExtension();
    try {
      const page = await h.setupExtension(env, { folders: [], basePath: '' });
      await page.reload();
      await page.fill('#base-path', '~/Projets');
      await page.locator('#base-path').dispatchEvent('change');
      await expect(page.locator('#path-check')).toContainText('sans « ~ »');
      await page.fill('#base-path', '/Users/test/Projects/');
      await page.locator('#base-path').dispatchEvent('change');
      await expect(page.locator('#path-check')).toContainText('Chemin valide');
      await expect.poll(async () => page.evaluate(async () => (await chrome.storage.local.get('basePath')).basePath)).toBe('/Users/test/Projects');
      await page.click('#test-access');
      await expect(page.locator('#access-result')).toContainText('Accès OK');
    } finally {
      await env.context.close();
    }
  });

  test('dossiers retenus : liste et oubli', async () => {
    const env = await h.launchWithExtension();
    try {
      const page = await h.setupExtension(env, { folders: [], settings: { remembered: { acme: 'Zeta', beta: 'B' } } });
      await page.reload();
      await expect(page.locator('#remembered li')).toHaveCount(2);
      await page.locator('#remembered li', { hasText: 'acme' }).getByRole('button').click();
      await expect(page.locator('#remembered li')).toHaveCount(1);
      expect(await page.evaluate(async () => (await chrome.storage.local.get('remembered')).remembered)).toEqual({ beta: 'B' });
    } finally {
      await env.context.close();
    }
  });
});
