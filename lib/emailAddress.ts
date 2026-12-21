// The one check for an email address typed by a visitor. The mailer parses its
// "to" field as an address list, so "<a@b.c>", "x,a@b.c" or "a@b.c;" would all
// reach a@b.c while hashing and rate-limiting as someone else: the characters
// that mean something in such a list are refused.
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
const MAX_EMAIL_CHARS = 254;

export const isEmailAddress = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= MAX_EMAIL_CHARS && EMAIL.test(value);
