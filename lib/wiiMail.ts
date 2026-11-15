// Building blocks for Wii Message Board mail: baseline JPEG conversion, Mii
// validation, letterhead lookup and the multipart mail itself.
// Formats follow WiiLink24/Mail-Admin (mail layout, X-WiiFace, letterhead part)
// and WiiLink24/Mail-Server (baseline JPEG conversion).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { encodeBaselineJpeg } from './jpeg.ts';

const CRLF = '\r\n';
export const MII_SIZE = 74; // RFLCharData, the only Mii format accepted
export const MAX_MAIL_SIZE = 1578040; // largest mail the Wii/KD accepts
const MAX_IMAGE_DIMENSION = 8192;
const MAX_TEXT_CHARS = 500;

const LETTERHEAD_DIR = path.join(import.meta.dirname, '..', 'data', 'letterheads');
const LETTERHEAD_PREVIEW_URL = '/images/letterheads';

// ── Mii ──────────────────────────────────────────────────────────────────────
/**
 * 74 bytes is RFLCharData. A 76-byte Wii Mii (RFLStoreData) carries 2 extra
 * checksum bytes at the end, which are cut off.
 * @returns the 74-byte Mii, or null for any other size
 */
export function validateMii(buffer: unknown): Buffer | null {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length === MII_SIZE + 2) return buffer.subarray(0, MII_SIZE);
  return buffer.length === MII_SIZE ? buffer : null;
}

// ── Baseline JPEG ────────────────────────────────────────────────────────────
// The Wii cannot decode progressive JPEGs. Walk the JPEG markers: SOF0/SOF1 are
// baseline/extended-sequential, SOF2 is progressive.
export function jpegKind(buf: Buffer | null | undefined): 'baseline' | 'other' | null {
  if (!buf || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker === 0xc0 || marker === 0xc1) return 'baseline';
    if (marker >= 0xc2 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return 'other';
    if (marker === 0xda) return null; // start of scan without a frame header
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

/**
 * Convert any supported image into a baseline JPEG the Wii can display.
 * Everything is re-encoded with mozjpeg as baseline, 4:2:0, metadata stripped,
 * transparency flattened to white and EXIF orientation applied. An already-baseline
 * JPEG is returned as-is only if re-encoding would not make it smaller.
 * Output is kept under maxBytes by lowering quality, then dimensions.
 */
export async function toBaselineJpeg(input: Buffer, maxBytes = 900 * 1024): Promise<Buffer> {
  const meta = await sharp(input).metadata();
  const fits = Math.max(meta.width || 0, meta.height || 0) <= MAX_IMAGE_DIMENSION;
  const passthrough =
    jpegKind(input) === 'baseline' && fits && !((meta.orientation ?? 0) > 1) && input.length <= maxBytes ? input : null;

  let scale = 1;
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const quality of [85, 75, 65, 55]) {
      let pipeline = sharp(input).rotate().flatten({ background: '#ffffff' });
      pipeline = pipeline.resize({
        width: Math.min(MAX_IMAGE_DIMENSION, Math.max(1, Math.round((meta.width || 1) * scale))),
        height: Math.min(MAX_IMAGE_DIMENSION, Math.max(1, Math.round((meta.height || 1) * scale))),
        fit: 'inside',
        withoutEnlargement: true
      });
      const out = await encodeBaselineJpeg(pipeline, quality);
      if (out.length <= maxBytes) return passthrough && passthrough.length <= out.length ? passthrough : out;
    }
    scale *= 0.75;
  }
  if (passthrough) return passthrough;
  throw new Error('Image is too large to send to a Wii');
}

// ── Letterheads ──────────────────────────────────────────────────────────────
const MORE_GROUP = 'City Folk Stationery';

/** An entry of data/letterheads/manifest.json. */
interface ManifestEntry {
  id: string;
  name: string;
  group: string;
  order?: number;
  envelope?: boolean;
}

export interface Letterhead extends ManifestEntry {
  preview: string;
}

export interface LetterheadGroup {
  group: string;
  items: Letterhead[];
}

let manifestCache: Letterhead[] | null = null;
export function letterheads(): Letterhead[] {
  if (manifestCache) return manifestCache;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(LETTERHEAD_DIR, 'manifest.json'), 'utf8')) as ManifestEntry[];
    manifestCache = manifest.map(
      (l) => ({
        ...l,
        // the City Folk papers are dozens of entries: they get their own group, below everything else
        group: l.id.startsWith('animal-crossing-city-folk-paper-') ? MORE_GROUP : l.group,
        preview: `${LETTERHEAD_PREVIEW_URL}/${l.id}.png`
      })
    );
  } catch {
    manifestCache = [];
  }
  return manifestCache;
}

/** Letterheads grouped for the gallery: [{ group, items: [...] }] */
let groupsCache: LetterheadGroup[] | null = null;
export function letterheadGroups(): LetterheadGroup[] {
  // Sorted once: the home page and the API's /meta ask for this on every request.
  if (!groupsCache) groupsCache = buildLetterheadGroups();
  return groupsCache;
}

function buildLetterheadGroups(): LetterheadGroup[] {
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  const groups = new Map<string, Letterhead[]>();
  const last = (l: Letterhead) => (l.group === MORE_GROUP ? 1 : 0);
  const sorted = [...letterheads()].sort(
    (x, y) => last(x) - last(y) || collator.compare(x.group, y.group) || (x.order || 0) - (y.order || 0) || collator.compare(x.name, y.name)
  );
  for (const l of sorted) {
    if (!groups.has(l.group)) groups.set(l.group, []);
    groups.get(l.group)!.push(l);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
}

export function findLetterhead(id: unknown): Letterhead | null {
  return letterheads().find((l) => l.id === id) || null;
}

export function readLetterheadArc(id: unknown): Buffer | null {
  const l = findLetterhead(id);
  return l ? fs.readFileSync(path.join(LETTERHEAD_DIR, `${l.id}.arc`)) : null;
}

// ── Mail ─────────────────────────────────────────────────────────────────────
function b64(buf: Buffer, width = 76): string {
  const s = buf.toString('base64');
  const lines: string[] = [];
  for (let i = 0; i < s.length; i += width) lines.push(s.slice(i, i + width));
  return lines.join(CRLF);
}

const utf16be = (str: string): Buffer => Buffer.from(str, 'utf16le').swap16();

function fileBase64Part(contentType: string, filename: string, data: Buffer): string {
  return [
    `Content-Type: ${contentType};`,
    ` name=${filename}`,
    'Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment;',
    ` filename=${filename}`,
    '',
    b64(data),
    '',
    ''
  ].join(CRLF);
}

const WRAP_COLUMNS = 38;

/** The WC24 mail server an account sends through. */
export interface MailServer {
  sender: string;
  server: string;
}

export interface WiiMailOptions {
  /** 16-digit Wii number */
  recipient: string;
  /** name shown as the sender (X-Wii-AltName) */
  senderName?: string;
  /** message body (required unless pictureOnly with a picture) */
  text?: string;
  /** a letter may be just the picture (the Wii app) */
  pictureOnly?: boolean;
  /** 74-byte Mii shown as the sender's face */
  mii?: Buffer | null;
  /** baseline JPEG attachment */
  jpeg?: Buffer | null;
  letterheadArc?: Buffer | null;
}

/**
 * Word-wrap text to the given width. Existing line breaks are kept, words are
 * never split unless one is longer than a whole line.
 */
export function wordWrap(text: string, width = WRAP_COLUMNS): string {
  return text
    .split(/\r?\n/)
    .map((paragraph) => {
      const lines: string[] = [];
      let line = '';
      for (const word of paragraph.split(' ')) {
        let w = Array.from(word);
        // Words longer than a line are cut at the width
        while (w.length > width) {
          if (line) {
            lines.push(line);
            line = '';
          }
          lines.push(w.slice(0, width).join(''));
          w = w.slice(width);
        }
        const piece = w.join('');
        if (!line) line = piece;
        else if (Array.from(line).length + 1 + w.length <= width) line += ` ${piece}`;
        else {
          lines.push(line);
          line = piece;
        }
      }
      lines.push(line);
      return lines.join(CRLF);
    })
    .join(CRLF);
}

/**
 * Build a Wii Message Board mail ready for send.cgi.
 *
 * Layout follows a letter captured from a real Wii (headers, order, Date and
 * Message-Id formats, X-Wii-AppId/X-Wii-Cmd, trailing blank lines), plus
 * X-Wii-AltName/X-WiiFace/X-Wii-MB-NoReply as DoujinSoft and Mail-Admin send.
 * Text is UTF-16BE then base64, all CRLF. Text-only letters are a
 * single text/plain part like Nintendo's; with a picture and/or letterhead the
 * mail becomes multipart/mixed (WiiLink Mail-Admin layout).
 *
 */
export function buildWiiMail(cfg: MailServer, o: WiiMailOptions): string {
  const raw = String(o.text || '').trim().slice(0, MAX_TEXT_CHARS);
  // A letter needs a message, except the API (the Wii app) may send a picture on its own
  if (!raw && !(o.pictureOnly && o.jpeg)) throw new Error('Message text is required');
  const text = raw ? wordWrap(raw) : ' ';
  const clean = (s: unknown) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim();

  const from = `w${cfg.sender}@${cfg.server}`;
  const to = `w${o.recipient}@${cfg.server}`;
  const multipart = !!(o.jpeg || o.letterheadArc);
  const boundary = `Boundary-NWC24-${Date.now().toString(16).toUpperCase()}${Math.floor(Math.random() * 0xffff)
    .toString(16)
    .toUpperCase()}`;
  // Date/Message-Id mimic a letter composed on a real Wii (captured from one).
  const now = new Date();
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][now.getUTCMonth()];
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getUTCDate()} ${month} ${now.getUTCFullYear()} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())} -0000`;
  const messageId = `<${crypto.randomBytes(15).toString('hex').toUpperCase()}@${cfg.server}>`;

  const headers = [
    `MAIL FROM: ${from}`,
    `RCPT TO: ${to}`,
    'DATA',
    `Date: ${date}`,
    `From: ${from}`,
    `To: ${to}`,
    `Message-Id: ${messageId}`,
    'X-Wii-AppId: 2-48414541-0001',
    'X-Wii-Cmd: 00044001'
  ];
  const name = clean(o.senderName);
  // One unbroken line: no folding inside X-Wii-AltName
  if (name) headers.push(`X-Wii-AltName: ${utf16be(name).toString('base64')}`);
  headers.push('X-Wii-MB-NoReply: 1');
  if (o.mii) {
    // First header line is 67 characters long including the key, then folded.
    const face = o.mii.toString('base64');
    const cut = 67 - 'X-WiiFace: '.length;
    headers.push(`X-WiiFace: ${face.slice(0, cut)}${CRLF} ${face.slice(cut)}`);
  }
  headers.push('MIME-Version: 1.0');
  if (multipart) {
    headers.push(`Content-Type: multipart/mixed;${CRLF} boundary="${boundary}"`);
  } else {
    headers.push('Content-Type: text/plain; charset=utf-16be', 'Content-Transfer-Encoding: base64');
  }
  headers.push('');

  let mail: string;
  if (!multipart) {
    mail = headers.join(CRLF) + CRLF + b64(utf16be(text)) + CRLF + CRLF + CRLF;
  } else {
    const parts = [
      ['Content-Type: text/plain; charset=utf-16be', 'Content-Transfer-Encoding: base64', '', b64(utf16be(text)), '', ''].join(
        CRLF
      )
    ];
    if (o.jpeg) parts.push(fileBase64Part('image/jpeg', 'image.jpg', o.jpeg));
    if (o.letterheadArc) parts.push(fileBase64Part('application/x-wii-msgboard', 'letterhead.arc', o.letterheadArc));
    mail = headers.join(CRLF) + CRLF + parts.map((p) => `--${boundary}${CRLF}${p}`).join('') + `--${boundary}--${CRLF}`;
  }
  if (Buffer.byteLength(mail) > MAX_MAIL_SIZE) throw new Error('Mail is too large for a Wii');
  return mail;
}

/** Inspect a send.cgi reply. */
export function parseSendReply(reply: unknown): { ok: boolean; message: string } {
  const text = String(reply || '');
  const top = /^cd=(\d+)/m.exec(text);
  const mailErr = [...text.matchAll(/^cd(\d+)=(\d+)/gm)].find((m) => m[2] !== '100');
  const msg =
    (mailErr && (new RegExp(`^msg${mailErr[1]}=(.*)$`, 'm').exec(text) || [])[1]) ||
    (/^msg=(.*)$/m.exec(text) || [])[1] ||
    '';
  if (!top || top[1] !== '100' || mailErr) return { ok: false, message: msg || 'Mail server rejected the mail' };
  return { ok: true, message: msg };
}
