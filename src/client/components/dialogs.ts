// All pop-up windows. Built on the native <dialog> element, which gives
// focus trapping, Esc to close and a backdrop for free.

import { stationTitle, type StationId } from '../../shared/stations.ts';
import type { PublicUser } from '../../shared/types.ts';
import { firstIssue, loginSchema, passwordSchema, registerSchema } from '../../shared/validation.ts';
import { api, ApiError } from '../lib/api.ts';
import { h, clear } from '../lib/dom.ts';
import { chatTime } from '../lib/format.ts';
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
      h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close')),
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

function field(label: string, input: HTMLInputElement | HTMLSelectElement, hint?: HTMLElement) {
  return h('label', { class: 'field' }, h('span', { class: 'field__label' }, label), input, hint);
}

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong');

// ------------------------------------------------------------------ auth

export function openAuthDialog(mode: 'login' | 'register' = 'login'): void {
  const d = openDialog(mode === 'login' ? 'Welcome back' : 'Create an account', 'dialog--narrow');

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
  const submit = h('button', { class: 'btn btn--primary btn--wide', type: 'submit' }, mode === 'login' ? 'Log in' : 'Sign up');

  // Instant feedback while typing — the server checks again anyway.
  const liveCheck = (input: HTMLInputElement, schema: typeof loginSchema | typeof passwordSchema) => {
    input.addEventListener('input', () => {
      const r = schema.safeParse(input.value);
      input.setCustomValidity(r.success ? '' : firstIssue(r.error));
    });
  };
  if (mode === 'register') {
    liveCheck(login, loginSchema);
    liveCheck(password, passwordSchema);
  }

  const form = h(
    'form',
    { class: 'form', novalidate: true },
    field(mode === 'login' ? 'Login or e-mail' : 'Login', login),
    mode === 'register' && field('E-mail', email),
    field('Password', password),
    mode === 'register' && field('Repeat password', confirm),
    error,
    submit,
    h(
      'p',
      { class: 'form-switch' },
      mode === 'login' ? 'No account yet? ' : 'Already registered? ',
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
        mode === 'login' ? 'Sign up' : 'Log in',
      ),
    ),
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    if (mode === 'register') {
      const r = registerSchema.safeParse({ login: login.value, email: email.value, password: password.value });
      if (!r.success) return void (error.textContent = firstIssue(r.error));
      if (password.value !== confirm.value) return void (error.textContent = 'Passwords do not match');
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
      toast(mode === 'login' ? `Hi, ${user.login}!` : `Welcome aboard, ${user.login}!`);
    } catch (err) {
      error.textContent = errorText(err);
    } finally {
      submit.disabled = false;
    }
  });

  d.body.append(form);
  login.focus();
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
        h('button', { class: 'btn', onclick: d.close }, 'Cancel'),
        h('button', { class: 'btn btn--danger', onclick: () => ((answer = true), d.close()) }, okLabel),
      ),
    );
  });
}

const BAN_DURATIONS: [string, number][] = [
  ['10 minutes', 10],
  ['1 hour', 60],
  ['1 day', 60 * 24],
  ['1 week', 60 * 24 * 7],
  ['30 days', 60 * 24 * 30],
];

export function openBanDialog(target: PublicUser): void {
  const d = openDialog(`Ban ${target.login}`, 'dialog--narrow');
  const reason = h('input', { maxlength: 200, required: true, placeholder: 'e.g. spam, insults' });
  const duration = h('select', {}, ...BAN_DURATIONS.map(([label, min]) => h('option', { value: min }, label)));
  const error = h('p', { class: 'form-error', role: 'alert' });
  const form = h(
    'form',
    { class: 'form' },
    field('Reason', reason),
    field('Duration', duration),
    error,
    h('div', { class: 'dialog__actions' }, h('button', { class: 'btn btn--danger', type: 'submit' }, 'Ban')),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    socket.emit('mod:ban', { userId: target.id, reason: reason.value, minutes: Number(duration.value) }, (r) => {
      if (r.ok) d.close();
      else error.textContent = r.error;
    });
  });
  d.body.append(h('p', { class: 'muted' }, 'They can still listen to the radio, but cannot write in the chat.'), form);
  reason.focus();
}

// ------------------------------------------------------------------ info

export async function openPeopleDialog(): Promise<void> {
  const d = openDialog('Who is here');
  const stats = h('div', { class: 'stats' });
  const list = h('ul', { class: 'people' });
  d.body.append(stats, h('h3', {}, 'Online now'), list);

  const render = () => {
    const { presence, user } = store.get();
    clear(list);
    if (presence.online.length === 0) list.append(h('li', { class: 'muted' }, 'Nobody is logged in right now.'));
    for (const u of presence.online) {
      list.append(
        h(
          'li',
          {},
          h('span', { class: `dot role--${u.role}` }),
          h('span', { class: `role--${u.role}` }, u.login),
          u.role !== 'user' && h('span', { class: 'badge' }, u.role),
          u.id === user?.id && h('span', { class: 'muted' }, ' (you)'),
        ),
      );
    }
  };
  const statBox = (label: string, value: number | string) =>
    h('div', { class: 'stat' }, h('strong', {}, String(value)), h('span', {}, label));

  render();
  const { presence } = store.get();
  stats.append(statBox('online', presence.online.length), statBox('guests', presence.guests));
  try {
    stats.append(statBox('registered', (await api.stats()).registered));
  } catch {
    /* not important */
  }
}

export async function openHistoryDialog(stationId: StationId): Promise<void> {
  const d = openDialog(`Recently on ${stationTitle(stationId)}`);
  const list = h('ol', { class: 'history' }, h('li', { class: 'muted' }, 'Loading…'));
  d.body.append(list);
  try {
    const entries = await api.history(stationId);
    clear(list);
    if (entries.length === 0) list.append(h('li', { class: 'muted' }, 'Nothing has played here yet.'));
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
  const d = openDialog('Settings', 'dialog--narrow');
  const s = store.get().settings;

  const select = <K extends keyof Settings>(key: K, options: [Settings[K], string][]) => {
    const el = h('select', {}, ...options.map(([value, label]) => h('option', { value: String(value) }, label)));
    el.value = String(s[key]);
    el.addEventListener('change', () => store.updateSettings({ [key]: el.value } as Partial<Settings>));
    return el;
  };

  const themes: [Theme, string][] = [
    ['auto', 'Follow the station'],
    ['sun', 'Sunny'],
    ['clouds', 'Cloudy'],
    ['night', 'Night'],
    ['rain', 'Rain'],
    ['storm', 'Storm'],
  ];

  d.body.append(
    h(
      'div',
      { class: 'form' },
      field('Theme', select('theme', themes)),
      field('Temperature', select('tempUnit', [['c', '°C'], ['f', '°F']])),
      field('Wind speed', select('windUnit', [['ms', 'm/s'], ['kmh', 'km/h'], ['mph', 'mph']])),
      field('Pressure', select('pressureUnit', [['hpa', 'hPa'], ['mmhg', 'mmHg'], ['inhg', 'inHg']])),
      h('p', { class: 'muted' }, 'Settings are saved in this browser.'),
    ),
  );
}

