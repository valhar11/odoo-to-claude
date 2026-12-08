// Reads an Odoo record from what the web client currently shows.
// Rule: DOM only. No request to Odoo (no RPC, no fetch, no XHR) and no access to the web client's
// JavaScript state. The only interaction is switching a notebook tab when the profile asks for a
// field that lives in another tab; the original tab is clicked back afterwards. Switching a tab is
// purely client side in Odoo: it neither saves nor loads anything.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const util = O2C.util;

  // ---------------------------------------------------------------- page and view detection

  function isOdooPage(doc) {
    return !!doc.querySelector('.o_web_client, .o_action_manager, body.o_web_client');
  }

  function detectVersion(doc) {
    const scripts = doc.querySelectorAll('script:not([src])');
    for (let i = 0; i < scripts.length; i++) {
      const match = (scripts[i].textContent || '').match(/"server_version"\s*:\s*"([^"]+)"/);
      if (match) return match[1];
    }
    return null;
  }

  // The topmost dialog holding a form wins over the main action: it is what the user looks at.
  function findViewRoot(doc) {
    const dialogs = Array.prototype.slice.call(doc.querySelectorAll('.modal .o_form_view, .o_dialog .o_form_view'));
    const visibleDialogs = dialogs.filter(function (el) {
      return !isHidden(el);
    });
    if (visibleDialogs.length) {
      return { el: visibleDialogs[visibleDialogs.length - 1], view: 'form', inDialog: true };
    }
    const manager = doc.querySelector('.o_action_manager') || doc;
    const candidates = [
      ['form', '.o_form_view'],
      ['list', '.o_list_view'],
      ['kanban', '.o_kanban_view'],
    ];
    for (let i = 0; i < candidates.length; i++) {
      const found = Array.prototype.slice.call(manager.querySelectorAll(candidates[i][1])).filter(function (el) {
        // A list inside a form (one2many) is not the main view.
        return candidates[i][0] === 'form' || !el.closest('.o_form_view');
      });
      if (found.length) return { el: found[0], view: candidates[i][0], inDialog: false };
    }
    return { el: null, view: 'other', inDialog: false };
  }

  function isHidden(el) {
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      if (node.classList.contains('o_invisible_modifier') || node.classList.contains('d-none')) return true;
      if (node.hasAttribute('hidden')) return true;
      const style = node.getAttribute('style') || '';
      if (/display\s*:\s*none/i.test(style)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- URL parsing

  function parseLocation(href) {
    const result = { model: null, id: null, isNew: false, pathModels: [], raw: href };
    let url;
    try {
      url = new URL(href);
    } catch (e) {
      return result;
    }
    // Odoo <= 17: /web#id=12&model=project.task&view_type=form
    const params = new URLSearchParams((url.hash || '').replace(/^#/, ''));
    url.searchParams.forEach(function (value, key) {
      if (!params.has(key)) params.set(key, value);
    });
    if (params.get('model')) result.model = params.get('model');
    const hashId = params.get('id');
    if (hashId && /^\d+$/.test(hashId)) result.id = parseInt(hashId, 10);
    // Odoo >= 18: /odoo/project/3/tasks/12, /odoo/project.task/12, /odoo/action-xyz/12, .../new
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments[0] === 'odoo') {
      segments.slice(1).forEach(function (segment) {
        if (/^m-[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(segment)) result.pathModels.push(segment.slice(2));
        else if (/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(segment)) result.pathModels.push(segment);
      });
      const last = segments[segments.length - 1];
      if (last === 'new') result.isNew = true;
      else if (/^\d+$/.test(last) && segments.length > 2 && result.id === null) result.id = parseInt(last, 10);
    }
    if (!result.model && result.pathModels.length) result.model = result.pathModels[result.pathModels.length - 1];
    if (params.get('view_type') === 'form' && !hashId && params.get('model')) result.isNew = true;
    return result;
  }

  // ---------------------------------------------------------------- model detection

  function detectModel(profile, rootEl, view, loc, inDialog) {
    const models = (profile && profile.models) || {};
    // The URL describes the main action, not a dialog opened over it.
    if (!inDialog && loc.model && models[loc.model]) return { model: loc.model, evidence: 'url' };
    let best = null;
    Object.keys(models).forEach(function (model) {
      if (model === '*') return;
      const spec = models[model] || {};
      let score = 0;
      const hints = spec.urlHints || [];
      if (!inDialog) {
        hints.forEach(function (hint) {
          if (hint && loc.raw.indexOf(hint) !== -1) score += 3;
        });
      }
      (spec.viewClasses || []).forEach(function (cls) {
        if (rootEl && rootEl.classList.contains(cls)) score += 4;
      });
      const signature = spec.signature || [];
      let matched = 0;
      signature.forEach(function (fieldName) {
        if (rootEl && findFieldElements(rootEl, fieldName, view).length) matched += 1;
      });
      if (signature.length) {
        // All signature fields present is strong evidence; one or two is weak.
        score += matched === signature.length ? 4 : matched >= Math.ceil(signature.length / 2) ? 2 : 0;
      }
      if (score > 0 && (!best || score > best.score)) best = { model: model, score: score };
    });
    if (best && best.score >= 3) return { model: best.model, evidence: 'heuristic' };
    if (!inDialog && loc.model) return { model: loc.model, evidence: 'url-unknown-to-profile' };
    return { model: null, evidence: 'none' };
  }

  // ---------------------------------------------------------------- field reading

  // Field widgets of `name` belonging to this view (not to a nested one2many list or sub-form).
  function findFieldElements(rootEl, name, view) {
    if (!rootEl || !name) return [];
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(name) : name.replace(/"/g, '\\"');
    const selector =
      view === 'list-row'
        ? 'td[name="' + escaped + '"]'
        : '.o_field_widget[name="' + escaped + '"], [name="' + escaped + '"].o_field_widget';
    return Array.prototype.slice.call(rootEl.querySelectorAll(selector)).filter(function (el) {
      if (view === 'list-row') return true;
      const nestedList = el.parentElement && el.parentElement.closest('.o_field_x2many, .o_field_one2many, .o_field_many2many.o_field_x2many, .o_list_renderer, .o_kanban_renderer');
      if (nestedList && rootEl.contains(nestedList) && nestedList !== rootEl) return false;
      const nestedForm = el.parentElement && el.parentElement.closest('.o_form_view');
      if (nestedForm && nestedForm !== rootEl && rootEl.contains(nestedForm)) return false;
      return !isHidden(el);
    });
  }

  function hasClass(el, names) {
    for (let i = 0; i < names.length; i++) if (el.classList.contains(names[i])) return true;
    return false;
  }

  function readInputs(el) {
    const select = el.querySelector('select');
    if (select) {
      const option = select.options[select.selectedIndex];
      const text = option ? util.cleanText(option.textContent) : '';
      return text === 'false' ? '' : text;
    }
    const inputs = el.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), textarea');
    if (inputs.length) {
      const parts = [];
      inputs.forEach(function (input) {
        const value = input.tagName === 'TEXTAREA' ? input.value || input.textContent : input.value;
        if (util.cleanText(value)) parts.push(util.cleanText(value));
      });
      return parts.join(' ');
    }
    return null;
  }

  function readTags(el) {
    const tags = [];
    el.querySelectorAll('.o_tag, .badge, .o_m2m_avatar_name, .o_avatar_many2x_autocomplete + span').forEach(function (tag) {
      if (tag.closest('.o_tag') && tag.closest('.o_tag') !== tag) return;
      const name = util.cleanText(
        (tag.querySelector('.o_tag_badge_text, .o_badge_text, .text-truncate') || tag).textContent ||
          tag.getAttribute('title') ||
          ''
      );
      if (name && tags.indexOf(name) === -1) tags.push(name);
    });
    if (!tags.length) {
      el.querySelectorAll('img[data-tooltip], img[title], img[alt]').forEach(function (img) {
        const name = util.cleanText(img.getAttribute('data-tooltip') || img.getAttribute('title') || img.getAttribute('alt'));
        if (name && name !== 'Avatar' && tags.indexOf(name) === -1) tags.push(name);
      });
    }
    return tags;
  }

  function readHtml(el) {
    const editable = el.querySelector(
      '.note-editable, .odoo-editor-editable, .o_readonly, .o_field_html_content, [contenteditable="true"], iframe'
    );
    if (editable && editable.tagName === 'IFRAME') {
      try {
        const body = editable.contentDocument && editable.contentDocument.body;
        if (body) return body;
      } catch (e) {
        return null;
      }
      return null;
    }
    return editable || el;
  }

  // Current step of a statusbar. Only the step label: not the time spent in it ("3m") shown next to it.
  // Empty when the current step is folded in the "..." menu (not on screen).
  function statusbarText(container) {
    const current = container.querySelector(
      '.o_statusbar_status .o_arrow_button_current, .o_statusbar_status button[aria-current="step"], ' +
        '.o_statusbar_status button[aria-checked="true"], .o_statusbar_status .btn-primary.disabled'
    );
    if (!current) return '';
    const label = current.querySelector('span:not(.text-muted):not(.small)');
    return util.cleanText((label || current).textContent);
  }

  function readStatusbar(rootEl) {
    const header = rootEl.querySelector('.o_form_statusbar') || rootEl;
    return statusbarText(header);
  }

  // Visible text with spaces between blocks ("Total" + "$ 4,500.00" stays readable).
  function visibleText(el) {
    const raw = el.isConnected && typeof el.innerText === 'string' ? el.innerText : el.textContent;
    return util.cleanText(raw);
  }

  // Returns { type, text, items?, html?, table? } or null when the widget shows nothing.
  O2C.readWidget = function (el, forcedType) {
    if (!el) return null;
    const classes = [];
    el.classList.forEach(function (c) {
      classes.push(c);
    });
    let type = forcedType || 'text';
    if (!forcedType) {
      if (hasClass(el, ['o_field_html', 'o_field_html_field'])) type = 'html';
      else if (el.querySelector('.o_list_renderer table, table.o_list_table')) type = 'table';
      else if (
        classes.some(function (c) {
          return /^o_field_many2many(_tags|_avatar|_tags_avatar|_avatar_user|_checkboxes)/.test(c);
        })
      )
        type = 'tags';
      else if (hasClass(el, ['o_field_boolean', 'o_field_boolean_toggle', 'o_field_boolean_favorite'])) type = 'boolean';
      else if (hasClass(el, ['o_field_priority'])) type = 'priority';
      else if (hasClass(el, ['o_field_statusbar']) || el.querySelector('.o_statusbar_status')) type = 'statusbar';
      else if (hasClass(el, ['o_field_url'])) type = 'url';
    }
    if (type === 'url') {
      const input = el.querySelector('input');
      if (input && util.cleanText(input.value)) return { type: 'text', text: util.cleanText(input.value) };
      const a = el.querySelector('a[href]');
      const text = a ? util.cleanText(a.textContent) : '';
      const href = a ? (a.getAttribute('href') || '').trim() : '';
      const usefulHref = href && href !== '#' && !/^javascript:/i.test(href) ? href : '';
      const usefulText = text && text !== '#' ? text : '';
      if (!usefulHref && !usefulText) return null;
      return { type: 'text', text: usefulText && usefulHref && usefulText !== usefulHref ? usefulText + ' (' + usefulHref + ')' : usefulText || usefulHref };
    }
    if (type === 'html') {
      const node = readHtml(el);
      if (!node) return null;
      const markdown = O2C.htmlToMarkdown(node);
      if (!util.cleanText(markdown)) return null;
      return { type: 'html', text: markdown };
    }
    if (type === 'table') return readTable(el);
    if (type === 'tags') {
      const items = readTags(el);
      if (!items.length) {
        const fallback = util.cleanText(el.textContent);
        return fallback ? { type: 'text', text: fallback } : null;
      }
      return { type: 'tags', text: items.join(', '), items: items };
    }
    if (type === 'boolean') {
      const box = el.querySelector('input[type="checkbox"]');
      if (!box) return null;
      return { type: 'boolean', text: box.checked ? 'Oui' : 'Non', value: !!box.checked };
    }
    if (type === 'priority') {
      const stars = el.querySelectorAll('.fa-star, .o_priority_star.fa-star');
      return stars.length ? { type: 'priority', text: String(stars.length), value: stars.length } : null;
    }
    if (type === 'statusbar') {
      const text = statusbarText(el);
      return text ? { type: 'statusbar', text: text } : null;
    }
    const fromInputs = readInputs(el);
    if (fromInputs !== null) return fromInputs ? { type: 'text', text: fromInputs } : null;
    const link = el.querySelector('a.o_form_uri, .o_form_uri');
    const text = visibleText(link || el);
    return text ? { type: 'text', text: text } : null;
  };

  function readTable(el) {
    const table = el.querySelector('table.o_list_table, .o_list_renderer table, table');
    if (!table) return null;
    const columns = [];
    table.querySelectorAll('thead th').forEach(function (th) {
      const name = th.getAttribute('data-name');
      if (!name) return;
      columns.push({ name: name, label: util.cleanText(th.textContent) || name });
    });
    const rows = [];
    table.querySelectorAll('tbody tr.o_data_row').forEach(function (tr) {
      const row = {};
      let filled = false;
      tr.querySelectorAll('td[name]').forEach(function (td) {
        const name = td.getAttribute('name');
        let value = '';
        const box = td.querySelector('input[type="checkbox"]');
        if (box) value = box.checked ? 'Oui' : 'Non';
        else value = readInputs(td) || util.cleanText(td.textContent);
        row[name] = value;
        if (value) filled = true;
        if (!columns.some(function (c) {
          return c.name === name;
        })) columns.push({ name: name, label: name });
      });
      if (filled) rows.push(row);
    });
    return { type: 'table', columns: columns, rows: rows, text: rows.length + ' ligne(s)' };
  }

  function labelFor(rootEl, el, fallback) {
    const withId = el.querySelector('[id]');
    if (withId) {
      const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(withId.id) : withId.id;
      const label = rootEl.querySelector('label[for="' + escaped + '"]');
      if (label && util.cleanText(label.textContent)) return util.cleanText(label.textContent).replace(/\s*\?$/, '');
    }
    const cell = el.closest('.o_cell, td.o_td_field, .o_wrap_input');
    const previous = cell && cell.previousElementSibling;
    if (previous) {
      const label = previous.querySelector('label, .o_form_label');
      if (label && util.cleanText(label.textContent)) return util.cleanText(label.textContent).replace(/\s*\?$/, '');
    }
    return fallback || el.getAttribute('name');
  }

  // ---------------------------------------------------------------- notebook tabs

  function notebookTabs(rootEl) {
    return Array.prototype.slice.call(
      rootEl.querySelectorAll('.o_notebook_headers .nav-link, .o_notebook .nav-tabs .nav-link, .o_notebook .nav-tabs a')
    ).filter(function (link) {
      // Only notebooks of this view.
      const form = link.closest('.o_form_view');
      return !form || form === rootEl;
    });
  }

  function activeTab(rootEl) {
    return (
      notebookTabs(rootEl).filter(function (link) {
        return link.classList.contains('active') || link.getAttribute('aria-selected') === 'true';
      })[0] || null
    );
  }

  function findTab(rootEl, labels) {
    const wanted = (labels || []).map(util.normalizeKey);
    return (
      notebookTabs(rootEl).filter(function (link) {
        const key = util.normalizeKey(link.textContent);
        const name = util.normalizeKey(link.getAttribute('name') || '');
        return wanted.indexOf(key) !== -1 || (name && wanted.indexOf(name) !== -1);
      })[0] || null
    );
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  async function waitForField(rootEl, name, timeoutMs) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      const found = findFieldElements(rootEl, name, 'form');
      if (found.length) return found;
      if (Date.now() > end) return [];
      await wait(50);
    }
  }

  // ---------------------------------------------------------------- record extraction

  function sourceValue(ctx, source) {
    if (!source) return null;
    if (source.field) {
      const els = findFieldElements(ctx.rootEl, source.field, ctx.mode);
      for (let i = 0; i < els.length; i++) {
        const value = ctx.mode === 'list-row' ? cellValue(els[i]) : O2C.readWidget(els[i]);
        const text = util.cleanText(value && (typeof value === 'string' ? value : value.text));
        // A record not saved yet shows "New" / "Nouveau" as its reference: not a real value.
        if (text && !/^(new|nouveau|nouvelle|nieuw|neu|nuevo|nuovo|\/)$/i.test(text)) return text;
      }
      return null;
    }
    if (source.breadcrumb && ctx.mode !== 'list-row' && !ctx.inDialog) {
      const crumb = ctx.doc.querySelector(
        '.o_breadcrumb .o_last_breadcrumb_item, .o_breadcrumb .breadcrumb-item.active, .o_control_panel .breadcrumb .active'
      );
      const text = crumb ? util.cleanText(crumb.textContent) : '';
      return text && !/^(new|nouveau|nieuw)$/i.test(text) ? text : null;
    }
    if (source.statusbar && ctx.mode !== 'list-row') return readStatusbar(ctx.rootEl) || null;
    if (source.id && ctx.id) return util.renderTemplate(source.format || '#{id}', { id: ctx.id });
    if (source.regexFrom && source.pattern) {
      const base = sourceValue(ctx, source.regexFrom);
      if (!base) return null;
      let match;
      try {
        match = base.match(new RegExp(source.pattern));
      } catch (e) {
        return null;
      }
      return match ? match[1] || match[0] : null;
    }
    return null;
  }

  function firstSource(ctx, sources) {
    const list = Array.isArray(sources) ? sources : sources ? [sources] : [];
    for (let i = 0; i < list.length; i++) {
      const value = sourceValue(ctx, list[i]);
      if (value) return value;
    }
    return null;
  }

  function cellValue(td) {
    const box = td.querySelector('input[type="checkbox"]');
    if (box) return box.checked ? 'Oui' : 'Non';
    const tags = readTags(td);
    if (tags.length) return tags.join(', ');
    return readInputs(td) || visibleText(td);
  }

  function classifyRole(roleName, roles) {
    const key = util.normalizeKey(roleName);
    if (!key) return { key: '_unknown', ambiguous: false };
    const hits = [];
    Object.keys(roles || {}).forEach(function (roleKey) {
      const tokens = (roles[roleKey].match || []).map(util.normalizeKey);
      const hit = tokens.some(function (token) {
        if (!token) return false;
        if (key === token) return true;
        return new RegExp('(^|[^a-z0-9])' + token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(key);
      });
      if (hit) hits.push(roleKey);
    });
    if (hits.length === 1) return { key: hits[0], ambiguous: false };
    return { key: '_other', ambiguous: hits.length > 1 };
  }

  O2C.summarizeEstimates = function (table, spec) {
    const roles = spec.roles || {};
    const summary = { lines: [], byRole: {}, others: {}, unknownHours: 0, invalid: [], warnings: [] };
    Object.keys(roles).forEach(function (roleKey) {
      summary.byRole[roleKey] = { label: roles[roleKey].label || roleKey, hours: 0, lines: 0 };
    });
    (table.rows || []).forEach(function (row, index) {
      const roleName = util.cleanText(row[spec.roleColumn] || '');
      const rawHours = util.cleanText(row[spec.hoursColumn] || '');
      const person = util.cleanText(row[spec.userColumn] || '');
      const hours = util.parseHours(rawHours);
      const role = classifyRole(roleName, roles);
      summary.lines.push({ role: roleName, roleKey: role.key, hours: hours, rawHours: rawHours, person: person });
      if (hours === null) {
        if (rawHours) summary.invalid.push('ligne ' + (index + 1) + ' : durée illisible « ' + rawHours + ' »');
        return;
      }
      if (role.ambiguous) summary.warnings.push('rôle « ' + roleName + ' » ambigu : compté à part, ni analyste ni développeur');
      if (role.key === '_unknown') summary.unknownHours += hours;
      else if (role.key === '_other') {
        summary.others[roleName] = (summary.others[roleName] || 0) + hours;
      } else {
        summary.byRole[role.key].hours += hours;
        summary.byRole[role.key].lines += 1;
      }
    });
    return summary;
  };

  async function extractFormRecord(ctx, spec, profile, options) {
    const record = {
      model: ctx.model,
      modelLabel: spec.label || ctx.model || 'Fiche',
      id: ctx.id,
      isNew: ctx.isNew,
      inDialog: ctx.inDialog,
      isDirty: false,
      code: null,
      title: null,
      fields: [],
      tables: [],
      estimates: null,
      others: [],
      missing: [],
      warnings: [],
    };
    const save = ctx.rootEl.querySelector('.o_form_button_save, .o_form_status_indicator_buttons button');
    if (
      ctx.rootEl.classList.contains('o_form_dirty') ||
      (save && !isHidden(save) && !save.classList.contains('invisible') && !save.closest('.invisible'))
    ) {
      record.isDirty = true;
      record.warnings.push("Modifications non enregistrées : le contexte reprend ce qui est à l'écran, pas ce qui est en base.");
    }
    if (ctx.isNew) record.warnings.push("Fiche jamais enregistrée : elle n'existe pas encore dans Odoo.");
    if (ctx.inDialog) record.warnings.push("Fiche ouverte dans une fenêtre : son identifiant n'est pas dans l'adresse.");

    record.title = firstSource(ctx, spec.title || [{ field: 'name' }, { field: 'display_name' }, { breadcrumb: true }]);
    record.code = firstSource(ctx, spec.code || []);
    if (!record.title) record.missing.push({ key: 'title', label: 'Titre', reason: 'absent' });
    if (!record.code && spec.code && spec.code.length) record.missing.push({ key: 'code', label: 'Code', reason: 'absent' });

    const used = {};
    const tabState = { original: activeTab(ctx.rootEl), switched: false };
    const allowTabs = options.openTabs !== false;

    async function locate(fieldName, tabLabels) {
      let els = findFieldElements(ctx.rootEl, fieldName, 'form');
      if (els.length || !tabLabels || !tabLabels.length) return { els: els, tab: null };
      const tab = findTab(ctx.rootEl, tabLabels);
      if (!tab) return { els: [], tab: null, reason: 'absent' };
      if (!allowTabs) return { els: [], tab: tab, reason: 'onglet non affiché' };
      tab.click();
      tabState.switched = true;
      els = await waitForField(ctx.rootEl, fieldName, options.tabTimeoutMs || 2000);
      return { els: els, tab: tab, reason: els.length ? null : 'non affiché après ouverture de l’onglet' };
    }

    for (const fieldSpec of spec.fields || []) {
      const found = await locate(fieldSpec.field, fieldSpec.tabLabels);
      used[fieldSpec.field] = true;
      let value = null;
      for (let i = 0; i < found.els.length && !value; i++) value = O2C.readWidget(found.els[i], fieldSpec.type);
      if (fieldSpec.statusbar && !value) {
        const text = readStatusbar(ctx.rootEl);
        if (text) value = { type: 'statusbar', text: text };
      }
      if (!value) {
        // Optional fields are silently skipped: many Odoo databases do not have them.
        if (!fieldSpec.optional) {
          record.missing.push({
            key: fieldSpec.key,
            label: fieldSpec.label || fieldSpec.field,
            reason: found.els.length ? 'vide' : found.reason || 'absent',
          });
        }
        continue;
      }
      const label = fieldSpec.label || (found.els[0] ? labelFor(ctx.rootEl, found.els[0], fieldSpec.field) : fieldSpec.field);
      if (value.type === 'table') record.tables.push({ key: fieldSpec.key, label: label, columns: value.columns, rows: value.rows });
      else record.fields.push({ key: fieldSpec.key, label: label, type: value.type, text: value.text, items: value.items });
    }

    if (spec.estimates && spec.estimates.field) {
      const est = spec.estimates;
      used[est.field] = true;
      const found = await locate(est.field, est.tabLabels);
      const table = found.els.length ? readTable(found.els[0]) : null;
      if (!table) {
        record.missing.push({ key: 'estimates', label: est.label || 'Estimations', reason: found.reason || 'absent' });
      } else if (!table.rows.length) {
        record.estimates = O2C.summarizeEstimates({ rows: [] }, est);
        record.estimates.empty = true;
      } else {
        record.estimates = O2C.summarizeEstimates(table, est);
      }
    }

    if (tabState.switched && tabState.original && activeTab(ctx.rootEl) !== tabState.original) {
      tabState.original.click();
      await wait(30);
    }

    if (options.captureOthers !== false && spec.captureOthers !== false) {
      const seen = {};
      const limit = options.maxOtherFields || 60;
      ctx.rootEl.querySelectorAll('.o_field_widget[name]').forEach(function (el) {
        if (record.others.length >= limit) return;
        const name = el.getAttribute('name');
        if (used[name] || seen[name]) return;
        if ((spec.ignoreFields || []).indexOf(name) !== -1) return;
        if (findFieldElements(ctx.rootEl, name, 'form').indexOf(el) === -1) return;
        if (el.closest('.oe_title') && name === 'name') return;
        seen[name] = true;
        const value = O2C.readWidget(el);
        if (!value || value.type === 'table') return;
        let text = value.text;
        if (value.type === 'html') {
          if (text.length > 4000) text = text.slice(0, 4000) + ' […]';
        } else if (text.length > 300) text = text.slice(0, 300) + '…';
        record.others.push({ name: name, label: labelFor(ctx.rootEl, el, name), type: value.type, text: text });
      });
    }
    return record;
  }

  function extractListRecords(ctx, spec) {
    const rows = Array.prototype.slice.call(ctx.rootEl.querySelectorAll('tbody tr.o_data_row')).filter(function (tr) {
      const box = tr.querySelector('.o_list_record_selector input[type="checkbox"], td.o_list_record_selector input');
      return box && box.checked;
    });
    return rows.map(function (tr) {
      const rowCtx = Object.assign({}, ctx, { rootEl: tr, mode: 'list-row', id: null });
      const record = {
        model: ctx.model,
        modelLabel: spec.label || ctx.model || 'Fiche',
        id: null,
        isNew: false,
        inDialog: false,
        isDirty: false,
        code: firstSource(rowCtx, spec.code || []),
        title: firstSource(rowCtx, spec.title || [{ field: 'name' }, { field: 'display_name' }]),
        fields: [],
        tables: [],
        estimates: null,
        others: [],
        missing: [],
        warnings: ['Lu depuis une ligne de liste : seules les colonnes affichées sont reprises.'],
      };
      const used = {};
      (spec.fields || []).forEach(function (fieldSpec) {
        used[fieldSpec.field] = true;
        const td = tr.querySelector('td[name="' + fieldSpec.field + '"]');
        const text = td ? cellValue(td) : '';
        if (text) record.fields.push({ key: fieldSpec.key, label: fieldSpec.label || fieldSpec.field, type: 'text', text: text });
      });
      const headers = {};
      ctx.rootEl.querySelectorAll('thead th[data-name]').forEach(function (th) {
        headers[th.getAttribute('data-name')] = util.cleanText(th.textContent);
      });
      tr.querySelectorAll('td[name]').forEach(function (td) {
        const name = td.getAttribute('name');
        if (used[name]) return;
        const text = cellValue(td);
        if (text) record.others.push({ name: name, label: headers[name] || name, type: 'text', text: text.slice(0, 300) });
      });
      if (!record.title) record.missing.push({ key: 'title', label: 'Titre', reason: 'colonne non affichée' });
      return record;
    });
  }

  // Entry point. Returns a plain serializable object (it crosses the extension message boundary).
  O2C.extract = async function (profile, options) {
    const opts = options || {};
    const doc = opts.document || document;
    const href = opts.href || (doc.location && doc.location.href) || '';
    const page = { url: href, origin: '', odooVersion: null, lang: doc.documentElement.getAttribute('lang') || '' };
    try {
      page.origin = new URL(href).origin;
    } catch (e) {
      page.origin = '';
    }
    if (!isOdooPage(doc)) {
      return { ok: false, error: { kind: 'not_odoo', message: "Cette page n'est pas une page de l'interface Odoo." }, page: page };
    }
    page.odooVersion = detectVersion(doc);
    const found = findViewRoot(doc);
    if (!found.el) {
      return { ok: false, error: { kind: 'no_record', message: "Aucune fiche ni liste Odoo n'est affichée." }, page: page };
    }
    if (found.view === 'kanban') {
      return {
        ok: false,
        error: { kind: 'kanban', message: 'Vue kanban : ouvre une fiche, ou passe en vue liste et coche des lignes.' },
        page: page,
      };
    }
    const loc = parseLocation(href);
    const detected = detectModel(profile, found.el, found.view === 'list' ? 'list' : 'form', loc, found.inDialog);
    const models = (profile && profile.models) || {};
    const spec = (detected.model && models[detected.model]) || models['*'] || {};
    const ctx = {
      doc: doc,
      rootEl: found.el,
      mode: 'form',
      model: detected.model,
      id: found.inDialog ? null : loc.id,
      isNew: !found.inDialog && loc.isNew,
      inDialog: found.inDialog,
    };
    const warnings = [];
    if (doc.querySelector('.o_blockUI, .o_loading_indicator:not(.d-none)')) {
      warnings.push("Odoo était en train de charger : relance si des informations manquent.");
    }
    if (!detected.model) warnings.push("Type de fiche non reconnu : seuls les champs visibles génériques sont repris.");
    let records;
    if (found.view === 'list') {
      records = extractListRecords(ctx, spec);
      if (!records.length) {
        return {
          ok: false,
          error: { kind: 'no_selection', message: 'Vue liste : coche une ou plusieurs lignes, ou ouvre une fiche.' },
          page: page,
        };
      }
    } else {
      records = [await extractFormRecord(ctx, spec, profile, opts)];
    }
    return { ok: true, page: page, view: found.view, evidence: detected.evidence, records: records, warnings: warnings };
  };

  O2C._internals = { parseLocation: parseLocation, classifyRole: classifyRole, findViewRoot: findViewRoot };
})(globalThis);
