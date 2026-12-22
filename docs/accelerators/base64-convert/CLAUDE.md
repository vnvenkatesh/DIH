# Base64 Convert

## Purpose
Utility to encode any file to Base64 and decode a Base64 string back to a downloadable file. Fully client-side, no LLM.

## Files
- `components/Base64Convert.tsx` (~500 lines, default export; tool id `base64Convert`; listed in `NO_LLM_TOOLS` in App.tsx so no LLM warning). Self-contained: no service/type imports.
- Sub-components in-file: `CopyButton`, `EncodePanel`, `DecodePanel`. `Mode = 'encode' | 'decode'` toggles panels (top-level toggle in the main component, beyond line ~390; not read in detail).

## Inputs
- Encode: any file (drag/drop or click).
- Decode: pasted Base64 text, or a `.txt`/`.b64` file loaded as text; optional file name field.

## Key state
Encode: `file`, `base64`, `isProcessing`, `isDownloading`. Decode: `input`, `fileName` (default `decoded-file`), `error`, `isDecoding`, `blobUrl`, `decodedSize`, `mimeType`, `previewText`; refs `prevBlobUrl` (revoked on reset), `fileInputRef`.

## Critical path
- Encode `processFile`: `FileReader.readAsDataURL` -> strip `data:...;base64,` prefix -> show chars, approx size, overhead %.
- Decode `handleDecode`: strip all whitespace -> `fetch('data:application/octet-stream;base64,...')` -> `blob()` (browser-native decoding, async, avoids byte loops) -> `guessType` on first 8 bytes (magic numbers) -> retype blob -> object URL -> preview first 2000 chars if mime is `text/plain` or `application/xml`.

## API / LLM
None. No server calls.

## Outputs
Encode: copy to clipboard (with `execCommand` fallback), download `<name>.b64.txt`. Decode: download decoded file with the guessed extension.

## Gotchas
(Updated) `guessType` now sniffs 512 bytes: WEBP vs WAV via the RIFF form type, plus `text/plain` and `application/json` heuristics (so the text preview works); decode accepts pasted data URLs, URL-safe base64 and missing padding; the auto file name re-extends when a later decode is a different type. Older notes below may mention the previous behaviour.

- `guessType` recognises only PDF, PNG, JPEG, GIF, WEBP (matches `RIFF`, so WAV/AVI also report webp), ZIP/`PK` (DOCX/XLSX appear as zip), XML (`<` first byte), else `.bin`. The text preview branch checks `text/plain`, which `guessType` never returns, so only XML gets a preview.
- Auto file name is only filled when `fileName` is empty or still `decoded-file`; a later decode of a different type keeps the earlier extension.
- Data URL prefixes (`data:...;base64,`) in pasted input are NOT stripped on decode, so they cause "Invalid base64". URL-safe Base64 (`-_`) also unverified/likely unsupported.
- Large files: whole Base64 held in React state and textarea (rows=8) - heavy for tens of MB.
- Encode overhead % is computed from `base64.length` vs file size.

## Isolation notes
Standalone; no shared services touched. Safe to modify without affecting others. Other accelerators (e.g. XPath Extractor, FetchDoc binary body) have their own base64 helpers - do not unify by editing shared code.
