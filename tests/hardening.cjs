'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const sharp = require('sharp');

const { generateCard } = require('../lib/cardGenerator');
const { asset, isVersioned, PUBLIC_DIR } = require('../lib/assets');

const picture = () => sharp({ create: { width: 640, height: 480, channels: 3, background: '#3377cc' } }).png().toBuffer();

test('one long unbroken word is wrapped quickly', async () => {
  const started = performance.now();
  // The longest allowed message as one word. This used to take seconds of
  // event-loop time, because every shorter prefix was measured in turn, at
  // every font size tried.
  for (const length of [120, 500]) {
    const card = await generateCard({ imageBuffer: await picture(), text: 'x'.repeat(length), font: 'rodinntlg', includeDate: false });
    const meta = await sharp(card).metadata();
    assert.equal(meta.format, 'png');
    assert.ok(meta.width > 640 && meta.height === 640);
  }
  assert.ok(performance.now() - started < 1500, `took ${Math.round(performance.now() - started)} ms`);
});

test('emoji images are downloaded once and shared between renders', async (t) => {
  const { fetch: realFetch } = require('undici');
  const undici = require('undici');
  let requests = 0;
  const emoji = await sharp({ create: { width: 72, height: 72, channels: 4, background: '#ffcc00' } }).png().toBuffer();
  // cardGenerator captured undici.fetch when it loaded, so the renders below go
  // through the global dispatcher: intercept there.
  const agent = new undici.MockAgent();
  agent.disableNetConnect();
  const previous = undici.getGlobalDispatcher();
  undici.setGlobalDispatcher(agent);
  t.after(() => undici.setGlobalDispatcher(previous));
  agent.get('https://cdn.jsdelivr.net').intercept({ path: /twemoji/ }).reply(() => {
    requests++;
    return { statusCode: 200, data: emoji };
  }).persist();
  assert.equal(typeof realFetch, 'function');

  const draw = async () => generateCard({ imageBuffer: await picture(), text: 'Party \u{1F389}\u{1F382} \u{1F389}', font: 'rodinntlg', includeDate: false });
  await Promise.all([draw(), draw()]);
  await draw();
  assert.equal(requests, 2, 'two different emoji, each fetched once across three renders');
});

test('stylesheets and scripts get a content-hash version', () => {
  const url = asset('/css/main.css');
  const [, version] = /^\/css\/main\.css\?v=([0-9a-f]+)$/.exec(url) || [];
  assert.ok(isVersioned(version), url);
  assert.equal(asset('/css/main.css'), url, 'stable while the file is unchanged');
  assert.equal(asset('/css/does-not-exist.css'), '/css/does-not-exist.css');
  assert.equal(isVersioned('../../etc'), false);
  assert.equal(isVersioned(['0123456789']), false);
  assert.ok(fs.existsSync(path.join(PUBLIC_DIR, 'css', 'main.css')));
});

test('static files are served without starting a session', async (t) => {
  process.env.PORT = '0';
  const originalListen = express.application.listen;
  let server;
  express.application.listen = function listen(...args) {
    server = originalListen.apply(this, args);
    return server;
  };
  t.after(() => {
    express.application.listen = originalListen;
    return new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  });
  require('../server');
  await new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const file of ['/css/main.css', '/images/logo.png', '/robots.txt', '/sitemap.xml']) {
    const res = await fetch(base + file);
    assert.equal(res.status, 200, file);
    assert.equal(res.headers.get('set-cookie'), null, `${file} must not set a cookie`);
  }
  const versioned = await fetch(base + asset('/css/main.css'));
  assert.match(versioned.headers.get('cache-control'), /immutable/);
  const plain = await fetch(base + '/css/main.css');
  assert.doesNotMatch(plain.headers.get('cache-control'), /immutable/);

  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.ok(page.headers.get('set-cookie'), 'pages still get their session');
  assert.match(await page.text(), /\/css\/main\.css\?v=[0-9a-f]{10}/);

  // a nested form field is a plain string key now, never an object
  const cookie = page.headers.get('set-cookie').split(';')[0];
  const token = (await (await fetch(base + '/form-token', { headers: { cookie } })).json()).csrfToken;
  const res = await fetch(base + '/optout/request', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: `_csrf=${token}&method=email&email[x]=1`
  });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /valid email address/);
});
