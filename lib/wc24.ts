// WiiConnect24 mail handling (receive, friend-request replies, send).
// Modelled on Difegue/DoujinSoft's WiiConnect24Api / MailItemParser: mail is
// pulled from and pushed to a WC24 mail server (e.g. WiiLink/RC24) over its
// mtw.<server>/cgi-bin/{send,receive,delete}.cgi endpoints.

import fs from 'node:fs';
import path from 'node:path';
import { simpleParser } from 'mailparser';
import { CodedError, errorCode, errorMessage } from './errors.ts';
import * as wiiMail from './wiiMail.ts';
import { isValidWiiNumber } from './wiino.ts';

export { isValidWiiNumber };

// Optional .env support (Node >= 20.12). Real environment variables win.
for (const file of [process.env.WC24_ENV_FILE, path.join(import.meta.dirname, '..', '.env')]) {
  if (file && fs.existsSync(file) && typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(file);
    } catch (err) {
      console.error('[WC24] could not load env file:', errorMessage(err));
    }
  }
}

const FRIENDS_FILE = path.join(import.meta.dirname, '..', 'data', 'wc24-friends.json');
const SEND_CHUNK = 15; // DoujinSoft: max mails per send.cgi request
const CRLF = '\r\n';
const REQUEST_TIMEOUT_MS = 20_000;

export interface Wc24Config extends wiiMail.MailServer {
  password: string;
  debug: boolean;
}

export function wc24Config(): Wc24Config | null {
  const sender = process.env.WII_NUMBER;
  const server = process.env.WC24_SERVER;
  const password = process.env.WC24_PASSWORD;
  if (!sender || !server || !password) return null;
  return {
    sender,
    server,
    password,
    debug: /^true$/i.test(process.env.WC24_DEBUG || '')
  };
}

export const isFriendCode = (c: unknown): boolean => /^\d{16}$/.test(String(c || ''));

// ── Friend list ──────────────────────────────────────────────────────────────
// The list is read from disk once and then kept in memory: it is consulted on
// every send, and re-reading and re-parsing the whole file each time grew
// slower with every Wii added.
let friendsCache: Set<string> | null = null;
export function loadFriends(): Set<string> {
  if (friendsCache) return friendsCache;
  try {
    friendsCache = new Set((JSON.parse(fs.readFileSync(FRIENDS_FILE, 'utf8')) as unknown[]).map(String));
  } catch (err) {
    // A missing file is a first run. Anything else is worth a line in the log:
    // starting from an empty list means every Wii is sent a friend request again.
    if (errorCode(err) !== 'ENOENT') console.error('[WC24] could not read the friend list:', errorMessage(err));
    friendsCache = new Set();
  }
  return friendsCache;
}

function saveFriend(code: string): boolean {
  const friends = loadFriends();
  if (friends.has(code)) return false;
  friends.add(code);
  // Written to a temporary file and renamed, so a crash mid-write cannot leave
  // a half-written list behind.
  try {
    fs.mkdirSync(path.dirname(FRIENDS_FILE), { recursive: true });
    const tmp = `${FRIENDS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...friends], null, 2));
    fs.renameSync(tmp, FRIENDS_FILE);
  } catch (err) {
    console.error('[WC24] could not save friend list:', errorMessage(err));
  }
  return true;
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────
async function post(cfg: Wc24Config, endpoint: string, form: FormData): Promise<Buffer> {
  try {
    const res = await fetch(`http://mtw.${cfg.server}/cgi-bin/${endpoint}.cgi`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    if (!res.ok) throw new Error(`WC24 ${endpoint} failed: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (cause) {
    if (endpoint !== 'send') throw cause;
    const error = new CodedError('Could not confirm whether the Wii mail was sent.', 'WC24_UNCERTAIN');
    error.cause = cause;
    throw error;
  }
}

function wrapBase64(buf: Buffer): string {
  return buf.toString('base64').replace(/(.{76})/g, '$1\n');
}

// ── Outgoing mail ────────────────────────────────────────────────────────────
function mailEnvelope(cfg: Wc24Config, recipient: string, body: string): string {
  const from = `w${cfg.sender}@${cfg.server}`;
  const to = `w${recipient}@${cfg.server}`;
  return `MAIL FROM: ${from}\nRCPT TO: ${to}\nDATA\nFrom: ${from}\nTo: ${to}\n${body}`;
}

/** WC24 "friend request" reply: the Wii adds our number to its address book. */
function friendRequestMail(cfg: Wc24Config, recipient: string): string {
  const boundary = 'Boundary-NWC24-03BEF8790066';
  const attachment = wrapBase64(Buffer.alloc(128));
  const body = [
    'Subject: WC24 Cmd Message',
    'X-Wii-AppId: 0-00000001-0001',
    'X-Wii-Cmd: 80010001',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed;\n boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=us-ascii',
    'Content-Transfer-Encoding: 7bit',
    '',
    'WC24 Cmd Message',
    `--${boundary}`,
    'Content-Type: application/octet-stream;\n name=a0000102.dat',
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment;\n filename=a0000102.dat',
    '',
    attachment,
    '',
    `--${boundary}--`,
    ''
  ].join('\n');
  return mailEnvelope(cfg, recipient, body);
}

/** Plain text Wii mail (UTF-16BE body wrapped in base64, as the Wii expects). */
function textMail(cfg: Wc24Config, recipient: string, message: string): string {
  const boundary = 'Boundary-NWC24-PictoCard';
  const body = [
    'X-Wii-AppId: 2-48414541-0001',
    'X-Wii-Cmd: 00044001',
    'X-Wii-MB-NoReply: 1',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed;\n boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=us-ascii',
    'Content-Transfer-Encoding: 7bit',
    '',
    'PictoCard',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-16be',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(message, 'utf16le').swap16()),
    '',
    `--${boundary}--`,
    ''
  ].join('\n');
  return mailEnvelope(cfg, recipient, body);
}

async function sendMails(cfg: Wc24Config, mails: string[]): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < mails.length; i += SEND_CHUNK) {
    const form = new FormData();
    form.append('mlid', `mlid=w${cfg.sender}${CRLF}passwd=${cfg.password}`);
    mails.slice(i, i + SEND_CHUNK).forEach((m, n) => form.append(`m${n + 1}`, m));
    const reply = (await post(cfg, 'send', form)).toString('utf8');
    if (cfg.debug) console.log('[WC24] send reply:', reply);
    const result = wiiMail.parseSendReply(reply);
    if (!result.ok) {
      const top = /^cd=(\d+)/m.exec(reply);
      const partial = /^cd\d+=100$/m.test(reply);
      if (!top || (top[1] === '100' && partial)) throw new CodedError(result.message, 'WC24_UNCERTAIN');
      throw new Error(result.message);
    }
    out.push(reply);
    if (i + SEND_CHUNK < mails.length) await new Promise((r) => setTimeout(r, 1000));
  }
  return out;
}

/**
 * Send one mail to a Wii. If the Wii hasn't been added as a friend yet, a
 * (one-time) friend request goes out first in the same request so the Wii
 * accepts the mail that follows.
 */
async function deliver(cfg: Wc24Config, recipient: string, mail: string): Promise<void> {
  if (!isFriendCode(recipient)) throw new Error('Invalid Wii friend code');
  const needsFriend = !loadFriends().has(recipient);
  const batch = needsFriend ? [friendRequestMail(cfg, recipient), mail] : [mail];
  const [reply] = await sendMails(cfg, batch);
  const result = wiiMail.parseSendReply(reply);
  if (!result.ok) throw new Error(result.message);
  if (needsFriend) saveFriend(recipient);
}

/** Plain text Wii mail (e.g. a verification code). */
export async function sendText(recipient: string, message: string): Promise<void> {
  const cfg = wc24Config();
  if (!cfg) throw new Error('WC24 is not configured');
  await deliver(cfg, recipient, textMail(cfg, recipient, message));
}

/**
 * Web-initiated friend request: send the Wii a friend request, once per Wii.
 */
export async function requestFriend(recipient: string): Promise<'sent' | 'already'> {
  const cfg = wc24Config();
  if (!cfg) throw new Error('WC24 is not configured');
  if (!isFriendCode(recipient)) throw new Error('Invalid Wii friend code');
  if (loadFriends().has(recipient)) return 'already';
  await sendMails(cfg, [friendRequestMail(cfg, recipient)]);
  saveFriend(recipient);
  return 'sent';
}

/**
 * Deliver a card to a Wii Message Board.
 * @param o see wiiMail.buildWiiMail (recipient, senderName, text, mii, jpeg, letterheadArc)
 */
export async function sendWiiMail(o: wiiMail.WiiMailOptions): Promise<void> {
  const cfg = wc24Config();
  if (!cfg) throw new Error('WC24 is not configured');
  await deliver(cfg, o.recipient, wiiMail.buildWiiMail(cfg, o));
}

// ── Incoming mail ────────────────────────────────────────────────────────────
function wiiCodeFrom(cfg: Wc24Config, address: string | null | undefined): string | null {
  const m = new RegExp(`^w(\\d{16})@${cfg.server.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i').exec(
    (address || '').trim()
  );
  return m ? m[1] : null;
}

/** Split the multipart/mixed blob receive.cgi returns into raw mail strings. */
function splitMails(raw: string): string[] {
  const delimiter = raw.split(/\r?\n/, 1)[0];
  if (!delimiter.startsWith('--')) return [];
  return raw
    .split(delimiter)
    .filter((part) => !part.includes('This part is ignored') && part.trim().length >= 30 && part.trim() !== '--')
    .map((part) => part.replace(/^\s*Content-Type: text\/plain\s*\r?\n/i, '').replace(/^\r?\n/, ''));
}

async function handleMail(cfg: Wc24Config, raw: string): Promise<{ mail: string; friend: string } | null> {
  const mail = await simpleParser(raw);
  const from = mail.from && mail.from.value[0] && mail.from.value[0].address;
  const code = wiiCodeFrom(cfg, from);
  if (!code) {
    console.log('[WC24] ignoring mail not from a Wii:', from);
    return null;
  }

  const subject = mail.subject || '';
  if (subject.includes('WC24 Cmd Message')) {
    // Adding the Wii as a friend is a one-time thing: only the first request is answered.
    if (loadFriends().has(code)) {
      console.log(`[WC24] ${code} is already a friend - not replying again`);
      return null;
    }
    console.log(`[WC24] friend request from ${code}`);
    return { mail: friendRequestMail(cfg, code), friend: code };
  }

  // Keep a copy of the raw mail (capped) so real Wii-built letters can be used
  // as a reference for the format we send.
  try {
    const dir = path.join(import.meta.dirname, '..', 'data', 'wc24-received');
    fs.mkdirSync(dir, { recursive: true });
    const files = fs.readdirSync(dir).sort();
    while (files.length >= 20) fs.unlinkSync(path.join(dir, files.shift()!));
    fs.writeFileSync(path.join(dir, `${Date.now()}-${code}.eml`), raw);
  } catch (err) {
    console.error('[WC24] could not store received mail:', errorMessage(err));
  }

  // PictoCard has no Wii-originated mail features yet: log and drop.
  console.log(`[WC24] dropped mail from ${code} (${subject || 'no subject'})`);
  return null;
}

/** Pull mail from the WC24 server, process it, reply, then clear the inbox. */
export async function receiveMails(): Promise<{ received: number; replies: number }> {
  const cfg = wc24Config();
  if (!cfg) throw new Error('WC24 is not configured');

  const form = new FormData();
  form.append('mlid', `w${cfg.sender}`);
  form.append('passwd', cfg.password);
  form.append('maxsize', '2000000');
  const raw = (await post(cfg, 'receive', form)).toString('utf8');
  if (cfg.debug) console.log('[WC24] receive reply:\n' + raw);

  const replies: { mail: string; friend: string }[] = [];
  for (const part of splitMails(raw)) {
    try {
      const reply = await handleMail(cfg, part);
      // A Wii can queue several requests; answer each friend code once per poll.
      if (reply && !replies.some((r) => r.friend === reply.friend)) replies.push(reply);
    } catch (err) {
      console.error('[WC24] could not process mail:', errorMessage(err));
    }
  }

  if (replies.length) {
    await sendMails(
      cfg,
      replies.map((r) => r.mail)
    );
    replies.forEach((r) => saveFriend(r.friend));
  }
  if (raw.trim()) await deleteMails(cfg);
  return { received: splitMails(raw).length, replies: replies.length };
}

async function deleteMails(cfg: Wc24Config): Promise<void> {
  const form = new FormData();
  form.append('mlid', `w${cfg.sender}`);
  form.append('passwd', cfg.password);
  form.append('delnum', '10'); // WiiLink ignores the value but requires it
  const reply = (await post(cfg, 'delete', form)).toString('utf8');
  if (cfg.debug) console.log('[WC24] delete reply:', reply);
}

/** Poll the WC24 inbox on an interval. No-op when WC24 env vars are missing. */
export function startPolling(intervalMs = 60 * 1000): NodeJS.Timeout | null {
  if (!wc24Config()) {
    console.log('[WC24] disabled (set WII_NUMBER, WC24_SERVER, WC24_PASSWORD to enable)');
    return null;
  }
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await receiveMails();
    } catch (err) {
      console.error('[WC24] poll failed:', errorMessage(err));
    } finally {
      running = false;
    }
  };
  tick();
  return setInterval(tick, intervalMs);
}
