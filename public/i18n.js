/* MusicPlus Internationalization (i18n) Engine
 * UMD module: works in Browser (window.MusicPlusI18n) & Node.js (module.exports)
 */
(function (root, factory) {
 if (typeof module === 'object' && module.exports) {
  module.exports = factory();
 } else {
  root.MusicPlusI18n = factory();
 }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
 'use strict';

 const DEFAULT_LANG = 'en';
 const STORAGE_KEY = 'mpLang';
 const MAX_LOCALE_BYTES = 512 * 1024;
 const CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;
 const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

 const state = {
  lang: DEFAULT_LANG,
  dicts: new Map(),
  builtinList: [],
  customList: [],
  listeners: new Set(),
  hooks: {
   fetchBuiltin: null,
   loadCustom: null,
   listCustom: null,
   saveCustom: null,
   deleteCustom: null
  }
 };

 function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
 }

 function hasUnsafeContent(str) {
  return /<\s*script\b|javascript:/i.test(String(str || ''));
 }

 function validateTree(node, depth) {
  if (depth > 5) return 'Translation nesting depth exceeds limit.';
  if (!isPlainObject(node)) return 'Translation section must be a JSON object.';
  const keys = Object.keys(node);
  if (keys.length > 500) return 'Too many keys in translation section.';
  for (let i = 0; i < keys.length; i++) {
   const k = keys[i];
   if (RESERVED_KEYS.has(k)) return 'Disallowed key name: ' + k;
   const val = node[k];
   if (typeof val === 'string') {
    if (val.length > 4000) return 'Translation value too long at key: ' + k;
    if (hasUnsafeContent(val)) return 'Unsafe HTML/script content detected at key: ' + k;
   } else if (Array.isArray(val)) {
    if (val.length > 30) return 'Array too long at key: ' + k;
    for (let j = 0; j < val.length; j++) {
     if (typeof val[j] !== 'string' || hasUnsafeContent(val[j])) {
      return 'Invalid array item at key: ' + k;
     }
    }
   } else if (isPlainObject(val)) {
    const err = validateTree(val, depth + 1);
    if (err) return err;
   } else {
    return 'Invalid value type at key: ' + k;
   }
  }
  return null;
 }

 function validateLocaleObject(obj) {
  if (!isPlainObject(obj)) return { ok: false, error: 'Root must be a JSON object.' };
  const meta = obj.meta;
  if (!isPlainObject(meta)) return { ok: false, error: 'Missing "meta" object.' };
  const code = String(meta.code || '').trim();
  if (!CODE_RE.test(code) || RESERVED_KEYS.has(code)) {
   return { ok: false, error: 'Invalid language code in meta.code.' };
  }
  const name = String(meta.name || '').trim();
  const nativeName = String(meta.nativeName || '').trim();
  if (!name || name.length > 80 || hasUnsafeContent(name)) {
   return { ok: false, error: 'Invalid meta.name.' };
  }
  if (!nativeName || nativeName.length > 80 || hasUnsafeContent(nativeName)) {
   return { ok: false, error: 'Invalid meta.nativeName.' };
  }
  if (!Number.isInteger(meta.version) || meta.version < 1) {
   return { ok: false, error: 'meta.version must be a positive integer.' };
  }
  const topKeys = Object.keys(obj).filter(k => k !== 'meta');
  if (!topKeys.length) return { ok: false, error: 'No translation sections found.' };
  for (let i = 0; i < topKeys.length; i++) {
   const sec = topKeys[i];
   if (RESERVED_KEYS.has(sec)) return { ok: false, error: 'Disallowed section name.' };
   const err = validateTree(obj[sec], 1);
   if (err) return { ok: false, error: err };
  }
  return { ok: true, code };
 }

 function parseAndValidateLocale(rawText) {
  if (typeof rawText !== 'string') return { ok: false, error: 'Invalid input.' };
  if (rawText.length > MAX_LOCALE_BYTES) {
   return { ok: false, error: 'File exceeds 512 KB size limit.' };
  }
  let parsed;
  try {
   parsed = JSON.parse(rawText);
  } catch {
   return { ok: false, error: 'File is not valid JSON.' };
  }
  const v = validateLocaleObject(parsed);
  if (!v.ok) return v;
  return { ok: true, data: parsed, code: v.code };
 }

 function lookupRaw(dict, key) {
  if (!dict || !key) return undefined;
  const parts = String(key).split('.');
  let cur = dict;
  for (let i = 0; i < parts.length; i++) {
   const p = parts[i];
   if (RESERVED_KEYS.has(p) || !cur || typeof cur !== 'object') return undefined;
   cur = cur[p];
  }
  return cur;
 }

 function resolveKey(dict, key, vars) {
  if (vars && typeof vars.count === 'number') {
   const suffix = vars.count === 1 ? '_one' : '_other';
   const plural = lookupRaw(dict, key + suffix);
   if (plural !== undefined) return plural;
  }
  return lookupRaw(dict, key);
 }

 function interpolate(template, vars) {
  if (typeof template !== 'string') return template;
  if (!vars) return template;
  return template.replace(/\{([A-Za-z0-9_]+)\}/g, (_, k) => (
   Object.prototype.hasOwnProperty.call(vars, k) && vars[k] !== undefined && vars[k] !== null
    ? String(vars[k])
    : '{' + k + '}'
  ));
 }

 function t(key, vars) {
  const activeDict = state.dicts.get(state.lang);
  let val = resolveKey(activeDict, key, vars);
  if (val === undefined && state.lang !== DEFAULT_LANG) {
   val = resolveKey(state.dicts.get(DEFAULT_LANG), key, vars);
  }
  if (val === undefined) return String(key);
  if (Array.isArray(val)) return val;
  return interpolate(String(val), vars);
 }

 function getLanguage() {
  return state.lang;
 }

 function getLocaleTag() {
  const dict = state.dicts.get(state.lang) || state.dicts.get(DEFAULT_LANG);
  return (dict && dict.meta && dict.meta.locale) || state.lang || 'en-US';
 }

 function formatNumber(n) {
  try {
   return Number(n).toLocaleString(getLocaleTag());
  } catch {
   return String(n);
  }
 }

 function formatDate(d, opts) {
  try {
   return new Date(d).toLocaleDateString(getLocaleTag(), opts);
  } catch {
   return String(d);
  }
 }

 function formatTime(d, opts) {
  try {
   return new Date(d).toLocaleTimeString(getLocaleTag(), opts);
  } catch {
   return String(d);
  }
 }

 function formatDuration(ms) {
  if (ms < 60000) return t('common.secondsShort', { count: Math.round(ms / 1000) });
  const m = Math.round(ms / 60000);
  if (m >= 60) {
   return t('common.hoursMinutes', { hours: Math.floor(m / 60), minutes: m % 60 });
  }
  return t('common.minutesShort', { count: m });
 }

 function readStoredLang() {
  try {
   return typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  } catch {
   return null;
  }
 }

 function writeStoredLang(code) {
  try {
   if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, code);
  } catch {}
 }

 async function loadDictionary(code) {
  if (state.dicts.has(code)) return state.dicts.get(code);
  const custom = state.customList.find(c => c.code === code);
  if (custom && state.hooks.loadCustom) {
   const data = await state.hooks.loadCustom(code);
   if (data) {
    state.dicts.set(code, data);
    return data;
   }
  }
  if (state.hooks.fetchBuiltin) {
   const data = await state.hooks.fetchBuiltin(code);
   if (data) {
    state.dicts.set(code, data);
    return data;
   }
  }
  return null;
 }

 async function setLanguage(code, notify = true) {
  const target = CODE_RE.test(String(code || '')) ? String(code) : DEFAULT_LANG;
  let dict = await loadDictionary(target);
  let finalCode = target;
  if (!dict) {
   finalCode = DEFAULT_LANG;
   dict = await loadDictionary(DEFAULT_LANG);
  }
  state.lang = finalCode;
  writeStoredLang(finalCode);
  if (typeof document !== 'undefined' && document.documentElement) {
   document.documentElement.lang = finalCode;
  }
  if (notify) {
   state.listeners.forEach(fn => { try { fn(finalCode); } catch {} });
  }
  return finalCode;
 }

 async function init(options = {}) {
  Object.assign(state.hooks, options.hooks || {});
  state.builtinList = Array.isArray(options.builtinList) ? options.builtinList : [];
  if (state.hooks.listCustom) {
   state.customList = (await state.hooks.listCustom().catch(() => [])) || [];
  }
  // Always load English fallback dictionary
  await loadDictionary(DEFAULT_LANG).catch(() => null);
  const saved = readStoredLang();
  const initial = saved || DEFAULT_LANG;
  await setLanguage(initial, false);
  return state.lang;
 }

 async function importCustomLocale(rawText) {
  const res = parseAndValidateLocale(rawText);
  if (!res.ok) return res;
  const entry = {
   code: res.code,
   name: res.data.meta.name,
   nativeName: res.data.meta.nativeName,
   locale: res.data.meta.locale || res.code,
   version: res.data.meta.version,
   importedAt: Date.now(),
   data: res.data
  };
  if (state.hooks.saveCustom) {
   await state.hooks.saveCustom(entry);
  }
  state.dicts.set(entry.code, entry.data);
  state.customList = state.customList.filter(x => x.code !== entry.code).concat([{
   code: entry.code,
   name: entry.name,
   nativeName: entry.nativeName,
   locale: entry.locale,
   version: entry.version,
   imported: true
  }]);
  return { ok: true, entry };
 }

 async function removeCustomLocale(code) {
  if (state.hooks.deleteCustom) {
   await state.hooks.deleteCustom(code);
  }
  state.customList = state.customList.filter(x => x.code !== code);
  // Clear cached custom dictionary; reload built-in if one exists
  state.dicts.delete(code);
  if (state.lang === code) {
   const hasBuiltin = state.builtinList.some(b => b.code === code);
   await setLanguage(hasBuiltin ? code : DEFAULT_LANG, true);
  }
 }

 function getAvailableLanguages() {
  return {
   builtin: state.builtinList.slice(),
   custom: state.customList.slice(),
   active: state.lang
  };
 }

 function getActiveDictionary() {
  return state.dicts.get(state.lang) || state.dicts.get(DEFAULT_LANG) || null;
 }

 function onChange(fn) {
  if (typeof fn === 'function') state.listeners.add(fn);
  return () => state.listeners.delete(fn);
 }

 return {
  DEFAULT_LANG,
  STORAGE_KEY,
  MAX_LOCALE_BYTES,
  validateLocaleObject,
  parseAndValidateLocale,
  init,
  t,
  getLanguage,
  getLocaleTag,
  formatNumber,
  formatDate,
  formatDuration,
  formatTime,
  setLanguage,
  importCustomLocale,
  removeCustomLocale,
  getAvailableLanguages,
  getActiveDictionary,
  onChange,
  // Test helper: allow direct dictionary injection in unit tests
  _setDictForTest(code, dict) { state.dicts.set(code, dict); }
 };
});
