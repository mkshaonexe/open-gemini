# Gemini Apps feature inventory

Verified against Google’s public Gemini Apps Help on **2026-10-21**. This is a product-surface inventory for a signed-in personal Google Account. It describes what Google documents, not what this repository implements or what any private endpoint guarantees. Features can differ by plan, country, language, age, device, account settings, and staged rollout.

## Conversation and models

Gemini Apps supports text conversations and multimodal prompts with supported images, documents, audio, and video. Users can select a model and, where offered, a thinking level; model availability and limits vary. Google’s public Help page uses the unversioned names **Flash-Lite, Flash, Pro, and Argon**. Separately, the signed-in account’s live model picker was verified on 2026-10-21 to show `3.5 Flash-Lite` (`8c46e95b1a07cecc`), `3.8 Flash` (`56fdd199312815e2`), `3.1 Pro` (`e6fa609c3fa255c0`), and `4 Argon` (`95a4c0abcba24364`), with Low, Medium, and High thinking levels. Treat these as observations from that account and date, not a stable catalogue: discover labels and identifiers from the current account at runtime, since access and availability can differ.

- [About Gemini models](https://support.google.com/gemini/answer/18648722?hl=en)
- [Use Gemini Apps](https://support.google.com/gemini/answer/13275745?hl=en)
- [Upload and analyse files](https://support.google.com/gemini/answer/14903178?hl=en)

## Files, media, and creation

Users can upload supported files from their device or Drive and ask Gemini to analyze them. Supported file types, per-file constraints, aggregate audio/video duration, context windows, and rolling upload limits are documented in the live upload article and can change.

The Apps include creative surfaces for generating or editing images, generating videos, and generating music. Music creation can accept image/video context. Generation tools have their own account, age, plan, and regional eligibility. Treat generated media and downloaded files as outputs of those product features, not as a general file API.

- [Upload and analyse files](https://support.google.com/gemini/answer/14903178?hl=en)
- [Generate and edit images](https://support.google.com/gemini/answer/14286560?hl=en)
- [Generate videos](https://support.google.com/gemini/answer/16126339?hl=en)
- [Generate music](https://support.google.com/gemini/answer/16901237?hl=en)
- [Generate Audio Overviews](https://support.google.com/gemini/answer/16047373?hl=en)

## Canvas and research

Canvas is a collaborative editor for documents, apps, slides, and code. Google also documents turning supported content into formats such as Audio Overviews and quizzes. Deep Research creates a research plan and report, can use Google Search and optionally selected connected sources or uploaded material, and supports export/share workflows.

- [Create docs, apps, and more with Canvas](https://support.google.com/gemini/answer/16047321?hl=en)
- [Use Deep Research](https://support.google.com/gemini/answer/15719111?hl=en)

## Chats, activity, and personalization

Recent chats and Gemini Apps Activity are account-backed product features. With Keep Activity enabled, users can review and delete activity and manage retention settings. Personalization can draw on past Gemini chats, connected Google apps, and response instructions; these controls and requirements are account-dependent. A CLI should not imply that chat history, activity, or personal memory is available unless the signed-in account and product surface expose it.

- [Find and manage recent chats](https://support.google.com/gemini/answer/13666746?hl=en)
- [Manage and delete Gemini Apps activity](https://support.google.com/gemini/answer/13278892?hl=en)
- [Get personalization in Gemini Apps](https://support.google.com/gemini/answer/16598623?hl=en)
- [Memory of past Gemini chats](https://support.google.com/gemini/answer/16598469?hl=en)

## Gems, skills, tasks, and schedules

Gems are reusable customized assistants. Skills are saved instructions and reference context that may be applied manually or automatically. Google documents task workflows and schedules, plus scheduled actions created from ordinary chats; these are distinct features with separate eligibility and controls. The related Help pages describe evolving rollouts and dependencies such as Keep Activity.

- [Get started with Gems](https://support.google.com/gemini/answer/15236321?hl=en)
- [Create and manage skills](https://support.google.com/gemini/answer/17094296?hl=en)
- [Manage tasks and workflows](https://support.google.com/gemini/answer/17094507?hl=en)
- [Schedule actions](https://support.google.com/gemini/answer/16316416?hl=en)

## Connected apps

Connected Apps can let Gemini retrieve or act on information in services such as Google Workspace apps and other supported services. The available integrations and supported actions depend on account type, settings, country, language, device, and app. Do not assume that a connected app is enabled just because Google documents it; inspect the user’s own account surface and use only connections they have authorized.

- [Use and manage Connected Apps](https://support.google.com/gemini/answer/13695044?hl=en)
- [Connected Apps for work and school accounts](https://support.google.com/gemini/answer/14959807?hl=en)

## Web and mobile surfaces

Most main chat, model selection, file, Canvas, Research, and generated-media workflows have documented web entry points at [gemini.google.com](https://gemini.google.com/), with mobile-app workflows for many features as well. The Help articles are the source of truth for each surface’s current eligibility and steps.

Some capabilities are specifically device/app dependent. Gemini Live—including camera video and screen sharing—is documented for the Android mobile app, not the Gemini web app. Android assistant functions such as “Hey Google,” asking about current screen content, and device actions are also mobile/system integrations. Some options roll out to mobile and web at different times; do not infer parity from a feature existing on one surface.

- [Talk naturally with Gemini Live](https://support.google.com/gemini/answer/15274899?hl=en)
- [What you can do with the Gemini mobile app](https://support.google.com/gemini/answer/14579631?hl=en)
- [Gemini mobile app availability](https://support.google.com/gemini/answer/14579026?hl=en)
- [Gemini Apps Help index](https://support.google.com/gemini?hl=en)

## Documentation boundary

This inventory is a map for product research. It is not an implementation-support matrix, protocol specification, or permission to access another person’s account. Keep public repository documentation generic: never include cookies, tokens, account identifiers, or private chat contents. Verify current behavior against the signed-in account before documenting a feature as supported.
