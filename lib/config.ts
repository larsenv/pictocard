// Loads the site configuration once for every module.
//
// config.ts (export default { ... }) is preferred. A config.js written for the
// CommonJS version of PictoCard (module.exports = { ... }) still loads, so an
// existing deployment keeps working until it is renamed. config.example.ts is
// the fallback when neither exists.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
}

export interface DiscordConfig {
  token: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  enabled: boolean;
}

export interface ApiConfig {
  enabled?: boolean;
  powDifficulty?: number;
  minClientVersion?: string;
  secret?: string;
}

export interface WiiAppConfig {
  /** GitHub repository of the console apps */
  repo?: string;
  /** version shown until GitHub answers */
  version?: string;
  downloadUrl?: string;
}

export interface Config {
  port?: number;
  trustProxy?: number | boolean | string;
  smtp: SmtpConfig;
  fromEmail: string;
  fromName: string;
  domain: string;
  discord: DiscordConfig;
  sessionSecret: string;
  verificationCodeExpiry?: number;
  moderationApiKey?: string;
  turnstile?: { siteKey?: string; secretKey?: string };
  twemojiCdnBase?: string;
  sentryDsn?: string;
  optoutHashSecret?: string;
  api?: ApiConfig;
  wiiApp?: WiiAppConfig;
  pictochat?: { hcaptchaSiteKey?: string };
}

export const ROOT_DIR = path.join(import.meta.dirname, '..');

/** Evaluate a CommonJS config.js from before the TypeScript rewrite. */
function loadLegacyConfig(file: string): Config {
  const source = fs.readFileSync(file, 'utf8');
  const module = { exports: {} as unknown };
  const wrapper = vm.runInThisContext(
    `(function (module, exports, require, __filename, __dirname) {${source}\n})`,
    { filename: file }
  ) as (...args: unknown[]) => void;
  wrapper(module, module.exports, createRequire(file), file, path.dirname(file));
  return module.exports as Config;
}

async function loadConfig(): Promise<Config> {
  const modern = path.join(ROOT_DIR, 'config.ts');
  if (fs.existsSync(modern)) {
    return ((await import(pathToFileURL(modern).href)) as { default: Config }).default;
  }
  const legacy = path.join(ROOT_DIR, 'config.js');
  if (fs.existsSync(legacy)) return loadLegacyConfig(legacy);
  return ((await import('../config.example.ts')) as { default: Config }).default;
}

const config: Config = await loadConfig();

export default config;
