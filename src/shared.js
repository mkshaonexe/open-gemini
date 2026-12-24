import { BridgeClient } from './client.js';
import { startServer } from './server.js';
import { ApiError } from './schema.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Returns a client for the local server when one is running, or null.
export async function findServer(config) {
  const baseUrl = `http://127.0.0.1:${config.port}`;
  try {
    const response = await fetch(new URL('/health', baseUrl), { signal: AbortSignal.timeout(1000) });
    if (!response.ok) return null;
  } catch { return null; }
  const client = new BridgeClient({ baseUrl, apiKey: config.apiKey });
  // A reachable server with the wrong key is an error, never a reason to open the profile again.
  await client.status();
  return client;
}

// Lets several MCP processes share one Chrome profile. The first process owns Chrome and
// serves the local HTTP API; the others are clients of it. If the owner exits, the next
// request from a remaining process takes over ownership.
export class SharedBackend extends BridgeClient {
  #config; #openRuntime; #waitMs; #owned = null; #attaching = null; #closed = false;

  constructor(config, { openRuntime, waitMs = 30_000 }) {
    super({ baseUrl: `http://127.0.0.1:${config.port}`, apiKey: config.apiKey });
    this.#config = config;
    this.#openRuntime = openRuntime;
    this.#waitMs = waitMs;
  }

  attach() {
    return this.#attaching ||= this.#attach().finally(() => { this.#attaching = null; });
  }

  async #attach() {
    const deadline = Date.now() + this.#waitMs;
    for (;;) {
      if (this.#closed) throw new ApiError('MCP server is closing', 503, 'closing');
      if (await findServer(this.#config)) return;
      let runtime;
      try { runtime = await this.#openRuntime(); }
      catch (error) {
        // The owner may still be starting its server, or a previous owner may still be closing Chrome.
        if (!['PROFILE_BUSY', 'PORT_IN_USE'].includes(error?.code) || Date.now() >= deadline) throw error;
        await sleep(500);
        continue;
      }
      let server;
      try {
        if (this.#closed) throw new ApiError('MCP server is closing', 503, 'closing');
        server = await startServer({ driver: runtime.driver, port: this.#config.port, apiKey: this.#config.apiKey });
      } catch (error) {
        await runtime.close();
        if (error?.code === 'EADDRINUSE') throw new ApiError(`Port ${this.#config.port} is used by another program; choose another OPEN_GEMINI_PORT.`, 409, 'API_PORT_IN_USE');
        throw error;
      }
      this.#owned = { runtime, server };
      return;
    }
  }

  async #ownerGone() {
    try { await (await fetch(new URL('/health', this.baseUrl), { signal: AbortSignal.timeout(1000) })).arrayBuffer(); return false; }
    catch (error) { return error?.name !== 'TimeoutError'; } // slow is not gone
  }

  async request(path, options) {
    // Probe first instead of retrying a failed request, which could send a prompt twice.
    if (!this.#owned && !this.#closed && await this.#ownerGone()) await this.attach();
    return super.request(path, options);
  }

  async close() {
    this.#closed = true;
    await this.#attaching?.catch(() => {});
    const owned = this.#owned;
    this.#owned = null;
    if (!owned) return;
    try {
      const stopped = new Promise((resolve) => owned.server.close(resolve));
      owned.server.closeAllConnections();
      await stopped;
    } finally { await owned.runtime.close(); }
  }
}
