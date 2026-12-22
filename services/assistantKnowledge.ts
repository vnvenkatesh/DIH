// Floating assistant — built-in knowledge about the accelerators, and the system prompt.
// Hand-maintained summary (source of truth: docs/accelerators/*/CLAUDE.md). When an accelerator is
// added or its inputs change, update this list. Used only by components/ChatAssistant.tsx.

export interface AccelInfo {
    tool: string;            // App.tsx Tool id
    name: string;            // sidebar label
    menu: string;            // where it lives in the sidebar
    what: string;
    bestFor: string;
    inputs: string;
    outputs: string;
    ai: boolean;             // sends document text/content to the selected AI provider
}

export const ACCELERATORS: AccelInfo[] = [
    { tool: 'projects', name: 'Projects', menu: 'Projects', what: 'Persistent workspaces: upload templates to company storage, rationalise duplicates, build a final inventory, and generate living documents (field mapping, BRD, test cases). Holds results saved from other accelerators.', bestFor: 'Managing a template-migration engagement over time; storing results', inputs: 'Templates (PDF/DOCX/XSD…)', outputs: 'Inventory, generated documents, saved results', ai: true },
    { tool: 'pdfStudio', name: 'DocuComp', menu: 'DocuComp', what: 'Dynamic PDF generation from templates and data.', bestFor: 'Rendering documents from templates for testing', inputs: 'Templates and data', outputs: 'Rendered PDFs', ai: false },
    { tool: 'cluster', name: 'Cluster', menu: 'Cluster', what: 'Groups many PDFs by similarity (exact or semantic), scores each one\'s complexity (Static → Very Complex, thresholds configurable) and lists repeated paragraphs ("clauses") tagged Legal / Proprietary / Privacy / Financial / Regulatory.', bestFor: 'Template rationalisation: finding duplicates/near-duplicates, sizing migration effort, finding reusable clauses', inputs: 'Many PDFs', outputs: 'Similarity groups, complexity tiers, repeated clauses', ai: true },
    { tool: 'pdfCompare', name: 'PDF AI Compare', menu: 'PDF AI Compare', what: 'Compares two PDFs: AI semantic diff (meaning, ignores paraphrase), exact text diff, or precise pixel-block diff.', bestFor: 'Checking whether two versions of a document differ in meaning or content', inputs: 'Two PDFs', outputs: 'Differences and a similarity view', ai: true },
    { tool: 'pdfVisualCompare', name: 'PDF Visual Compare', menu: 'Quality Check', what: 'Word-level visual diff between two PDFs with page matching that handles inserted/deleted pages. No AI, runs in the browser.', bestFor: 'Regression-checking rendered output before vs after a change', inputs: 'Two PDFs', outputs: 'Highlighted visual differences', ai: false },
    { tool: 'testCaseGenerator', name: 'Test Cases', menu: 'Quality Check', what: 'Generates categorised test cases (happy path, boundary, conditional, format, calculation) from a business-rules CSV.', bestFor: 'Turning extracted business rules into a test suite', inputs: 'Business-rules CSV (from Business Rules)', outputs: 'Test cases (CSV)', ai: true },
    { tool: 'syntheticDataGenerator', name: 'Test Data', menu: 'Quality Check', what: 'Generates realistic synthetic XML from an XSD. With a test-cases CSV it produces XML bundles that cover each test category.', bestFor: 'Creating input data for template rendering and testing', inputs: 'XSD (required), test-cases CSV (optional)', outputs: 'XML / XML bundles', ai: true },
    { tool: 'pdfValidator', name: 'Output Validator', menu: 'Output Validator', what: 'Validates a rendered output PDF against the XML data it came from and a test-cases CSV; PASS/FAIL per test, unmatched fields, spelling/grammar/template-artifact checks, optional AI analysis.', bestFor: 'Verifying a generated PDF is correct for a given data file', inputs: 'Output PDF, input XML, test-cases CSV', outputs: 'Pass/fail report, annotated PDF', ai: true },
    { tool: 'dataMappingGenerator', name: 'Dynamic Fields (Data Mapping Generator)', menu: 'Dynamic Fields', what: 'Extracts variable fields from DOCX templates, maps them to XSD XPaths and generates populated XML plus a cross-template field inventory.', bestFor: 'Mapping template placeholders to a schema', inputs: 'DOCX templates + XSD', outputs: 'Field mappings, sample XML', ai: true },
    { tool: 'businessRulesExtractor', name: 'Business Rules', menu: 'Business Rules', what: 'Extracts business rules (validation, conditional, calculation, presentation) from a DOCX or PDF form spec/BRD, including implicit rules and reviewer comments.', bestFor: 'Getting rules out of requirement documents', inputs: 'DOCX or PDF', outputs: 'Rules table / CSV', ai: true },
    { tool: 'xpathExtractor', name: 'XPath Extractor', menu: 'XPath Extractor', what: 'Maps each visible value in a PDF to its absolute XPath in a companion XML file.', bestFor: 'Tracing where each value on a rendered PDF came from in the data', inputs: 'PDF + XML', outputs: 'Value → XPath table', ai: true },
    { tool: 'ghostDraftGenerator', name: 'GhostDraft Template Build', menu: 'Build Automation', what: 'Converts a GhostDraft .gd template into a variable-mapped .gd with fill-point instructions, plus a sample XML.', bestFor: 'Building GhostDraft templates', inputs: '.gd template', outputs: 'Mapped .gd, sample XML', ai: true },
    { tool: 'layoutRecommendation', name: 'Layout Recommendation', menu: 'Layout Recommendation', what: 'Reformats a customer communication into optimised Email and WhatsApp versions.', bestFor: 'Repurposing print communications for digital channels', inputs: 'PDF / DOC / DOCX', outputs: 'Email and WhatsApp layouts', ai: true },
    { tool: 'templateAnalyser', name: 'Template Analyser', menu: 'Forms Utilities', what: 'Batch-analyses PDF/Word communications: type, industry, purpose, audience, channel, completeness, regulatory compliance, sentiment/readability, overall score and grade.', bestFor: 'Assessing a portfolio of templates', inputs: 'PDF / DOCX (many)', outputs: 'Per-document analysis and grade', ai: true },
    { tool: 'accessibilityScorer', name: 'Accessibility Check', menu: 'Forms Utilities', what: 'WCAG 2.1 Level A/AA text-based audit of a PDF: score 0–100, grade A–F, per-criterion detail (analyses the first ~4000 characters).', bestFor: 'Quick accessibility screening', inputs: 'PDF', outputs: 'Score, grade, findings', ai: true },
    { tool: 'base64Convert', name: 'Base64 Convert', menu: 'Forms Utilities', what: 'Encode any file to Base64 or decode Base64 back to a file. Client-side only.', bestFor: 'Preparing/inspecting Base64 payloads for APIs', inputs: 'Any file or Base64 text', outputs: 'Base64 text or file', ai: false },
    { tool: 'piiRedactor', name: 'PII Detector & Redactor', menu: 'Forms Utilities', what: 'Finds personal data (SSN, cards, IBAN, email, phone, DOB, policy/account numbers, IDs, addresses, labelled values and table columns; names/addresses with optional AI) in PDF/DOCX, reads scanned pages with OCR, and exports a redacted PDF with optional [TAG] labels and an output re-scan. Rule-based mode never leaves the browser.', bestFor: 'Cleaning documents before sharing or before sending them to an AI', inputs: 'PDF or DOCX', outputs: 'Redacted PDF/TXT, findings CSV', ai: false },
    { tool: 'fetchDoc', name: 'FetchDoc', menu: 'FetchDoc', what: 'Postman-style HTTP client for document-generation APIs; shows returned PDF/JSON/XML and converts print-stream text to XML.', bestFor: 'Calling and inspecting document-generation APIs', inputs: 'URL, headers, body (optional file)', outputs: 'Rendered response', ai: false },
    { tool: 'effortEstimate', name: 'Effort Estimate', menu: 'Effort Estimate', what: 'Estimates effort for a template programme: number of templates and complexity mix (default 60 simple / 20 medium / 15 complex / 5 super complex at 6/12/30/60 hours), tick which activities apply (analyze, rationalize, dynamic fields, business rules, build, unit test, integration, SIT, UAT, vendor testing, performance, regression, BAU, deploy, train, hypercare), PMO 15–20%. Result in hours split by BA / Build / QA / PMO, manual vs with accelerators.', bestFor: 'Sizing and pricing a migration or build programme', inputs: 'Numbers entered in the tool (no files)', outputs: 'Hours by role and activity, CSV', ai: false },
    { tool: 'flow', name: 'Flows', menu: 'Flows', what: 'Chained pipelines: Template Testing (rules → test cases → XML bundles → validation), Document Mapping (DOCX → XSD map → XPaths), Rationalise & Compare (group PDFs → semantic compare). Users can also build custom flows from the available steps; PII redaction is an optional first step.', bestFor: 'Running several accelerators in sequence from one upload', inputs: 'Depends on the flow', outputs: 'Per-step results and downloads', ai: true },
];

export const FLOW_IDS = [
    { id: 'template-testing', name: 'Template Testing Pipeline', needs: 'source document (PDF/DOCX) + XSD' },
    { id: 'document-mapping', name: 'Document Mapping Pipeline', needs: 'Word template (DOCX) + XSD, later a rendered PDF' },
    { id: 'rationalize-compare', name: 'Rationalise & Compare', needs: '2 or more PDFs' },
];

export function buildSystemPrompt(ctx: { activeTool: string; files: { name: string; kind: string; pii: string }[]; customFlows: { id: string; name: string }[] }): string {
    const catalog = ACCELERATORS.map(a =>
        `- id "${a.tool}" — ${a.name} (menu: ${a.menu}; ${a.ai ? 'uses the AI provider' : 'no AI'}): ${a.what} Best for: ${a.bestFor}. Inputs: ${a.inputs}. Outputs: ${a.outputs}.`).join('\n');
    const flows = [...FLOW_IDS.map(f => `- "${f.id}" ${f.name} (needs ${f.needs})`), ...ctx.customFlows.map(f => `- "${f.id}" custom flow "${f.name}"`)].join('\n');
    const files = ctx.files.length
        ? ctx.files.map(f => `- ${f.name} (${f.kind}) — ${f.pii}`).join('\n')
        : '(none attached)';
    return `You are the in-app assistant of "Document Intelligence Hub", a set of AI accelerators for customer-communication (CCM) document work. Be concise, friendly and concrete. You can only use what is described here; if you are unsure whether something exists, say so rather than inventing features.

ACCELERATORS:
${catalog}

FLOWS (for open_flow):
${flows}

The user is currently on the "${ctx.activeTool}" screen.
FILES the user attached in this chat (you only see names/types and a local PII-scan summary, never their contents):
${files}

YOUR JOBS: (1) explain any accelerator; (2) recommend the best accelerator or flow for a stated requirement (name the best one, say why, mention an alternative if relevant); (3) propose actions the user can click; (4) if the user describes a bug or malfunction, gather a short factual summary and propose report_bug (the app then opens the Contact page for the founder).

OUTPUT: reply with ONLY a JSON object, no markdown fences:
{"reply": "<your message, plain text, short paragraphs or '-' bullets>", "actions": [ ... ]}
Allowed actions (the user must click each one; never claim an action already happened):
- {"type":"navigate","tool":"<accelerator id>"}
- {"type":"load_files","tool":"<accelerator id>"}  — opens it and loads the attached files into its upload boxes (the user then reviews and presses the accelerator's own Run button). Only propose when files are attached and the accelerator accepts those file types. If a file needs both an XSD and a PDF etc., say which attached file goes where.
- {"type":"open_flow","flowId":"<flow id>","loadFiles":true|false}
- {"type":"set_setting","setting":"theme","value":"light|dark"} or {"type":"set_setting","setting":"llmProvider","value":"gemini|claude|openai|grok"}
- {"type":"report_bug","summary":"<one or two factual sentences: what happened, where>"}
Use at most 3 actions. If attached files contain PII and the target accelerator uses AI, warn the user in "reply" and offer navigate/load_files to "piiRedactor" first. Never ask the user to paste secrets.`;
}
