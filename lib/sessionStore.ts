// In-memory session store with limits. express-session's own MemoryStore only
// drops an expired session when it is next touched, so sessions that were
// abandoned mid-flow (each holding base64 copies of the uploaded picture and
// the rendered card) would pile up until the process ran out of memory. This
// store sweeps expired sessions on a timer and caps both the number of
// sessions and the bytes they hold, evicting the least recently saved first.

import session, { type SessionData } from 'express-session';

const { Store } = session;

type Callback = (err?: unknown) => void;

interface Entry {
  data: string;
  size: number;
  expires: number;
}

export interface BoundedMemoryStoreOptions {
  /** most sessions kept at once */
  maxSessions?: number;
  /** most serialised session bytes kept at once */
  maxBytes?: number;
  /** lifetime for a session whose cookie has no expiry */
  ttlMs?: number;
  /** how often expired sessions are removed */
  sweepMs?: number;
}

export class BoundedMemoryStore extends Store {
  sessions = new Map<string, Entry>(); // sid -> { data, size, expires }
  bytes = 0;
  maxSessions: number;
  maxBytes: number;
  ttlMs: number;
  timer: NodeJS.Timeout;

  constructor({ maxSessions = 5000, maxBytes = 512 * 1024 * 1024, ttlMs = 30 * 60 * 1000, sweepMs = 60_000 }: BoundedMemoryStoreOptions = {}) {
    super();
    this.maxSessions = maxSessions;
    this.maxBytes = maxBytes;
    this.ttlMs = ttlMs;
    this.timer = setInterval(() => this.sweep(), sweepMs);
    this.timer.unref();
  }

  expiryOf(session: Partial<SessionData> | null | undefined): number {
    const expires = session && session.cookie && session.cookie.expires;
    const at = expires ? new Date(expires).getTime() : NaN;
    return Number.isFinite(at) ? at : Date.now() + this.ttlMs;
  }

  remove(sid: string): void {
    const entry = this.sessions.get(sid);
    if (!entry) return;
    this.sessions.delete(sid);
    this.bytes -= entry.size;
  }

  sweep(): void {
    const now = Date.now();
    for (const [sid, entry] of this.sessions) {
      if (entry.expires <= now) this.remove(sid);
    }
  }

  override get(sid: string, callback: (err: unknown, session?: SessionData | null) => void): void {
    const entry = this.sessions.get(sid);
    if (!entry) return callback(null, null);
    if (entry.expires <= Date.now()) {
      this.remove(sid);
      return callback(null, null);
    }
    try {
      callback(null, JSON.parse(entry.data) as SessionData);
    } catch (error) {
      this.remove(sid);
      callback(error);
    }
  }

  override set(sid: string, session: SessionData, callback: Callback = () => {}): void {
    let data: string;
    try {
      data = JSON.stringify(session);
    } catch (error) {
      return callback(error);
    }
    const size = Buffer.byteLength(data);
    if (size > this.maxBytes) {
      return callback(new Error('Session is too large to store'));
    }
    this.remove(sid);
    // Maps keep insertion order, so the first key is the least recently saved.
    while (this.sessions.size >= this.maxSessions || this.bytes + size > this.maxBytes) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
    this.sessions.set(sid, { data, size, expires: this.expiryOf(session) });
    this.bytes += size;
    callback(null);
  }

  override touch(sid: string, session: SessionData, callback: Callback = () => {}): void {
    const entry = this.sessions.get(sid);
    if (entry) entry.expires = this.expiryOf(session);
    callback(null);
  }

  override destroy(sid: string, callback: Callback = () => {}): void {
    this.remove(sid);
    callback(null);
  }

  override length(callback: (err: unknown, length?: number) => void): void {
    callback(null, this.sessions.size);
  }

  override clear(callback: Callback = () => {}): void {
    this.sessions.clear();
    this.bytes = 0;
    callback(null);
  }

  override all(callback: (err: unknown, obj?: Record<string, SessionData> | null) => void): void {
    const out: Record<string, SessionData> = {};
    for (const [sid, entry] of this.sessions) {
      try {
        out[sid] = JSON.parse(entry.data) as SessionData;
      } catch {
        // skip unreadable entries
      }
    }
    callback(null, out);
  }
}
