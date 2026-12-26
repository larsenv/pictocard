import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrub, scrubConsole } from '../lib/scrub.ts';

test('masks email addresses and Wii Numbers', () => {
  assert.equal(scrub('[Send] email ok recipient=a.b+c@example.co.uk'), '[Send] email ok recipient=[email]');
  assert.equal(scrub('[Send] wii ok recipient=1234567812345678'), '[Send] wii ok recipient=[wii-number]');
});

test('masks addresses inside logged error objects', () => {
  const lines: string[] = [];
  const target = { log() {}, info() {}, warn() {}, debug() {}, error: (line: string) => lines.push(line) } as unknown as Console;
  scrubConsole(target);
  target.error('[POST /verify]', Object.assign(new Error('rejected <friend@example.com>'), { rejected: ['friend@example.com'] }));
  assert.ok(lines[0].startsWith('[POST /verify]'));
  assert.ok(!lines[0].includes('friend@example.com'));
});
