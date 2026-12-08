// Which project folder a record belongs to.
// Inputs: the record (code, fields), the profile's folder rules, the user's remembered choices and
// the list of sub-folders that really exist in the base folder. Output: one folder name, or the
// reason why the user has to pick one.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const util = O2C.util;

  // Candidate keys for a record, in rule order. A rule is
  //   { "from": "code" | "title" | "field:<key>", "pattern": "<regex with one group>", "map": "<mapName>" }
  O2C.folderKeys = function (record, rules) {
    const keys = [];
    (rules || []).forEach(function (rule) {
      let source = '';
      if (rule.from === 'code') source = record.code || '';
      else if (rule.from === 'title') source = record.title || '';
      else if (rule.from && rule.from.indexOf('field:') === 0) {
        const key = rule.from.slice(6);
        const field = (record.fields || []).filter(function (f) {
          return f.key === key;
        })[0];
        source = field ? field.text : '';
      }
      source = util.cleanText(source);
      if (!source) return;
      let value = source;
      if (rule.pattern) {
        let match = null;
        try {
          match = source.match(new RegExp(rule.pattern, rule.flags || ''));
        } catch (e) {
          match = null;
        }
        if (!match) return;
        value = util.cleanText(match[1] !== undefined ? match[1] : match[0]);
      }
      if (value) keys.push({ key: value, rule: rule });
    });
    return keys;
  };

  // Folder names that match a key: exact (case and accent insensitive) first, then "<KEY>_<n>"
  // (ALFA -> ALFA_19), the highest number winning, then "<KEY>-<something>" / "<KEY> <something>".
  O2C.matchFolders = function (key, folders) {
    const wanted = util.normalizeKey(key);
    if (!wanted) return [];
    const exact = [];
    const versioned = [];
    const prefixed = [];
    (folders || []).forEach(function (name) {
      const normalized = util.normalizeKey(name);
      if (normalized === wanted) exact.push(name);
      else if (normalized.indexOf(wanted) === 0) {
        const rest = normalized.slice(wanted.length);
        const version = rest.match(/^[_-](\d+)$/);
        if (version) versioned.push({ name: name, n: parseInt(version[1], 10) });
        else if (/^[ _-]/.test(rest)) prefixed.push(name);
      }
    });
    versioned.sort(function (a, b) {
      return b.n - a.n;
    });
    return exact.concat(
      versioned.map(function (v) {
        return v.name;
      }),
      prefixed.sort()
    );
  };

  // Returns { folder, key, source, candidates, reason }.
  //   source: 'remembered' | 'map' | 'match' | null
  //   reason (when folder is null): 'no_key' | 'no_match' | 'ambiguous' | 'missing_folder' | 'not_listed'
  // folders === null means "not listed yet" (folder access still to be confirmed): table and
  // remembered targets are trusted for now and checked again once the folders are listed.
  O2C.resolveFolder = function (record, profile, remembered, folders) {
    const rules = (profile && profile.folderRules) || [];
    const maps = (profile && profile.folderMaps) || {};
    const keys = O2C.folderKeys(record, rules);
    const listed = folders !== null;
    const existing = folders || [];
    const exists = function (name) {
      return !listed || existing.indexOf(name) !== -1;
    };
    if (!keys.length) return { folder: null, key: null, source: null, candidates: [], reason: 'no_key' };
    let firstProblem = null;
    // Keys mapped to null in a profile table mean "always ask": no later rule may guess them.
    const blocked = {};
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i].key;
      if (blocked[util.normalizeKey(key)]) continue;
      const rememberedName = remembered && remembered[util.normalizeKey(key)];
      if (rememberedName) {
        if (exists(rememberedName)) return { folder: rememberedName, key: key, source: 'remembered', candidates: [], reason: null };
        firstProblem = firstProblem || { key: key, reason: 'missing_folder', candidates: [rememberedName] };
      }
      const mapName = keys[i].rule.map;
      if (mapName && maps[mapName]) {
        const map = maps[mapName];
        const mappedKey = Object.keys(map).filter(function (k) {
          return util.normalizeKey(k) === util.normalizeKey(key);
        })[0];
        if (mappedKey) {
          const target = map[mappedKey];
          if (target === null || target === '') {
            blocked[util.normalizeKey(key)] = true;
            firstProblem = firstProblem || { key: key, reason: 'ambiguous', candidates: [] };
            continue;
          }
          if (exists(target)) return { folder: target, key: key, source: 'map', candidates: [], reason: null };
          firstProblem = firstProblem || { key: key, reason: 'missing_folder', candidates: [target] };
          continue;
        }
      }
      if (keys[i].rule.match === false) continue;
      if (!listed) {
        firstProblem = firstProblem || { key: key, reason: 'not_listed', candidates: [] };
        continue;
      }
      const matches = O2C.matchFolders(key, existing);
      if (matches.length === 1) return { folder: matches[0], key: key, source: 'match', candidates: [], reason: null };
      if (matches.length > 1) {
        const exactOnes = matches.filter(function (m) {
          return util.normalizeKey(m) === util.normalizeKey(key);
        });
        if (exactOnes.length === 1) return { folder: exactOnes[0], key: key, source: 'match', candidates: matches, reason: null };
        // ALFA_19 and ALFA_TEST: versioned folders are preferred, the highest version first.
        const versioned = matches.filter(function (m) {
          return /[_-]\d+$/.test(m);
        });
        if (versioned.length >= 1 && exactOnes.length === 0) {
          return { folder: versioned[0], key: key, source: 'match', candidates: matches, reason: null };
        }
        firstProblem = firstProblem || { key: key, reason: 'ambiguous', candidates: matches };
        continue;
      }
      firstProblem = firstProblem || { key: key, reason: 'no_match', candidates: [] };
    }
    return {
      folder: null,
      key: firstProblem ? firstProblem.key : keys[0].key,
      source: null,
      candidates: firstProblem ? firstProblem.candidates : [],
      reason: firstProblem ? firstProblem.reason : 'no_match',
    };
  };
})(globalThis);
