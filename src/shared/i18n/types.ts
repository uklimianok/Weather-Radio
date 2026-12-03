import type { en } from './en.ts';

export type Lang = 'en' | 'de' | 'pl' | 'fr' | 'es' | 'ru' | 'uk';

/** Words that change with a number: "1 guest", "2 guests" — or, in Russian, "1 гость / 2 гостя / 5 гостей". */
export interface Plural {
  one?: string;
  few?: string;
  many?: string;
  other: string;
}
export type Entry = string | Plural;

/** Every key of the English dictionary. */
export type Key = keyof typeof en;

/** A translation must have EVERY key — a missing one is a compile error. */
export type Dict = Record<Key, Entry>;

export type Params = Record<string, string | number>;
