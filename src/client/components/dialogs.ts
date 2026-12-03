// All pop-up windows. Built on the native <dialog> element, which gives
// focus trapping, Esc to close and a backdrop for free.

import { durationText, LANGUAGES, type Lang } from '../../shared/i18n/index.ts';
import type { StationId } from '../../shared/stations.ts';
import type { PublicUser } from '../../shared/types.ts';
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_MAX_LENGTH,
  feedbackSchema,
  firstIssue,
  loginSchema,
  passwordSchema,
  registerSchema,
  type FeedbackCategory,
} from '../../shared/validation.ts';
import { providerTitle, type ProviderId } from '../../shared/social.ts';
import { api, ApiError, enabledProviders, socialStartUrl } from '../lib/api.ts';
import { h, clear } from '../lib/dom.ts';
import { chatTime } from '../lib/format.ts';
import { failText, lang, t } from '../lib/i18n.ts';
import { icon } from '../lib/icons.ts';
import type { Settings, Theme } from '../lib/settings.ts';
import { reconnectSocket, socket } from '../lib/socket.ts';
import { store } from '../lib/store.ts';
import { toast } from '../lib/toast.ts';

interface DialogHandle {
  dialog: HTMLDialogElement;
  body: HTMLElement;
  close: () => void;
}

function openDialog(title: string, className = ''): DialogHandle {
  const body = h('div', { class: 'dialog__body' });
  const dialog = h(
    'dialog',
    { class: `dialog ${className}` },
    h(
      'div',
      { class: 'dialog__head' },
      h('h2', {}, title),
      h('button', { class: 'icon-btn', 'aria-label': t('dlg.close'), onclick: () => dialog.close() }, icon('close')),
    ),
    body,
  );
  dialog.addEventListener('close', () => dialog.remove());
  // click on the dark backdrop closes it
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  return { dialog, body, close: () => dialog.close() };
}

function field(label: string, input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, hint?: HTMLElement) {
  return h('label', { class: 'field' }, h('span', { class: 'field__label' }, label), input, hint);
}

// ApiError messages are already translated (see api.ts)
const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : t('misc.error'));

// ------------------------------------------------------------------ auth

export function openAuthDialog(mode: 'login' | 'register' = 'login'): void {
  const d = openDialog(mode === 'login' ? t('auth.welcomeBack') : t('auth.createAccount'), 'dialog--narrow');

  const login = h('input', { name: 'login', autocomplete: 'username', required: true, maxlength: 100 });
  const email = h('input', { name: 'email', type: 'email', autocomplete: 'email', required: true, maxlength: 100 });
  const password = h('input', {
    name: 'password',
    type: 'password',
    required: true,
    autocomplete: mode === 'login' ? 'current-password' : 'new-password',
  });
  const confirm = h('input', { name: 'confirm', type: 'password', required: true, autocomplete: 'new-password' });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn--primary btn--wide', type: 'submit' }, mode === 'login' ? t('auth.login') : t('auth.signup'));

  // Instant feedback while typing — the server checks again anyway.
  const liveCheck = (input: HTMLInputElement, schema: typeof loginSchema | typeof passwordSchema) => {
    input.addEventListener('input', () => {
      const r = schema.safeParse(input.value);
      input.setCustomValidity(r.success ? '' : t(firstIssue(r.error)));
    });
  };
  if (mode === 'register') {
    liveCheck(login, loginSchema);
    liveCheck(password, passwordSchema);
  }

  const form = h(
    'form',
    { class: 'form', novalidate: true },
    field(mode === 'login' ? t('auth.loginOrEmail') : t('auth.loginField'), login),
    mode === 'register' && field(t('auth.email'), email),
    field(t('auth.password'), password),
    mode === 'register' && field(t('auth.repeatPassword'), confirm),
    error,
    submit,
    h(
      'p',
      { class: 'form-switch' },
      `${mode === 'login' ? t('auth.noAccount') : t('auth.haveAccount')} `,
      h(
        'button',
        {
          type: 'button',
          class: 'link',
          onclick: () => {
            d.close();
            openAuthDialog(mode === 'login' ? 'register' : 'login');
          },
        },
        mode === 'login' ? t('auth.signup') : t('auth.login'),
      ),
    ),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    if (mode === 'register') {
      const r = registerSchema.safeParse({ login: login.value, email: email.value, password: password.value });
      if (!r.success) return void (error.textContent = t(firstIssue(r.error)));
      if (password.value !== confirm.value) return void (error.textContent = t('auth.mismatch'));
    }
    submit.disabled = true;
    try {
      const { user } =
        mode === 'login'
          ? await api.login(login.value, password.value)
          : await api.register(login.value, email.value, password.value);
      store.set({ user });
      reconnectSocket();
      d.close();
      toast(mode === 'login' ? t('auth.hi', { login: user.login }) : t('auth.welcome', { login: user.login }));
    } catch (err) {
      error.textContent = errorText(err);
    } finally {
      submit.disabled = false;
    }
  });

  // "or continue with Google / X / Telegram" — only providers set up on this server
  const social = h('div', { class: 'social', hidden: true });
  void enabledProviders().then((providers) => {
    if (providers.length === 0) return;
    social.hidden = false;
    social.append(
      h('div', { class: 'social__divider' }, h('span', {}, mode === 'login' ? t('auth.orLoginWith') : t('auth.orSignupWith'))),
      h('div', { class: 'social__buttons' }, ...providers.map((p) => socialButton(p))),
    );
  });

  d.body.append(form, social);
  login.focus();
}

function socialButton(provider: ProviderId, mode: 'login' | 'link' = 'login'): HTMLAnchorElement {
  return h('a', { class: `btn btn--social btn--${provider}`, href: socialStartUrl(provider, mode) }, providerTitle(provider));
}

/**
 * The last step of a first Google/X/Telegram sign-in: pick the name people
 * see in the chat. Opened by main.ts when the server sends us to /?signup=…
 */
export async function openChooseLoginDialog(): Promise<void> {
  let pending: { provider: ProviderId; suggestedLogin: string };
  try {
    pending = await api.socialPending();
  } catch {
    toast(t('auth.signupExpired'), 'error');
    return;
  }
  const d = openDialog(t('auth.lastStep'), 'dialog--narrow');
  let done = false;
  const login = h('input', { name: 'login', autocomplete: 'username', required: true, maxlength: 20, value: pending.suggestedLogin });
  login.addEventListener('input', () => {
    const r = loginSchema.safeParse(login.value);
    login.setCustomValidity(r.success ? '' : t(firstIssue(r.error)));
  });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn--primary btn--wide', type: 'submit' }, t('auth.startListening'));
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    h('p', {}, t('auth.chooseLogin', { provider: providerTitle(pending.provider) })),
    field(t('auth.loginField'), login),
    error,
    submit,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = loginSchema.safeParse(login.value);
    if (!r.success) return void (error.textContent = t(firstIssue(r.error)));
    submit.disabled = true;
    try {
      const { user } = await api.socialComplete(login.value.trim());
      done = true;
      store.set({ user });
      reconnectSocket();
      d.close();
      toast(t('auth.welcome', { login: user.login }));
    } catch (err) {
      error.textContent = errorText(err);
    } finally {
      submit.disabled = false;
    }
  });
  // closing the window without finishing cancels the sign-up
  d.dialog.addEventListener('close', () => {
    if (!done) void api.socialCancel().catch(() => {});
  });
  d.body.append(form);
  login.select();
}

// ------------------------------------------------------------ moderation

export function confirmDialog(title: string, text: string, okLabel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const d = openDialog(title, 'dialog--narrow');
    let answer = false;
    d.dialog.addEventListener('close', () => resolve(answer));
    d.body.append(
      h('p', {}, text),
      h(
        'div',
        { class: 'dialog__actions' },
        h('button', { class: 'btn', onclick: d.close }, t('dlg.cancel')),
        h('button', { class: 'btn btn--danger', onclick: () => ((answer = true), d.close()) }, okLabel),
      ),
    );
  });
}

/** Ban lengths in minutes; shown in words in the page language. */
const BAN_DURATIONS = [10, 60, 60 * 24, 60 * 24 * 7, 60 * 24 * 30];

export function openBanDialog(target: PublicUser, room: StationId): void {
  const d = openDialog(t('ban.title', { login: target.login }), 'dialog--narrow');
  const reason = h('input', { maxlength: 200, required: true, placeholder: t('ban.reasonPlaceholder') });
  const duration = h('select', {}, ...BAN_DURATIONS.map((min) => h('option', { value: min }, durationText(lang, min))));
  const error = h('p', { class: 'form-error', role: 'alert' });
  const form = h(
    'form',
    { class: 'form' },
    field(t('ban.reason'), reason),
    field(t('ban.duration'), duration),
    error,
    h('div', { class: 'dialog__actions' }, h('button', { class: 'btn btn--danger', type: 'submit' }, t('ban.button'))),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    socket.emit('mod:ban', { userId: target.id, reason: reason.value, minutes: Number(duration.value), room }, (r) => {
      if (r.ok) d.close();
      else error.textContent = failText(r);
    });
  });
  d.body.append(h('p', { class: 'muted' }, t('ban.note')), form);
  reason.focus();
}

// ------------------------------------------------------------------ info

export async function openPeopleDialog(): Promise<void> {
  const d = openDialog(t('people.title'));
  const stats = h('div', { class: 'stats' });
  const list = h('ul', { class: 'people' });
  d.body.append(stats, h('h3', {}, t('people.onlineNow')), list);

  const render = () => {
    const { presence, user } = store.get();
    clear(list);
    if (presence.online.length === 0) list.append(h('li', { class: 'muted' }, t('people.nobody')));
    for (const u of presence.online) {
      list.append(
        h(
          'li',
          {},
          h('span', { class: `dot role--${u.role}` }),
          h('span', { class: `role--${u.role}` }, u.login),
          u.role !== 'user' && h('span', { class: 'badge' }, u.role),
          u.id === user?.id && h('span', { class: 'muted' }, ` ${t('people.you')}`),
        ),
      );
    }
  };
  const statBox = (label: string, value: number | string) =>
    h('div', { class: 'stat' }, h('strong', {}, String(value)), h('span', {}, label));

  render();
  const { presence } = store.get();
  stats.append(statBox(t('people.online'), presence.online.length), statBox(t('people.guests'), presence.guests));
  try {
    stats.append(statBox(t('people.registered'), (await api.stats()).registered));
  } catch {
    /* not important */
  }
}

export async function openHistoryDialog(stationId: StationId): Promise<void> {
  const d = openDialog(t('history.title', { station: t(`station.${stationId}`) }));
  const list = h('ol', { class: 'history' }, h('li', { class: 'muted' }, t('history.loading')));
  d.body.append(list);
  try {
    const entries = await api.history(stationId);
    clear(list);
    if (entries.length === 0) list.append(h('li', { class: 'muted' }, t('history.empty')));
    for (const e of entries) {
      list.append(
        h('li', {}, h('span', { class: 'history__time' }, chatTime(e.playedAt)), h('b', {}, e.artist), ' — ', e.title),
      );
    }
  } catch (err) {
    clear(list);
    list.append(h('li', { class: 'form-error' }, errorText(err)));
  }
}

// -------------------------------------------------------------- settings

export function openSettingsDialog(): void {
  const d = openDialog(t('settings.title'), 'dialog--narrow');
  const s = store.get().settings;

  const select = <K extends keyof Settings>(key: K, options: [Settings[K], string][]) => {
    const el = h('select', {}, ...options.map(([value, label]) => h('option', { value: String(value) }, label)));
    el.value = String(s[key]);
    el.addEventListener('change', () => store.updateSettings({ [key]: el.value } as Partial<Settings>));
    return el;
  };

  const themes: [Theme, string][] = [
    ['auto', t('theme.auto')],
    ['sun', t('theme.sun')],
    ['clouds', t('theme.clouds')],
    ['night', t('theme.night')],
    ['rain', t('theme.rain')],
    ['storm', t('theme.storm')],
  ];

  // The language: saved, then the page reloads (every text is built once)
  const language = h(
    'select',
    {},
    ...LANGUAGES.map((l) => h('option', { value: l.id, lang: l.id }, l.name)),
  );
  language.value = lang;
  language.addEventListener('change', () => {
    store.updateSettings({ language: language.value as Lang });
    location.reload();
  });

  d.body.append(
    h(
      'div',
      { class: 'form' },
      field(t('settings.language'), language),
      field(t('settings.theme'), select('theme', themes)),
      field(t('settings.temperature'), select('tempUnit', [['c', '°C'], ['f', '°F']])),
      field(t('settings.wind'), select('windUnit', [['ms', t('unit.ms')], ['kmh', t('unit.kmh')], ['mph', t('unit.mph')]])),
      field(t('settings.pressure'), select('pressureUnit', [['hpa', t('unit.hpa')], ['mmhg', t('unit.mmhg')], ['inhg', t('unit.inhg')]])),
      h('p', { class: 'muted' }, t('settings.saved')),
    ),
  );

  // Connected accounts: lets a password user add Google / X / Telegram sign-in
  if (!store.get().user) return;
  const accounts = h('div', { class: 'accounts' });
  void Promise.all([enabledProviders(), api.identities().catch(() => ({ connected: [] as ProviderId[] }))]).then(
    ([providers, { connected }]) => {
      if (providers.length === 0) return;
      accounts.append(
        h('h3', {}, t('settings.signInMethods')),
        ...providers.map((p) =>
          h(
            'div',
            { class: 'account-row' },
            h('span', {}, providerTitle(p)),
            connected.includes(p)
              ? h('span', { class: 'account-row__ok' }, t('settings.connected'))
              : h('a', { class: 'btn btn--sm', href: socialStartUrl(p, 'link') }, t('settings.connect')),
          ),
        ),
        h('p', { class: 'muted' }, t('settings.connectNote')),
      );
    },
  );
  d.body.append(accounts);
}


// -------------------------------------------------------------- feedback

const CATEGORY_LABEL = { bug: 'feedback.bug', suggestion: 'feedback.suggestion', other: 'feedback.other' } as const;

/** "Write to the author": a private message that goes to the author's e-mail. */
export function openFeedbackDialog(): void {
  const d = openDialog(t('feedback.title'), 'dialog--feedback');
  const user = store.get().user;

  const category = h(
    'select',
    { name: 'category' },
    ...FEEDBACK_CATEGORIES.map((c) => h('option', { value: c }, t(CATEGORY_LABEL[c]))),
  );
  const message = h('textarea', {
    name: 'message',
    class: 'feedback__text',
    rows: 4,
    required: true,
    maxlength: FEEDBACK_MAX_LENGTH,
    placeholder: t('feedback.placeholder'),
  });
  const counter = h('span', { class: 'field__hint feedback__count' }, `0/${FEEDBACK_MAX_LENGTH}`);
  message.addEventListener('input', () => (counter.textContent = `${message.value.length}/${FEEDBACK_MAX_LENGTH}`));
  const contact = h('input', { name: 'contact', type: 'email', autocomplete: 'email', maxlength: 100 });
  const error = h('p', { class: 'form-error', role: 'alert' });
  const submit = h('button', { class: 'btn btn--primary btn--wide', type: 'submit' }, icon('send', 'icon icon--sm'), t('feedback.send'));

  const form = h(
    'form',
    { class: 'form', novalidate: true },
    h('p', { class: 'muted feedback__intro' }, t('feedback.intro')),
    field(t('feedback.topic'), category),
    field(t('feedback.message'), message, counter),
    field(t('feedback.contact'), contact, user ? h('span', { class: 'field__hint' }, t('feedback.contactHint')) : undefined),
    error,
    submit,
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    const input = { category: category.value as FeedbackCategory, message: message.value.trim(), contactEmail: contact.value.trim() };
    const r = feedbackSchema.safeParse(input);
    if (!r.success) return void (error.textContent = t(firstIssue(r.error)));
    submit.disabled = true;
    try {
      await api.feedback(input.category, input.message, input.contactEmail);
      d.close();
      toast(t('feedback.thanks'));
    } catch (err) {
      error.textContent = errorText(err);
    } finally {
      submit.disabled = false;
    }
  });

  d.body.append(form);
  message.focus();
}
