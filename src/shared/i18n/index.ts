// Translations for the browser AND the server (the server uses English text
// as a fallback in its error messages; the browser shows the user's language).

import { de } from './de.ts';
import { en } from './en.ts';
import { es } from './es.ts';
import { fr } from './fr.ts';
import { pl } from './pl.ts';
import { ru } from './ru.ts';
import type { Dict, Key, Lang, Params } from './types.ts';
import { uk } from './uk.ts';

export type { Key, Lang, Params } from './types.ts';

/** Each language in its own name, as people look for it in a list. */
export const LANGUAGES: { id: Lang; name: string }[] = [
  { id: 'en', name: 'English' },
  { id: 'de', name: 'Deutsch' },
  { id: 'pl', name: 'Polski' },
  { id: 'fr', name: 'Français' },
  { id: 'es', name: 'Español' },
  { id: 'ru', name: 'Русский' },
  { id: 'uk', name: 'Українська' },
];

export const DICTIONARIES: Record<Lang, Dict> = { en, de, pl, fr, es, ru, uk };

export const isLang = (v: unknown): v is Lang => typeof v === 'string' && v in DICTIONARIES;
export const isKey = (v: unknown): v is Key => typeof v === 'string' && v in en;

/**
 * A duration in minutes, in words: 10 → "10 minutes", 90 → "2 hours",
 * 1500 → "2 days" (rounded up, so "time left" never looks shorter than it is).
 */
export function durationText(lang: Lang, minutes: number): string {
  if (minutes < 60) return translate(lang, 'dur.minutes', { count: Math.max(1, Math.ceil(minutes)) });
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return translate(lang, 'dur.hours', { count: hours });
  return translate(lang, 'dur.days', { count: Math.ceil(minutes / (60 * 24)) });
}

/**
 * translate('ru', 'footer.guests', { count: 3 }) → "3 гостя"
 * Unknown parameters stay visible as {name}, so a mistake is easy to spot.
 */
export function translate(lang: Lang, key: Key, params: Params = {}): string {
  const entry = DICTIONARIES[lang][key] ?? en[key];
  let text: string;
  if (typeof entry === 'string') {
    text = entry;
  } else {
    const form = new Intl.PluralRules(lang).select(Number(params.count ?? 0));
    text = (form === 'one' || form === 'few' || form === 'many' ? entry[form] : undefined) ?? entry.other;
  }
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    if (value === undefined) return whole;
    if (name === 'duration' && typeof value === 'number') return durationText(lang, value);
    return String(value);
  });
}
