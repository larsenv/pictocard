// Proof-of-work challenges for API clients that cannot show a captcha (the Wii
// homebrew client). The server hands out a signed, short-lived challenge; the
// client must find a nonce so that SHA-256(challenge ":" nonce) starts with
// `difficulty` zero bits. Each challenge is bound to the requesting IP and a
// purpose, and can be redeemed once. Difficulty rises for IPs that keep sending.

import crypto from 'node:crypto';
import config, { type ApiConfig } from './config.ts';
import { safeEqual } from './middleware.ts';

const settings = (): ApiConfig => config.api || {};
export type ChallengePurpose = 'send' | 'friend' | (string & {});

export interface IssuedChallenge {
  challenge: string;
  difficulty: number;
  expires: number;
}

interface ChallengePayload {
  id: string;
  p: string;
  d: number;
  e: number;
  ip: string;
}

const TTL_MS = 10 * 60 * 1000;
const RECENT_WINDOW_MS = 60 * 60 * 1000;
const MAX_EXTRA_BITS = 4;

// Signing key: configured, else derived from the session secret, else random
// per process (challenges then do not survive a restart, which is harmless).
const secret: string | Buffer = settings().secret || (config.sessionSecret
  ? crypto.createHash('sha256').update(`pictocard-api:${config.sessionSecret}`).digest()
  : crypto.randomBytes(32));

const redeemed = new Map<string, number>(); // challenge id -> expiry
const recent = new Map<string, number[]>(); // ip -> [timestamps of completed sends]

setInterval(() => {
  const now = Date.now();
  for (const [id, exp] of redeemed) if (exp < now) redeemed.delete(id);
  for (const [ip, times] of recent) {
    const kept = times.filter((t) => now - t < RECENT_WINDOW_MS);
    if (kept.length) recent.set(ip, kept);
    else recent.delete(ip);
  }
}, 60_000).unref();

const b64url = (buf: string) => Buffer.from(buf).toString('base64url');
const sign = (payload: string): string => crypto.createHmac('sha256', secret).update(payload).digest('base64url');
const ipTag = (ip: string): string => crypto.createHmac('sha256', secret).update(`ip:${ip}`).digest('base64url').slice(0, 16);

function baseDifficulty(): number {
  const bits = Number(settings().powDifficulty);
  return Number.isInteger(bits) && bits >= 0 && bits <= 32 ? bits : 18;
}

export function difficultyFor(ip: string): number {
  const sends = (recent.get(ip) || []).filter((t) => Date.now() - t < RECENT_WINDOW_MS).length;
  return Math.min(32, baseDifficulty() + Math.min(MAX_EXTRA_BITS, Math.floor(sends / 2)));
}

/** Issue a challenge for `purpose` ('send' or 'friend') bound to this IP. */
export function issueChallenge(ip: string, purpose: ChallengePurpose): IssuedChallenge {
  const difficulty = difficultyFor(ip);
  const expires = Date.now() + TTL_MS;
  const payload = b64url(JSON.stringify({
    id: crypto.randomBytes(12).toString('hex'), p: purpose, d: difficulty, e: expires, ip: ipTag(ip)
  }));
  return { challenge: `${payload}.${sign(payload)}`, difficulty, expires };
}

export function leadingZeroBits(hash: Uint8Array): number {
  let bits = 0;
  for (const byte of hash) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

/**
 * Check a solved challenge and mark it used. Returns null when it is valid,
 * otherwise a short reason for the client.
 */
export function redeemChallenge(ip: string, purpose: ChallengePurpose, pow: unknown): string | null {
  const solved = (pow && typeof pow === 'object' ? pow : {}) as { challenge?: unknown; nonce?: unknown };
  const challenge = typeof solved.challenge === 'string' ? solved.challenge : '';
  const nonce = typeof solved.nonce === 'string' ? solved.nonce : '';
  if (!challenge || challenge.length > 512 || !/^[A-Za-z0-9]{1,32}$/.test(nonce)) {
    return 'The anti-spam check is missing. Please try again.';
  }
  const [payload, signature] = challenge.split('.');
  if (!payload || !signature || !safeEqual(signature, sign(payload))) return 'The anti-spam check is invalid.';
  let data: ChallengePayload;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return 'The anti-spam check is invalid.';
  }
  if (data.p !== purpose || data.ip !== ipTag(ip)) return 'The anti-spam check is invalid.';
  if (!(data.e > Date.now())) return 'The anti-spam check expired. Please try again.';
  if (redeemed.has(data.id)) return 'The anti-spam check was already used. Please try again.';
  const hash = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
  if (leadingZeroBits(hash) < data.d) return 'The anti-spam check was not solved.';
  redeemed.set(data.id, data.e);
  return null;
}

/** Record a completed send so the next challenges for this IP get harder. */
export function recordSend(ip: string): void {
  const times = recent.get(ip) || [];
  times.push(Date.now());
  recent.set(ip, times);
}
