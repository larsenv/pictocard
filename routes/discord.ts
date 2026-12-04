import { randomBytes } from 'node:crypto';
import express from 'express';
import config from '../lib/config.ts';
import { errorMessage } from '../lib/errors.ts';

const router = express.Router();
// OAuth states issued to each session, so the callback can check its own
const pendingStates = new Map<unknown, { value: string; expires: number }[]>();
const OAUTH_EXPIRY_MS = 10 * 60 * 1000;

function activeStates(key: unknown) {
  return (pendingStates.get(key) || []).filter((entry) => entry.expires > Date.now());
}
setInterval(() => {
  for (const key of pendingStates.keys()) {
    const states = activeStates(key);
    if (states.length) pendingStates.set(key, states);
    else pendingStates.delete(key);
  }
}, 60_000).unref();

function discordEnabled(): boolean {
  return !!(
    config.discord &&
    config.discord.enabled &&
    config.discord.clientId &&
    config.discord.clientSecret &&
    config.discord.redirectUri
  );
}

// ── GET /discord ──────────────────────────────────────────────────────────────
router.get('/', (req, res) => {
  if (!discordEnabled()) {
    return res.redirect('/?discord_disabled=1');
  }
  const state = randomBytes(24).toString('hex');
  const now = Date.now();
  const key = req.sessionID || req.session;
  const states = activeStates(key);
  states.push({ value: state, expires: now + OAUTH_EXPIRY_MS });
  pendingStates.set(key, states.slice(-8));
  // Redirect to Discord OAuth2 with identify scope to retrieve display name
  const params = new URLSearchParams({
    client_id: config.discord.clientId,
    redirect_uri: config.discord.redirectUri,
    response_type: 'code',
    scope: 'identify',
    state
  });
  res.redirect(`https://discord.com/api/oauth2/authorize?${params.toString()}`);
});

// ── GET /discord/callback ─────────────────────────────────────────────────────
router.get('/callback', async (req, res) => {
  if (!discordEnabled()) return res.redirect('/');

  const { code, state } = req.query;
  const key = req.sessionID || req.session;
  const states = activeStates(key);
  const expectedState = states.find((entry) => entry.value === state);
  // Consume independently of session saves: concurrent callbacks must not restore a used state.
  const remaining = states.filter((entry) => entry.value !== state);
  if (remaining.length) pendingStates.set(key, remaining);
  else pendingStates.delete(key);
  if (
    typeof code !== 'string' || !code ||
    typeof state !== 'string' || !expectedState || state !== expectedState.value
  ) return res.redirect('/?discord_error=1');

  try {
    // Exchange code for token
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.discord.clientId,
        client_secret: config.discord.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.discord.redirectUri
      }),
      signal: AbortSignal.timeout(10_000)
    });

    if (!tokenRes.ok) throw new Error(`Token exchange failed: ${tokenRes.status}`);
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    const { access_token } = tokenData;
    if (!access_token) throw new Error('Discord token missing');

    // Fetch the authenticated user's profile
    const userRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${access_token}` },
      signal: AbortSignal.timeout(10_000)
    });

    if (!userRes.ok) throw new Error(`User fetch failed: ${userRes.status}`);
    const user = (await userRes.json()) as { id?: unknown; username?: unknown; global_name?: unknown };

    // global_name is the display name on the new username system;
    // fall back to username for older accounts
    const displayName = user.global_name || user.username;

    if (typeof user.id !== 'string' || typeof user.username !== 'string' || !user.id || !user.username) {
      throw new Error('Discord returned an incomplete profile');
    }

    // Signing in starts a fresh session ID, so an ID that someone else planted
    // in this browser beforehand does not become a signed-in session. The card
    // being written is carried over.
    const { pending, formError } = req.session;
    if (typeof req.session.regenerate === 'function') {
      await new Promise<void>((resolve, reject) => req.session.regenerate((error) => (error ? reject(error) : resolve())));
    }
    if (pending) req.session.pending = pending;
    if (formError) req.session.formError = formError;
    req.session.discordUser = {
      id: user.id,
      username: user.username,
      displayName: String(displayName).replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80) || user.username
    };

    res.redirect('/');
  } catch (err) {
    console.error('[Discord OAuth] callback error:', errorMessage(err));
    res.redirect('/?discord_error=1');
  }
});

// ── GET /discord/logout ───────────────────────────────────────────────────────
router.get('/logout', (req, res) => {
  pendingStates.delete(req.sessionID || req.session);
  delete req.session.discordUser;
  res.redirect('/');
});

export default router;
