import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { simpleParser, type ParsedMail } from 'mailparser';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import sharp from 'sharp';
import { generateCard } from '../lib/cardGenerator.ts';
import { prepareCardAttachment, sendCard, sendCardConfirmation } from '../lib/emailService.ts';

// The email service asks nodemailer for its transport when it first sends, so
// replacing createTransport here captures every message instead of sending it.
const createTransport = nodemailer.createTransport;
let messages: ParsedMail[] = [];
nodemailer.createTransport = (() => {
  const capture = createTransport({ streamTransport: true, buffer: true });
  return {
    sendMail: async (options: SendMailOptions) => {
      const mail = await capture.sendMail(options);
      messages.push(await simpleParser(mail.message as Buffer));
      return mail;
    }
  };
}) as unknown as typeof nodemailer.createTransport;

test('captured email and confirmation attachments exactly match the delivery preview', async () => {
  messages = [];
  const card = await generateCard({
    imageBuffer: fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'images', 'logo.png')),
    text: 'This is a test', font: 'splatfont2', textColor: '#d14500'
  });
  const preview = await prepareCardAttachment(card);
  await sendCard('friend@example.com', 'Alex', 'This is a test', card, 'alex@example.com');
  await sendCardConfirmation('alex@example.com', 'Alex', 'friend@example.com', card);
  assert.equal(messages.length, 2);
  for (const mail of messages) {
    assert.equal(mail.attachments.length, 1);
    assert.equal(mail.attachments[0].contentType, 'image/jpeg');
    assert.deepEqual(mail.attachments[0].content, preview);
  }
  const original = await sharp(card).metadata();
  const attachment = await sharp(preview).metadata();
  assert.equal(attachment.width, Math.round(original.width! * 0.5));
  assert.equal(attachment.height, Math.round(original.height! * 0.5));
});
