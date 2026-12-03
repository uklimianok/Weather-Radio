import { describe, expect, it } from 'vitest';
import { DICTIONARIES, LANGUAGES, durationText, translate, type Key, type Lang } from '../../src/shared/i18n/index.ts';
import type { Entry } from '../../src/shared/i18n/types.ts';

const placeholders = (e: Entry) =>
  [...new Set((typeof e === 'string' ? e : Object.values(e).join(' ')).match(/\{\w+\}/g) ?? [])].sort();

describe('dictionaries', () => {
  const en = DICTIONARIES.en;

  it.each(LANGUAGES.map((l) => l.id))('%s uses exactly the same {placeholders} as English', (lang) => {
    for (const key of Object.keys(en) as Key[]) {
      expect(placeholders(DICTIONARIES[lang][key]), `${lang} ${key}`).toEqual(placeholders(en[key]));
    }
  });

  it.each(LANGUAGES.map((l) => l.id))('%s has every plural form its language needs', (lang) => {
    const needed = new Intl.PluralRules(lang).resolvedOptions().pluralCategories.filter((c) => ['one', 'few', 'many'].includes(c));
    for (const [key, entry] of Object.entries(DICTIONARIES[lang])) {
      if (typeof entry === 'string') continue;
      // French/Spanish "many" is only for millions (1 000 000 de…): "other" covers it fine
      const required = lang === 'fr' || lang === 'es' ? needed.filter((c) => c !== 'many') : needed;
      for (const c of required) expect(entry[c as 'one'], `${lang} ${key}.${c}`).toBeDefined();
    }
  });

  it('no translation is accidentally left empty', () => {
    for (const [lang, dict] of Object.entries(DICTIONARIES)) {
      for (const [key, entry] of Object.entries(dict)) {
        const texts = typeof entry === 'string' ? [entry] : Object.values(entry);
        for (const t of texts) expect(t.trim(), `${lang} ${key}`).not.toBe('');
      }
    }
  });
});

describe('translate', () => {
  const t = (lang: Lang, key: Key, params?: Record<string, string | number>) => translate(lang, key, params);

  it('fills in parameters', () => {
    expect(t('en', 'chat.deleteConfirm', { login: 'Vlad' })).toBe('Delete this message by Vlad?');
    expect(t('de', 'auth.hi', { login: 'Vlad' })).toBe('Hallo, Vlad!');
  });

  it('picks the right plural form', () => {
    expect([1, 2, 5].map((n) => t('en', 'footer.guests', { count: n }))).toEqual(['1 guest', '2 guests', '5 guests']);
    expect([1, 3, 5, 21, 22, 25].map((n) => t('ru', 'footer.guests', { count: n }))).toEqual([
      '1 гость',
      '3 гостя',
      '5 гостей',
      '21 гость',
      '22 гостя',
      '25 гостей',
    ]);
    expect([1, 2, 5, 22].map((n) => t('pl', 'chat.newMessages', { count: n }))).toEqual([
      '1 nowa wiadomość',
      '2 nowe wiadomości',
      '5 nowych wiadomości',
      '22 nowe wiadomości',
    ]);
    expect([1, 4, 11].map((n) => t('uk', 'footer.guests', { count: n }))).toEqual(['1 гість', '4 гості', '11 гостей']);
  });

  it('writes durations in words, rounded up', () => {
    expect(durationText('en', 10)).toBe('10 minutes');
    expect(durationText('en', 60)).toBe('1 hour');
    expect(durationText('en', 61)).toBe('2 hours');
    expect(durationText('ru', 60 * 24 * 7)).toBe('7 дней');
    expect(durationText('pl', 60 * 24 * 2)).toBe('2 dni');
    expect(t('ru', 'sys.banned', { target: 'spam', mod: 'mia', duration: 60, reason: 'флуд' })).toBe(
      'mia забанил(а) spam на 1 час. Причина: флуд',
    );
  });

  it('keeps unknown parameters visible instead of hiding a bug', () => {
    expect(t('en', 'auth.hi')).toBe('Hi, {login}!');
  });
});

describe('server errors', () => {
  it('carry a code for the browser and English text as a fallback', async () => {
    const { AppError, forbidden } = await import('../../src/server/errors.ts');
    const err = forbidden('err.banned', { duration: 90, reason: 'spam' });
    expect(err).toBeInstanceOf(AppError);
    expect(err.toJSON()).toEqual({
      error: 'You are banned from the chat for 2 hours more. Reason: spam',
      code: 'err.banned',
      params: { duration: 90, reason: 'spam' },
    });
    expect(translate('pl', err.code, err.params)).toBe(translate('pl', 'err.banned', { duration: 90, reason: 'spam' }));
  });
});
