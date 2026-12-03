// The language of the page. Chosen in Settings; until then, the first of the
// browser's languages that we have (de-AT → de, uk-UA → uk), else English.
//
// Changing the language reloads the page: every component builds its texts
// once, and a reload is simpler and safer than re-rendering everything.

import { isKey, isLang, translate, type Key, type Lang, type Params } from '../../shared/i18n/index.ts';
import { loadSettings } from './settings.ts';

function detect(): Lang {
  const saved = loadSettings().language;
  if (saved) return saved;
  const browser = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  for (const tag of browser) {
    const base = tag.toLowerCase().split('-')[0];
    if (isLang(base)) return base;
  }
  return 'en';
}

export const lang: Lang = detect();
if (typeof document !== 'undefined') document.documentElement.lang = lang;

/** The text for a key in the page language. */
export const t = (key: Key, params?: Params): string => translate(lang, key, params);

/**
 * Text for a code that came from the server ("err.tooMany", "sys.banned"…).
 * An unknown code (a newer server?) falls back to the English text it sent.
 */
export function tCode(code: string | undefined, params: Params | undefined, fallback: string): string {
  return isKey(code) ? translate(lang, code, params) : fallback;
}

/** The text of a failed socket answer, in the page language. */
export const failText = (r: { error: string; code?: string; params?: Params }): string => tCode(r.code, r.params, r.error);
