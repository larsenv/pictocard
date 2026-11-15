import express, { type Response } from 'express';
import rateLimit from 'express-rate-limit';
import config from '../lib/config.ts';
import { errorCode, errorMessage } from '../lib/errors.ts';
import { siteKey, verifyTurnstile } from '../lib/turnstile.ts';
import { isFriendCode, isValidWiiNumber, requestFriend, wc24Config } from '../lib/wc24.ts';

const router = express.Router();

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  message: 'Too many requests. Please wait a few minutes and try again.',
  standardHeaders: true,
  legacyHeaders: false
});

function render(res: Response, extra: { error?: string; message?: string } = {}): void {
  res.render('wii', {
    domain: config.domain,
    turnstileSiteKey: siteKey(),
    enabled: !!wc24Config(),
    pictocardWii: wc24Config()?.sender.replace(/(\d{4})(?=\d)/g, '$1 ') ?? null,
    error: null,
    message: null,
    ...extra
  });
}

// ── GET /wii ──────────────────────────────────────────────────────────────────
router.get('/', (_req, res) => render(res));

// ── POST /wii ─────────────────────────────────────────────────────────────────
// Sends the Wii a one-time friend request so it can receive PictoCards.
router.post('/', limiter, async (req, res) => {
  if (!wc24Config()) return render(res, { error: "Wii delivery isn't set up yet. Please check back soon." });

  const body = req.body || {};
  const code = String(body.friendCode || body.recipientWii || '').replace(/[\s-]/g, '');
  if (!isFriendCode(code)) {
    return render(res, { error: 'Enter your 16-digit Wii Number.' });
  }
  if (!isValidWiiNumber(code)) return render(res, { error: "That doesn't look like a valid Wii Number. Please check it for typos." });
  if (!(await verifyTurnstile(body['cf-turnstile-response'], req.ip))) {
    return render(res, { error: 'Captcha verification failed. Please try again.' });
  }

  try {
    const result = await requestFriend(code);
    render(res, {
      message:
        result === 'already'
          ? 'PictoCard has already been added to that Wii. Nothing more to do!'
          : 'Friend request sent! It will appear on your Wii after its next WiiConnect24 check.'
    });
  } catch (err) {
    console.error('[POST /wii]', errorMessage(err));
    render(res, { error: errorCode(err) === 'WC24_UNCERTAIN'
      ? 'The friend request could not be confirmed. Check your Wii address book before trying again.'
      : 'Could not send the friend request. Please try again later.' });
  }
});

export default router;
