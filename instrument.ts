// Loaded first (node --import ./instrument.ts) so Sentry can instrument the
// modules that follow.
import * as Sentry from '@sentry/node';
import config from './lib/config.ts';

if (config.sentryDsn) {
  Sentry.init({
    dsn: config.sentryDsn,
    // Do not attach user IPs / request PII to error reports (minimal-data policy).
    sendDefaultPii: false,
    // A client dropping its connection mid-upload is not a server bug.
    beforeSend(event, hint) {
      const err = hint && hint.originalException;
      if (err instanceof Error && err.message === 'Request aborted') return null;
      // Error messages and console breadcrumbs can name a recipient.
      return JSON.parse(JSON.stringify(event), (_key, value) => typeof value === 'string'
        ? value.replace(/[^\s@<>()"'=]+@[^\s@<>()"']+\.[a-z]{2,}/gi, '[email]').replace(/\b\d{16}\b/g, '[wii-number]')
        : value);
    }
  });
}
