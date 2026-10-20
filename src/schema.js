import { z } from 'zod';

const id = z.string().trim().min(1);
const noArgs = z.object({}).strict();

// One registry is used by the CLI, HTTP API, and MCP tools. Unknown arguments are errors.
export const METHOD_SCHEMAS = Object.freeze({
  status: noArgs,
  capabilities: noArgs,
  models: noArgs,
  ask: z.object({
    prompt: z.string().trim().min(1),
    conversationId: id.optional(),
    model: id.optional(),
    thinking: z.string().trim().min(1).optional(),
    tool: z.enum(['image', 'video', 'music', 'canvas', 'research']).optional(),
    files: z.array(id).max(20).optional(),
    timeoutMs: z.number().int().min(1000).max(1_800_000).optional(),
  }).strict(),
  history: z.object({ limit: z.number().int().min(1).max(200).optional() }).strict(),
  conversation: z.object({ conversationId: id }).strict(),
  renameConversation: z.object({ conversationId: id, title: z.string().trim().min(1) }).strict(),
  deleteConversation: z.object({ conversationId: id, confirm: z.literal(true) }).strict(),
  memory: noArgs,
  addMemory: z.object({ content: z.string().trim().min(1) }).strict(),
  deleteMemory: z.object({ memoryId: id, confirm: z.literal(true) }).strict(),
  usage: noArgs,
  download: z.object({ url: z.string().url(), filename: id.optional() }).strict(),
});

export const METHODS = Object.freeze(Object.keys(METHOD_SCHEMAS));

export const METHOD_INFO = Object.freeze({
  status: { description: 'Check Gemini sign-in and account status.', readOnly: true },
  capabilities: { description: 'Report capabilities verified for this account.', readOnly: true },
  models: { description: 'List models available in the signed-in Gemini UI.', readOnly: true },
  ask: { description: 'Ask Gemini or create an image, video, music, canvas, or research result.' },
  history: { description: 'List recent Gemini conversations.', readOnly: true },
  conversation: { description: 'Read one Gemini conversation.', readOnly: true },
  renameConversation: { description: 'Rename a Gemini conversation.' },
  deleteConversation: { description: 'Delete a Gemini conversation. Requires confirm=true.', destructive: true },
  memory: { description: 'List saved Gemini memories.', readOnly: true },
  addMemory: { description: 'Save a Gemini memory.' },
  deleteMemory: { description: 'Delete a saved Gemini memory. Requires confirm=true.', destructive: true },
  usage: { description: 'Read visible Gemini plan and usage information.', readOnly: true },
  download: { description: 'Download an output URL to a local file.' },
});

export class ApiError extends Error {
  constructor(message, status = 400, code = 'invalid_request') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export function validateMethod(method, args = {}) {
  if (!Object.hasOwn(METHOD_SCHEMAS, method)) throw new ApiError(`unknown method: ${method}`, 404, 'unknown_method');
  const schema = METHOD_SCHEMAS[method];
  const result = schema.safeParse(args);
  if (!result.success) {
    const detail = result.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ');
    throw new ApiError(`invalid arguments for ${method}: ${detail}`, 400, 'invalid_arguments');
  }
  return result.data;
}

export async function invokeMethod(driver, method, args = {}) {
  const parsed = validateMethod(method, args);
  if (typeof driver?.[method] === 'function') return driver[method](parsed);
  if (typeof driver?.call === 'function') return driver.call(method, parsed);
  throw new ApiError(`method unavailable: ${method}`, 501, 'unsupported_method');
}
