import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { mock, test, type TestContext } from 'node:test';
import express from 'express';
import sharp from 'sharp';
import config from '../lib/config.ts';
import * as realEmail from '../lib/emailService.ts';
import { leadingZeroBits } from '../lib/proofOfWork.ts';
import * as wiiMail from '../lib/wiiMail.ts';

config.api = { ...(config.api || {}), enabled: true, powDifficulty: 8 };

const nativeFetch = globalThis.fetch;
globalThis.fetch = (async (...args: Parameters<typeof fetch>) => String(args[0]).startsWith('https://mii-unsecure.ariankordi.net')
  ? { ok: false } : nativeFetch(...args)) as typeof fetch;

// Mail is recorded instead of sent; a test may swap in its own sendCard.
const sent: { codes: { to: string; code: string }[]; cards: string[] } = { codes: [], cards: [] };
const email = {
  sendVerificationCode: async (to: string, code: string) => { sent.codes.push({ to, code }); },
  sendCard: async (to: string): Promise<void> => { sent.cards.push(to); },
  sendCardConfirmation: async () => {}
};
mock.module('../lib/emailService.ts', {
  namedExports: {
    ...realEmail,
    sendVerificationCode: (to: string, code: string) => email.sendVerificationCode(to, code),
    sendCard: (to: string) => email.sendCard(to),
    sendCardConfirmation: () => email.sendCardConfirmation()
  }
});

const { default: api, tickets } = await import('../routes/api.ts');
const picture = fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'images', 'logo.png')).toString('base64');
let ipNumber = 0;

type Json = Record<string, any>;

async function fixture(t: TestContext) {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api/v1', api);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const ip = `198.51.100.${++ipNumber}`;
  const call = async (route: string, body?: unknown): Promise<{ status: number; body: Json }> => {
    const response = await nativeFetch(base + route, body === undefined
      ? { headers: { 'X-Forwarded-For': ip } }
      : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as Json };
  };
  return { call };
}

function solve({ challenge, difficulty }: Json): { challenge: string; nonce: string } {
  for (let n = 0; ; n++) {
    const nonce = n.toString(36);
    const hash = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
    if (leadingZeroBits(hash) >= difficulty) return { challenge, nonce };
  }
}

const card = {
  method: 'email',
  senderName: 'Wii Tester',
  senderEmail: 'sender@example.com',
  recipientEmail: 'friend@example.com',
  cardText: 'Hello from the Wii!',
  font: 'rodinntlg',
  background: 'light',
  image: picture
};

test('meta lists fonts, letterheads and expressions', async (t) => {
  const { call } = await fixture(t);
  const { status, body } = await call('/meta');
  assert.equal(status, 200);
  assert.equal(body.apiVersion, 1);
  assert.ok(body.fonts.some((f: Json) => f.id === 'rodinntlg'));
  assert.ok(body.letterheads.length > 0);
  assert.ok(body.expressions.some((e: Json) => e.id === 'normal'));
});

test('preview returns a small JPEG card', async (t) => {
  const { call } = await fixture(t);
  const { status, body } = await call('/preview', card);
  assert.equal(status, 200);
  const jpeg = Buffer.from(body.card, 'base64');
  assert.equal(jpeg[0], 0xff);
  assert.equal(jpeg[1], 0xd8);
});

test('email send needs a solved challenge, then the sender code', async (t) => {
  const { call } = await fixture(t);
  let res = await call('/send', card);
  assert.equal(res.status, 403);

  const challenge = (await call('/challenge', { purpose: 'send' })).body;
  res = await call('/send', { ...card, pow: { challenge: challenge.challenge, nonce: 'x' } });
  assert.equal(res.status, 403, 'unsolved challenge is rejected');

  const pow = solve(challenge);
  res = await call('/send', { ...card, pow });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'verify');
  const { code } = sent.codes.at(-1)!;

  const reused = await call('/send', { ...card, pow });
  assert.equal(reused.status, 403, 'a challenge works once');

  res = await call('/verify', { ticket: res.body.ticket, code: '000000' === code ? '111111' : '000000' });
  assert.equal(res.status, 422);
  const ticket = [...tickets.keys()].at(-1);
  res = await call('/verify', { ticket, code });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'sent');
  assert.equal(sent.cards.at(-1), 'friend@example.com');
});

test('a verified card survives a mail failure and is sent once', async (t) => {
  const { call } = await fixture(t);
  let res = await call('/send', { ...card, pow: solve((await call('/challenge', { purpose: 'send' })).body) });
  assert.equal(res.status, 200);
  const { ticket } = res.body;
  const { code } = sent.codes.at(-1)!;

  const sendCard = email.sendCard;
  t.after(() => { email.sendCard = sendCard; });
  email.sendCard = async () => { throw new Error('mail server down'); };
  res = await call('/verify', { ticket, code });
  assert.equal(res.status, 502, 'a mail failure is reported');
  assert.ok(tickets.has(ticket), 'the ticket is kept so the same code can be tried again');

  // while a send is in flight a second request must not send the card again
  let release: (() => void) | undefined;
  const delivered: string[] = [];
  email.sendCard = (to) => new Promise((resolve) => { release = () => { delivered.push(to); resolve(); }; });
  const first = call('/verify', { ticket, code });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 5));
  res = await call('/verify', { ticket, code });
  assert.equal(res.status, 409, 'a second request is refused while the card is being sent');
  release!();
  res = await first;
  assert.equal(res.status, 200);
  assert.deepEqual(delivered, ['friend@example.com']);
  assert.equal(tickets.has(ticket), false, 'a sent ticket is gone');
  res = await call('/verify', { ticket, code });
  assert.equal(res.status, 410);
});

test('challenges are bound to purpose', async (t) => {
  const { call } = await fixture(t);
  const pow = solve((await call('/challenge', { purpose: 'friend' })).body);
  const res = await call('/send', { ...card, pow });
  assert.equal(res.status, 403);
});

test('invalid input is reported as JSON', async (t) => {
  const { call } = await fixture(t);
  let res = await call('/send', { ...card, recipientEmail: 'nope' });
  assert.equal(res.status, 422);
  assert.match(res.body.error, /recipient email/);
  res = await call('/preview', { ...card, cardText: 'x'.repeat(501) });
  assert.equal(res.status, 422);
  res = await call('/preview', { ...card, image: '***' });
  assert.equal(res.status, 422);
});

test('a doodle card is the drawing alone, without the PictoCard layout', async (t) => {
  const { call } = await fixture(t);
  const doodle = (await sharp({ create: { width: 300, height: 200, channels: 4, background: '#ff0000' } }).png().toBuffer()).toString('base64');
  const size = async (body: Json) => {
    const { status, body: result } = await call('/preview', body);
    assert.equal(status, 200);
    return sharp(Buffer.from(result.card, 'base64')).metadata();
  };
  const plain = await size({ ...card, image: doodle, cardType: 'doodle' });
  assert.deepEqual([plain.width, plain.height], [300, 200]);
  const full = await size({ ...card, image: doodle });
  assert.ok(full.width! > 300);
  const { status, body } = await call('/send', { ...card, image: undefined, cardType: 'doodle' });
  assert.equal(status, 422);
  assert.match(body.error, /draw a doodle/);
});

test('Wii mail needs a message unless the app sends a picture on its own', async () => {
  const cfg = { sender: '1111222233334444', server: 'example.invalid' };
  const jpeg = await wiiMail.toBaselineJpeg(await sharp({ create: { width: 64, height: 48, channels: 3, background: '#336699' } }).png().toBuffer());
  const base = { recipient: '5555666677778888', senderName: 'Wii', jpeg };
  assert.throws(() => wiiMail.buildWiiMail(cfg, { ...base, text: '' }), /Message text is required/);
  assert.ok(wiiMail.buildWiiMail(cfg, { ...base, text: '', pictureOnly: true }));
  assert.throws(() => wiiMail.buildWiiMail(cfg, { recipient: base.recipient, text: '', pictureOnly: true }), /Message text is required/);
});
