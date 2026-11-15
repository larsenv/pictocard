// Persistent opt-out lists. Email addresses are stored hashed, Wii Numbers and
// Discord usernames as plain values. Stored in data/optouts.json so opt-outs
// survive restarts.

import fs from 'node:fs';
import path from 'node:path';
import { errorMessage } from './errors.ts';

const FILE = path.join(import.meta.dirname, '..', 'data', 'optouts.json');

type Kind = 'email' | 'wii' | 'discord';

function load(): Partial<Record<Kind, string[]>> {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

const state = load();

function save(): void {
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, FILE);
  } catch (err) {
    console.error('[optouts] could not save:', errorMessage(err));
  }
}

export interface OptOutList {
  has(value: unknown): boolean;
  add(value: unknown): void;
  delete(value: unknown): void;
}

function list(kind: Kind, normalize: (v: unknown) => string = (v) => String(v)): OptOutList {
  const set = new Set((state[kind] || []).map(String));
  const persist = () => {
    state[kind] = [...set];
    save();
  };
  return {
    has: (v) => set.has(normalize(v)),
    add: (v) => {
      set.add(normalize(v));
      persist();
    },
    delete: (v) => {
      set.delete(normalize(v));
      persist();
    }
  };
}

export const emailOptOuts = list('email'); // values are already hashed by the caller
export const wiiOptOuts = list('wii', (v) => String(v).replace(/[\s-]/g, ''));
export const discordOptOuts = list('discord', (v) => String(v).trim().toLowerCase());
