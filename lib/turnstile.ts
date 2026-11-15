// Cloudflare Turnstile helpers. Keys come from config.turnstile or the
// TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY env vars. When no secret is set the
// check is skipped (opt-in, like content moderation).

import config from './config.ts';
import { errorMessage } from './errors.ts';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function keys(): { siteKey: string; secretKey: string } {
  const t = config.turnstile || {};
  return {
    siteKey: process.env.TURNSTILE_SITE_KEY || t.siteKey || '',
    secretKey: process.env.TURNSTILE_SECRET_KEY || t.secretKey || ''
  };
}

export const isEnabled = (): boolean => !!(keys().siteKey && keys().secretKey);
export const siteKey = (): string => (isEnabled() ? keys().siteKey : '');

/**
 * Validate the token the widget put in the `cf-turnstile-response` field.
 * Fails closed when enabled; always passes when disabled.
 */
export async function verifyTurnstile(token: unknown, ip?: string): Promise<boolean> {
  if (!isEnabled()) return true;
  if (!token || typeof token !== 'string' || token.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret: keys().secretKey, response: token });
    if (ip) body.set('remoteip', ip);
    // Bounded: this runs while the request holds one of the few render slots.
    const res = await fetch(VERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return false;
    return !!((await res.json()) as { success?: boolean }).success;
  } catch (err) {
    console.error('[Turnstile] verify failed:', errorMessage(err));
    return false;
  }
}
