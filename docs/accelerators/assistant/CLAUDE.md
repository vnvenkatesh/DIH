# Hub Assistant (floating chatbot)

Floating button (bottom-right) mounted in `App.tsx` for signed-in users (not shown inside the full-page PdfStudio view). Explains accelerators, recommends the best one for a requirement, loads attached documents into an accelerator, opens flows, switches theme/provider, and routes bug reports to the Contact page.

## Files
- `components/ChatAssistant.tsx` — UI, action execution. Props: `activeTool`, `onNavigate`, `onSetting` (App passes `setActiveTool` / `saveSettings`). Chat state is in memory only (not persisted).
- `services/assistantKnowledge.ts` — `ACCELERATORS` catalog (hand-maintained; **update it when an accelerator is added or its inputs change**), `FLOW_IDS`, `buildSystemPrompt()`.
- `services/assistantLlmService.ts` — chat call via `/v1/llm/{gemini|claude|openai|grok}` with the user's provider/model (accelerator tag "Assistant"). Gemini proxy forwards no system field, so instructions are the first turn. Model must return JSON `{reply, actions[]}`; non-JSON replies are shown as plain text.
- `services/assistantFileTools.ts` — `scanFile` (local rule-based PII scan with `piiDetectionService`; PDF first 30 pages) and `loadFilesIntoTool`.
- `App.tsx` — every tool wrapper carries `data-tool="<tool id>"`; `components/Flow.tsx` listens for window event `dih:open-flow` `{flowId}`.

## Actions (model proposes, user clicks each)
`navigate`, `load_files`, `open_flow` (+`loadFiles`), `set_setting` (theme | llmProvider), `report_bug`. Actions are validated against allowlists (catalog tool ids, known/custom flow ids, fixed setting values); max 3 per reply.
- **load_files** sets the files on the accelerator's own `<input type=file>` elements (DataTransfer + `change` event), matching each file to the first unused input whose `accept` fits; polls up to 4 s so uploaders that appear after the first file are filled. No accelerator code is touched; the user reviews options and presses the accelerator's own Run button. Reports "loaded N of M".
- **report_bug** opens `help` (Contact card, scrolled into view) and copies a note (summary, screen, time, last 6 messages) to the clipboard. There is no server-side delivery yet; a founder inbox/email is a possible follow-up.
- **PII pre-check:** attached files are scanned locally; chips show counts; if PII is found, loading into an AI accelerator asks for confirmation and a shortcut opens the PII Redactor with the files.

## Privacy
File contents are never sent to the AI — only names, types and PII-scan counts. Chat text goes to the user's selected provider.

## Gotchas
- Depends on accelerators using standard file inputs; custom drop zones without an input won't receive files.
- `Tool` ids in the catalog must match `App.tsx`.
- Not covered by browser tests (automation was unavailable when built).
