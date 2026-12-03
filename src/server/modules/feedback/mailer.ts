import nodemailer from 'nodemailer';
import type { Config } from '../../config.ts';

export interface MailMessage {
  subject: string;
  text: string;
  replyTo?: string;
}

/** Sends one e-mail to the site owner. Tests pass a fake one. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Real e-mail through an SMTP account (e.g. Gmail with an app password).
 * Returns null when e-mail is not set up — the feedback is then only saved.
 */
export function createMailer(config: Config): Mailer | null {
  const { FEEDBACK_EMAIL: to, SMTP_HOST: host, SMTP_PORT: port, SMTP_USER: user, SMTP_PASS: pass } = config;
  if (!to || !host || !user || !pass) return null;

  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // 465 = TLS from the start; 587 = STARTTLS
    auth: { user, pass },
    connectionTimeout: 10_000,
  });
  const from = config.SMTP_FROM ?? `Weather Radio <${user}>`;

  return {
    async send(message) {
      await transport.sendMail({ from, to, subject: message.subject, text: message.text, replyTo: message.replyTo });
    },
  };
}
