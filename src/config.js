import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';

function defaultChrome() {
  const candidates = process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : process.platform === 'win32' ? [join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe')]
    : ['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'];
  return [...candidates, chromium.executablePath()].find(existsSync) || 'google-chrome';
}
function integer(value, fallback, name, min = 1, max = 65535) {
  const n = Number(value ?? fallback);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return n;
}
export function loadConfig() {
  const home = resolve(process.env.OPEN_GEMINI_HOME || join(homedir(), '.open-gemini'));
  mkdirSync(home, {recursive:true, mode:0o700});
  const path = join(home, 'config.json');
  const saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  if (!saved.apiKey) {
    saved.apiKey = 'og_' + randomBytes(32).toString('hex');
    writeFileSync(path, JSON.stringify(saved, null, 2) + '\n', {mode:0o600});
  }
  chmodSync(path, 0o600);
  const cfg = {
    home,
    profileDir: resolve(process.env.OPEN_GEMINI_PROFILE || saved.profileDir || join(home, 'chrome-profile')),
    downloadsDir: join(home, 'downloads'),
    chromePath: process.env.CHROME_PATH || saved.chromePath || defaultChrome(),
    port: integer(process.env.OPEN_GEMINI_PORT ?? saved.port, 2792, 'port'),
    cdpPort: integer(process.env.OPEN_GEMINI_CDP_PORT ?? saved.cdpPort, 9342, 'cdpPort'),
    accountIndex: integer(process.env.OPEN_GEMINI_ACCOUNT ?? saved.accountIndex, 0, 'accountIndex', 0, 99),
    apiKey: process.env.OPEN_GEMINI_API_KEY || saved.apiKey,
    headless: process.env.OPEN_GEMINI_HEADLESS !== 'false',
    cdpUrl: process.env.OPEN_GEMINI_CDP_URL,
    timeoutMs: integer(process.env.OPEN_GEMINI_TIMEOUT_MS ?? saved.timeoutMs, 600000, 'timeoutMs', 1000, 3600000),
  };
  if (cfg.apiKey.length < 24) throw new Error('OPEN_GEMINI_API_KEY must be at least 24 characters');
  if (cfg.cdpUrl && !/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(cfg.cdpUrl)) throw new Error('OPEN_GEMINI_CDP_URL must be a loopback http://127.0.0.1:PORT address');
  mkdirSync(cfg.downloadsDir,{recursive:true,mode:0o700});
  return cfg;
}
