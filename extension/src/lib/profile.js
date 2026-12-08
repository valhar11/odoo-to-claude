// Profiles: plain JSON describing what to read on which Odoo model, how to find the project folder
// and which prompt to pre-fill. Profiles are data only: no code is ever loaded from them.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});

  function isObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function checkRegex(pattern, where, errors) {
    if (pattern === undefined) return;
    if (typeof pattern !== 'string') {
      errors.push(where + ' : "pattern" doit être un texte.');
      return;
    }
    try {
      new RegExp(pattern);
    } catch (e) {
      errors.push(where + ' : expression régulière invalide (' + e.message + ').');
    }
  }

  function checkSources(list, where, errors) {
    if (list === undefined) return;
    if (!Array.isArray(list)) {
      errors.push(where + ' doit être une liste.');
      return;
    }
    list.forEach(function (source, i) {
      if (!isObject(source)) errors.push(where + '[' + i + '] doit être un objet.');
      else if (source.field !== undefined && typeof source.field !== 'string') errors.push(where + '[' + i + '].field doit être un texte.');
      if (isObject(source) && source.pattern !== undefined) checkRegex(source.pattern, where + '[' + i + ']', errors);
    });
  }

  // Returns { ok, errors, warnings }.
  O2C.validateProfile = function (profile) {
    const errors = [];
    const warnings = [];
    if (!isObject(profile)) return { ok: false, errors: ['Le profil doit être un objet JSON.'], warnings: warnings };
    const known = ['id', 'name', 'version', 'description', 'extends', 'models', 'folderRules', 'folderMaps', 'promptTemplate', 'notes'];
    Object.keys(profile).forEach(function (key) {
      if (known.indexOf(key) === -1) warnings.push('Clé inconnue ignorée : ' + key);
    });
    if (typeof profile.id !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(profile.id)) errors.push('"id" doit être un identifiant court (a-z, 0-9, _ ou -).');
    if (typeof profile.name !== 'string' || !profile.name.trim()) errors.push('"name" est obligatoire.');
    if (profile.extends !== undefined && profile.extends !== 'generic') errors.push('"extends" ne peut valoir que "generic".');
    if (profile.models !== undefined && !isObject(profile.models)) errors.push('"models" doit être un objet.');
    Object.keys(profile.models || {}).forEach(function (model) {
      const spec = profile.models[model];
      const where = 'models["' + model + '"]';
      if (model !== '*' && !/^[a-z0-9_]+(\.[a-z0-9_]+)+$/.test(model)) errors.push(where + ' : nom de modèle Odoo invalide.');
      if (!isObject(spec)) {
        errors.push(where + ' doit être un objet.');
        return;
      }
      checkSources(spec.code, where + '.code', errors);
      checkSources(spec.title, where + '.title', errors);
      ['urlHints', 'signature', 'ignoreFields', 'viewClasses'].forEach(function (k) {
        if (spec[k] !== undefined && (!Array.isArray(spec[k]) || spec[k].some(function (x) {
          return typeof x !== 'string';
        }))) errors.push(where + '.' + k + ' doit être une liste de textes.');
      });
      if (spec.fields !== undefined) {
        if (!Array.isArray(spec.fields)) errors.push(where + '.fields doit être une liste.');
        else
          spec.fields.forEach(function (f, i) {
            if (!isObject(f) || typeof f.key !== 'string' || typeof f.field !== 'string') {
              errors.push(where + '.fields[' + i + '] doit avoir "key" et "field" (textes).');
            }
          });
      }
      if (spec.estimates !== undefined) {
        const est = spec.estimates;
        if (!isObject(est) || typeof est.field !== 'string') errors.push(where + '.estimates doit avoir "field".');
        else {
          ['roleColumn', 'hoursColumn'].forEach(function (k) {
            if (typeof est[k] !== 'string') errors.push(where + '.estimates.' + k + ' est obligatoire.');
          });
          if (est.roles !== undefined && !isObject(est.roles)) errors.push(where + '.estimates.roles doit être un objet.');
        }
      }
    });
    if (profile.folderRules !== undefined) {
      if (!Array.isArray(profile.folderRules)) errors.push('"folderRules" doit être une liste.');
      else
        profile.folderRules.forEach(function (rule, i) {
          const where = 'folderRules[' + i + ']';
          if (!isObject(rule)) return errors.push(where + ' doit être un objet.');
          if (typeof rule.from !== 'string' || !/^(code|title|field:[a-z0-9_]+)$/.test(rule.from)) {
            errors.push(where + '.from doit valoir "code", "title" ou "field:<clé>".');
          }
          checkRegex(rule.pattern, where, errors);
          if (rule.map !== undefined && !(profile.folderMaps && profile.folderMaps[rule.map])) {
            warnings.push(where + '.map : table « ' + rule.map + ' » absente de folderMaps.');
          }
        });
    }
    if (profile.folderMaps !== undefined) {
      if (!isObject(profile.folderMaps)) errors.push('"folderMaps" doit être un objet.');
      else
        Object.keys(profile.folderMaps).forEach(function (name) {
          const map = profile.folderMaps[name];
          if (!isObject(map)) return errors.push('folderMaps.' + name + ' doit être un objet.');
          Object.keys(map).forEach(function (key) {
            const v = map[key];
            if (v !== null && (typeof v !== 'string' || /[\\/]/.test(v) || v === '..' || v === '.')) {
              errors.push('folderMaps.' + name + '["' + key + '"] doit être un nom de dossier simple (sans / ni ..), ou null.');
            }
          });
        });
    }
    if (profile.promptTemplate !== undefined) {
      if (typeof profile.promptTemplate !== 'string') errors.push('"promptTemplate" doit être un texte.');
      else if (profile.promptTemplate.indexOf('{file}') === -1) errors.push('"promptTemplate" doit contenir {file}, sinon Claude ne saura pas où lire le contexte.');
    }
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  };

  function mergeFields(base, extra, replace) {
    if (replace) return (extra || []).slice();
    const result = (base || []).slice();
    (extra || []).forEach(function (f) {
      const index = result.findIndex(function (b) {
        return b.key === f.key;
      });
      if (index === -1) result.push(f);
      else result[index] = f;
    });
    return result;
  }

  // A profile with "extends": "generic" is laid over the generic profile model by model.
  O2C.mergeProfiles = function (generic, custom) {
    if (!custom) return generic;
    if (custom.extends !== 'generic') return custom;
    const merged = JSON.parse(JSON.stringify(generic));
    merged.id = custom.id;
    merged.name = custom.name;
    merged.version = custom.version;
    merged.description = custom.description || generic.description;
    merged.models = merged.models || {};
    Object.keys(custom.models || {}).forEach(function (model) {
      const base = merged.models[model] || {};
      const extra = custom.models[model];
      const result = Object.assign({}, base, extra);
      result.fields = mergeFields(base.fields, extra.fields, extra.replaceFields === true);
      ['urlHints', 'ignoreFields'].forEach(function (k) {
        if (base[k] || extra[k]) {
          result[k] = (base[k] || []).concat((extra[k] || []).filter(function (x) {
            return (base[k] || []).indexOf(x) === -1;
          }));
        }
      });
      merged.models[model] = result;
    });
    merged.folderRules = (custom.folderRules || []).concat(generic.folderRules || []);
    merged.folderMaps = Object.assign({}, generic.folderMaps || {}, custom.folderMaps || {});
    if (custom.promptTemplate) merged.promptTemplate = custom.promptTemplate;
    if (custom.notes) merged.notes = custom.notes;
    return merged;
  };
})(globalThis);
