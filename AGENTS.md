# Repository guidance

- Treat this repository as a local browser bridge for the user's own signed-in Gemini account. Do not describe it as a Google API client or imply that it grants paid model or feature access.
- The live account's `capabilities` and `models` are the authority for current availability. Model names, identifiers, UI details, and plan limits can change; document account/date observations as such.
- Never add cookies, bearer keys, account identifiers, personal chat history, browser profiles, or generated private outputs to tracked files. Keep public documentation generic and link to official Google Help for changing behavior.
- Keep server binding local and preserve authentication and request validation.
- Check the existing `src/schema.js` and `bin/cli.js` before documenting commands, argument names, or supported tools. Avoid promises for features not exposed by the current account bridge.
- Prefer focused changes and meaningful verification. Do not expand the public API or perform account actions unless the task asks for them.
