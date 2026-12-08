// The hand-off file (Markdown written in the project folder) and the short prompt that points to it.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const util = O2C.util;

  function mdInline(text) {
    // Keep the text readable but stop it from opening Markdown structures by accident.
    return util.cleanText(text).replace(/([\\`*_[\]|<>])/g, '\\$1');
  }

  function mdCell(text) {
    return util.cleanText(text).replace(/\|/g, '\\|') || ' ';
  }

  O2C.handoffFileName = function (record, date) {
    const base = record.code || (record.model ? record.model.replace(/\./g, '-') + (record.id ? '-' + record.id : '') : 'odoo');
    return util.timestamp(date) + '-' + util.safeFileSegment(base, 60) + '.md';
  };

  // Hand-off files are recognised by this pattern before any cleanup: nothing else is ever deleted.
  O2C.isHandoffFileName = function (name) {
    return /^\d{8}-\d{6}-[A-Za-z0-9._-]{1,60}\.md$/.test(name || '');
  };

  O2C.buildHandoffMarkdown = function (record, page, extra) {
    const info = extra || {};
    const lines = [];
    const heading =
      [record.modelLabel || 'Fiche', record.code].filter(Boolean).map(mdInline).join(' ') +
      (record.title ? ' : ' + mdInline(record.title) : '');
    lines.push('# ' + heading);
    lines.push('');
    lines.push('> Contexte lu à l’écran dans Odoo par l’extension, sans appel à Odoo. Il peut être incomplet.');
    lines.push('> Ne pas enregistrer ce contenu dans la mémoire de Claude : ce fichier est la seule source.');
    lines.push('');
    lines.push('- **Type** : ' + mdInline(record.modelLabel || '') + (record.model ? ' (`' + record.model + '`)' : ''));
    if (record.code) lines.push('- **Code** : ' + mdInline(record.code));
    if (record.id) lines.push('- **Identifiant Odoo** : ' + record.id);
    if (record.title) lines.push('- **Titre** : ' + mdInline(record.title));
    if (page && page.url) lines.push('- **Adresse** : <' + page.url.replace(/>/g, '%3E') + '>');
    if (page && page.odooVersion) lines.push('- **Version Odoo** : ' + mdInline(page.odooVersion));
    lines.push('- **Lu le** : ' + (info.readAt || new Date()).toISOString());
    if (info.folderNote) lines.push('- **Dossier** : ' + mdInline(info.folderNote));

    const warnings = (record.warnings || []).concat((info.warnings || []));
    if (warnings.length) {
      lines.push('');
      lines.push('## Points d’attention');
      lines.push('');
      warnings.forEach(function (w) {
        lines.push('- ' + mdInline(w));
      });
    }

    const description = (record.fields || []).filter(function (f) {
      return f.type === 'html';
    });
    const simple = (record.fields || []).filter(function (f) {
      return f.type !== 'html';
    });
    if (simple.length) {
      lines.push('');
      lines.push('## Informations');
      lines.push('');
      simple.forEach(function (f) {
        lines.push('- **' + mdInline(f.label) + '** : ' + mdInline(f.text));
      });
    }

    if (record.estimates) {
      const est = record.estimates;
      lines.push('');
      lines.push('## Estimations');
      lines.push('');
      if (est.empty) {
        lines.push('Onglet d’estimation affiché, aucune ligne.');
      } else {
        lines.push('| Rôle | Heures | Personne |');
        lines.push('| --- | --- | --- |');
        est.lines.forEach(function (l) {
          lines.push(
            '| ' + mdCell(l.role || 'Rôle non précisé') + ' | ' + mdCell(l.hours === null ? l.rawHours || '?' : util.formatHours(l.hours)) + ' | ' + mdCell(l.person) + ' |'
          );
        });
        lines.push('');
        lines.push('Totaux par rôle (jamais additionnés entre rôles) :');
        lines.push('');
        Object.keys(est.byRole).forEach(function (key) {
          const r = est.byRole[key];
          lines.push('- **' + mdInline(r.label) + '** : ' + (r.lines ? util.formatHours(r.hours) + ' (' + r.hours.toFixed(2).replace('.', ',') + ' h)' : 'aucune ligne'));
        });
        Object.keys(est.others).forEach(function (name) {
          lines.push('- **' + mdInline(name) + '** (autre rôle) : ' + util.formatHours(est.others[name]));
        });
        if (est.unknownHours) lines.push('- **Rôle non précisé** : ' + util.formatHours(est.unknownHours));
        (est.invalid || []).concat(est.warnings || []).forEach(function (w) {
          lines.push('- ⚠ ' + mdInline(w));
        });
      }
    }

    (record.tables || []).forEach(function (table) {
      lines.push('');
      lines.push('## ' + mdInline(table.label));
      lines.push('');
      if (!table.rows.length) {
        lines.push('Aucune ligne.');
        return;
      }
      lines.push('| ' + table.columns.map(function (c) {
        return mdCell(c.label);
      }).join(' | ') + ' |');
      lines.push('|' + ' --- |'.repeat(table.columns.length));
      table.rows.slice(0, 200).forEach(function (row) {
        lines.push('| ' + table.columns.map(function (c) {
          return mdCell(row[c.name]);
        }).join(' | ') + ' |');
      });
      if (table.rows.length > 200) lines.push('', '(' + (table.rows.length - 200) + ' lignes non reprises)');
    });

    description.forEach(function (f) {
      lines.push('');
      lines.push('## ' + mdInline(f.label));
      lines.push('');
      // Headings of the description go one level down so they stay under this section.
      lines.push(f.text.replace(/^(#{1,5}) /gm, '$1# '));
    });

    if ((record.others || []).length) {
      lines.push('');
      lines.push('## Autres champs visibles');
      lines.push('');
      record.others.forEach(function (o) {
        if (o.type === 'html') {
          lines.push('- **' + mdInline(o.label) + '** :');
          lines.push('');
          lines.push(o.text.replace(/^(#{1,6}) /gm, '###### ').split('\n').map(function (l) {
            return '  ' + l;
          }).join('\n'));
        } else {
          lines.push('- **' + mdInline(o.label) + '** : ' + mdInline(o.text));
        }
      });
    }

    if ((record.missing || []).length) {
      lines.push('');
      lines.push('## Non trouvé à l’écran');
      lines.push('');
      record.missing.forEach(function (m) {
        lines.push('- ' + mdInline(m.label) + ' : ' + mdInline(m.reason));
      });
    }
    lines.push('');
    return lines.join('\n');
  };

  O2C.buildPrompt = function (template, vars) {
    const fallback =
      'Lis le fichier {file} : contexte de {modelLabel} {code} « {title} », lu à l’écran dans Odoo le {date}. ' +
      'N’enregistre rien de ce fichier dans ta mémoire. Résume-le en trois lignes puis attends mes instructions.';
    const safe = {};
    Object.keys(vars || {}).forEach(function (key) {
      safe[key] = key === 'file' ? vars[key] : util.promptSafe(vars[key], key === 'title' ? 120 : 200);
    });
    return util.promptSafe(util.renderTemplate(template || fallback, safe).replace(/\s+/g, ' ').replace(/ « »/g, ''), 5000);
  };
})(globalThis);
