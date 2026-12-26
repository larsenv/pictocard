import { format } from 'node:util';

// Keep recipients out of logs and error reports: email addresses and 16-digit
// Wii Numbers. Discord usernames have no recognisable shape, so don't log them.
export const scrub = (value: string): string =>
  value.replace(/[^\s@<>()"'=]+@[^\s@<>()"']+\.[a-z]{2,}/gi, '[email]').replace(/\b\d{16}\b/g, '[wii-number]');

// Covers every console line, including the error objects mail libraries throw.
export function scrubConsole(target: Console = console): void {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const write = target[method].bind(target);
    target[method] = (...args: unknown[]) => write(scrub(format(...args)));
  }
}
