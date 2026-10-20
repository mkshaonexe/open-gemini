export class GeminiError extends Error {
  constructor(code, message, status = 400, details) {
    super(message); this.name = 'GeminiError'; this.code = code; this.status = status;
    if (details !== undefined) this.details = details;
  }
}
export const unsupported = (feature) => new GeminiError('UNSUPPORTED_FEATURE', `${feature} is not available in this account or this Gemini page version. Run capabilities and check docs/support.md.`, 422);
