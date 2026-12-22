# Accelerator opportunities

Ideas for new accelerators and capability gaps, found while splitting the docs per accelerator. Each builds on code that already exists. Effort is a rough guess (S ≈ days, M ≈ 1–2 weeks, L ≈ multi-week). Nothing here is committed to; it is a backlog to prioritise.

## New accelerators (ranked)

| # | Idea | What it does | Builds on | Effort |
|---|---|---|---|---|
| 1 | **Template Importer (CCM migration)** | Turn a DOCX/PDF/`.gd` into a target-CCM template: detect variable text with the LLM, replace with placeholders, emit a field→XPath mapping CSV and a tagged `.docx`/`.gd`. Targets: DocuComp (PdfStudio), GhostDraft, SmartCOMM (placeholder syntax per version still to confirm). | Data Mapping Generator, GhostDraft Generator, PdfStudio, Template Analyser | M–L |
| 2 | **Migration Effort Estimator** | Upload a template estate; Cluster groups look-alikes, complexity tiers give effort bands; output a rationalisation + migration estimate (templates to build vs reuse). | Cluster (grouping, complexity thresholds), Template Analyser | S–M |
| 3 | **Clause / Content Library** | Save Cluster's repeated, tagged paragraphs as reusable content blocks with source documents and tags; search and export as snippets/shared content for a CCM tool. | Cluster paragraph + tag logic, Projects storage | M |
| 4 | **Batch Render & Regression Runner** | CSV/JSON of records in, ZIP of PDFs out; re-render after a template change and auto-compare against a baseline set, reporting only meaningful diffs. | PdfStudio `/v1/pdf-render`, Synthetic Data, PDF Visual Compare, PDF Validator | M–L |
| 5 | ✅ **PII / Sensitive Data Detector & Redactor** (built: Forms Utilities) | Find personal/financial identifiers in PDFs and DOCX, report by category, optionally output a redacted copy. Useful before sharing samples with an LLM. | Cluster's Privacy/Financial tagging, pdf-lib | M |
| 6 | **Document Classifier / Intake Router** | Classify uploaded files (policy, claim letter, statement, form…) and recommend or auto-run the right accelerator chain. | Flow (chaining), Cluster embeddings | M |
| 7 | **Readability & Tone Scorer** | Reading grade, sentence length, jargon and passive-voice scores per paragraph, plus plain-language rewrites; complements the WCAG check. | Accessibility Scorer, Layout Recommendation | S–M |
| 8 | **Translation / Localisation Checker** | Compare language versions of a document for completeness and consistency; flag untranslated or drifted paragraphs. | PDF Compare (semantic), Cluster paragraph matching | M |
| 9 | **Rules-to-Validation (XSD/Schematron)** | Turn extracted business rules into XML validation rules and run them against sample or real XML. | Business Rules Extractor, Synthetic Data Generator | M |
| 10 | **Regulatory Clause Checker** | Compare a document's paragraphs against a regulatory checklist and report missing or weak clauses. | Cluster tags, Template Analyser | M |
| 11 | ✅ **Save-to-Project everywhere** (built for 14 accelerators; Flow/DocuComp/FetchDoc not yet) | A "Save to project" button on every accelerator so results, run history and validation runs persist per project. No accelerator saves into projects today; `project_results` only feeds project chat context. | Projects, all accelerators | M |
| 12 | **API Test-Suite Runner** | Save FetchDoc requests as collections with assertions on responses (status, JSON paths, PDF checks). | FetchDoc | S–M |

## Capability gaps in existing accelerators

- ✅ Fixed: Business Rules PDF input, Flow Output Validator, Base64 preview/data-URL/URL-safe handling, Template Analyser PDF/DOCX loading, PDF Validator auth + provider/model/usage logging.
- **Flow ↔ Template Analyser**: feed extracted business rules into the compliance checks.
- **PdfStudio**: `components/PdfStudio/` looks like a legacy copy (App imports the `PdfStudio.tsx` file); decide whether to delete it.
- **Cluster**: groups and per-document unique clauses still use the old 3-sentence windows; moving them to paragraphs would make group summaries consistent with the clause tab.
- **Projects** re-implement rationalise, field mapping, BRD and test cases separately from the standalone accelerators; consider sharing logic through accelerator-specific services.
- **Docs drift**: the reference docs predate Grok, companies and projects; refresh `docs/reference/*` when those areas change.

## Suggested first picks

1. **Migration Effort Estimator** (#2): almost entirely reuse, and gives a visible Deloitte-style output quickly.
2. **Template Importer** (#1): highest value; start with one target (DocuComp or GhostDraft) before SmartCOMM, whose import route is still unconfirmed.
3. **Clause Library** (#3): turns the new Cluster output into something users keep.
