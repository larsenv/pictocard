import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import express from 'express';
import { api, pairs } from '../routes/pictochat.ts';

async function fixture(t: TestContext) {
  const app = express();
  app.use('/api/v1/pictochat', api);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/pictochat`;
  return (path: string, body?: unknown) => fetch(base + path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

interface Pair {
  code: string;
  url: string;
  token?: string;
}
const read = async (response: Response | Promise<Response>) => (await (await response).json()) as Pair;

const TOKEN = 'P1_eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.test-token_value';

test('a solved captcha reaches the Wii once', async (t) => {
  const call = await fixture(t);
  const pair = await read(call('/pair', {}));
  assert.match(pair.code, /^[A-Z0-9]{6}$/);
  assert.ok(pair.url.endsWith(`/pictochat/${pair.code}`));

  assert.equal((await call(`/pair/${pair.code}`)).status, 202);
  assert.equal((await call(`/pair/${pair.code.toLowerCase()}`, { token: TOKEN })).status, 200);
  const got = await call(`/pair/${pair.code}`);
  assert.equal(got.status, 200);
  assert.equal((await read(got)).token, TOKEN);
  assert.equal((await call(`/pair/${pair.code}`)).status, 404);
});

test('bad tokens and unknown codes are refused', async (t) => {
  const call = await fixture(t);
  const { code } = await read(call('/pair', {}));
  assert.equal((await call(`/pair/${code}`, { token: 'short' })).status, 422);
  assert.equal((await call(`/pair/${code}`, { token: 'has spaces in it and more text' })).status, 422);
  assert.equal((await call('/pair/AAAAAA', { token: TOKEN })).status, 404);
  assert.equal((await call('/pair/AAAAAA')).status, 404);
});

test('expired codes are gone', async (t) => {
  const call = await fixture(t);
  const { code } = await read(call('/pair', {}));
  pairs.get(code)!.expires = Date.now() - 1;
  assert.equal((await call(`/pair/${code}`, { token: TOKEN })).status, 404);
  assert.equal((await call(`/pair/${code}`)).status, 404);
});
