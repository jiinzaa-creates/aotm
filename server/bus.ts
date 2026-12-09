/**
 * Hub fan-out channel names and the process-wide bus.
 *
 * With `REDIS_URL` set the game process declares one publisher; the gateway
 * process declares one subscriber. Payloads are JSON. Without a bus (the
 * default embedded hub) every helper here is unused and `/ws` stays local.
 */
import { RedisBus } from './redis.ts';

export const busChannel = {
  all: 'aotm:all',
  char: (charId: string): string => `aotm:char:${charId}`,
  world: (worldId: string): string => `aotm:world:${worldId}`,
  kick: (charId: string): string => `aotm:kick:${charId}`,
};

let bus: RedisBus | null = null;

export function startBus(url: string): RedisBus {
  if (bus) return bus;
  bus = new RedisBus(url);
  return bus;
}

export function hubBus(): RedisBus | null {
  return bus;
}

export function publishBus(channel: string, payload: unknown): void {
  bus?.publish(channel, payload);
}

export async function stopBus(): Promise<void> {
  const active = bus;
  bus = null;
  await active?.close();
}
