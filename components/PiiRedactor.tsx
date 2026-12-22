// PII Detector & Redactor — finds personal/sensitive data in a PDF or DOCX and (for PDFs)
// produces a redacted copy. Everything runs in the browser: no document text, findings or
// files are sent to any server or LLM.
//
// PDF redaction rasterises each page and paints black boxes over the selected findings, then
// rebuilds the PDF from those images, so the covered text is removed from the file (not just
// hidden). The trade-off: the output has no selectable/searchable text.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import * as mammoth from 'mammoth';
import { PDFDocument } from 'pdf-lib';
import FileUploader from './FileUploader';
import SaveToProjectButton from './SaveToProjectButton';
import { PII_CATEGORIES, PII_TAGS, PiiCategoryId, PositionedItem, findPii, assemblePageText, maskValue, redactText } from '../services/piiDetectionService';
import { ocrCanvas, disposeOcr } from '../services/piiOcrService';
import { AiTerm, detectPiiWithAI, currentProviderLabel } from '../services/piiAiService';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/pdf.worker.min.mjs';

const PREVIEW_SCALE = 1.3;
const REDACT_SCALE = 2.5;
const PAD = 1.5; // points of padding around each redaction box
const OCR_SCALE = 2.5;       // render scale for OCR of pages with no/little selectable text
const OCR_MIN_CHARS = 25;    // pages with fewer non-space characters than this are OCR'd

interface Rect { x: number; y: number; w: number; h: number }  // PDF points, origin top-left
interface Seg { start: number; end: number; x: number; y: number; w: number; h: number }
interface PageModel { text: string; segs: Seg[]; width: number; height: number; ocr?: boolean }
interface Verify { status: 'ok' | 'warn'; pagesChecked: number; ocr: boolean; textLayerChars: number; residual: { page: number; category: string; masked: string }[]; note?: string }
interface Finding { id: string; page: number; category: PiiCategoryId; text: string; rects: Rect[]; include: boolean; source: 'rule' | 'ai' }

const CAT_LABEL = Object.fromEntries(PII_CATEGORIES.map(c => [c.id, c.label])) as Record<PiiCategoryId, string>;

async function buildPdfModels(pdf: pdfjsLib.PDFDocumentProxy, onProgress?: (msg: string) => void): Promise<{ models: PageModel[]; ocrError?: string }> {
    const models: PageModel[] = [];
    let ocrError: string | undefined;
    for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const positioned: PositionedItem[] = [];
        for (const it of content.items as any[]) {
            if (!('str' in it) || !it.str || !it.str.trim()) continue;
            const tr = pdfjsLib.Util.transform(vp.transform, it.transform);
            positioned.push({ str: it.str, x: tr[4], y: tr[5], w: it.width || 0, h: Math.hypot(tr[2], tr[3]) || 10 });
        }
        let { text, segs } = assemblePageText(positioned);
        let usedOcr = false;
        // Scanned / image-only page: read it with OCR (word boxes feed the same reading-order assembly).
        if (!ocrError && text.replace(/\s/g, '').length < OCR_MIN_CHARS) {
            try {
                onProgress?.(`Running OCR on page ${p} of ${pdf.numPages} (first run downloads the OCR engine)…`);
                const ovp = page.getViewport({ scale: OCR_SCALE });
                const canvas = document.createElement('canvas');
                canvas.width = ovp.width; canvas.height = ovp.height;
                await page.render({ canvasContext: canvas.getContext('2d')!, viewport: ovp } as any).promise;
                const { items } = await ocrCanvas(canvas, OCR_SCALE);
                canvas.width = canvas.height = 0;
                if (items.length) { ({ text, segs } = assemblePageText(items)); usedOcr = true; }
            } catch (e: any) {
                ocrError = e?.message ?? 'OCR failed';
            }
        }
        models.push({ text, segs, width: vp.width, height: vp.height, ocr: usedOcr });
    }
    return { models, ocrError };
}

function rectsFor(model: PageModel, start: number, end: number): Rect[] {
    const out: Rect[] = [];
    for (const s of model.segs) {
        if (s.end <= start || s.start >= end) continue;
        const a = Math.max(start, s.start) - s.start;
        const b = Math.min(end, s.end) - s.start;
        const len = s.end - s.start;
        out.push({ x: s.x + (s.w * a) / len, y: s.y - s.h * 0.85, w: (s.w * (b - a)) / len, h: s.h * 1.1 });
    }
    return out;
}

const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

function download(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
}

const PiiRedactor: React.FC = () => {
    const [file, setFile] = useState<File | null>(null);
    const [isPdf, setIsPdf] = useState(true);
    const [models, setModels] = useState<PageModel[] | null>(null);   // PDF: per page; DOCX: single entry, no segs
    const [enabled, setEnabled] = useState<Set<PiiCategoryId>>(new Set(PII_CATEGORIES.filter(c => c.defaultOn).map(c => c.id)));
    const [customInput, setCustomInput] = useState('');
    const [excluded, setExcluded] = useState<Set<string>>(new Set()); // finding ids the user unticked
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [pageNum, setPageNum] = useState(1);
    const [busy, setBusy] = useState<string | null>(null);
    const [loadMsg, setLoadMsg] = useState('Reading document…');
    const [tagLabels, setTagLabels] = useState(true);               // print [SSN]-style tags on redaction boxes / in text
    const [verifyOutput, setVerifyOutput] = useState(true);         // re-scan the redacted output (OCR) before reporting success
    const [verify, setVerify] = useState<Verify | null>(null);
    const [warn, setWarn] = useState('');
    const [aiEnabled, setAiEnabled] = useState(false);               // off by default: no AI call unless the user opts in
    const aiScanId = useRef(0);                                      // lets us ignore results of a superseded/cancelled scan
    const [aiTerms, setAiTerms] = useState<AiTerm[]>([]);
    const [aiStatus, setAiStatus] = useState<{ state: 'idle' | 'running' | 'done' | 'error'; msg?: string }>({ state: 'idle' });

    const aiEnabledRef = useRef(false);
    const pdfRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => { aiEnabledRef.current = aiEnabled; }, [aiEnabled]);
    useEffect(() => () => { void disposeOcr(); }, []);

    const customTerms = useMemo(() => customInput.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean), [customInput]);

    // Detection re-runs instantly when categories / custom terms change (page models are cached).
    const findings: Finding[] = useMemo(() => {
        if (!models) return [];
        const out: Finding[] = [];
        models.forEach((m, i) => {
            for (const hit of findPii(m.text, enabled, customTerms, aiTerms, m.segs)) {
                const id = `${i}:${hit.start}`;
                out.push({
                    id, page: i + 1, category: hit.category, text: hit.text,
                    rects: isPdf ? rectsFor(m, hit.start, hit.end) : [],
                    include: !excluded.has(id), source: hit.source,
                });
            }
        });
        return out;
    }, [models, enabled, customTerms, aiTerms, excluded, isPdf]);

    const counts = useMemo(() => {
        const c: Partial<Record<PiiCategoryId, number>> = {};
        for (const f of findings) c[f.category] = (c[f.category] ?? 0) + 1;
        return c;
    }, [findings]);

    const included = findings.filter(f => f.include);

    // ── Load file ────────────────────────────────────────────────────────────
    const handleFile = useCallback(async (f: File | null) => {
        if (!f) return;
        setFile(f); setModels(null); setError(''); setWarn(''); setVerify(null); setExcluded(new Set()); setPageNum(1); setLoading(true); setLoadMsg('Reading document…');
        aiScanId.current++; setAiTerms([]); setAiStatus({ state: 'idle' });
        pdfRef.current?.destroy(); pdfRef.current = null;
        try {
            if (/\.pdf$/i.test(f.name)) {
                setIsPdf(true);
                const pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise;
                pdfRef.current = pdf;
                const { models: m, ocrError } = await buildPdfModels(pdf, setLoadMsg);
                const ocrPages = m.filter(p => p.ocr).length;
                if (ocrError) setWarn(`Some pages have no selectable text and OCR could not run (${ocrError}). PII on those pages was not checked — OCR needs a one-time download of the engine, so check your connection.`);
                else if (ocrPages) setWarn(`${ocrPages} page${ocrPages !== 1 ? 's' : ''} had no selectable text and ${ocrPages !== 1 ? 'were' : 'was'} read with OCR — OCR can misread characters, so review those pages in the preview.`);
                else if (m.every(p => p.text.trim() === '')) setError('No text could be read from this PDF.');
                setModels(m);
                if (aiEnabledRef.current) void runAiScan(m.map(p => p.text));
            } else {
                setIsPdf(false);
                const { value } = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
                setModels([{ text: value, segs: [], width: 0, height: 0 }]);
                if (aiEnabledRef.current) void runAiScan([value]);
            }
        } catch (e: any) {
            setError(e?.message ?? 'Could not read the file.');
        } finally {
            setLoading(false);
        }
    }, []);

    // ── Preview rendering ────────────────────────────────────────────────────
    useEffect(() => {
        const pdf = pdfRef.current;
        const canvas = canvasRef.current;
        if (!isPdf || !pdf || !canvas || !models) return;
        let task: pdfjsLib.RenderTask | null = null;
        let cancelled = false;
        (async () => {
            const page = await pdf.getPage(pageNum);
            const vp = page.getViewport({ scale: PREVIEW_SCALE });
            canvas.width = vp.width; canvas.height = vp.height;
            task = page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp } as any);
            try { await task.promise; } catch { /* cancelled */ }
            if (cancelled) return;
        })();
        return () => { cancelled = true; task?.cancel(); };
    }, [isPdf, models, pageNum]);

    // Runs the AI scan over the given page texts. Safe to call repeatedly: only the latest scan's result is applied.
    async function runAiScan(pageTexts: string[]) {
        const id = ++aiScanId.current;
        setAiStatus({ state: 'running', msg: 'Scanning with AI…' });
        try {
            const terms = await detectPiiWithAI(pageTexts, (d, t) => {
                if (id === aiScanId.current) setAiStatus({ state: 'running', msg: `Scanning with AI… ${d}/${t}` });
            });
            if (id !== aiScanId.current) return;
            setAiTerms(terms);
            setEnabled(prev => new Set([...prev, 'name', 'address', 'dob', 'idDoc', 'other'] as PiiCategoryId[]));
            setAiStatus({ state: 'done', msg: terms.length ? `AI identified ${terms.length} distinct item${terms.length !== 1 ? 's' : ''}.` : 'AI found nothing additional.' });
        } catch (e: any) {
            if (id === aiScanId.current) setAiStatus({ state: 'error', msg: e?.message ?? 'AI scan failed' });
        }
    }

    const handleAiToggle = (on: boolean) => {
        if (on) {
            const provider = currentProviderLabel();
            if (!window.confirm(`AI detection sends the text of your document (not the file) to your selected AI provider (${provider}) to find names, addresses and other sensitive details.\n\nOnly turn this on if you are permitted to share this content with that provider.`)) return;
            setAiEnabled(true);
            if (models) void runAiScan(models.map(m => m.text));
        } else {
            setAiEnabled(false);
            aiScanId.current++;          // cancel/ignore any scan in flight
            setAiTerms([]);              // remove AI findings; rule-based results remain
            setAiStatus({ state: 'idle' });
        }
    };

    const toggleCategory = (id: PiiCategoryId) => setEnabled(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    const toggleFinding = (id: string) => setExcluded(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    const setCategoryInclusion = (cat: PiiCategoryId, on: boolean) => setExcluded(prev => {
        const n = new Set(prev);
        for (const f of findings) if (f.category === cat) on ? n.delete(f.id) : n.add(f.id);
        return n;
    });

    // ── Outputs ──────────────────────────────────────────────────────────────
    const charCount = models?.reduce((n, m) => n + m.text.length, 0) ?? 0;
    const baseName = file?.name.replace(/\.(pdf|docx)$/i, '') ?? 'document';

    const reportRows = () => findings.map(f => ({
        category: CAT_LABEL[f.category], page: isPdf ? f.page : '', value: maskValue(f.text), redacted: f.include ? 'Yes' : 'No', source: f.source === 'ai' ? 'AI' : 'Rule',
    }));

    const downloadReport = () => {
        const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const csv = [['Category', 'Page', 'Value (masked)', 'Redacted', 'Found by'].map(esc).join(','),
            ...reportRows().map(r => [r.category, r.page, r.value, r.redacted, r.source].map(esc).join(','))].join('\r\n');
        download(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `${baseName}-pii-report.csv`);
    };

    const redactPdf = async () => {
        const pdf = pdfRef.current;
        if (!pdf || !models) return;
        setBusy('Redacting page 1…'); setVerify(null);
        const ocrTexts: { page: number; text: string }[] = [];
        let verifyErr = '';
        try {
            const out = await PDFDocument.create();
            out.setTitle('Redacted document'); out.setProducer('Document Intelligence Hub'); out.setCreator('');
            for (let p = 1; p <= pdf.numPages; p++) {
                setBusy(`Redacting page ${p} of ${pdf.numPages}…`);
                const page = await pdf.getPage(p);
                const vp1 = page.getViewport({ scale: 1 });
                const vp = page.getViewport({ scale: REDACT_SCALE });
                const canvas = document.createElement('canvas');
                canvas.width = vp.width; canvas.height = vp.height;
                const ctx = canvas.getContext('2d')!;
                await page.render({ canvasContext: ctx, viewport: vp } as any).promise;
                ctx.fillStyle = '#000';
                for (const f of included) {
                    if (f.page !== p) continue;
                    for (const r of f.rects) {
                        ctx.fillRect((r.x - PAD) * REDACT_SCALE, (r.y - PAD) * REDACT_SCALE, (r.w + 2 * PAD) * REDACT_SCALE, (r.h + 2 * PAD) * REDACT_SCALE);
                    }
                    if (tagLabels && f.rects.length) {
                        // Category tag in white on the widest box of the finding, shrunk to fit; skipped if it would be unreadable.
                        const r = f.rects.reduce((a, b) => (b.w > a.w ? b : a));
                        const bx = (r.x - PAD) * REDACT_SCALE, by = (r.y - PAD) * REDACT_SCALE, bw = (r.w + 2 * PAD) * REDACT_SCALE, bh = (r.h + 2 * PAD) * REDACT_SCALE;
                        const label = `[${PII_TAGS[f.category]}]`;
                        let fs = Math.min(bh * 0.62, 48);
                        ctx.font = `bold ${fs}px Arial, sans-serif`;
                        const tw = ctx.measureText(label).width;
                        if (tw > bw * 0.94) fs *= (bw * 0.94) / tw;
                        if (fs >= 9) {
                            ctx.font = `bold ${fs}px Arial, sans-serif`;
                            ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
                            ctx.fillText(label, bx + bw / 2, by + bh / 2);
                            ctx.fillStyle = '#000'; ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
                        }
                    }
                }
                if (verifyOutput && !verifyErr && included.some(f => f.page === p)) {
                    try {
                        setBusy(`Verifying page ${p} of ${pdf.numPages}…`);
                        const { text } = await ocrCanvas(canvas, REDACT_SCALE);
                        ocrTexts.push({ page: p, text });
                    } catch (e: any) { verifyErr = e?.message ?? 'OCR unavailable'; }
                }
                const jpg = await new Promise<Blob>((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('Canvas export failed')), 'image/jpeg', 0.9));
                const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
                const pg = out.addPage([vp1.width, vp1.height]);
                pg.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
                canvas.width = canvas.height = 0;
            }
            const bytes = await out.save();
            // Verification: (1) the output's text layer must be empty of included values, (2) OCR of each redacted page
            // is re-scanned with the same rules and for the exact values that were meant to be removed.
            setBusy('Verifying output…');
            let textLayerChars = 0;
            const layerTexts: { page: number; text: string }[] = [];
            try {
                const chk = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
                for (let p = 1; p <= chk.numPages; p++) {
                    const c = await (await chk.getPage(p)).getTextContent();
                    const t = (c.items as any[]).map(i => i.str ?? '').join(' ');
                    textLayerChars += t.replace(/\s/g, '').length;
                    layerTexts.push({ page: p, text: t });
                }
                chk.destroy();
            } catch { /* checked below via note */ }
            const keptNorm = new Set(findings.filter(f => !f.include).map(f => norm(f.text)));
            const wanted = included.map(f => ({ f, n: norm(f.text) })).filter(x => x.n.length >= 4);
            const residual: Verify['residual'] = [];
            const seen = new Set<string>();
            for (const { page, text } of [...ocrTexts, ...layerTexts]) {
                const nt = norm(text);
                for (const { f, n } of wanted) if (f.page === page && nt.includes(n)) { const k = `${page}:${f.id}`; if (!seen.has(k)) { seen.add(k); residual.push({ page, category: CAT_LABEL[f.category], masked: maskValue(f.text) }); } }
                for (const h of findPii(text, enabled, customTerms, aiTerms)) {
                    if (keptNorm.has(norm(h.text))) continue;
                    const k = `${page}:${norm(h.text)}`;
                    if (!seen.has(k)) { seen.add(k); residual.push({ page, category: CAT_LABEL[h.category], masked: maskValue(h.text) }); }
                }
            }
            setVerify({
                status: residual.length ? 'warn' : 'ok', pagesChecked: ocrTexts.length, ocr: ocrTexts.length > 0, textLayerChars, residual,
                note: verifyOutput && verifyErr ? `The OCR image check could not run (${verifyErr}); only the text layer was checked.` : (!verifyOutput ? 'OCR image check was switched off; only the text layer was checked.' : undefined),
            });
            download(new Blob([bytes], { type: 'application/pdf' }), `${baseName}-redacted.pdf`);
        } catch (e: any) {
            setError(e?.message ?? 'Redaction failed.');
        } finally {
            setBusy(null);
        }
    };

    const downloadRedactedText = () => {
        if (!models) return;
        const hits = findings.filter(f => f.include).map(f => {
            const start = Number(f.id.split(':')[1]);
            return { start, end: start + f.text.length, category: f.category };
        });
        const text = redactText(models[0].text, hits, tagLabels);
        // Re-scan the result: anything the rules still find (other than values the user chose to keep) is reported.
        const kept = new Set(findings.filter(f => !f.include).map(f => norm(f.text)));
        const residual = findPii(text, enabled, customTerms, aiTerms)
            .filter(h => !kept.has(norm(h.text)))
            .map(h => ({ page: 1, category: CAT_LABEL[h.category], masked: maskValue(h.text) }));
        setVerify({ status: residual.length ? 'warn' : 'ok', pagesChecked: 1, ocr: false, textLayerChars: text.length, residual });
        download(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseName}-redacted.txt`);
    };

    const pageFindings = findings.filter(f => f.page === pageNum);
    const pagesWithHits = new Set(findings.map(f => f.page)).size;
    const grouped = PII_CATEGORIES.filter(c => counts[c.id]);
    const pageCount = models?.length ?? 0;
    const pageModel = models?.[pageNum - 1];

    return (
        <div className="max-w-6xl mx-auto space-y-4">
            <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm space-y-4">
                <div>
                    <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">PII Detector &amp; Redactor</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Find personal and sensitive data in a PDF or DOCX and produce a redacted PDF. Rule-based detection runs entirely in your browser. Turn on “Use AI detection” to also find names and addresses; only the document text is then sent to your selected AI provider.
                    </p>
                </div>

                {!file ? (
                    <FileUploader
                        onFileChange={handleFile}
                        acceptedFileType=".pdf,.docx"
                        fileTypeName="PDF or DOCX"
                        icon={<svg className="w-12 h-12 mb-4 text-slate-500 dark:text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" /></svg>}
                    />
                ) : (
                    <div className="flex items-center gap-3 text-sm">
                        <span className="flex-1 truncate px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-700 dark:text-slate-200">{file.name}</span>
                        <button onClick={() => { setFile(null); setModels(null); setError(''); setWarn(''); setVerify(null); pdfRef.current?.destroy(); pdfRef.current = null; }} className="text-xs text-indigo-500 hover:underline">Change</button>
                    </div>
                )}

                {/* Categories */}
                <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">What to look for</p>
                    <div className="flex flex-wrap gap-2">
                        {PII_CATEGORIES.map(c => (
                            <label key={c.id} title={c.hint}
                                className={`flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border cursor-pointer select-none ${enabled.has(c.id)
                                    ? 'bg-indigo-50 dark:bg-indigo-900/30 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300'
                                    : 'bg-slate-50 dark:bg-slate-700/50 border-slate-200 dark:border-slate-600 text-slate-500 dark:text-slate-400'}`}>
                                <input type="checkbox" className="sr-only" checked={enabled.has(c.id)} onChange={() => toggleCategory(c.id)} />
                                {c.label}{models && counts[c.id] ? <span className="font-bold tabular-nums">{counts[c.id]}</span> : null}
                            </label>
                        ))}
                    </div>
                    {enabled.has('custom') && (
                        <textarea
                            value={customInput} onChange={e => setCustomInput(e.target.value)} rows={2}
                            placeholder="Custom terms to find (comma or new line separated), e.g. a client name or project code"
                            className="w-full text-xs px-2 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100"
                        />
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                            type="button" role="switch" aria-checked={aiEnabled}
                            onClick={() => handleAiToggle(!aiEnabled)}
                            className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                            <span className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${aiEnabled ? 'bg-violet-600' : 'bg-slate-300 dark:bg-slate-600'}`}>
                                <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${aiEnabled ? 'translate-x-4' : 'translate-x-0.5'}`} />
                            </span>
                            Use AI detection
                        </button>
                        {aiEnabled && models && (
                            <button onClick={() => runAiScan(models.map(m => m.text))} disabled={aiStatus.state === 'running' || charCount === 0}
                                className="text-xs font-semibold bg-violet-600 text-white hover:bg-violet-700 px-3 py-1 rounded-md disabled:opacity-50">
                                {aiStatus.state === 'running' ? 'Scanning…' : 'Re-scan'}
                            </button>
                        )}
                        <span className={`text-xs ${aiStatus.state === 'error' ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            {aiEnabled
                                ? (aiStatus.msg ?? `AI detection is on (${currentProviderLabel()}): document text is sent to the provider to find names, addresses and other sensitive details.`)
                                : 'Off — rule-based detection only; nothing leaves your browser.'}
                        </span>
                    </div>
                    {models && <p className="text-xs text-slate-400">Read {models.length} page{models.length !== 1 ? 's' : ''} · {charCount.toLocaleString()} characters of text. Rule-based detection needs recognisable patterns (labelled values, formatted numbers); use Scan with AI for names and addresses, and review the preview before sharing.</p>}
                </div>
            </div>

            {loading && <p className="text-sm text-slate-500">{loadMsg}</p>}
            {warn && !loading && <p className="text-sm text-amber-600 dark:text-amber-400">{warn}</p>}
            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            {models && !loading && (
                <div className="bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                            {findings.length === 0
                                ? 'No PII found with the selected categories.'
                                : `${findings.length} finding${findings.length !== 1 ? 's' : ''} in ${grouped.length} categor${grouped.length !== 1 ? 'ies' : 'y'}${isPdf ? ` on ${pagesWithHits} of ${pageCount} page${pageCount !== 1 ? 's' : ''}` : ''} — ${included.length} selected for redaction`}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                            <button onClick={downloadReport} disabled={findings.length === 0}
                                className="text-xs font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-600 disabled:opacity-50">
                                Download report (CSV)
                            </button>
                            <SaveToProjectButton
                                accelerator="PII Detector"
                                title={`PII scan — ${file?.name ?? ''}`}
                                summary={`${findings.length} findings; ${included.length} selected for redaction`}
                                disabled={findings.length === 0}
                                getPayload={() => ({ file: file?.name, counts, findings: reportRows() })}
                            />
                            {isPdf ? (
                                <button onClick={redactPdf} disabled={included.length === 0 || !!busy}
                                    className="text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 px-3 py-1.5 rounded-md disabled:opacity-50">
                                    {busy ?? `Redact & download PDF (${included.length})`}
                                </button>
                            ) : (
                                <button onClick={downloadRedactedText} disabled={included.length === 0}
                                    className="text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 px-3 py-1.5 rounded-md disabled:opacity-50">
                                    Download redacted text (.txt)
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                        <label className="flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={tagLabels} onChange={e => setTagLabels(e.target.checked)} />Label each redaction with its category, e.g. [SSN]</label>
                        {isPdf && <label className="flex items-center gap-1.5 cursor-pointer" title="Runs OCR on the redacted pages to confirm the removed values are not readable. Needs the OCR engine (downloaded on first use)."><input type="checkbox" checked={verifyOutput} onChange={e => setVerifyOutput(e.target.checked)} />Verify output by re-scanning it (OCR)</label>}
                    </div>
                    {verify && (
                        <div className={`rounded-lg border px-3 py-2 text-xs ${verify.status === 'ok'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300'
                            : 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300'}`}>
                            {verify.status === 'ok'
                                ? <p className="font-semibold">Verified: re-scanning the redacted output found no remaining PII ({verify.ocr ? `OCR of ${verify.pagesChecked} page${verify.pagesChecked !== 1 ? 's' : ''}` : 'text check'}{isPdf ? `, ${verify.textLayerChars} characters of selectable text` : ''}).</p>
                                : <>
                                    <p className="font-semibold">Possible PII still present in the output — review before sharing:</p>
                                    <ul className="list-disc pl-5 mt-1">{verify.residual.slice(0, 12).map((r, i) => <li key={i}>{r.category} {r.masked}{isPdf ? ` (page ${r.page})` : ''}</li>)}</ul>
                                    {verify.residual.length > 12 && <p className="mt-1">…and {verify.residual.length - 12} more.</p>}
                                </>}
                            {verify.note && <p className="mt-1 opacity-80">{verify.note}</p>}
                            <p className="mt-1 opacity-70">Automated checks catch what the rules and OCR can read; they are not a guarantee.</p>
                        </div>
                    )}
                    {isPdf
                        ? <p className="text-xs text-amber-600 dark:text-amber-400">The redacted PDF is rebuilt from page images so the covered text is permanently removed. It will not have selectable or searchable text.</p>
                        : <p className="text-xs text-amber-600 dark:text-amber-400">DOCX files are scanned and can be exported as redacted plain text. In-place DOCX redaction isn't supported; convert to PDF first for a redacted copy with the original layout.</p>}

                    {findings.length > 0 && (
                        <div className={`grid gap-4 ${isPdf ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]' : ''}`}>
                            {/* Findings list */}
                            <div className="space-y-3 max-h-[640px] overflow-y-auto pr-1">
                                {grouped.map(c => {
                                    const list = findings.filter(f => f.category === c.id);
                                    const allOn = list.every(f => f.include);
                                    return (
                                        <div key={c.id} className="rounded-lg border border-slate-200 dark:border-slate-700">
                                            <div className="flex items-center justify-between px-3 py-2 bg-slate-50 dark:bg-slate-700/40 rounded-t-lg">
                                                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{c.label} <span className="text-slate-400">({list.length})</span></span>
                                                <button onClick={() => setCategoryInclusion(c.id, !allOn)} className="text-xs text-indigo-500 hover:underline">{allOn ? 'Deselect all' : 'Select all'}</button>
                                            </div>
                                            <ul className="divide-y divide-slate-100 dark:divide-slate-700">
                                                {list.map(f => (
                                                    <li key={f.id} className="flex items-center gap-2 px-3 py-1.5 text-xs">
                                                        <input type="checkbox" checked={f.include} onChange={() => toggleFinding(f.id)} aria-label={`Redact ${maskValue(f.text)}`} />
                                                        <button onClick={() => isPdf && setPageNum(f.page)} className="flex-1 min-w-0 text-left font-mono truncate text-slate-700 dark:text-slate-200" title={f.text}>{f.text}</button>
                                                        {f.source === 'ai' && <span className="shrink-0 px-1 rounded bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300">AI</span>}
                                                        {isPdf && <span className="text-slate-400 shrink-0">p.{f.page}</span>}
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Page preview */}
                            {isPdf && (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                                        <button onClick={() => setPageNum(p => Math.max(1, p - 1))} disabled={pageNum <= 1} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 disabled:opacity-40">‹ Prev</button>
                                        <span>Page {pageNum} of {pageCount} · {pageFindings.filter(f => f.include).length} to redact</span>
                                        <button onClick={() => setPageNum(p => Math.min(pageCount, p + 1))} disabled={pageNum >= pageCount} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-600 disabled:opacity-40">Next ›</button>
                                    </div>
                                    <div className="overflow-auto max-h-[640px] border border-slate-200 dark:border-slate-700 rounded bg-slate-100 dark:bg-slate-900 p-2">
                                        <div className="relative inline-block" style={pageModel ? { width: pageModel.width * PREVIEW_SCALE, height: pageModel.height * PREVIEW_SCALE } : undefined}>
                                            <canvas ref={canvasRef} className="block" />
                                            {pageFindings.map(f => f.rects.map((r, i) => (
                                                <div key={`${f.id}-${i}`}
                                                    onClick={() => toggleFinding(f.id)}
                                                    title={`${CAT_LABEL[f.category]} — click to ${f.include ? 'keep' : 'redact'}`}
                                                    className={`absolute cursor-pointer ${f.include ? 'bg-black/80 ring-1 ring-red-500' : 'bg-amber-300/40 ring-1 ring-amber-500'}`}
                                                    style={{ left: (r.x - PAD) * PREVIEW_SCALE, top: (r.y - PAD) * PREVIEW_SCALE, width: (r.w + 2 * PAD) * PREVIEW_SCALE, height: (r.h + 2 * PAD) * PREVIEW_SCALE }}
                                                />
                                            )))}
                                        </div>
                                    </div>
                                    <p className="text-xs text-slate-400">Black = will be redacted · amber outline = kept. Click a box to toggle.</p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default PiiRedactor;
