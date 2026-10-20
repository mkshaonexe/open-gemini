import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from '../src/server.js';
import { BridgeClient } from '../src/client.js';
import { validateMethod } from '../src/schema.js';
import { buildMcpServer } from '../src/tools.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

async function fixture(driver = {}) {
  const server = await startServer({ driver: {
    status: async () => ({ loggedIn: true }),
    models: async () => ({ models: [{ id: 'gemini-test' }] }),
    ask: async ({ prompt }) => ({ answer: `Reply: ${prompt}`, conversationId: 'c1' }),
    ...driver,
  }, port: 0, apiKey: 'test-secret' });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, client: new BridgeClient({ baseUrl, apiKey: 'test-secret' }), close: () => new Promise((resolve) => server.close(resolve)) };
}

test('health is public; API is authenticated and validates local origin', async () => {
  const f = await fixture();
  try {
    assert.equal((await fetch(`${f.baseUrl}/health`)).status, 200);
    const unauthorized = await fetch(`${f.baseUrl}/api/status`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unauthorized.status, 401);
    assert.equal((await unauthorized.json()).error.code, 'unauthorized');
    const crossOrigin = await fetch(`${f.baseUrl}/api/status`, { method: 'POST', headers: { authorization: 'Bearer test-secret', 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
    assert.equal(crossOrigin.status, 403);
    assert.equal((await crossOrigin.json()).error.code, 'invalid_origin');
    assert.deepEqual(await f.client.status(), { loggedIn: true });
  } finally { await f.close(); }
});

test('unknown arguments and missing deletion confirmation fail before driver calls', async () => {
  assert.throws(() => validateMethod('constructor', {}), /unknown method/);
  let deleted = false;
  const f = await fixture({ deleteConversation: async () => { deleted = true; return { deleted: true }; } });
  try {
    const badAsk = await fetch(`${f.baseUrl}/api/ask`, { method: 'POST', headers: { authorization: 'Bearer test-secret', 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'hi', surprise: true }) });
    assert.equal(badAsk.status, 400);
    assert.equal((await badAsk.json()).error.code, 'invalid_arguments');
    await assert.rejects(f.client.deleteConversation({ conversationId: 'c1' }), /confirm/);
    assert.equal(deleted, false);
    assert.deepEqual(await f.client.deleteConversation({ conversationId: 'c1', confirm: true }), { deleted: true });
  } finally { await f.close(); }
});

test('failed jobs report failure without exposing unexpected driver errors', async () => {
  const f = await fixture({ ask: async () => { throw new Error('private upstream cookie abc123'); } });
  try {
    const started = await f.client.startJob('ask', { prompt: 'work' });
    let job;
    for (let i = 0; i < 20; i++) {
      job = await f.client.getJob(started.id);
      if (job.status === 'failed') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(job.status, 'failed');
    assert.deepEqual(job.error, { code: 'job_failed', message: 'job failed' });
    assert.equal(JSON.stringify(job).includes('abc123'), false);
  } finally { await f.close(); }
});

test('jobs expose explicit running and success states with results', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = await fixture({ ask: async () => { await gate; return { answer: 'done' }; } });
  try {
    const started = await f.client.startJob('ask', { prompt: 'work' });
    assert.match(started.id, /^[0-9a-f-]{36}$/);
    assert.ok(['queued', 'running'].includes(started.status));
    assert.equal((await f.client.getJob(started.id)).status, 'running');
    assert.equal((await f.client.listJobs()).length, 1);
    release();
    let complete;
    for (let i = 0; i < 20; i++) {
      complete = await f.client.getJob(started.id);
      if (complete.status === 'succeeded') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(complete.status, 'succeeded');
    assert.deepEqual(complete.result, { answer: 'done' });
  } finally { release(); await f.close(); }
});

test('OpenAI text endpoint lists models and rejects unsupported chat shapes', async () => {
  const f = await fixture();
  const headers = { authorization: 'Bearer test-secret', 'content-type': 'application/json' };
  const post = (body) => fetch(`${f.baseUrl}/v1/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) });
  try {
    const models = await fetch(`${f.baseUrl}/v1/models`, { headers });
    assert.deepEqual((await models.json()).data.map((m) => m.id), ['gemini-test']);
    for (const body of [
      { model: 'gemini-test', messages: [{ role: 'system', content: 'secret' }, { role: 'user', content: 'hello' }] },
      { model: 'gemini-test', messages: [{ role: 'user', content: [{ type: 'image_url', image_url: 'x' }] }] },
      { model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }], stream: true },
      { model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }], tools: [] },
    ]) {
      const response = await post(body);
      assert.equal(response.status, 400);
      assert.equal((await response.json()).error.code, 'unsupported_chat_request');
    }
    const response = await post({ model: 'gemini-test', messages: [{ role: 'user', content: 'hello' }] });
    assert.equal(response.status, 200);
    const completion = await response.json();
    assert.equal(completion.choices[0].message.content, 'Reply: hello');
    assert.equal(completion.conversation_id, 'c1');
    assert.equal('usage' in completion, false);
  } finally { await f.close(); }
});

test('MCP exposes validated methods and jobs when the backend supports them', async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = buildMcpServer({
    status: async () => ({ loggedIn: true }),
    startJob: async (method, args) => ({ id: 'j1', method, args }),
    getJob: async () => ({ id: 'j1', status: 'succeeded' }),
    listJobs: async () => [],
  });
  const client = new Client({ name: 'interface-test', version: '1.0.0' });
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.ok(names.includes('gemini_ask'));
    assert.ok(names.includes('gemini_start_job'));
    const invalid = await client.callTool({ name: 'gemini_start_job', arguments: { method: 'ask', args: { prompt: 'hello', surprise: true } } });
    assert.equal(invalid.isError, true);
    const valid = await client.callTool({ name: 'gemini_start_job', arguments: { method: 'ask', args: { prompt: 'hello' } } });
    assert.equal(JSON.parse(valid.content[0].text).id, 'j1');
  } finally { await client.close(); await server.close(); }
});
