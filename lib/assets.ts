// Versioned URLs for the site's own stylesheets and scripts. A page links
// /css/main.css?v=<content hash>, so the file can be cached for good and still
// changes the moment a new version is deployed.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');
const VERSION_RE = /^[0-9a-f]{10}$/;
const versions = new Map<string, { mtimeMs: number; version: string }>(); // url path -> version

/** `/css/main.css` -> `/css/main.css?v=0123456789`; the path alone if the file cannot be read. */
export function asset(urlPath: string): string {
  try {
    const file = path.join(PUBLIC_DIR, urlPath);
    const { mtimeMs } = fs.statSync(file);
    let entry = versions.get(urlPath);
    if (!entry || entry.mtimeMs !== mtimeMs) {
      entry = { mtimeMs, version: crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10) };
      versions.set(urlPath, entry);
    }
    return `${urlPath}?v=${entry.version}`;
  } catch {
    return urlPath;
  }
}

/** True when a request carries a version made by asset(). */
export const isVersioned = (value: unknown): boolean => typeof value === 'string' && VERSION_RE.test(value);
