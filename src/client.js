import { METHODS, validateMethod, ApiError } from './schema.js';

export class BridgeClient {
  constructor({ baseUrl, apiKey, timeoutMs = 1_800_000 }) {
    if (!baseUrl || !apiKey) throw new Error('baseUrl and apiKey are required');
    this.baseUrl = new URL(baseUrl);
    if (this.baseUrl.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(this.baseUrl.hostname)) {
      throw new ApiError('API URL must be a local HTTP address', 400, 'invalid_api_url');
    }
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  async request(path, { method = 'GET', body } = {}) {
    const response = await fetch(new URL(path, this.baseUrl), {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const data = await response.json();
    if (!response.ok) throw new ApiError(data?.error?.message || `HTTP ${response.status}`, response.status, data?.error?.code || 'http_error');
    return data;
  }

  async call(method, args = {}) {
    const parsed = validateMethod(method, args);
    const { result } = await this.request(`/api/${method}`, { method: 'POST', body: parsed });
    return result;
  }

  async startJob(method, args = {}) {
    return (await this.request('/api/jobs', { method: 'POST', body: { method, args: validateMethod(method, args) } })).job;
  }

  async getJob(id) {
    return (await this.request(`/api/jobs/${encodeURIComponent(id)}`)).job;
  }

  async listJobs() {
    return (await this.request('/api/jobs')).jobs;
  }
}

for (const method of METHODS) {
  BridgeClient.prototype[method] = function (args = {}) { return this.call(method, args); };
}
