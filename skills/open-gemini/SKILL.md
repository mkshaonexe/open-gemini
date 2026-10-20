---
name: open-gemini
description: Use a user's own signed-in Gemini web account through the local open-gemini CLI or standard stdio MCP server. Use for Gemini chat, account-visible models and capabilities, conversation history, memory, and supported media, Canvas, or research requests.
---

# Open Gemini account workflow

Use open-gemini to access the currently signed-in Gemini web account through its local Chrome runtime. This is browser automation, not the Gemini API. It needs no Google API key. The account's Google plan and eligibility rules still apply; do not suggest the bridge unlocks paid models or removes limits.

## Find and initialize the checkout

Use the path supplied by the user or MCP host. Examples below use `/absolute/path/open-gemini`; replace it with the real checkout path. The repository requires Node.js 22+ and Google Chrome.

First-time setup:

```sh
cd /absolute/path/open-gemini
npm ci
node bin/cli.js login
```

`login` opens a normal Chrome window with open-gemini's dedicated profile. The user signs in to Gemini there. After that, commands normally run Chrome headlessly with the saved profile. Don't copy credentials or profile data into prompts, documentation, or logs. Don't open the same profile in another Chrome instance while the bridge is using it.

Confirm the session and discover what this account exposes before using it:

```sh
node bin/cli.js status
node bin/cli.js capabilities
node bin/cli.js models
node bin/cli.js usage
```

Use the returned model labels and identifiers at runtime. The live picker was observed on 2026-10-21 with `3.5 Flash-Lite`, `3.8 Flash`, `3.1 Pro`, and `4 Argon`; this is a dated account observation, not a promise about other accounts. Thinking levels observed were `low`, `medium`, and `high`. Follow current `models`/`capabilities` output instead of hard-coding model access.

## Ask Gemini

For a basic request:

```sh
node bin/cli.js ask "Explain this in plain language"
```

Use `call ask --json` when you need the complete structured result, such as generated media URLs or returned metadata. The short `ask` command prints only the answer text if one is present.

```sh
node bin/cli.js call ask --json '{"prompt":"Describe this image","files":["/absolute/path/photo.jpg"]}'
node bin/cli.js call ask --json '{"prompt":"Create an illustration of a red fox","tool":"image"}'
```

Supported ask arguments are `prompt`, optional `conversationId`, `model`, `thinking`, `tool`, `files`, and `timeoutMs`. The `tool` values are `image`, `video`, `music`, `canvas`, and `research`. For CLI file paths use `--file PATH`; repeat the flag for more than one file. Only use a tool after checking account-visible capabilities. A request can fail or be limited by Google even if the tool name is accepted by the local schema.

To keep working in an existing chat, pass the returned `conversationId` to a later ask. Inspect a chat before referring to its contents:

```sh
node bin/cli.js history --limit 20
node bin/cli.js conversation CONVERSATION_ID
```

## MCP host setup

When the user wants an MCP integration and the host supports stdio MCP, configure the host to launch the checked-out CLI:

```json
{
  "mcpServers": {
    "open-gemini": {
      "command": "node",
      "args": ["/absolute/path/open-gemini/bin/cli.js", "mcp"]
    }
  }
}
```

Replace the placeholder path with the absolute checkout path and complete sign-in first. MCP configuration syntax varies by host; translate the standard stdio entry if needed. The MCP tool names follow the `gemini_` prefix, for example `gemini_status`, `gemini_capabilities`, `gemini_models`, and `gemini_ask`. Other registered tools cover recent history, one conversation, rename/delete, memory, usage, and download. Host-specific setup details belong to that host's own documentation. Hermes or OpenClaw can use this route only when the installed host supports standard MCP; otherwise invoke the CLI using its supported shell/tool interface. Do not claim a plugin is installed.

## Long-running requests

For long research or media generation, run the persistent HTTP server in a terminal:

```sh
node bin/cli.js serve
```

In a second terminal, start a job and poll it:

```sh
node bin/cli.js jobs start ask --json '{"prompt":"Research this topic","tool":"research"}'
node bin/cli.js jobs JOB_ID
```

The server owns one Chrome runtime until stopped. The job API keeps at most 100 jobs in memory; JSON bodies are limited to 1 MiB, and job results are not durable storage. If a request times out, don't immediately send it again: check the returned conversation or job first because Gemini may have completed the original request.

`serve` binds to loopback and uses a local bearer key. The key printed by `node bin/cli.js key` is local API authentication, not a Google credential. Do not expose it to remote clients or include it in shared configuration. The optional OpenAI-compatible endpoint supports model listing and one non-streaming plain-text user message only; it does not support streaming, tool calls, other roles, or generation parameters.

## Conversation and memory actions

Read account data only when the user's request requires it. Use `history`, `conversation`, and `memory` to inspect the specific information needed. Rename only when requested. Deletion is destructive and requires explicit user intent plus `confirm: true`:

```sh
node bin/cli.js rename CONVERSATION_ID "New title"
node bin/cli.js delete CONVERSATION_ID --confirm
node bin/cli.js memory-add "A preference the user asked to save"
node bin/cli.js memory-delete MEMORY_ID --confirm
```

Do not export or quote unrelated private chat contents. Do not copy account activity into public documentation.

## Troubleshooting

- `status` not signed in: rerun `login` and finish sign-in in that normal Chrome window.
- Chrome not found: install Chrome or set `CHROME_PATH` to its executable.
- `PROFILE_BUSY`: use `OPEN_GEMINI_URL` to connect to the server already owning the profile, or stop that process first.
- Debug port conflict: set a different `OPEN_GEMINI_CDP_PORT`.
- Wrong account selected: inspect account index and profile configuration; the default account index is `0`.
- Tool/model unavailable or quota reached: check `capabilities`, `models`, and `usage`, then defer to the current Gemini account and official Help. Do not retry a failed long-running action repeatedly.

See the repository's `README.md`, `docs/gemini-feature-inventory.md`, and `docs/plans-and-limits.md` for setup and official product references.
