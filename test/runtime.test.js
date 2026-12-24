import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createDriver, readReply } from '../src/runtime.js';

// Uses an installed Chrome with made-up pages; nothing is sent to Gemini.
const browser = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => null);
const skip = browser ? false : 'Chrome is not installed';
test.after(() => browser?.close());

const codeBlock = (label, code) => `<div data-testid="code-block"><div><span>${label}</span><div><button>content_copy</button></div></div><div role="presentation"><pre><code>${code}</code></pre></div></div>`;
const reply = (body) => `<section data-test-id="model-response" data-turn-status="settled"><div data-model-response-turn-id="r"><div>${body}</div><div role="toolbar"><button>thumb_up</button></div></div></section>`;

async function read(body) {
  const page = await browser.newPage();
  try {
    await page.setContent(reply(body));
    const before = await page.content();
    const result = await readReply(page.locator('section'));
    assert.equal(await page.content(), before, 'reading must leave the page unchanged');
    return result.text;
  } finally { await page.close(); }
}

test('answers keep their code but drop buttons, headers and collapsed work', { skip }, async () => {
  const work = `<div data-testid="ice-code-block"><button style="color:red">Show code</button><div inert>${codeBlock('Python', 'print(17 + 25)')}</div></div>`;
  assert.equal(await read(`${work}<p>42</p>`), '42');
  const answer = await read(`<p>Use this:</p>${codeBlock('Python', 'a = 1\n\n\nif a:\n    print(a)')}<p>Done.</p>`);
  assert.match(answer, /^Use this:\s+a = 1\n\n\nif a:\n    print\(a\)\s+Done\.$/);
});

test('ask waits for a settled reply in both page layouts', { skip }, async () => {
  const layouts = [
    ['Ask Gemini', reply('<p>part</p>').replace('settled', 'streaming'), 'complete answer'],
    ['Enter a prompt for Gemini', '<model-response><message-content><div class="markdown">old layout</div></message-content></model-response>', 'old layout'],
  ];
  await Promise.all(layouts.map(async ([label, body, expected]) => {
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: `<div role="textbox" contenteditable aria-label="${label}" style="height:40px"></div>
      <button aria-label="Send message">send</button><main></main><script>
      document.querySelector('button').onclick = () => {
        history.pushState(0, '', '/u/0/app/c1');
        document.querySelector('main').innerHTML = ${JSON.stringify(body)};
        const turn = document.querySelector('section');
        if (turn) setTimeout(() => { turn.querySelector('p').textContent = 'complete answer'; turn.dataset.turnStatus = 'settled'; }, 4000);
      };</script>` }));
    assert.deepEqual(await createDriver(async () => page).ask({ prompt: 'hi', timeoutMs: 20000 }), { answer: expected, conversationId: 'c1', complete: true });
  }));
});
