// PII Detector & Redactor — browser-side OCR (tesseract.js). Used only by components/PiiRedactor.tsx.
//
// The engine, worker and English language data are downloaded on first use from the tesseract.js
// CDN defaults (jsdelivr), then cached by the browser. The page image itself never leaves the browser.
// tesseract.js is imported lazily so it is not part of the main bundle.

import type { PositionedItem } from './piiDetectionService';

type OcrWorker = {
    recognize: (image: any, options?: any, output?: any) => Promise<{ data: { blocks: any[] | null; text: string } }>;
    terminate: () => Promise<any>;
};

let workerPromise: Promise<OcrWorker> | null = null;

function getWorker(): Promise<OcrWorker> {
    if (!workerPromise) {
        workerPromise = import('tesseract.js')
            .then(m => m.createWorker('eng') as unknown as Promise<OcrWorker>)
            .catch(e => { workerPromise = null; throw e; });
    }
    return workerPromise;
}

export async function disposeOcr(): Promise<void> {
    const p = workerPromise;
    workerPromise = null;
    if (p) { try { await (await p).terminate(); } catch { /* ignore */ } }
}

/**
 * OCR a canvas. `scale` is canvas pixels per PDF point, so word boxes come back in PDF points
 * (top-left origin) as PositionedItems that feed the same reading-order assembly as real text.
 */
export async function ocrCanvas(canvas: HTMLCanvasElement, scale: number): Promise<{ items: PositionedItem[]; text: string }> {
    const worker = await getWorker();
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    const items: PositionedItem[] = [];
    for (const b of data.blocks ?? [])
        for (const p of b.paragraphs ?? [])
            for (const l of p.lines ?? [])
                for (const w of l.words ?? []) {
                    const str = String(w.text ?? '').trim();
                    if (!str || (typeof w.confidence === 'number' && w.confidence < 30)) continue;
                    const { x0, y0, x1, y1 } = w.bbox;
                    const h = Math.max(1, (y1 - y0) / scale);
                    // PositionedItem.y is the text baseline; redaction boxes start 0.85·h above it.
                    items.push({ str, x: x0 / scale, y: y0 / scale + h * 0.85, w: (x1 - x0) / scale, h });
                }
    return { items, text: data.text ?? '' };
}
