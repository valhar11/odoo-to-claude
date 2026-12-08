// Real Odoo pages captured on fresh databases with demo data (standard modules only), read with the
// standard profile. Each version folder under tests/fixtures/ is tested when it is present.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const h = require('../helpers');

function versions() {
  const root = path.join(__dirname, '..', 'fixtures');
  return fs
    .readdirSync(root)
    .filter((d) => /^odoo\d+$/.test(d))
    .map((d) => ({ name: d, dir: path.join(root, d) }));
}

async function read(page, dir, name, options) {
  const f = h.fixture(dir, name);
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await h.openFixture(page, f.html, f.url);
  const before = requests.length;
  const r = await h.extractFrom(page, h.genericProfile(), Object.assign({ tabTimeoutMs: 300 }, options || {}));
  expect(requests.length, 'aucune requête pendant la lecture').toBe(before);
  return r;
}

for (const v of versions()) {
  test.describe(v.name, () => {
    const has = (name) => h.hasFixture(v.dir, name);

    test('tâche', async ({ page }) => {
      test.skip(!has('task_form_description'));
      const r = await read(page, v.dir, 'task_form_description');
      expect(r.ok).toBe(true);
      const rec = r.records[0];
      expect(rec.model).toBe('project.task');
      expect(rec.id).toBeGreaterThan(0);
      expect(rec.title).toBeTruthy();
      expect(rec.code).toBe('T' + rec.id);
      expect(rec.fields.find((f) => f.key === 'project')).toBeTruthy();
      expect(rec.fields.find((f) => f.key === 'description').text.length).toBeGreaterThan(20);
      const stage = rec.fields.find((f) => f.key === 'stage');
      if (stage) expect(stage.text.length).toBeLessThan(40);
    });

    test('tâche, autre onglet ouvert : rien ne casse', async ({ page }) => {
      test.skip(!has('task_form_othertab'));
      const r = await read(page, v.dir, 'task_form_othertab');
      expect(r.ok).toBe(true);
      expect(r.records[0].title).toBeTruthy();
    });

    test('tâche modifiée non enregistrée', async ({ page }) => {
      test.skip(!has('task_form_dirty'));
      const rec = (await read(page, v.dir, 'task_form_dirty')).records[0];
      expect(rec.isDirty).toBe(true);
    });

    test('tâche vide', async ({ page }) => {
      test.skip(!has('task_form_empty'));
      const r = await read(page, v.dir, 'task_form_empty');
      expect(r.ok).toBe(true);
      expect(r.records[0].fields.find((f) => f.key === 'description')).toBeUndefined();
    });

    test('nouvelle tâche', async ({ page }) => {
      test.skip(!has('task_form_new'));
      const rec = (await read(page, v.dir, 'task_form_new')).records[0];
      expect(rec.isNew).toBe(true);
      expect(rec.id).toBeNull();
    });

    test('liste avec lignes cochées', async ({ page }) => {
      test.skip(!has('task_list_selected'));
      const r = await read(page, v.dir, 'task_list_selected');
      expect(r.ok).toBe(true);
      expect(r.records.length).toBe(2);
      r.records.forEach((rec) => expect(rec.title).toBeTruthy());
    });

    test('kanban', async ({ page }) => {
      test.skip(!has('task_kanban'));
      const r = await read(page, v.dir, 'task_kanban');
      expect(r.ok).toBe(false);
      expect(['kanban', 'no_selection']).toContain(r.error.kind);
    });

    test('ticket', async ({ page }) => {
      test.skip(!has('ticket_form'));
      const rec = (await read(page, v.dir, 'ticket_form')).records[0];
      expect(rec.model).toBe('helpdesk.ticket');
      expect(rec.title).toBeTruthy();
      expect(rec.fields.find((f) => f.key === 'customer')).toBeTruthy();
    });

    test('ticket sans client', async ({ page }) => {
      test.skip(!has('ticket_form_nocustomer'));
      const rec = (await read(page, v.dir, 'ticket_form_nocustomer')).records[0];
      expect(rec.model).toBe('helpdesk.ticket');
      expect(rec.fields.find((f) => f.key === 'customer')).toBeUndefined();
    });

    test('vente', async ({ page }) => {
      test.skip(!has('sale_form'));
      const rec = (await read(page, v.dir, 'sale_form')).records[0];
      expect(rec.model).toBe('sale.order');
      expect(rec.code).toMatch(/^S\d+/);
      expect(rec.tables.find((t) => t.key === 'lines').rows.length).toBeGreaterThan(0);
    });

    test('opportunité', async ({ page }) => {
      test.skip(!has('lead_form'));
      const rec = (await read(page, v.dir, 'lead_form')).records[0];
      expect(rec.model).toBe('crm.lead');
      expect(rec.title).toBeTruthy();
    });

    test('interface en français : même lecture', async ({ page }) => {
      test.skip(!has('task_form_fr') || !has('task_form_description'));
      const fr = (await read(page, v.dir, 'task_form_fr')).records[0];
      expect(fr.model).toBe('project.task');
      expect(fr.title).toBeTruthy();
      expect(fr.fields.find((f) => f.key === 'project')).toBeTruthy();
    });

    test('page sans fiche', async ({ page }) => {
      test.skip(!has('non_record'));
      const r = await read(page, v.dir, 'non_record');
      expect(r.ok).toBe(false);
    });
  });
}
