import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { SharedBackend } from '../src/shared.js';
import { GeminiError } from '../src/errors.js';

async function freePort() {
  const s = createServer();
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  return port;
}

// Stands in for the profile lock: only one runtime may be open at a time.
async function profile() {
  const config = { port: await freePort(), apiKey: 'test-secret' };
  const state = { owner: null };
  const backend = (name, startupMs = 0) => new SharedBackend(config, { waitMs: 5000, openRuntime: async () => {
    if (state.owner) throw new GeminiError('PROFILE_BUSY', 'busy', 409);
    state.owner = name;
    await new Promise((resolve) => setTimeout(resolve, startupMs));
    return { driver: { status: async () => ({ owner: name }) }, close: async () => { state.owner = null; } };
  } });
  return { state, backend };
}

test('MCP processes started together share one runtime', async () => {
  const p = await profile();
  const a = p.backend('a', 300), b = p.backend('b', 300);
  try {
    await Promise.all([a.attach(), b.attach()]);
    assert.deepEqual(await a.status(), await b.status());
  } finally { await b.close(); await a.close(); }
  assert.equal(p.state.owner, null);
});

test('a remaining MCP process takes over when the owner exits', async () => {
  const p = await profile();
  const a = p.backend('a'), b = p.backend('b');
  try {
    await a.attach(); await b.attach();
    assert.deepEqual(await b.status(), { owner: 'a' });
    await a.close();
    assert.deepEqual(await b.status(), { owner: 'b' });
  } finally { await b.close(); await a.close(); }
});
