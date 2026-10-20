import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { ApiError, invokeMethod, validateMethod } from './schema.js';

const MAX_BODY_BYTES = 1_048_576;
const MAX_JOBS = 100;
const chatBody = z.object({
  model: z.string().trim().min(1),
  messages: z.array(z.object({ role: z.literal('user'), content: z.string().trim().min(1) }).strict()).length(1),
  stream: z.literal(false).optional(),
}).strict();

function send(res, status, value) {
  if (res.writableEnded) return;
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}

function failure(res, error) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  send(res, status, { error: { code: error?.code || (status === 500 ? 'internal_error' : 'request_failed'), message: status === 500 ? 'internal server error' : error.message } });
}

async function readJson(req) {
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
    throw new ApiError('Content-Type must be application/json', 415, 'unsupported_media_type');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new ApiError('JSON body exceeds 1 MiB', 413, 'body_too_large');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError('invalid JSON body', 400, 'invalid_json'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('JSON body must be an object', 400, 'invalid_json');
  return body;
}

function authorized(req, apiKey) {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(apiKey);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function checkLocalHeaders(req, server) {
  const port = server.address()?.port;
  const host = req.headers.host;
  if (typeof host !== 'string' || !new RegExp(`^(?:127\\.0\\.0\\.1|localhost):${port}$`, 'i').test(host)) {
    throw new ApiError('invalid Host header', 403, 'invalid_host');
  }
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) {
    throw new ApiError('cross-origin requests are not allowed', 403, 'invalid_origin');
  }
}

function modelList(raw) {
  const models = Array.isArray(raw) ? raw : raw?.models;
  if (!Array.isArray(models)) throw new ApiError('model list is unavailable', 502, 'upstream_shape');
  return models.map((model) => {
    const id = typeof model === 'string' ? model : model?.id || model?.name || model?.value;
    if (typeof id !== 'string' || !id) throw new ApiError('model list contains an entry without an id', 502, 'upstream_shape');
    return { id, object: 'model', owned_by: 'gemini-web' };
  });
}

async function openAiCompletion(driver, req, res) {
  const input = await readJson(req);
  const parsed = chatBody.safeParse(input);
  if (!parsed.success) {
    throw new ApiError('Only one plain-text user message is supported; streaming, tool calls, other roles, and generation parameters are unavailable', 400, 'unsupported_chat_request');
  }
  const result = await invokeMethod(driver, 'ask', { prompt: parsed.data.messages[0].content, model: parsed.data.model });
  const answer = typeof result === 'string' ? result : result?.answer ?? result?.text ?? result?.response;
  if (typeof answer !== 'string') throw new ApiError('Gemini returned no text answer', 502, 'upstream_shape');
  send(res, 200, {
    id: `chatcmpl-${randomUUID()}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: parsed.data.model,
    choices: [{ index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' }],
    ...(result?.conversationId ? { conversation_id: result.conversationId } : {}),
  });
}

export async function startServer({ driver, port = 2792, apiKey, host = '127.0.0.1' }) {
  if (!driver) throw new Error('driver is required');
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('apiKey is required');
  if (host !== '127.0.0.1') throw new Error('HTTP server must bind to 127.0.0.1');
  const jobs = new Map();
  const server = http.createServer(async (req, res) => {
    try {
      checkLocalHeaders(req, server);
      const path = new URL(req.url, 'http://127.0.0.1').pathname;
      if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true });
      if (!authorized(req, apiKey)) throw new ApiError('Bearer API key required', 401, 'unauthorized');

      if (path === '/api/jobs') {
        if (req.method === 'GET') {
          return send(res, 200, { jobs: [...jobs.values()].map(({ result, ...job }) => job) });
        }
        if (req.method !== 'POST') throw new ApiError('method not allowed', 405, 'method_not_allowed');
        const body = await readJson(req);
        if (Object.keys(body).some((k) => !['method', 'args'].includes(k)) || typeof body.method !== 'string') {
          throw new ApiError('job body must contain method and args only', 400, 'invalid_job');
        }
        // Validate before accepting work so invalid jobs never appear as queued.
        const args = validateMethod(body.method, body.args ?? {});
        if ([...jobs.values()].filter((j) => j.status === 'queued' || j.status === 'running').length >= MAX_JOBS) {
          throw new ApiError('too many active jobs', 429, 'job_limit');
        }
        while (jobs.size >= MAX_JOBS) {
          const oldest = [...jobs].find(([, j]) => j.status === 'succeeded' || j.status === 'failed');
          if (!oldest) throw new ApiError('job queue is full', 429, 'job_limit');
          jobs.delete(oldest[0]);
        }
        const job = { id: randomUUID(), method: body.method, status: 'queued', createdAt: new Date().toISOString() };
        jobs.set(job.id, job);
        queueMicrotask(async () => {
          job.status = 'running';
          job.startedAt = new Date().toISOString();
          try { job.result = (await invokeMethod(driver, body.method, args)) ?? null; job.status = 'succeeded'; }
          catch (error) {
            job.error = error instanceof ApiError
              ? { code: error.code, message: error.message }
              : { code: 'job_failed', message: 'job failed' };
            job.status = 'failed';
          } finally { job.finishedAt = new Date().toISOString(); }
        });
        return send(res, 202, { job });
      }

      const jobMatch = path.match(/^\/api\/jobs\/([0-9a-f-]+)$/i);
      if (jobMatch) {
        if (req.method !== 'GET') throw new ApiError('method not allowed', 405, 'method_not_allowed');
        const job = jobs.get(jobMatch[1]);
        if (!job) throw new ApiError('job not found', 404, 'job_not_found');
        return send(res, 200, { job });
      }

      const apiMatch = path.match(/^\/api\/([A-Za-z]+)$/);
      if (apiMatch) {
        if (req.method !== 'POST') throw new ApiError('method not allowed', 405, 'method_not_allowed');
        const result = await invokeMethod(driver, apiMatch[1], await readJson(req));
        return send(res, 200, { result: result ?? null });
      }

      if (path === '/v1/models') {
        if (req.method !== 'GET') throw new ApiError('method not allowed', 405, 'method_not_allowed');
        return send(res, 200, { object: 'list', data: modelList(await invokeMethod(driver, 'models')) });
      }
      if (path === '/v1/chat/completions') {
        if (req.method !== 'POST') throw new ApiError('method not allowed', 405, 'method_not_allowed');
        return await openAiCompletion(driver, req, res);
      }
      throw new ApiError('route not found', 404, 'not_found');
    } catch (error) { failure(res, error); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return server;
}
