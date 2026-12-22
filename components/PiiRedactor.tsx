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
import { PII_CATEGORIES, PiiCategoryId, findPii, maskValue } from '../services/piiDetectionService';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/pdf.worker.min.mjs';

const PREVIEW_SCALE = 1.3;
const REDACT_SCALE = 2.5;
const PAD = 1.5; // points of padding around each redaction box

interface Rect { x: number; y: number; w: number; h: number }  // PDF points, origin top-left
interface Seg { start: number; end: number; x: number; y: number; w: number; h: number }
interface PageModel { text: string; segs: Seg[]; width: number; height: number }
interface Finding { id: string; page: number; category: PiiCategoryId; text: string; rects: Rect[]; include: boolean }

const CAT_LABEL = Object.fromEntries(PII_CATEGORIES.map(c => [c.id, c.label])) as Record<PiiCategoryId, string>;

async function buildPdfModels(pdf: pdfjsLib.PDFDocumentProxy): Promise<PageModel[]> {
    const models: PageModel[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        let text = '';
        const segs: Seg[] = [];
        let prev: Seg | null = null;
        for (const it of content.items as any[]) {
            if (!('str' in it) || !it.str || !it.str.trim()) continue;
            const tr = pdfjsLib.Util.transform(vp.transform, it.transform);
            const h = Math.hypot(tr[2], tr[3]) || 10;
            const seg: Seg = { start: 0, end: 0, x: tr[4], y: tr[5], w: it.width || 0, h };
            let sep = '';
            if (prev) {
                const sameLine = Math.abs(seg.y - prev.y) < Math.max(2, h * 0.5);
                sep = !sameLine ? '\n' : (seg.x - (prev.x + prev.w) > h * 0.2 ? ' ' : '');
            }
            text += sep;
            seg.start = text.length;
            text += it.str;
            seg.end = text.length;
            segs.push(seg);
            prev = seg;
        }
        models.push({ text, segs, width: vp.width, height: vp.height });
    }
    return models;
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

    const pdfRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);

    const customTerms = useMemo(() => customInput.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean), [customInput]);

    // Detection re-runs instantly when categories / custom terms change (page models are cached).
    const findings: Finding[] = useMemo(() => {
        if (!models) return [];
        const out: Finding[] = [];
        models.forEach((m, i) => {
            for (const hit of findPii(m.text, enabled, customTerms)) {
                const id = `${i}:${hit.start}`;
                out.push({
                    id, page: i + 1, category: hit.category, text: hit.text,
                    rects: isPdf ? rectsFor(m, hit.start, hit.end) : [],
                    include: !excluded.has(id),
                });
            }
        });
        return out;
    }, [models, enabled, customTerms, excluded, isPdf]);

    const counts = useMemo(() => {
        const c: Partial<Record<PiiCategoryId, number>> = {};
        for (const f of findings) c[f.category] = (c[f.category] ?? 0) + 1;
        return c;
    }, [findings]);

    const included = findings.filter(f => f.include);

    // ── Load file ────────────────────────────────────────────────────────────
    const handleFile = useCallback(async (f: File | null) => {
        if (!f) return;
        setFile(f); setModels(null); setError(''); setExcluded(new Set()); setPageNum(1); setLoading(true);
        pdfRef.current?.destroy(); pdfRef.current = null;
        try {
            if (/\.pdf$/i.test(f.name)) {
                setIsPdf(true);
                const pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise;
                pdfRef.current = pdf;
                const m = await buildPdfModels(pdf);
                if (m.every(p => p.text.trim() === '')) setError('No selectable text found. Scanned/image-only PDFs need OCR first — this tool cannot detect PII in images.');
                setModels(m);
            } else {
                setIsPdf(false);
                const { value } = await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() });
                setModels([{ text: value, segs: [], width: 0, height: 0 }]);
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

    const toggleCategory = (id: PiiCategoryId) => setEnabled(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    const toggleFinding = (id: string) => setExcluded(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
    const setCategoryInclusion = (cat: PiiCategoryId, on: boolean) => setExcluded(prev => {
        const n = new Set(prev);
        for (const f of findings) if (f.category === cat) on ? n.delete(f.id) : n.add(f.id);
        return n;
    });

    // ── Outputs ──────────────────────────────────────────────────────────────
    const baseName = file?.name.replace(/\.(pdf|docx)$/i, '') ?? 'document';

    const reportRows = () => findings.map(f => ({
        category: CAT_LABEL[f.category], page: isPdf ? f.page : '', value: maskValue(f.text), redacted: f.include ? 'Yes' : 'No',
    }));

    const downloadReport = () => {
        const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const csv = [['Category', 'Page', 'Value (masked)', 'Redacted'].map(esc).join(','),
            ...reportRows().map(r => [r.category, r.page, r.value, r.redacted].map(esc).join(','))].join('\r\n');
        download(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }), `${baseName}-pii-report.csv`);
    };

    const redactPdf = async () => {
        const pdf = pdfRef.current;
        if (!pdf || !models) return;
        setBusy('Redacting page 1…');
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
                }
                const jpg = await new Promise<Blob>((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('Canvas export failed')), 'image/jpeg', 0.9));
                const img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
                const pg = out.addPage([vp1.width, vp1.height]);
                pg.drawImage(img, { x: 0, y: 0, width: vp1.width, height: vp1.height });
                canvas.width = canvas.height = 0;
            }
            const bytes = await out.save();
            download(new Blob([bytes], { type: 'application/pdf' }), `${baseName}-redacted.pdf`);
        } catch (e: any) {
            setError(e?.message ?? 'Redaction failed.');
        } finally {
            setBusy(null);
        }
    };

    const downloadRedactedText = () => {
        if (!models) return;
        let text = models[0].text;
        const hits = findings.filter(f => f.include).map(f => {
            const start = Number(f.id.split(':')[1]);
            return { start, end: start + f.text.length };
        }).sort((a, b) => b.start - a.start);
        for (const h of hits) text = text.slice(0, h.start) + '[REDACTED]' + text.slice(h.end);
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
                        Find personal and sensitive data in a PDF or DOCX and produce a redacted PDF. Runs entirely in your browser — the document is never uploaded and no AI is used.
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
                        <button onClick={() => { setFile(null); setModels(null); setError(''); pdfRef.current?.destroy(); pdfRef.current = null; }} className="text-xs text-indigo-500 hover:underline">Change</button>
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
                    <p className="text-xs text-slate-400">Person names and free-form addresses can't be detected reliably without AI; use “Person name (labelled)” and Custom terms for known values, and review the preview before sharing.</p>
                </div>
            </div>

            {loading && <p className="text-sm text-slate-500">Reading document…</p>}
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
