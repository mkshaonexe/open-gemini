import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ApiError, METHOD_INFO, METHOD_SCHEMAS, METHODS, invokeMethod, validateMethod } from './schema.js';

export const TOOL_NAMES = Object.freeze(METHODS.map((method) => `gemini_${method}`));

const textResult = (result) => ({ content: [{ type: 'text', text: JSON.stringify(result ?? null) }] });
const toolError = (error) => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error: error instanceof ApiError
    ? { code: error.code, message: error.message }
    : { code: 'tool_failed', message: 'tool failed' } }) }],
});

export function buildMcpServer(driver) {
  const server = new McpServer({ name: 'open-gemini', version: '0.1.0' });
  for (const method of METHODS) {
    const info = METHOD_INFO[method];
    server.registerTool(`gemini_${method}`, {
      title: `Gemini ${method}`,
      description: info.description,
      inputSchema: METHOD_SCHEMAS[method].shape,
      annotations: { readOnlyHint: !!info.readOnly, destructiveHint: !!info.destructive },
    }, async (args) => {
      try {
        const result = await invokeMethod(driver, method, args);
        return textResult(result);
      } catch (error) { return toolError(error); }
    });
  }
  if (typeof driver.startJob === 'function' && typeof driver.getJob === 'function' && typeof driver.listJobs === 'function') {
    server.registerTool('gemini_start_job', {
      title: 'Start Gemini job',
      description: 'Start a long Gemini operation. Poll gemini_get_job until status is succeeded or failed; jobs never retry automatically.',
      inputSchema: { method: z.enum(METHODS), args: z.record(z.string(), z.unknown()) },
    }, async ({ method, args }) => {
      try { return textResult(await driver.startJob(method, validateMethod(method, args))); }
      catch (error) { return toolError(error); }
    });
    server.registerTool('gemini_get_job', {
      title: 'Get Gemini job',
      description: 'Read one job status and its result or failure.',
      inputSchema: { id: z.string().min(1) },
      annotations: { readOnlyHint: true },
    }, async ({ id }) => {
      try { return textResult(await driver.getJob(id)); }
      catch (error) { return toolError(error); }
    });
    server.registerTool('gemini_list_jobs', {
      title: 'List Gemini jobs',
      description: 'List queued, running, succeeded, and failed jobs.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    }, async () => {
      try { return textResult(await driver.listJobs()); }
      catch (error) { return toolError(error); }
    });
  }
  return server;
}
