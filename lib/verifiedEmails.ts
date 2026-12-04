// Remembers which email addresses a Discord account has already verified, so
// the emailed code is a one-time step for signed-in Discord users.
// Persisted as hashed addresses: { "<discordUserId>": ["<sha256 hex>", ...] }

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import config from './config.ts';
import { errorMessage } from './errors.ts';

const FILE = path.join(import.meta.dirname, '..', 'data', 'verified-emails.json');
const MAX_PER_USER = 20;

function load(): Record<string, string[]> {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

function hash(email: string): string {
  const normalized = String(email).trim().toLowerCase();
  const secret = config.optoutHashSecret || config.sessionSecret || '';
  return crypto.createHmac('sha256', secret).update(normalized).digest('hex');
}

export function isVerified(discordUserId: string | null | undefined, email: string | null | undefined): boolean {
  if (!discordUserId || !email) return false;
  const list = load()[String(discordUserId)];
  return Array.isArray(list) && list.includes(hash(email));
}

export function markVerified(discordUserId: string | null | undefined, email: string | null | undefined): void {
  if (!discordUserId || !email) return;
  const all = load();
  const id = String(discordUserId);
  const list = new Set(all[id] || []);
  list.add(hash(email));
  all[id] = [...list].slice(-MAX_PER_USER);
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all));
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.error('[verifiedEmails] could not save:', errorMessage(err));
  }
}
