// RECONSTRUCTED, PARTIAL. The original src/runtime.js was missing from the upstream commit.
// Implements: starting Chrome (chrome.js), sign-in detection (same check rpc.js uses),
// and a basic `ask` (prompt, conversationId, timeoutMs) that reads the reply from the page.
// Everything else returns "unsupported". Page selectors were observed on 2026-12-12 and 2026-12-24 (two layouts) and may change.
import { openChrome } from './chrome.js';
import { GeminiError, unsupported } from './errors.js';

const GEMINI_HOST = 'gemini.google.com';
const STABLE_MS = 3000; // reply counts as finished once its text is unchanged this long
const PROMPT_NAME = /^(Ask Gemini|Enter a prompt for Gemini)$/; // first observed 2026-12-24, second 2026-12-12
const REPLY_SELECTOR = '[data-test-id="model-response"], model-response message-content .markdown'; // newer layout, older layout

async function geminiPage(context, cfg) {
  const pages = context.pages();
  let page = pages.find((p) => p.url().includes(GEMINI_HOST)) || pages[0];
  if (!page) page = await context.newPage();
  if (!page.url().includes(GEMINI_HOST)) {
    await page.goto(`https://${GEMINI_HOST}/u/${cfg.accountIndex}/app?hl=en`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  }
  return page;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const conversationIdFromUrl = (url) => new URL(url).pathname.match(/\/app\/([^/?#]+)/)?.[1] ?? null;

// Page controls inside an answer: buttons, code block headers, and the collapsed "Show code" panels
// holding code Gemini ran for itself. Code that is part of the answer is kept.
const CONTROLS = 'button, [data-testid="ice-code-block"], [data-testid="code-block"] > :has(button):not(:has(pre))';

// Reads one reply element. The newer layout keeps the answer beside a toolbar and marks finished turns "settled".
export const readReply = (reply) => reply.evaluate((el, controls) => {
  const parts = [...el.querySelectorAll('[data-model-response-turn-id] > :not([role="toolbar"])')];
  const read = () => (parts.length ? parts : [el]).map((part) => part.innerText).join('\n').trim();
  // innerText needs the live layout, so hide controls with a stylesheet that is gone before the page can repaint.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`${controls} { display: none !important; }`);
  const sheets = [...document.adoptedStyleSheets];
  let text;
  try { document.adoptedStyleSheets = [...sheets, sheet]; text = read(); }
  finally { document.adoptedStyleSheets = sheets; }
  const status = el.getAttribute('data-turn-status');
  return { text: text || read(), settled: status === null || status === 'settled' };
}, CONTROLS);

export function createDriver(getPage, { accountIndex = 0, timeoutMs = 600000 } = {}) {
  const unsupportedMethod = (name) => async () => { throw unsupported(name); };
  let queue = Promise.resolve(); // one prompt at a time per browser page
  const serial = (fn) => { const run = queue.then(fn, fn); queue = run.catch(() => {}); return run; };

  async function askOnce({ prompt, conversationId, timeoutMs: ms }) {
    const page = await getPage();
    const limit = ms ?? timeoutMs;
    const target = `https://${GEMINI_HOST}/u/${accountIndex}/app${conversationId ? `/${encodeURIComponent(conversationId)}` : ''}?hl=en`;
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const box = page.getByRole('textbox', { name: PROMPT_NAME });
    await box.waitFor({ state: 'visible', timeout: 20000 }).catch(() => { throw new GeminiError('LOGIN_REQUIRED', 'Gemini prompt box not found. Run open-gemini login.', 401); });
    const replies = page.locator(REPLY_SELECTOR);
    const before = await replies.count();
    await box.click();
    await page.keyboard.insertText(prompt); // insertText keeps newlines from sending the message
    const send = page.getByRole('button', { name: 'Send message' });
    await send.waitFor({ state: 'visible', timeout: 5000 });
    await send.click();

    const deadline = Date.now() + limit;
    let last = '', changedAt = Date.now();
    while (Date.now() < deadline) {
      await sleep(500);
      if (await replies.count() <= before) continue; // reply not rendered yet
      const { text, settled } = await readReply(replies.last()).catch(() => ({ text: '', settled: false }));
      if (text !== last) { last = text; changedAt = Date.now(); continue; }
      if (text && settled && Date.now() - changedAt >= STABLE_MS) {
        return { answer: text, conversationId: conversationIdFromUrl(page.url()), complete: true };
      }
    }
    throw new GeminiError('TIMEOUT', 'Gemini did not finish replying in time. The request may still have completed; check the conversation before retrying.', 504);
  }

  return {
    async status() {
      const page = await getPage();
      // Same signal rpc.js requires before it will make a request.
      const loggedIn = await page.evaluate(() => {
        const w = window.WIZ_global_data || {};
        return Boolean(w.SNlM0e && w.oPEP7c);
      }).catch(() => false);
      return { loggedIn, implemented: ['status', 'capabilities', 'ask'] };
    },
    async capabilities() {
      return { verified: [], implemented: ['status', 'capabilities', 'ask'], note: 'Reconstructed: ask supports only prompt, conversationId and timeoutMs; models, history, memory and other methods are not implemented.' };
    },
    models: unsupportedMethod('models'),
    async ask(args) {
      // Only prompt + conversationId + timeoutMs are implemented; refuse the rest rather than ignore them.
      for (const k of ['model', 'thinking', 'tool', 'files']) if (args[k] !== undefined) throw unsupported(`ask option "${k}"`);
      return serial(() => askOnce(args));
    },
    history: unsupportedMethod('history'),
    conversation: unsupportedMethod('conversation'),
    renameConversation: unsupportedMethod('renameConversation'),
    deleteConversation: unsupportedMethod('deleteConversation'),
    memory: unsupportedMethod('memory'),
    addMemory: unsupportedMethod('addMemory'),
    deleteMemory: unsupportedMethod('deleteMemory'),
    usage: unsupportedMethod('usage'),
    download: unsupportedMethod('download'),
  };
}

export async function createRuntime(cfg, { headed = false } = {}) {
  const chrome = await openChrome(cfg, { headed });
  const driver = createDriver(() => geminiPage(chrome.context, cfg), { accountIndex: cfg.accountIndex, timeoutMs: cfg.timeoutMs });
  return { driver, close: () => chrome.close() };
}