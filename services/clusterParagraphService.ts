// Cluster-specific paragraph extraction, repeat detection and keyword tagging.
//
// Deliberately isolated from shared code (types.ts, llmService, ...): the
// Cluster "Repeated Clauses" tab is the only consumer. Everything here is
// client-side and makes no API calls.

import type { ClauseMatch } from '../types';

// ─── Types ────────────────────────────────────────────────────────────────────

export type ClauseTag = 'Legal' | 'Proprietary' | 'Privacy' | 'Financial' | 'Regulatory';
export const CLAUSE_TAGS: ClauseTag[] = ['Legal', 'Proprietary', 'Privacy', 'Financial', 'Regulatory'];

export interface ParagraphClause extends ClauseMatch {
    id: string;
    tags: ClauseTag[];     // empty = General (no tag matched)
    docCount: number;      // distinct documents containing the paragraph
}

// ─── Tunables ─────────────────────────────────────────────────────────────────

export const PARAGRAPH_SIMILARITY = 0.9;  // word-set Jaccard for "near-identical"
const MIN_WORDS = 20;                     // shorter text is a heading/label, not a paragraph
const LENGTH_RATIO_MIN = 0.8;             // cheap pre-check before Jaccard
const TERMINAL_END = /[.;!?)"”’']\s*$/;
const LIST_MARKER = /^\s*(?:[•●▪◦■\-–—]|\(?[a-z0-9]{1,4}[.)]|\d+(?:\.\d+)+\.?)\s+/i;

// ─── Paragraph reconstruction from pdfjs text items ───────────────────────────

interface Line { y: number; h: number; left: number; right: number; text: string }

function median(nums: number[]): number {
    if (nums.length === 0) return 0;
    const s = [...nums].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
}

function buildLines(items: any[]): Line[] {
    const lines: Line[] = [];
    let cur: (Line & { parts: string[] }) | null = null;
    for (const it of items) {
        if (!it || typeof it.str !== 'string') continue;
        const str: string = it.str;
        const tr: number[] = it.transform ?? [1, 0, 0, 1, 0, 0];
        const x = tr[4], y = tr[5];
        const h = Math.abs(it.height || tr[3]) || 10;
        const w = it.width || 0;
        if (!str.trim()) { if (cur) cur.parts.push(' '); continue; }
        if (cur && Math.abs(y - cur.y) <= 0.5 * Math.max(h, cur.h)) {
            cur.parts.push(str);
            cur.right = Math.max(cur.right, x + w);
            cur.left = Math.min(cur.left, x);
        } else {
            if (cur) lines.push({ y: cur.y, h: cur.h, left: cur.left, right: cur.right, text: cur.parts.join(' ').replace(/\s+/g, ' ').trim() });
            cur = { y, h, left: x, right: x + w, text: '', parts: [str] };
        }
    }
    if (cur) lines.push({ y: cur.y, h: cur.h, left: cur.left, right: cur.right, text: cur.parts.join(' ').replace(/\s+/g, ' ').trim() });
    return lines.filter(l => l.text.length > 0);
}

/** Split one page's text items into paragraph strings (original case kept). */
export function extractPageParagraphs(items: any[]): string[] {
    const lines = buildLines(items);
    if (lines.length === 0) return [];

    const gaps: number[] = [];
    for (let i = 1; i < lines.length; i++) {
        const g = lines[i - 1].y - lines[i].y;
        if (g > 0 && g < 3 * Math.max(lines[i].h, lines[i - 1].h)) gaps.push(g);
    }
    const pitch = median(gaps) || median(lines.map(l => l.h)) * 1.2;
    const maxRight = Math.max(...lines.map(l => l.right));

    const paras: string[] = [];
    let buf: string[] = [];
    const flush = () => { if (buf.length) paras.push(joinLines(buf)); buf = []; };

    for (let i = 0; i < lines.length; i++) {
        const cur = lines[i];
        if (i > 0) {
            const prev = lines[i - 1];
            const gap = prev.y - cur.y;
            const newBlock =
                gap > pitch * 1.5 ||                                   // extra vertical space
                gap < -0.5 * cur.h ||                                  // jumped upward (new column/region)
                Math.abs(cur.h - prev.h) > 0.15 * Math.max(cur.h, prev.h) ||  // font-size change
                LIST_MARKER.test(cur.text) ||                          // bullet / numbered item
                (TERMINAL_END.test(prev.text) && prev.right < maxRight * 0.75); // short last line
            if (newBlock) flush();
        }
        buf.push(cur.text);
    }
    flush();
    return paras;
}

function joinLines(lines: string[]): string {
    let out = lines[0];
    for (let i = 1; i < lines.length; i++) {
        const next = lines[i];
        // Re-join words hyphenated across a line break ("agree-" + "ment").
        if (/[a-z]-$/i.test(out) && /^[a-z]/.test(next)) out = out.slice(0, -1) + next;
        else out += ' ' + next;
    }
    return out.replace(/\s+/g, ' ').trim();
}

function wordCount(s: string): number {
    return (s.match(/\S+/g) ?? []).length;
}

function isCompleteParagraph(p: string): boolean {
    if (wordCount(p) < MIN_WORDS) return false;
    if (!TERMINAL_END.test(p)) return false;
    const letters = (p.match(/[a-z]/gi) ?? []).length;
    return letters / p.length >= 0.6; // drop numeric tables / reference blocks
}

/**
 * Combine per-page paragraphs into a document's complete paragraphs.
 * A paragraph that runs off the bottom of a page (no closing punctuation) is
 * stitched to the start of the next page when that starts in lower case.
 */
export function finalizeParagraphs(pages: string[][]): string[] {
    const flat: string[] = [];
    for (const page of pages) {
        for (let i = 0; i < page.length; i++) {
            const p = page[i];
            const last = flat.length - 1;
            if (i === 0 && last >= 0 && !TERMINAL_END.test(flat[last]) && /^[a-z]/.test(p)) {
                flat[last] = `${flat[last]} ${p}`;
            } else {
                flat.push(p);
            }
        }
    }
    return flat.filter(isCompleteParagraph);
}

// ─── Repeat detection ─────────────────────────────────────────────────────────

function normalize(p: string): string {
    return p.toLowerCase()
        .replace(LIST_MARKER, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function jaccard(a: Set<string>, b: Set<string>): number {
    let inter = 0;
    const [small, big] = a.size <= b.size ? [a, b] : [b, a];
    for (const w of small) if (big.has(w)) inter++;
    return inter / (a.size + b.size - inter);
}

/**
 * A paragraph qualifies when it appears 2+ times (near-identical, anywhere:
 * across documents or repeated within one). Sorted most-referred first.
 */
export function detectRepeatedParagraphs(docs: { name: string; paragraphs: string[] }[]): ParagraphClause[] {
    // 1. Exact (normalised) groups
    const exact = new Map<string, { text: string; norm: string; docs: number[] }>();
    docs.forEach((d, di) => {
        for (const p of d.paragraphs) {
            const norm = normalize(p);
            if (!norm) continue;
            const e = exact.get(norm);
            if (e) e.docs.push(di); else exact.set(norm, { text: p, norm, docs: [di] });
        }
    });

    // 2. Merge near-identical variants (greedy; biggest exact groups seed first)
    const reps = [...exact.values()]
        .map(e => ({ ...e, words: new Set(e.norm.split(' ')), len: e.norm.length }))
        .sort((a, b) => b.docs.length - a.docs.length);
    const used = new Array(reps.length).fill(false);
    const groups: { text: string; docIdx: number[] }[] = [];

    for (let i = 0; i < reps.length; i++) {
        if (used[i]) continue;
        used[i] = true;
        const docIdx = [...reps[i].docs];
        for (let j = i + 1; j < reps.length; j++) {
            if (used[j]) continue;
            const ratio = Math.min(reps[i].len, reps[j].len) / Math.max(reps[i].len, reps[j].len);
            if (ratio < LENGTH_RATIO_MIN) continue;
            if (jaccard(reps[i].words, reps[j].words) >= PARAGRAPH_SIMILARITY) {
                used[j] = true;
                docIdx.push(...reps[j].docs);
            }
        }
        if (docIdx.length >= 2) groups.push({ text: reps[i].text, docIdx });
    }

    // 3. Shape results
    const result: ParagraphClause[] = groups.map((g, n) => {
        const occ = new Map<number, number>();
        for (const di of g.docIdx) occ.set(di, (occ.get(di) ?? 0) + 1);
        return {
            id: `p${n}`,
            text: g.text,
            tags: tagParagraph(g.text),
            occurrences: [...occ.entries()].map(([di, count]) => ({ documentName: docs[di].name, count })),
            totalCount: g.docIdx.length,
            docCount: occ.size,
            frequency: Math.round((occ.size / docs.length) * 100),
        };
    });

    return result.sort((a, b) => b.totalCount - a.totalCount || b.docCount - a.docCount);
}

// ─── Keyword tagging ──────────────────────────────────────────────────────────
// Each pattern scores 2 (strong) or 1 (weak) once per paragraph; a tag applies
// at score >= 2, so a single weak keyword alone does not tag a paragraph.

type Rule = [RegExp, number];

const TAG_RULES: Record<ClauseTag, Rule[]> = {
    Legal: [
        [/\bindemnif\w*/, 2], [/\bgoverning law\b|\bgoverned by\b/, 2], [/\barbitrat\w*/, 2],
        [/\bjurisdiction\b/, 2], [/\bforce majeure\b/, 2], [/\bseverab\w*/, 2], [/\bentire agreement\b/, 2],
        [/\bhereinafter\b|\bwhereas\b|\bin witness whereof\b/, 2], [/\binjunctive\b/, 2],
        [/\bliabilit\w*|\bliable\b/, 1], [/\bbreach\w*/, 1], [/\bwarrant(?:y|ies)\b/, 1],
        [/\bwaive\w*/, 1], [/\bterminat\w+/, 1], [/\bhereby\b|\bherein\b|\bthereof\b|\bhereunder\b/, 1],
        [/\bdamages\b/, 1], [/\bbinding\b/, 1], [/\bassign(?:ment|s)?\b/, 1], [/\bdispute\w*/, 1],
        [/\bcovenant\w*/, 1], [/\bcourt\b|\blitigation\b/, 1], [/\bshall not\b|\bshall be\b/, 1],
    ],
    Proprietary: [
        [/\btrade secrets?\b/, 2], [/\bproprietary\b/, 2], [/\ball rights reserved\b/, 2],
        [/\bintellectual property\b/, 2], [/\bnon-?disclosure\b/, 2], [/\binternal use only\b/, 2],
        [/\bconfidential\w*/, 2], [/©|\bcopyright\w*/, 2],
        [/\btrademarks?\b|\bpatents?\b/, 1], [/\bproperty of\b/, 1],
        [/\b(?:may not|must not|shall not) be (?:reproduced|copied|distributed|disclosed|duplicated)\b/, 2],
        [/\bunauthori[sz]ed (?:use|disclosure|reproduction|distribution)\b/, 2],
        [/\blicen[sc]ed? (?:to|from|by)\b/, 1], [/\bdo not (?:copy|distribute|share)\b/, 2],
    ],
    Privacy: [
        [/\bpersonal(?:ly identifiable)? (?:data|information)\b/, 2], [/\bpii\b|\bgdpr\b|\bccpa\b|\bhipaa\b/, 2],
        [/\bdata protection\b|\bprivacy\b/, 2], [/\bdata subjects?\b/, 2],
        [/\bprotected health information\b|\bsensitive information\b/, 2],
        [/\bconsent\b/, 1], [/\bretention\b|\bretain\w*/, 1], [/\bcookies?\b/, 1], [/\bopt[- ]?out\b/, 1],
        [/\bwe (?:collect|share|disclose)\b/, 1],
    ],
    Financial: [
        [/\binterest rate\b|\bpremiums?\b|\bdeductible\b|\bamount due\b|\blate (?:fee|charge)s?\b/, 2],
        [/\binvoice\w*|\bbilling\b|\brefund\w*|\bpenalt(?:y|ies)\b/, 2],
        [/\$\s?\d[\d,]*(?:\.\d+)?/, 2],
        [/\bfees?\b|\bpayments?\b|\bcharges?\b|\bremit\w*|\breimburse\w*/, 1],
        [/\btax(?:es)?\b|\bbalance\b|\bcost\w*|\bpaid\b|\bpay\b/, 1], [/\b\d+(?:\.\d+)?\s?(?:%|percent)/, 1],
    ],
    Regulatory: [
        [/\bapplicable laws?\b|\brequired by law\b|\bstatutory\b|\bregulatory\b/, 2],
        [/\bin accordance with (?:the )?(?:law|laws|regulations?|statutes?)\b/, 2],
        [/\bdepartment of insurance\b|\bcommissioner\b|\bu\.?s\.?c\.?\b|\bc\.?f\.?r\.?\b/, 2],
        [/\bpursuant to\b/, 1], [/\bcompl(?:y|iance|ies)\b/, 1], [/\bregulat\w+/, 1], [/\bfederal\b|\bstate law\b/, 1],
        [/\baudit\w*|\boversight\b/, 1], [/\bact of \d{4}\b|\bthe act\b/, 1],
    ],
};

export function tagParagraph(text: string): ClauseTag[] {
    const t = text.toLowerCase();
    const tags: ClauseTag[] = [];
    for (const tag of CLAUSE_TAGS) {
        let score = 0;
        for (const [re, w] of TAG_RULES[tag]) if (re.test(t)) score += w;
        if (score >= 2) tags.push(tag);
    }
    return tags;
}
