// Pure logic of the extension, run in a real Chromium page (same engine as the extension).
const { test, expect } = require('@playwright/test');
const h = require('../helpers');

test.beforeEach(async ({ page }) => {
  await h.libPage(page);
});

test.describe('durées (parseHours / formatHours)', () => {
  test('formats Odoo et saisies humaines', async ({ page }) => {
    const r = await page.evaluate(() => {
      const p = O2C.util.parseHours;
      return {
        hhmm: p('06:30'),
        hmm: p('6:05'),
        seconds: p('01:15:00'),
        comma: p('6,5'),
        dot: p('6.25'),
        hText: p('6 h 30'),
        hOnly: p('6h'),
        min: p('45 min'),
        days: p('1,5 j'),
        neg: p('-01:30'),
        zero: p('00:00'),
        badMinutes: p('6:75'),
        empty: p(''),
        junk: p('abc'),
        nbsp: p('\u00a006:00\u200b'),
        format: [O2C.util.formatHours(6.5), O2C.util.formatHours(1.25), O2C.util.formatHours(0), O2C.util.formatHours(-1.5), O2C.util.formatHours(0.999)],
      };
    });
    expect(r.hhmm).toBe(6.5);
    expect(r.hmm).toBeCloseTo(6 + 5 / 60);
    expect(r.seconds).toBe(1.25);
    expect(r.comma).toBe(6.5);
    expect(r.dot).toBe(6.25);
    expect(r.hText).toBe(6.5);
    expect(r.hOnly).toBe(6);
    expect(r.min).toBe(0.75);
    expect(r.days).toBe(12);
    expect(r.neg).toBe(-1.5);
    expect(r.zero).toBe(0);
    expect(r.badMinutes).toBeNull();
    expect(r.empty).toBeNull();
    expect(r.junk).toBeNull();
    expect(r.nbsp).toBe(6);
    expect(r.format).toEqual(['6:30', '1:15', '0:00', '-1:30', '1:00']);
  });
});

test.describe('textes sûrs', () => {
  test('prompt sur une ligne, sans caractères invisibles ni bidi, longueur bornée', async ({ page }) => {
    const r = await page.evaluate(() => {
      const evil = 'Titre\u202Eevil\u2066x\u2069\nligne 2\r\n\u200Bfin\u0007';
      return { safe: O2C.util.promptSafe(evil), long: O2C.util.promptSafe('a'.repeat(500), 50) };
    });
    expect(r.safe).toBe('Titreevilx ligne 2 fin');
    expect(r.long.length).toBe(50);
    expect(r.long.endsWith('…')).toBe(true);
  });

  test('segment de fichier : pas de traversée de dossier, accents retirés', async ({ page }) => {
    const r = await page.evaluate(() => [
      O2C.util.safeFileSegment('../../etc/passwd'),
      O2C.util.safeFileSegment('DEMO-12'),
      O2C.util.safeFileSegment('Tâche spéciale / « test »'),
      O2C.util.safeFileSegment(''),
      O2C.util.safeFileSegment('....'),
      O2C.util.safeFileSegment('🙂🙂'),
      O2C.util.safeFileSegment('x'.repeat(200)).length,
      O2C.util.safeFileSegment('CON'),
    ]);
    expect(r[0]).toBe('etc-passwd');
    expect(r[1]).toBe('DEMO-12');
    expect(r[2]).toBe('Tache-speciale-test');
    expect(r[3]).toBe('record');
    expect(r[4]).toBe('record');
    expect(r[5]).toBe('record');
    expect(r[6]).toBeLessThanOrEqual(60);
    expect(r[7]).toBe('CON');
  });

  test('gabarit : variables inconnues vides, pas d’exécution', async ({ page }) => {
    const r = await page.evaluate(() => O2C.util.renderTemplate('{a}-{b}-{constructor}-{__proto__}', { a: 1 }));
    expect(r).toBe('1---');
  });
});

test.describe('dossier du projet (resolveFolder)', () => {
  const folders = ['ACME', 'Opal', 'ALFA_19', 'ALFA_TEST', 'JUNO', 'juno_19', 'MIKE', 'MIKEC', 'NOVA_19', 'VEGA_18', 'VEGA_17', 'Été Client', 'docs'];
  const profile = {
    folderRules: [
      { from: 'code', pattern: '^([A-Z][A-Z0-9]{1,9})-\\d+$', map: 'clients' },
      { from: 'field:customer', pattern: '^([^,]+)', map: 'customers', match: false },
    ],
    folderMaps: { clients: { NOVA: 'NOVA_19', JUNO: null, OLD: 'Disparu' }, customers: { 'Acme SA': 'ACME' } },
  };
  const cases = [
    ['correspondance exacte', { code: 'MIKE-12' }, {}, 'MIKE', 'match'],
    ['casse différente (OPAL -> Opal)', { code: 'OPAL-3' }, {}, 'Opal', 'match'],
    ['MIKE ne doit pas tomber sur MIKEC', { code: 'MIKE-1' }, {}, 'MIKE', 'match'],
    ['dossier versionné (ALFA -> ALFA_19, pas ALFA_TEST)', { code: 'ALFA-386' }, {}, 'ALFA_19', 'match'],
    ['plusieurs versions : la plus récente (VEGA -> VEGA_18)', { code: 'VEGA-9' }, {}, 'VEGA_18', 'match'],
    ['table du profil (NOVA -> NOVA_19)', { code: 'NOVA-4063' }, {}, 'NOVA_19', 'map'],
    ['table du profil à null : choix manuel', { code: 'JUNO-1' }, {}, null, null],
    ['table vers un dossier absent : choix manuel', { code: 'OLD-1' }, {}, null, null],
    ['choix retenu prioritaire', { code: 'JUNO-1' }, { juno: 'juno_19' }, 'juno_19', 'remembered'],
    ['choix retenu vers un dossier supprimé : ignoré', { code: 'MIKE-1' }, { mike: 'Supprimé' }, 'MIKE', 'match'],
    ['client par nom (table)', { code: null, fields: [{ key: 'customer', text: 'Acme SA, Jean Dupont' }] }, {}, 'ACME', 'map'],
    ['code inconnu', { code: 'ZZZ-1' }, {}, null, null],
    ['clé à null puis règle générique : toujours demander', { code: 'JUNO-1' }, {}, null, null, [{ from: 'code', pattern: '^([A-Z]+)-' }]],
    ['aucune clé', { code: null, fields: [] }, {}, null, null],
    ['code mal formé ignoré', { code: 'mike 12' }, {}, null, null],
  ];
  for (const [name, record, remembered, folder, source, extraRules] of cases) {
    test(name, async ({ page }) => {
      const p = Object.assign({}, profile, { folderRules: profile.folderRules.concat(extraRules || []) });
      const r = await page.evaluate(
        (a) => O2C.resolveFolder(a.record, a.profile, a.remembered, a.folders),
        { record, profile: p, remembered, folders }
      );
      expect(r.folder).toBe(folder);
      expect(r.source).toBe(source);
      if (!folder) expect(r.reason).toBeTruthy();
    });
  }

  test('accents et espaces dans les noms de dossiers', async ({ page }) => {
    const r = await page.evaluate(() => O2C.matchFolders('ete', ['Été Client', 'Ete', 'eteX']));
    expect(r).toEqual(['Ete', 'Été Client']);
  });

  test('regex invalide dans une règle : ignorée sans planter', async ({ page }) => {
    const r = await page.evaluate(() => O2C.resolveFolder({ code: 'MIKE-1' }, { folderRules: [{ from: 'code', pattern: '([' }] }, {}, ['MIKE']));
    expect(r.folder).toBeNull();
    expect(r.reason).toBe('no_key');
  });

  test('dossiers pas encore listés (accès à reconfirmer) : table et choix retenu crus, pas de « dossier absent »', async ({ page }) => {
    const r = await page.evaluate((p) => {
      const run = (record, remembered) => O2C.resolveFolder(record, p, remembered || {}, null);
      return {
        map: run({ code: 'NOVA-1' }),
        remembered: run({ code: 'MIKE-1' }, { mike: 'MIKE' }),
        guess: run({ code: 'MIKE-1' }),
        blocked: run({ code: 'JUNO-1' }),
      };
    }, profile);
    expect([r.map.folder, r.map.source]).toEqual(['NOVA_19', 'map']);
    expect([r.remembered.folder, r.remembered.source]).toEqual(['MIKE', 'remembered']);
    expect([r.guess.folder, r.guess.reason]).toEqual([null, 'not_listed']);
    expect([r.blocked.folder, r.blocked.reason]).toEqual([null, 'ambiguous']);
  });
});

test.describe('liens Claude', () => {
  test('CLI : format documenté, encodage', async ({ page }) => {
    const r = await page.evaluate(() => O2C.buildLink('cli', '/Users/me/Mes Projets/ALFA_19', 'Lis le fichier /x/a b.md & « titre »'));
    expect(r.ok).toBe(true);
    expect(r.url).toBe(
      'claude-cli://open?cwd=' + encodeURIComponent('/Users/me/Mes Projets/ALFA_19') + '&q=' + encodeURIComponent('Lis le fichier /x/a b.md & « titre »')
    );
    const parsed = new URL(r.url);
    expect(parsed.searchParams.get('cwd')).toBe('/Users/me/Mes Projets/ALFA_19');
  });

  test('Desktop : claude://code/new?folder=…&q=…', async ({ page }) => {
    const r = await page.evaluate(() => O2C.buildLink('desktop', '/Users/me/P/', 'Bonjour'));
    expect(r.url).toBe('claude://code/new?folder=%2FUsers%2Fme%2FP&q=Bonjour');
  });

  test('chemins refusés', async ({ page }) => {
    const r = await page.evaluate(() =>
      ['', 'relatif/x', '~/Projets', '/a/../b', '/a/./b', '\\\\serveur\\partage', '//serveur/x', '/a\u202Eb', '/a\nb'].map((p) => O2C.checkAbsolutePath(p).ok)
    );
    expect(r.every((ok) => ok === false)).toBe(true);
  });

  test('chemins Windows acceptés', async ({ page }) => {
    const r = await page.evaluate(() => [O2C.checkAbsolutePath('C:\\Users\\me\\P'), O2C.joinPath('C:\\Users\\me\\P', ['ALFA', '.claude-handoff'])]);
    expect(r[0].ok).toBe(true);
    expect(r[1]).toBe('C:\\Users\\me\\P\\ALFA\\.claude-handoff');
  });

  test('joinPath refuse un segment piégé', async ({ page }) => {
    const r = await page.evaluate(() => {
      try {
        O2C.joinPath('/a', ['../etc']);
        return 'no error';
      } catch (e) {
        return 'error';
      }
    });
    expect(r).toBe('error');
  });

  test('prompt trop long : coupé à 5000 pour le CLI, mode inconnu refusé', async ({ page }) => {
    const r = await page.evaluate(() => {
      const long = 'x'.repeat(9000);
      const cli = O2C.buildLink('cli', '/a', long);
      return { cliLength: decodeURIComponent(cli.url.split('&q=')[1]).length, truncated: cli.truncated, other: O2C.buildLink('ftp', '/a', 'x').ok, empty: O2C.buildLink('cli', '/a', '   ').ok };
    });
    expect(r.cliLength).toBe(5000);
    expect(r.truncated).toBe(true);
    expect(r.other).toBe(false);
    expect(r.empty).toBe(false);
  });
});

test.describe('fichier de contexte', () => {
  test('nom de fichier : horodaté, sûr, reconnu par le nettoyage', async ({ page }) => {
    const r = await page.evaluate(() => {
      const d = new Date(2026, 11, 8, 9, 5, 3);
      const a = O2C.handoffFileName({ code: 'DEMO-12' }, d);
      const b = O2C.handoffFileName({ code: '../../x' }, d);
      const c = O2C.handoffFileName({ code: null, model: 'helpdesk.ticket', id: 33 }, d);
      return { a, b, c, ok: [a, b, c].map(O2C.isHandoffFileName), foreign: ['notes.md', '.gitignore', '20261208-090503-x.txt', '20261208-090503-../x.md'].map(O2C.isHandoffFileName) };
    });
    expect(r.a).toBe('20261208-090503-DEMO-12.md');
    expect(r.b).toBe('20261208-090503-x.md');
    expect(r.c).toBe('20261208-090503-helpdesk-ticket-33.md');
    expect(r.ok).toEqual([true, true, true]);
    expect(r.foreign).toEqual([false, false, false, false]);
  });

  test('markdown : estimations séparées par rôle, rien de sommé entre rôles', async ({ page }) => {
    const md = await page.evaluate(() => {
      const est = O2C.summarizeEstimates(
        {
          rows: [
            { role_id: 'Analyst', hours_estimate: '06:00', user_id: '' },
            { role_id: 'Developer', hours_estimate: '04:30', user_id: 'Marc' },
            { role_id: 'Developer', hours_estimate: '01:15', user_id: '' },
            { role_id: 'Project Manager', hours_estimate: '02:00', user_id: '' },
            { role_id: '', hours_estimate: '01:00', user_id: '' },
            { role_id: 'Analyst', hours_estimate: 'beaucoup', user_id: '' },
            { role_id: 'Analyst Developer', hours_estimate: '03:00', user_id: '' },
          ],
        },
        {
          roleColumn: 'role_id',
          hoursColumn: 'hours_estimate',
          userColumn: 'user_id',
          roles: { analyst: { label: 'Analyste', match: ['analyst'] }, developer: { label: 'Développeur', match: ['developer', 'dev'] } },
        }
      );
      return {
        est,
        md: O2C.buildHandoffMarkdown({ modelLabel: 'Tâche', model: 'project.task', code: 'DEMO-1', title: 'T|itre *gras*', id: 5, fields: [], estimates: est, warnings: [], missing: [] }, { url: 'http://x/odoo/1' }),
      };
    });
    expect(md.est.byRole.analyst.hours).toBe(6);
    expect(md.est.byRole.developer.hours).toBe(5.75);
    expect(md.est.others['Project Manager']).toBe(2);
    expect(md.est.others['Analyst Developer']).toBe(3);
    expect(md.est.unknownHours).toBe(1);
    expect(md.est.invalid.length).toBe(1);
    expect(md.est.warnings.length).toBe(1);
    expect(md.md).toContain('**Analyste** : 6:00');
    expect(md.md).toContain('**Développeur** : 5:45');
    expect(md.md).toContain('# Tâche DEMO-1 : T\\|itre \\*gras\\*');
    expect(md.md).toContain('Ne pas enregistrer ce contenu dans la mémoire de Claude');
    expect(md.md).not.toMatch(/total général|grand total|\*\*Total/i);
  });

  test('prompt : gabarit par défaut, titre coupé, pas de saut de ligne', async ({ page }) => {
    const p = await page.evaluate(() => O2C.buildPrompt(undefined, { file: '/a/.claude-handoff/x.md', modelLabel: 'Tâche', code: 'DEMO-1', title: 'Un\ntitre ' + 'long '.repeat(60), date: '08/12/2026' }));
    expect(p).toContain('/a/.claude-handoff/x.md');
    expect(p).not.toContain('\n');
    expect(p.length).toBeLessThan(500);
  });
});

test.describe('profils', () => {
  test('le profil générique est valide', async ({ page }) => {
    const r = await page.evaluate((p) => O2C.validateProfile(p), h.genericProfile());
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
  });

  test('erreurs détectées et lisibles', async ({ page }) => {
    const r = await page.evaluate(() =>
      O2C.validateProfile({
        id: 'Bad Id!',
        models: { 'pas un modele': {}, 'project.task': { fields: [{ key: 1 }], code: [{ pattern: '([' }] } },
        folderRules: [{ from: 'ailleurs' }],
        folderMaps: { m: { A: '../evil', B: 'ok', C: null } },
        promptTemplate: 'sans fichier',
        bizarre: true,
      })
    );
    expect(r.ok).toBe(false);
    const text = r.errors.join('\n');
    expect(text).toContain('"id"');
    expect(text).toContain('"name"');
    expect(text).toContain('nom de modèle Odoo invalide');
    expect(text).toContain('fields[0]');
    expect(text).toContain('expression régulière invalide');
    expect(text).toContain('folderRules[0].from');
    expect(text).toContain('folderMaps.m["A"]');
    expect(text).toContain('{file}');
    expect(r.warnings.join()).toContain('bizarre');
  });

  test('non-objet refusé', async ({ page }) => {
    const r = await page.evaluate(() => [O2C.validateProfile(null).ok, O2C.validateProfile([]).ok, O2C.validateProfile('x').ok]);
    expect(r).toEqual([false, false, false]);
  });

  test('fusion : champs ajoutés ou remplacés par clé, règles du profil en premier', async ({ page }) => {
    const r = await page.evaluate((generic) => {
      const merged = O2C.mergeProfiles(generic, {
        id: 'x',
        name: 'X',
        extends: 'generic',
        models: { 'project.task': { fields: [{ key: 'project', field: 'project_id', label: 'Chantier' }, { key: 'extra', field: 'x_extra' }] } },
        folderRules: [{ from: 'title' }],
      });
      return {
        labels: merged.models['project.task'].fields.map((f) => f.key + ':' + (f.label || '')),
        firstRule: merged.folderRules[0].from,
        keepsOtherModels: !!merged.models['sale.order'],
        genericUntouched: generic.models['project.task'].fields.length,
      };
    }, h.genericProfile());
    expect(r.labels).toContain('project:Chantier');
    expect(r.labels).toContain('extra:');
    expect(r.firstRule).toBe('title');
    expect(r.keepsOtherModels).toBe(true);
    expect(r.genericUntouched).toBe(h.genericProfile().models['project.task'].fields.length);
  });
});

test.describe('HTML vers Markdown', () => {
  test('structures Odoo courantes', async ({ page }) => {
    const md = await page.evaluate(() =>
      O2C.htmlToMarkdown(
        '<h2><font class="text-o-color-1">Contexte</font></h2><hr><p>Un <strong>texte</strong> et <em>un autre</em>.</p>' +
          '<ul><li>a</li><li class="oe-nested"><ul><li>a.1</li></ul></li><li>b</li></ul>' +
          '<ol><li>un</li><li>deux</li></ol>' +
          '<ul class="o_checklist"><li class="o_checked">fait</li><li>à faire</li></ul>' +
          '<table><tbody><tr><th>Col|1</th><th>Col 2</th></tr><tr><td>a<br>b</td><td colspan="1"><p>c</p></td></tr></tbody></table>' +
          '<p><a href="https://x.test/a)b">lien</a> <a href="javascript:alert(1)">piège</a> <img src="data:image/png;base64,AAAA" alt="capture"></p>' +
          '<script>alert(1)</script><style>p{}</style><pre>code  brut</pre>'
      )
    );
    expect(md).toContain('## Contexte');
    expect(md).toContain('**texte**');
    expect(md).toContain('- a\n  - a.1\n- b');
    expect(md).toContain('1. un\n2. deux');
    expect(md).toContain('- [x] fait');
    expect(md).toContain('- [ ] à faire');
    expect(md).toContain('| Col\\|1 | Col 2 |');
    expect(md).toContain('| a b | c |');
    expect(md).toContain('[lien](https://x.test/a%29b)');
    expect(md).toContain('piège');
    expect(md).not.toContain('javascript:');
    expect(md).toContain('[image : capture]');
    expect(md).not.toContain('alert(1)');
    expect(md).toContain('```\ncode  brut\n```');
  });

  test('vide, espaces seuls, très long', async ({ page }) => {
    const r = await page.evaluate(() => ({
      empty: O2C.htmlToMarkdown(''),
      blank: O2C.htmlToMarkdown('<p><br></p><p>&nbsp;</p>'),
      long: O2C.htmlToMarkdown('<p>' + 'x'.repeat(300000) + '</p>', { maxLength: 1000 }),
      nonsense: O2C.htmlToMarkdown(null),
    }));
    expect(r.empty).toBe('');
    expect(r.blank).toBe('');
    expect(r.long.length).toBeLessThan(1200);
    expect(r.long).toContain('texte coupé');
    expect(r.nonsense).toBe('');
  });

  test('le HTML converti n’est jamais exécuté', async ({ page }) => {
    const r = await page.evaluate(() => {
      window.__pwned = false;
      O2C.htmlToMarkdown('<img src=x onerror="window.__pwned=true"><svg onload="window.__pwned=true"></svg>');
      return new Promise((res) => setTimeout(() => res(window.__pwned), 300));
    });
    expect(r).toBe(false);
  });
});

test.describe('adresse Odoo (parseLocation)', () => {
  const cases = [
    ['Odoo 16/17 hash', 'https://x.test/web#id=12&cids=1&menu_id=3&action=5&model=project.task&view_type=form', 'project.task', 12, false],
    ['Odoo 17 nouvelle fiche', 'https://x.test/web#cids=1&model=project.task&view_type=form', 'project.task', null, true],
    ['Odoo 18 action', 'https://x.test/odoo/action-project.action_view_all_task/119', null, 119, false],
    ['Odoo 18 modèle direct', 'https://x.test/odoo/helpdesk.ticket/33', 'helpdesk.ticket', 33, false],
    ['Odoo 18 imbriqué', 'https://x.test/odoo/project/3/tasks/12', null, 12, false],
    ['Odoo 18 new', 'https://x.test/odoo/project/3/tasks/new', null, null, true],
    ['Odoo 18 m-modèle', 'https://x.test/odoo/m-sale.order/38', 'sale.order', 38, false],
    ['liste', 'https://x.test/odoo/action-project.action_view_all_task', null, null, false],
    ['préfixe de base de données', 'https://x.test/odoo/sale.order/38?debug=1', 'sale.order', 38, false],
    ['adresse invalide', 'pas une url', null, null, false],
  ];
  for (const [name, url, model, id, isNew] of cases) {
    test(name, async ({ page }) => {
      const r = await page.evaluate((u) => O2C._internals.parseLocation(u), url);
      expect(r.model).toBe(model);
      expect(r.id).toBe(id);
      expect(r.isNew).toBe(isNew);
    });
  }
});
