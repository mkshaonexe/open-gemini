#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from '../src/config.js';
import { createRuntime } from '../src/runtime.js';
import { startServer } from '../src/server.js';
import { BridgeClient } from '../src/client.js';
import { buildMcpServer } from '../src/tools.js';
import { ApiError, invokeMethod, validateMethod } from '../src/schema.js';

const HELP = `open-gemini — local CLI, REST API, OpenAI text endpoint, and MCP for your signed-in Gemini web account

  login                         Open Chrome and wait for sign-in
  serve [--show] [--port N]     Serve local HTTP API (headless by default)
  mcp                           Serve MCP over stdio
  key                           Print the local API key
  status | capabilities | models | usage
  ask <prompt> [--conversation ID] [--model NAME] [--thinking LEVEL]
      [--tool image|video|music|canvas|research] [--file PATH ...] [--timeout MS] [--text]
  history [--limit N] | conversation <ID> | rename <ID> <TITLE> | delete <ID> --confirm
  memory | memory-add <TEXT> | memory-delete <ID> --confirm
  download <URL> [--out FILENAME]
  jobs list | jobs <ID> | jobs start <METHOD> --json '{"methodArg":...}'
  call <METHOD> --json '{"methodArg":...}'

Commands use OPEN_GEMINI_URL when set, a running local server when available, or a local Chrome runtime.
All errors are JSON on stderr. Use the explicit key command to print the API key.`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let parsedArgs;
try { parsedArgs = parseArgs({
  allowPositionals: true,
  options: {
    help: { type: 'boolean', short: 'h' },
    show: { type: 'boolean' },
    port: { type: 'string', short: 'p' },
    json: { type: 'string' },
    conversation: { type: 'string' },
    model: { type: 'string' },
    thinking: { type: 'string' },
    tool: { type: 'string' },
    file: { type: 'string', multiple: true },
    timeout: { type: 'string' },
    limit: { type: 'string' },
    confirm: { type: 'boolean' },
    out: { type: 'string' },
    text: { type: 'boolean' },
  },
}); } catch (error) {
  process.stderr.write(`${JSON.stringify({ error: { code: 'invalid_options', message: error.message } })}\n`);
  process.exit(1);
}
const { values: opts, positionals } = parsedArgs;

const [command, ...rest] = positionals;
let config;
try { config = loadConfig(); }
catch (error) {
  process.stderr.write(`${JSON.stringify({ error: { code: 'config_error', message: error.message } })}\n`);
  process.exit(1);
}
const portOption = opts.port === undefined ? undefined : Number(opts.port);
const localUrl = () => `http://127.0.0.1:${config.port}`;

function integerFlag(name, value) {
  if (value === undefined) return undefined;
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new ApiError(`--${name} must be an integer`);
  return number;
}

function jsonFlag() {
  if (opts.json === undefined) return {};
  let parsed;
  try { parsed = JSON.parse(opts.json); }
  catch { throw new ApiError('--json must contain a valid JSON object'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ApiError('--json must contain a JSON object');
  return parsed;
}

function required(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new ApiError(`${name} is required`);
  return value;
}

function checkCommandOptions() {
  const byCommand = {
    ask: ['conversation', 'model', 'thinking', 'tool', 'file', 'timeout', 'text'],
    history: ['limit'],
    delete: ['confirm'],
    'memory-delete': ['confirm'],
    download: ['out'],
    call: ['json'],
    jobs: rest[0] === 'start' ? ['json'] : [],
  };
  const allowed = new Set(['port', 'show', 'help', ...(byCommand[command] || [])]);
  for (const name of Object.keys(opts)) {
    if (!allowed.has(name)) throw new ApiError(`--${name} is unsupported for ${command}`, 400, 'invalid_options');
  }
  const counts = {
    key: 0, login: 0, serve: 0, mcp: 0,
    status: 0, capabilities: 0, models: 0, usage: 0, history: 0, memory: 0,
    ask: 1, conversation: 1, rename: 2, delete: 1,
    'memory-add': 1, 'memory-delete': 1, download: 1, call: 1,
  };
  if (!(command in counts) && command !== 'jobs') throw new ApiError(`unknown command: ${command}`, 400, 'unknown_command');
  if (Object.hasOwn(counts, command) && rest.length !== counts[command]) {
    throw new ApiError(`${command} expects ${counts[command]} positional argument(s)`, 400, 'invalid_arguments');
  }
  if (command === 'jobs' && !((rest.length === 1 && rest[0] !== 'start') || (rest.length === 2 && rest[0] === 'start'))) {
    throw new ApiError('use jobs list, jobs <id>, or jobs start <method>', 400, 'invalid_arguments');
  }
}

function prepareTarget() {
  const commands = {
    status: () => ['status', {}],
    capabilities: () => ['capabilities', {}],
    models: () => ['models', {}],
    usage: () => ['usage', {}],
    ask: () => ['ask', { prompt: required(rest[0], 'prompt'), conversationId: opts.conversation, model: opts.model, thinking: opts.thinking, tool: opts.tool, files: opts.file, timeoutMs: integerFlag('timeout', opts.timeout) }],
    history: () => ['history', { limit: integerFlag('limit', opts.limit) }],
    conversation: () => ['conversation', { conversationId: required(rest[0], 'conversation id') }],
    rename: () => ['renameConversation', { conversationId: required(rest[0], 'conversation id'), title: required(rest[1], 'title') }],
    delete: () => ['deleteConversation', { conversationId: required(rest[0], 'conversation id'), confirm: opts.confirm }],
    memory: () => ['memory', {}],
    'memory-add': () => ['addMemory', { content: required(rest[0], 'memory text') }],
    'memory-delete': () => ['deleteMemory', { memoryId: required(rest[0], 'memory id'), confirm: opts.confirm }],
    download: () => ['download', { url: required(rest[0], 'download URL'), filename: opts.out }],
    call: () => [required(rest[0], 'method'), jsonFlag()],
  };
  const [method, rawArgs] = commands[command]();
  const args = Object.fromEntries(Object.entries(rawArgs).filter(([, value]) => value !== undefined));
  return [method, validateMethod(method, args)];
}

async function runningClient() {
  const url = process.env.OPEN_GEMINI_URL || localUrl();
  const client = new BridgeClient({ baseUrl: url, apiKey: config.apiKey });
  if (process.env.OPEN_GEMINI_URL) return client;
  try {
    const response = await fetch(new URL('/health', url), { signal: AbortSignal.timeout(1000) });
    if (!response.ok) return null;
  } catch { return null; }
  // A reachable server with the wrong key is an error, never a reason to open the profile again.
  await client.status();
  return client;
}

async function withBackend(run) {
  const client = await runningClient();
  if (client) return run(client);
  const runtime = await createRuntime(config, { headed: !!opts.show });
  try { return await run(runtime.driver); }
  finally { await runtime.close(); }
}

async function login() {
  const runtime = await createRuntime(config, { headed: true });
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  process.stderr.write('Chrome is open. Sign in to Gemini in that window.\n');
  try {
    for (;;) {
      if (interrupted) throw new ApiError('login interrupted', 130, 'interrupted');
      const status = await runtime.driver.status({}).catch(() => ({}));
      if (status?.loggedIn) {
        process.stdout.write(`${JSON.stringify(status)}\n`);
        await sleep(1000);
        return;
      }
      await sleep(2000);
    }
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    await runtime.close();
  }
}

async function serve() {
  const runtime = await createRuntime(config, { headed: !!opts.show });
  let server;
  try { server = await startServer({ driver: runtime.driver, port: config.port, apiKey: config.apiKey }); }
  catch (error) { await runtime.close(); throw error; }
  process.stderr.write(`open-gemini listening on ${localUrl()}\n`);
  let closing;
  const close = () => closing ||= (async () => {
    try { await new Promise((resolve) => server.close(resolve)); }
    finally { await runtime.close(); }
  })();
  process.once('SIGINT', () => { close().then(() => process.exit(0)); });
  process.once('SIGTERM', () => { close().then(() => process.exit(0)); });
}

async function mcp() {
  const client = await runningClient();
  const runtime = client ? null : await createRuntime(config, { headed: !!opts.show });
  let server;
  try { server = buildMcpServer(client || runtime.driver); }
  catch (error) { if (runtime) await runtime.close(); throw error; }
  let closing;
  const close = () => closing ||= (async () => {
    try { await server.close(); }
    finally { if (runtime) await runtime.close(); }
  })();
  process.once('SIGINT', () => { close().then(() => process.exit(0)).catch(() => process.exit(1)); });
  process.once('SIGTERM', () => { close().then(() => process.exit(0)).catch(() => process.exit(1)); });
  process.stdin.once('end', () => { close().catch(() => {}); });
  try { await server.connect(new StdioServerTransport()); }
  catch (error) { await close(); throw error; }
}

async function execute() {
  if (portOption !== undefined) {
    if (!Number.isInteger(portOption) || portOption < 1 || portOption > 65535) throw new ApiError('--port must be between 1 and 65535');
    config.port = portOption;
  }
  if (!command || opts.help || command === 'help') return process.stdout.write(`${HELP}\n`);
  checkCommandOptions();
  if (command === 'key') return process.stdout.write(`${config.apiKey}\n`);
  if (command === 'login') return login();
  if (command === 'serve') return serve();
  if (command === 'mcp') return mcp();
  if (command === 'jobs') {
    const client = await runningClient();
    if (!client) throw new ApiError('jobs require a running HTTP server', 400, 'server_required');
    let result;
    if (rest[0] === 'list') result = await client.listJobs();
    else if (rest[0] === 'start') result = await client.startJob(required(rest[1], 'method'), jsonFlag());
    else result = await client.getJob(required(rest[0], 'job id'));
    return process.stdout.write(`${JSON.stringify(result ?? null, null, 2)}\n`);
  }
  const [method, args] = prepareTarget();
  return withBackend(async (backend) => {
    const result = await invokeMethod(backend, method, args);
    if (command === 'ask' && opts.text && typeof result?.answer === 'string') process.stdout.write(`${result.answer}\n`);
    else process.stdout.write(`${JSON.stringify(result ?? null, null, 2)}\n`);
  });
}

execute().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error: { code: error?.code || 'command_failed', message: error?.message || 'command failed' } })}\n`);
  process.exitCode = 1;
});
