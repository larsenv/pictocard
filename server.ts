import './lib/scrubConsole.ts';
// Sentry next, so it can instrument the modules that follow (npm start also
// preloads it with --import).
import './instrument.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as Sentry from '@sentry/node';
import express, { type ErrorRequestHandler } from 'express';
import session from 'express-session';
import { asset, isVersioned, PUBLIC_DIR } from './lib/assets.ts';
import config from './lib/config.ts';
import { initBot } from './lib/discordBot.ts';
import { errorMessage } from './lib/errors.ts';
import { GUIDES } from './lib/guides.ts';
import { csrf } from './lib/middleware.ts';
import { BoundedMemoryStore } from './lib/sessionStore.ts';
import { startPolling as startWc24 } from './lib/wc24.ts';
import apiRouter from './routes/api.ts';
import discordRouter from './routes/discord.ts';
import indexRouter from './routes/index.ts';
import optoutRouter from './routes/optout.ts';
import { api as pictochatApi, page as pictochatPage } from './routes/pictochat.ts';
import wiiRouter from './routes/wii.ts';

const app = express();

// ── View engine ──────────────────────────────────────────────────────────────
app.set('view engine', 'ejs');
const viewsPath = path.join(import.meta.dirname, 'views');
app.set('views', viewsPath);
app.use((req, res, next) => {
  res.locals.currentPath = req.path.replace(/\/+$/, '').toLowerCase() || '/';
  next();
});

// Verify views directory exists at startup
if (!fs.existsSync(viewsPath)) {
  console.error(`[Fatal] Views directory not found at: ${viewsPath}`);
}

// Trust reverse-proxy headers so req.ip is the visitor. Production runs behind
// Cloudflare and then Caddy, so two hops: with one, req.ip is whichever
// Cloudflare edge forwarded the request, which changes between requests and
// breaks per-IP rate limits and the API's IP-bound anti-spam challenges.
app.set('trust proxy', config.trustProxy ?? 2);

app.disable('x-powered-by');

// Views build URLs as `${domain}/path`, so a trailing slash in the config
// would produce `//` (e.g. https://pictocard.net//apple-touch-icon.png).
config.domain = String(config.domain || '').trim().replace(/\/+$/, '');

// A shipped placeholder secret would let anyone forge session cookies.
const DEFAULT_SECRETS: unknown[] = ['change-this-to-a-random-string', '', undefined];
if (DEFAULT_SECRETS.includes(config.sessionSecret)) {
  if (process.env.NODE_ENV === 'production') {
    console.error('[Fatal] sessionSecret is not set. Set a long random value in config.ts.');
    process.exit(1);
  }
  console.warn('[Security] sessionSecret is the example value - set a real one before deploying.');
}

// Without a secret, opted-out email addresses are stored as plain SHA-512
// hashes, which a leaked data/optouts.json could be matched against. This is a
// warning rather than an exit: adding a secret later invalidates existing
// opt-outs, so it is the operator's call when to switch.
if (!config.optoutHashSecret) {
  console.warn('[Security] optoutHashSecret is not set - opt-out email hashes are unkeyed. Set it in config.ts (existing opt-outs will need to be redone).');
}

// ── Security headers ─────────────────────────────────────────────────────────
// Scripts must come from this site (or Turnstile) or carry the per-request nonce.
app.use((_req, res, next) => {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.locals.nonce = nonce;
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com`,
      "script-src-attr 'none'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
      'frame-src https://challenges.cloudflare.com',
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  });
  if (process.env.NODE_ENV === 'production') {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// ── JSON API (Wii client) ────────────────────────────────────────────────────
// Mounted before the form parsers, sessions and CSRF: it has its own JSON
// parser and uses proof-of-work challenges instead of cookies and captchas.
app.use('/api/v1/pictochat', pictochatApi);
app.use('/api/v1', apiRouter);

// ── robots.txt and sitemap.xml (built from the configured domain) ───────────
// lastmod is bumped by hand when a page's content changes.
const SITEMAP_PAGES = [
  { path: '/', changefreq: 'weekly', priority: '1.0', lastmod: '2026-12-26' },
  ...GUIDES.map((g) => ({ path: `/${g.slug}`, changefreq: 'monthly', priority: '0.8', lastmod: '2026-11-23' })),
  { path: '/wii', changefreq: 'monthly', priority: '0.7', lastmod: '2026-11-23' },
  { path: '/app', changefreq: 'monthly', priority: '0.7', lastmod: '2026-11-23' },
  { path: '/optout', changefreq: 'monthly', priority: '0.3', lastmod: '2026-11-23' },
  { path: '/tos', changefreq: 'monthly', priority: '0.3', lastmod: '2026-03-09' },
  { path: '/privacy', changefreq: 'monthly', priority: '0.3', lastmod: '2026-10-12' }
];
const AI_CRAWLERS = [
  'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot',
  'PerplexityBot', 'Google-Extended', 'Applebot-Extended'
];

app.get('/robots.txt', (_req, res) => {
  // One group for everyone: a crawler with a group of its own ignores the * rules,
  // so the AI search and answer engines are named here to get the same ones.
  const lines = ['User-agent: *', ...AI_CRAWLERS.map((bot) => `User-agent: ${bot}`)];
  // Rules match by prefix: a bare /discord would also block /discord-greeting-cards.
  for (const p of ['/api/', '/preview', '/verify', '/discord$', '/discord?', '/discord/', '/create', '/card-preview', '/mii-import', '/image-import', '/pictochat']) {
    lines.push(`Disallow: ${p}`);
  }
  lines.push('Allow: /', '', `Sitemap: ${config.domain}/sitemap.xml`, '');
  res.type('text/plain').send(lines.join('\n'));
});

app.get('/sitemap.xml', (_req, res) => {
  const urls = SITEMAP_PAGES.map(
    (p) => `  <url>
    <loc>${config.domain}${p.path}</loc>
    <lastmod>${p.lastmod}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`
  ).join('\n');
  res
    .type('application/xml')
    .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
});

// ── Static files ─────────────────────────────────────────────────────────────
// Served before the body parsers, sessions and CSRF: a stylesheet or a picture
// needs none of them, and behind them every asset request would load (and
// parse) the visitor's session, which holds their card's pictures, and would
// start a session for every crawler. Stylesheets and scripts are linked with a
// content hash (lib/assets.ts), so those are cached for good.
app.locals.asset = asset;

app.use(
  express.static(PUBLIC_DIR, {
    setHeaders(res, file) {
      if (isVersioned(res.req.query.v)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
      else if (/\.(woff2?|ttf|otf)$/i.test(file)) res.set('Cache-Control', 'public, max-age=2592000');
      else if (/\.(png|jpe?g|gif|webp|svg|ico)$/i.test(file)) res.set('Cache-Control', 'public, max-age=86400');
      else res.set('Cache-Control', 'public, max-age=300');
    }
  })
);

// Public landing pages: static, so they stay ahead of the session and CSRF layers.
for (const guide of GUIDES) {
  app.get(`/${guide.slug}`, (_req, res) => res.render('guide', { guide, domain: config.domain }));
}

// ── Body parsers ─────────────────────────────────────────────────────────────
// The forms post flat key/value fields, so the simple parser is enough; the
// extended one would turn a[b]=c into nested objects the routes never expect.
app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));
app.use(express.json({ limit: '100kb' }));

// ── Sessions (in-memory, no persistent storage) ──────────────────────────────
// Sessions hold the pending card's images, so the store sweeps expired
// sessions and caps the memory they can take (see lib/sessionStore.ts).
app.use(
  session({
    secret: config.sessionSecret,
    store: new BoundedMemoryStore({ maxSessions: 5000, maxBytes: 512 * 1024 * 1024, ttlMs: 30 * 60 * 1000 }),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      // Set secure:true when the app is served over HTTPS (production).
      // Behind a reverse proxy, ensure trust proxy is enabled above.
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 60 * 1000 // 30 minutes
    }
  })
);

// ── CSRF protection (all state-changing routes) ───────────────────────────────
app.use(csrf({ multipartPaths: ['/create', '/card-preview', '/mii-import'] }));

// ── Routes ───────────────────────────────────────────────────────────────────
app.use('/', indexRouter);
app.use('/discord', discordRouter);
app.use('/optout', optoutRouter);
app.use('/pictochat', pictochatPage);
app.use('/wii', wiiRouter);

// ── 404 ──────────────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res
    .status(404)
    .send(
      '<h1 style="font-family:sans-serif;color:#DCDCDF;background:#1A1A1E;padding:40px;">404 - Page not found. <a href="/" style="color:#5865f2;">Go home</a></h1>'
    );
});

// ── Sentry Error Handling ────────────────────────────────────────────────────
Sentry.setupExpressErrorHandler(app);

const lastErrorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  Sentry.captureException(err);
  console.error(err);
  if (res.headersSent) return;
  res
    .status(500)
    .send(
      '<h1 style="font-family:sans-serif;color:#DCDCDF;background:#1A1A1E;padding:40px;">Something went wrong. <a href="/" style="color:#5865f2;">Go home</a></h1>'
    );
};
app.use(lastErrorHandler);

// ── Start ─────────────────────────────────────────────────────────────────────
const port = Number(process.env.PORT || config.port || 3000);
app.listen(port, () => {
  console.log(`PictoCard listening on http://localhost:${port}`);
});

// Initialise Discord bot (no-op if disabled)
initBot().catch((err: unknown) => console.error('[Discord] init failed:', errorMessage(err)));

// Poll WiiConnect24 for incoming Wii mail (no-op if WC24 env vars are unset)
startWc24();

export default app;
