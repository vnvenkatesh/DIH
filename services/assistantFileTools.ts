// Floating assistant — local helpers: PII pre-scan of attached files and loading files into an
// accelerator's upload boxes. Nothing here sends file content anywhere.

import * as pdfjsLib from 'pdfjs-dist';
import * as mammoth from 'mammoth';
import { PII_CATEGORIES, PII_TAGS, PiiCategoryId, PositionedItem, assemblePageText, findPii } from './piiDetectionService';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/pdf.worker.min.mjs';

export interface FileScan {
    name: string;
    kind: string;                       // pdf | docx | other
    pii: Record<string, number> | null; // tag → count; null = could not be scanned
    note: string;                       // human summary, also given to the model
}

const MAX_PAGES = 30;

export async function scanFile(file: File): Promise<FileScan> {
    const lower = file.name.toLowerCase();
    const enabled = new Set<PiiCategoryId>(PII_CATEGORIES.filter(c => c.defaultOn).map(c => c.id));
    const count = (text: string, segs: any[], into: Record<string, number>) => {
        for (const h of findPii(text, enabled, [], [], segs)) into[PII_TAGS[h.category]] = (into[PII_TAGS[h.category]] ?? 0) + 1;
    };
    const summary = (pii: Record<string, number>, extra = '') => {
        const parts = Object.entries(pii).map(([k, v]) => `${k} ×${v}`);
        return parts.length ? `PII found by local rule scan: ${parts.join(', ')}${extra}` : `no PII found by the local rule scan${extra}`;
    };
    try {
        if (lower.endsWith('.pdf')) {
            const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
            const pii: Record<string, number> = {};
            let chars = 0;
            const pages = Math.min(pdf.numPages, MAX_PAGES);
            for (let p = 1; p <= pages; p++) {
                const page = await pdf.getPage(p);
                const vp = page.getViewport({ scale: 1 });
                const content = await page.getTextContent();
                const items: PositionedItem[] = [];
                for (const it of content.items as any[]) {
                    if (!('str' in it) || !it.str || !it.str.trim()) continue;
                    const tr = pdfjsLib.Util.transform(vp.transform, it.transform);
                    items.push({ str: it.str, x: tr[4], y: tr[5], w: it.width || 0, h: Math.hypot(tr[2], tr[3]) || 10 });
                }
                const { text, segs } = assemblePageText(items);
                chars += text.replace(/\s/g, '').length;
                count(text, segs, pii);
            }
            const extra = (chars < 25 ? '; no selectable text (scanned?) so it could not be checked' : '') + (pdf.numPages > pages ? `; only first ${pages} of ${pdf.numPages} pages scanned` : '');
            pdf.destroy();
            return { name: file.name, kind: 'pdf', pii: chars < 25 ? null : pii, note: summary(pii, extra) };
        }
        if (lower.endsWith('.docx')) {
            const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
            const pii: Record<string, number> = {};
            count(value, [], pii);
            return { name: file.name, kind: 'docx', pii, note: summary(pii) };
        }
    } catch { /* fall through */ }
    return { name: file.name, kind: 'other', pii: null, note: 'not scanned for PII (file type not supported by the local scan)' };
}

// ── Loading files into an accelerator ────────────────────────────────────────

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function accepts(accept: string, f: File): boolean {
    const toks = accept.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
    if (!toks.length || toks.includes('*') || toks.includes('*/*')) return true;
    const name = f.name.toLowerCase(), type = (f.type || '').toLowerCase();
    return toks.some(t => t.startsWith('.') ? name.endsWith(t) : t.endsWith('/*') ? type.startsWith(t.slice(0, -1)) : t === type);
}

/**
 * Sets the attached files on the accelerator's own <input type="file"> elements (as if the user picked them),
 * matching each file to the first free input that accepts its type. The tool container is the App wrapper
 * marked data-tool="<id>". Returns how many files were placed.
 */
export async function loadFilesIntoTool(tool: string, files: File[]): Promise<{ placed: number; total: number }> {
    const remaining = [...files];
    const used = new WeakSet<Element>();
    let placed = 0;
    const deadline = Date.now() + 4000;
    while (remaining.length && Date.now() < deadline) {
        const container = document.querySelector(`[data-tool="${tool}"]`);
        const inputs = container ? Array.from(container.querySelectorAll<HTMLInputElement>('input[type="file"]')).filter(i => !used.has(i) && !i.disabled) : [];
        let progressed = false;
        for (const input of inputs) {
            const matches = remaining.filter(f => accepts(input.accept || '', f));
            if (!matches.length) continue;
            const take = input.multiple ? matches : [matches[0]];
            const dt = new DataTransfer();
            take.forEach(f => dt.items.add(f));
            input.files = dt.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
            used.add(input);
            take.forEach(f => remaining.splice(remaining.indexOf(f), 1));
            placed += take.length;
            progressed = true;
            await sleep(250);          // let React re-render; the next uploader may only appear now
            break;
        }
        if (!progressed) await sleep(200);
    }
    return { placed, total: files.length };
}
