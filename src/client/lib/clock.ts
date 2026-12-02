// The browser's clock can be off by seconds or minutes. v1 assumed both
// clocks were equal; here we measure the difference like NTP does:
// send our time, get the server's, and assume the answer took half the
// round trip to come back. The sample with the shortest trip wins.

import type { AppSocket } from './socket.ts';

export function estimateOffset(sentAt: number, serverNow: number, receivedAt: number): { offset: number; rtt: number } {
  const rtt = receivedAt - sentAt;
  return { offset: serverNow + rtt / 2 - receivedAt, rtt };
}

let offset = 0;

/** The server's current time, in epoch ms. */
export function serverNow(): number {
  return Date.now() + offset;
}

export async function syncClock(socket: AppSocket, samples = 5): Promise<void> {
  let best: { offset: number; rtt: number } | null = null;
  for (let i = 0; i < samples; i++) {
    const sentAt = Date.now();
    const serverTime = await new Promise<number>((resolve) => socket.emit('time:sync', resolve));
    const sample = estimateOffset(sentAt, serverTime, Date.now());
    if (!best || sample.rtt < best.rtt) best = sample;
  }
  if (best) offset = best.offset;
}
