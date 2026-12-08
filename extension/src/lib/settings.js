// User settings (chrome.storage.local) and the active profile.
(function (root) {
  const O2C = (root.O2C = root.O2C || {});
  const settings = (O2C.settings = O2C.settings || {});

  settings.defaults = function () {
    return {
      basePath: '',
      defaultMode: 'cli',
      retentionDays: 7,
      maxRecords: 5,
      openTabs: true,
      remembered: {},
      customProfile: null,
    };
  };

  settings.load = async function () {
    const stored = await chrome.storage.local.get(null);
    const result = Object.assign(settings.defaults(), stored);
    if (['cli', 'desktop'].indexOf(result.defaultMode) === -1) result.defaultMode = 'cli';
    result.retentionDays = Math.max(0, Math.min(365, parseInt(result.retentionDays, 10) || 0));
    result.maxRecords = Math.max(1, Math.min(20, parseInt(result.maxRecords, 10) || 5));
    if (!result.remembered || typeof result.remembered !== 'object') result.remembered = {};
    return result;
  };

  settings.save = function (values) {
    return chrome.storage.local.set(values);
  };

  settings.genericProfile = async function () {
    const response = await fetch(chrome.runtime.getURL('profiles/generic.json'));
    return response.json();
  };

  // Returns { profile, source, problems }: a broken custom profile falls back to the generic one.
  settings.activeProfile = async function (stored) {
    const generic = await settings.genericProfile();
    const custom = stored && stored.customProfile;
    if (!custom) return { profile: generic, source: 'generic', problems: [] };
    const check = O2C.validateProfile(custom);
    if (!check.ok) {
      return { profile: generic, source: 'generic', problems: ['Profil « ' + (custom.name || '?') + ' » invalide, profil standard utilisé.'].concat(check.errors) };
    }
    return { profile: O2C.mergeProfiles(generic, custom), source: 'custom', problems: check.warnings };
  };
})(globalThis);
