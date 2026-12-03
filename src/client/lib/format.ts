import { lang, t } from './i18n.ts';
import type { PressureUnit, TempUnit, WindUnit } from './settings.ts';

/** Numbers in the page language: 3.5 in English, 3,5 in German. */
const num = (value: number, digits = 0) =>
  value.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatTemp(celsius: number, unit: TempUnit): string {
  return unit === 'f' ? `${Math.round((celsius * 9) / 5 + 32)}°F` : `${Math.round(celsius)}°C`;
}

export function formatWind(ms: number, unit: WindUnit): string {
  if (unit === 'kmh') return `${num(ms * 3.6)} ${t('unit.kmh')}`;
  if (unit === 'mph') return `${num(ms * 2.237)} ${t('unit.mph')}`;
  return `${num(ms, 1)} ${t('unit.ms')}`;
}

export function formatPressure(hpa: number, unit: PressureUnit): string {
  if (unit === 'mmhg') return `${num(hpa * 0.750062)} ${t('unit.mmhg')}`;
  if (unit === 'inhg') return `${num(hpa * 0.02953, 2)} ${t('unit.inhg')}`;
  return `${num(hpa)} ${t('unit.hpa')}`;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

/** 0° = wind FROM the north. */
export function compass(deg: number): string {
  return t(`compass.${COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!}`);
}

export function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "14:05" for today, "2 Dec, 14:05" (in the page language) for older messages — in the reader's own time zone. */
export function chatTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString()
    ? time
    : `${d.toLocaleDateString(lang, { day: 'numeric', month: 'short' })}, ${time}`;
}

export function clockIn(timeZone: string, now = new Date()): { time: string; date: string } {
  try {
    return {
      time: now.toLocaleTimeString(lang, { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      date: now.toLocaleDateString(lang, { timeZone, weekday: 'long', day: 'numeric', month: 'long' }),
    };
  } catch {
    return { time: now.toLocaleTimeString(), date: now.toLocaleDateString() };
  }
}
