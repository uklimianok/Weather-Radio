import type { PressureUnit, TempUnit, WindUnit } from './settings.ts';

export function formatTemp(celsius: number, unit: TempUnit): string {
  return unit === 'f' ? `${Math.round((celsius * 9) / 5 + 32)}°F` : `${Math.round(celsius)}°C`;
}

export function formatWind(ms: number, unit: WindUnit): string {
  if (unit === 'kmh') return `${Math.round(ms * 3.6)} km/h`;
  if (unit === 'mph') return `${Math.round(ms * 2.237)} mph`;
  return `${ms.toFixed(1)} m/s`;
}

export function formatPressure(hpa: number, unit: PressureUnit): string {
  if (unit === 'mmhg') return `${Math.round(hpa * 0.750062)} mmHg`;
  if (unit === 'inhg') return `${(hpa * 0.02953).toFixed(2)} inHg`;
  return `${Math.round(hpa)} hPa`;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** 0° = wind FROM the north. */
export function compass(deg: number): string {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;
}

export function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** "14:05" for today, "2 Dec, 14:05" for older messages — in the reader's own time zone. */
export function chatTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString()
    ? time
    : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

export function clockIn(timeZone: string, now = new Date()): { time: string; date: string } {
  try {
    return {
      time: now.toLocaleTimeString([], { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      date: now.toLocaleDateString([], { timeZone, weekday: 'long', day: 'numeric', month: 'long' }),
    };
  } catch {
    return { time: now.toLocaleTimeString(), date: now.toLocaleDateString() };
  }
}
