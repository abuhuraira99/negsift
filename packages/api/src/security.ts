import type { Role } from './db.ts';
import { ApiError } from './errors.ts';

const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer | Uint8Array): string =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(text.match(/../g)?.map((b) => parseInt(b, 16)) ?? []);

export async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

export const newToken = (): string => hex(crypto.getRandomValues(new Uint8Array(32)));

/** OWASP's 2023 figure for PBKDF2 with SHA-256. Built into every browser and Node, so there is nothing to install. */
const ITERATIONS = 600_000;

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  return hex(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256),
  );
}

export async function hashPassword(password: string, iterations = ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${hex(salt)}$${await derive(password, salt, iterations)}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, iterations = '0', salt = '', expected = ''] = stored.split('$');
  const got = await derive(password, unhex(salt), Number(iterations));
  let difference = got.length ^ expected.length;
  for (let i = 0; i < got.length; i++)
    difference |= got.charCodeAt(i) ^ (expected.charCodeAt(i) || 0);
  return difference === 0;
}

/** What each role may do. Everything not listed here is refused. */
const RIGHTS = {
  read: ['owner', 'approver', 'analyst'],
  import: ['owner', 'approver', 'analyst'],
  recommend: ['owner', 'approver', 'analyst'],
  approve: ['owner', 'approver'],
  export: ['owner', 'approver'],
  configure: ['owner', 'approver', 'analyst'],
  publish: ['owner', 'approver'],
  readReports: ['owner', 'approver', 'analyst', 'client'],
  manage: ['owner'],
} as const satisfies Record<string, readonly Role[]>;

export type Right = keyof typeof RIGHTS;

export const can = (role: Role, right: Right): boolean =>
  (RIGHTS[right] as readonly Role[]).includes(role);

export function allow(role: Role, right: Right): void {
  if (!can(role, right)) throw new ApiError(403, 'not_allowed', "Your role doesn't allow this.");
}

/** Counts attempts per key in a sliding window. Kept in memory: a restart only makes it more lenient. */
export class RateLimiter {
  readonly #hits = new Map<string, number[]>();
  readonly #limit: number;
  readonly #windowMs: number;
  constructor(limit: number, windowMs: number) {
    this.#limit = limit;
    this.#windowMs = windowMs;
  }
  check(key: string, now = Date.now()): void {
    const recent = (this.#hits.get(key) ?? []).filter((t) => t > now - this.#windowMs);
    if (recent.length >= this.#limit) {
      const seconds = Math.ceil(((recent[0] ?? now) + this.#windowMs - now) / 1000);
      throw new ApiError(
        429,
        'slow_down',
        `Too many attempts. Try again in ${seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`}.`,
      );
    }
    recent.push(now);
    this.#hits.set(key, recent);
    if (this.#hits.size > 10_000) {
      for (const [k, times] of this.#hits)
        if ((times.at(-1) ?? 0) < now - this.#windowMs) this.#hits.delete(k);
    }
  }
}
