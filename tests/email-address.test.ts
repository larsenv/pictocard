import assert from 'node:assert/strict';
import test from 'node:test';
import { isEmailAddress } from '../lib/emailAddress.ts';

test('plain addresses are accepted', () => {
  for (const ok of ['a@b.co', 'first.last+tag@mail.example.com', "o'neil@example.org", 'jörg@example.de']) {
    assert.equal(isEmailAddress(ok), true, ok);
  }
});

test('address-list syntax cannot smuggle a second spelling of a recipient', () => {
  for (const bad of ['<v@y.com>', 'x,v@y.com', 'v@y.com;', '(z)v@y.com', '"v"@y.com', 'g:v@y.com', 'v@y', '', null,
    `${'a'.repeat(250)}@b.co`]) {
    assert.equal(isEmailAddress(bad), false, String(bad));
  }
});
