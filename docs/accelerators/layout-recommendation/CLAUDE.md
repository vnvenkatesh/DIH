# Layout Recommendation

Reformats a customer communication (PDF/DOC/DOCX) into optimised Email and WhatsApp versions.

## Files
- UI: `components/LayoutRecommendation.tsx` (`OutputCard`, `CopyButton`)
- Service: `llmService.generateLayoutRecommendations(text)`
- Server: `server/routes/layoutRecommendation.ts` → `/v1/layout-recommendation` (multipart `file`; branches on extension; Gemini flash)

## Critical path (`handleProcess`)
1. PDF → `extractTextFromPdf` (pdfjs); DOCX → mammoth `extractRawText()` (plain text; tables lost).
2. `generateLayoutRecommendations(text)` — full text, no truncation.
3. Result `{ emailVersion, whatsappVersion }`.

## Prompt contract
Email = subject + 2–4 paragraphs separated by `\n\n`. WhatsApp = 5–7 lines separated by `\n`, critical info only. Newline instructions use escaped literals the LLM must emit as real newlines in JSON.

## Display
Email card (blue border), WhatsApp card (green), each with copy (`navigator.clipboard`, `execCommand` fallback).

## LLM
Gemini `gemini-2.5-flash` / Claude `claude-haiku-4-5-20251001`.

## Gotchas
No length limit: very long documents pass in full.

## Save to Project

Accelerator name "Layout Recommendation"; payload: file name, emailVersion, whatsappVersion.
