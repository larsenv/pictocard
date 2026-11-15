import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { mock, test } from 'node:test';
import { createCanvas, loadImage } from 'canvas';
import * as wiiMail from '../lib/wiiMail.ts';
import { renderWiiLetter } from '../lib/wiiPreview.ts';
const face = Buffer.from('AwAAQKBBOMSghAAA27iHMb5gKyoqQgAAWS1KAGEAcwBtAGkAbgBlAAAAAAAAABw3EhB7ASFuQxwNZMcYAAgegg0AMEGzW4JtAABvAHMAaQBnAG8AbgBhAGwAAAAAAJA6', 'base64');

test('native previews are shipped for every selectable letterhead', async () => {
  const ids = ['', ...wiiMail.letterheads().map((letter) => letter.id)];
  for (const id of ids) {
    const file = path.join(import.meta.dirname, '..', 'public', 'images', 'wii-letters', `${id || 'default'}.png`);
    assert.equal(fs.existsSync(file), true, file);
  }
  const result = await renderWiiLetter({ text: 'Hello Wii' });
  assert.match(result.pages[0], /^data:image\/png;base64,/);
});

test('default live letterhead has no envelope remnants below the paper', async () => {
  const paper = await loadImage(path.join(import.meta.dirname, '..', 'public', 'images', 'wii-letters', 'default.png'));
  const canvas = createCanvas(paper.width, paper.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(paper, 0, 0);
  const bottom = ctx.getImageData(0, 360, paper.width, paper.height - 360).data;
  for (let i = 3; i < bottom.length; i += 4) {
    assert.equal(bottom[i], 0, 'the area below the paper must remain transparent');
  }
});

test('Wii faces recover after HTTP and image decoding failures', async (t) => {
  let mode = 'unavailable';
  let requests = 0;
  const image = fs.readFileSync(path.join(import.meta.dirname, '..', 'public', 'images', 'logo.png'));
  mock.method(globalThis, 'fetch', async () => {
    requests++;
    return { ok: mode !== 'unavailable', arrayBuffer: async () => mode === 'invalid' ? Buffer.from('not an image') : image } as unknown as Response;
  });
  t.after(() => mock.restoreAll());
  const options = { text: 'Hello Wii', mii: face };
  assert.equal((await renderWiiLetter(options)).faceUnavailable, true);
  mode = 'invalid';
  assert.equal((await renderWiiLetter(options)).faceUnavailable, true);
  mode = 'available';
  assert.equal((await renderWiiLetter(options)).faceUnavailable, false);
  assert.equal(requests, 3);
  await renderWiiLetter(options);
  assert.equal(requests, 3);
});
