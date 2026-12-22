// PII Detector & Redactor — detection logic (pure, browser-side, no API calls).
//
// Used only by components/PiiRedactor.tsx. Text is matched per page; each finding keeps
// the character range so the component can map it back to PDF text-item rectangles.

export type PiiCategoryId =
    | 'ssn' | 'card' | 'iban' | 'email' | 'phone' | 'dob' | 'account' | 'idDoc' | 'ip' | 'address' | 'name' | 'other' | 'custom';

export interface PiiCategory {
    id: PiiCategoryId;
    label: string;
    hint: string;
    defaultOn: boolean;
}

export const PII_CATEGORIES: PiiCategory[] = [
    { id: 'ssn',     label: 'SSN / national ID',      hint: '123-45-6789, or a 9-digit number after "SSN"',             defaultOn: true  },
    { id: 'card',    label: 'Payment card',           hint: '13–19 digits passing the Luhn check',                      defaultOn: true  },
    { id: 'iban',    label: 'IBAN',                   hint: 'Validated with the mod-97 check',                          defaultOn: true  },
    { id: 'email',   label: 'Email address',          hint: 'name@domain.tld',                                          defaultOn: true  },
    { id: 'phone',   label: 'Phone number',           hint: 'US/NANP and international formats',                        defaultOn: true  },
    { id: 'dob',     label: 'Date of birth',          hint: 'A date after "DOB", "Date of birth" or "Born"',            defaultOn: true  },
    { id: 'account', label: 'Account / policy / claim no.', hint: 'Identifier after a label such as "Policy No."',       defaultOn: true  },
    { id: 'idDoc',   label: 'Passport / licence no.', hint: 'Identifier after "Passport" or "Driver\'s licence"',       defaultOn: true  },
    { id: 'ip',      label: 'IP address',             hint: 'IPv4',                                                     defaultOn: true  },
    { id: 'address', label: 'Street address',         hint: 'Number + street name + street type',                       defaultOn: true  },
    { id: 'name',    label: 'Person name (labelled)', hint: 'Capitalised name after "Name:", "Insured", "Dear" — may over-match', defaultOn: false },
    { id: 'other',   label: 'Other sensitive (AI)',   hint: 'Health, bank or other sensitive details found by the AI scan', defaultOn: true  },
    { id: 'custom',  label: 'Custom terms',           hint: 'Exact terms you add (case-insensitive)',                   defaultOn: true  },
];

export interface PiiMatch {
    category: PiiCategoryId;
    start: number;   // offset in page text
    end: number;     // exclusive
    text: string;
    source: 'rule' | 'ai';
}

type Range = { start: number; end: number };
type RuleCategoryId = Exclude<PiiCategoryId, 'custom' | 'other'>;

// ── Validators ────────────────────────────────────────────────────────────────

function luhn(digits: string): boolean {
    let sum = 0, alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let n = digits.charCodeAt(i) - 48;
        if (alt) { n *= 2; if (n > 9) n -= 9; }
        sum += n; alt = !alt;
    }
    return sum % 10 === 0;
}

function ibanValid(raw: string): boolean {
    const s = raw.replace(/\s/g, '').toUpperCase();
    if (s.length < 15 || s.length > 34) return false;
    const rearranged = s.slice(4) + s.slice(0, 4);
    let rem = 0;
    for (const ch of rearranged) {
        const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
        for (const d of v) rem = (rem * 10 + Number(d)) % 97;
    }
    return rem === 1;
}

// ── Finders (return ranges within `text`) ─────────────────────────────────────

function all(re: RegExp, text: string): RegExpExecArray[] {
    const out: RegExpExecArray[] = [];
    const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m: RegExpExecArray | null;
    while ((m = r.exec(text)) !== null) { out.push(m); if (m[0].length === 0) r.lastIndex++; }
    return out;
}

// For labelled patterns: the PII is capture group 1; compute its absolute range.
function groupRange(m: RegExpExecArray, group = 1): Range | null {
    const g = m[group];
    if (!g) return null;
    const idx = m[0].lastIndexOf(g);
    const start = m.index + idx;
    return { start, end: start + g.length };
}

const FINDERS: Record<RuleCategoryId, (t: string) => Range[]> = {
    ssn: t => {
        const out: Range[] = [];
        for (const m of all(/(?<!\d)(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}(?!\d)/, t)) out.push({ start: m.index, end: m.index + m[0].length });
        for (const m of all(/(?:ssn|social security(?: number)?|ss#)\s*[:#]?\s*(\d{9})(?!\d)/i, t)) { const r = groupRange(m); if (r) out.push(r); }
        return out;
    },
    card: t => all(/(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/, t)
        .filter(m => {
            const d = m[0].replace(/[ -]/g, '');
            return d.length >= 13 && d.length <= 19 && !/^(\d)\1+$/.test(d) && luhn(d);
        })
        .map(m => ({ start: m.index, end: m.index + m[0].length })),
    iban: t => all(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/, t)
        .filter(m => ibanValid(m[0]))
        .map(m => ({ start: m.index, end: m.index + m[0].length })),
    email: t => all(/[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i, t)
        .map(m => ({ start: m.index, end: m.index + m[0].length })),
    phone: t => all(/(?<![\w.])(?:\+?1[\s.-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?!\d)|(?<![\w.])\+\d{1,3}[\s.-]?\d{1,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}(?!\d)/, t)
        .filter(m => { const n = m[0].replace(/\D/g, '').length; return n >= 10 && n <= 15; })
        .map(m => ({ start: m.index, end: m.index + m[0].length })),
    dob: t => all(/(?:date of birth|d\.?o\.?b\.?|birth ?date|born(?: on)?)\s*[:\-]?\s*(\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9},? \d{4})/i, t)
        .map(m => groupRange(m)).filter((r): r is Range => !!r),
    account: t => {
        const out: Range[] = all(/(?:account|acct|policy|claim|member|customer|reference|ref|contract|certificate)\s*(?:no\.?|number|num\.?|#|id)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{5,19}(?:[ \t]*-[ \t]*\d{1,3})?)/i, t)
            .filter(m => /\d/.test(m[1]))
            .map(m => groupRange(m)).filter((r): r is Range => !!r);
        // Forms often print the label ("POLICY NUMBER:") in the body but the value elsewhere (header/footer box).
        // If the page has such a label, also flag identifier-shaped tokens: 8-20 chars, upper-case letters mixed
        // with at least 6 digits (e.g. "3602HF059663 - 26"). Form codes with spaces ("CG 32 33 05 07") don't match.
        if (/(?:policy|claim|account|acct|member|certificate|contract)\s*(?:no\.?|number|num\.?|#)/i.test(t)) {
            for (const m of all(/(?<![A-Z0-9-])(?=[A-Z0-9-]*[A-Z])(?=(?:[A-Z0-9-]*\d){6})[A-Z0-9][A-Z0-9-]{7,19}(?:[ \t]*-[ \t]*\d{1,3})?(?![A-Z0-9])/, t)) {
                out.push({ start: m.index, end: m.index + m[0].length });
            }
        }
        return out;
    },
    idDoc: t => all(/(?:passport|driver'?s?\s*licen[sc]e|licen[sc]e|d\.?l\.?)\s*(?:no\.?|number|num\.?|#)?\s*[:#]?\s*([A-Z0-9]{6,12})/i, t)
        .filter(m => /\d/.test(m[1]))
        .map(m => groupRange(m)).filter((r): r is Range => !!r),
    ip: t => all(/(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/, t)
        .map(m => ({ start: m.index, end: m.index + m[0].length })),
    address: t => all(/\b\d{1,5}[ \t]+(?:[A-Z][A-Za-z.'-]*[ \t]+){1,4}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Parkway|Pkwy|Highway|Hwy)\b\.?(?:[ \t,]+(?:Apt|Suite|Ste|Unit|#)[ \t]*[\w-]+)?/, t)
        .map(m => ({ start: m.index, end: m.index + m[0].length })),
    name: t => all(/(?:\bname|insured|policy ?holder|claimant|applicant|beneficiary|dear)\s*[:,]?[ \t]+((?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?)?[ \t]*[A-Z][a-z'-]+(?:[ \t]+[A-Z]\.?)?(?:[ \t]+[A-Z][a-z'-]+)+)/, t)
        .map(m => groupRange(m)).filter((r): r is Range => !!r),
};

// Earlier = higher priority when two categories match overlapping text.
const PRIORITY: RuleCategoryId[] = ['ssn', 'card', 'iban', 'email', 'account', 'idDoc', 'dob', 'phone', 'ip', 'address', 'name'];

function escapeRe(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function findPii(
    text: string,
    enabled: Set<PiiCategoryId>,
    customTerms: string[],
    aiTerms: { text: string; category: PiiCategoryId }[] = [],
    segs: TextSeg[] = [],
): PiiMatch[] {
    const taken: Range[] = [];
    const out: PiiMatch[] = [];
    const overlaps = (r: Range) => taken.some(t => r.start < t.end && r.end > t.start);
    const add = (category: PiiCategoryId, r: Range, source: 'rule' | 'ai' = 'rule') => {
        if (r.end <= r.start || overlaps(r)) return;
        taken.push(r);
        out.push({ category, start: r.start, end: r.end, text: text.slice(r.start, r.end), source });
    };

    if (enabled.has('custom')) {
        for (const term of customTerms.map(s => s.trim()).filter(s => s.length >= 2)) {
            for (const m of all(new RegExp(escapeRe(term), 'i'), text)) add('custom', { start: m.index, end: m.index + m[0].length });
        }
    }
    for (const cat of PRIORITY) {
        if (!enabled.has(cat)) continue;
        for (const r of FINDERS[cat](text)) add(cat, r);
    }
    // Layout-aware: values printed next to / below a label ("SSN", "Date of Birth"…) or in the column under a table header.
    if (segs.length) {
        for (const lr of findLabelledByLayout(text, segs)) {
            if (!enabled.has(lr.category)) continue;
            // A layout match that fully contains smaller rule matches (e.g. "3602HF059663 - 26") replaces them.
            for (let i = out.length - 1; i >= 0; i--) {
                const o = out[i];
                if (o.source === 'rule' && o.start >= lr.start && o.end <= lr.end && (o.end - o.start) < (lr.end - lr.start)) {
                    out.splice(i, 1);
                    const ti = taken.findIndex(t => t.start === o.start && t.end === o.end);
                    if (ti >= 0) taken.splice(ti, 1);
                }
            }
            add(lr.category, lr);
        }
    }
    // AI-identified strings: located by exact (whitespace-tolerant, case-insensitive) search so every
    // occurrence is covered. Rule-based matches above win on overlap.
    const aiSorted = [...aiTerms].sort((a, b) => b.text.length - a.text.length);
    for (const term of aiSorted) {
        if (!enabled.has(term.category)) continue;
        const pattern = term.text.trim().split(/\s+/).map(escapeRe).join('\\s+');
        if (pattern.length < 2) continue;
        for (const m of all(new RegExp(pattern, 'i'), text)) {
            const r = { start: m.index, end: m.index + m[0].length };
            // An AI match that fully contains rule matches (e.g. a whole address vs. just "12 Elm Road") replaces them.
            for (let i = out.length - 1; i >= 0; i--) {
                const o = out[i];
                if (o.source === 'rule' && o.start >= r.start && o.end <= r.end && (o.end - o.start) < (r.end - r.start)) {
                    out.splice(i, 1);
                    const ti = taken.findIndex(t => t.start === o.start && t.end === o.end);
                    if (ti >= 0) taken.splice(ti, 1);
                }
            }
            add(term.category, r, 'ai');
        }
    }
    return out.sort((a, b) => a.start - b.start);
}

/** Masked form for reports/exports so the report itself doesn't leak the value. */
export function maskValue(v: string): string {
    const s = v.trim();
    if (s.length <= 6) return '•'.repeat(s.length);
    return '•'.repeat(s.length - 4) + s.slice(-4);
}


// ── Page text assembly (reading order) ───────────────────────────────────────

export interface PositionedItem { str: string; x: number; y: number; w: number; h: number }   // top-left-origin PDF points
export interface TextSeg { start: number; end: number; x: number; y: number; w: number; h: number }

/**
 * Builds page text from pdfjs text items in VISUAL reading order. PDF content streams are not
 * in reading order (headers, footers and form boxes are often written in any sequence), so items
 * are grouped into lines by their y position and sorted left-to-right within each line; lines run
 * top to bottom. This puts a label and the value printed next to it in the same text line.
 */
export function assemblePageText(items: PositionedItem[]): { text: string; segs: TextSeg[] } {
    const live = items.filter(i => i.str && i.str.trim());
    // Group into lines: sort by y, then start a new line when y moves beyond half a font height.
    const byY = [...live].sort((a, b) => a.y - b.y || a.x - b.x);
    const lines: PositionedItem[][] = [];
    let lineY = -Infinity;
    for (const it of byY) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(it.y - lineY) <= Math.max(2, it.h * 0.5)) {
            last.push(it);
            lineY = (lineY * (last.length - 1) + it.y) / last.length; // running mean keeps the line stable
        } else {
            lines.push([it]);
            lineY = it.y;
        }
    }
    let text = '';
    const segs: TextSeg[] = [];
    lines.forEach((line, li) => {
        line.sort((a, b) => a.x - b.x);
        if (li > 0) text += '\n';
        let prev: PositionedItem | null = null;
        for (const it of line) {
            if (prev) text += it.x - (prev.x + prev.w) > it.h * 0.2 ? ' ' : '';
            const start = text.length;
            text += it.str;
            segs.push({ start, end: text.length, x: it.x, y: it.y, w: it.w, h: it.h });
            prev = it;
        }
    });
    return { text, segs };
}


// ── Redaction tags + text redaction ──────────────────────────────────────────

/** Short tag printed on a redaction box / in redacted text, e.g. [SSN]. */
export const PII_TAGS: Record<PiiCategoryId, string> = {
    ssn: 'SSN', card: 'CARD', iban: 'IBAN', email: 'EMAIL', phone: 'PHONE', dob: 'DOB', account: 'ACCOUNT NO',
    idDoc: 'ID DOC', ip: 'IP', address: 'ADDRESS', name: 'NAME', other: 'SENSITIVE', custom: 'REDACTED',
};

/** Replaces each range of `text` with `[TAG]` (or `[REDACTED]` when tagged is false). */
export function redactText(text: string, hits: { start: number; end: number; category: PiiCategoryId }[], tagged = true): string {
    let out = text;
    for (const h of [...hits].sort((a, b) => b.start - a.start)) {
        out = out.slice(0, h.start) + `[${tagged ? PII_TAGS[h.category] : 'REDACTED'}]` + out.slice(h.end);
    }
    return out;
}

// ── Label / table-column detection (layout-aware) ────────────────────────────

type LabelCat = 'ssn' | 'dob' | 'account' | 'idDoc' | 'phone' | 'email' | 'name';

const LABELS: { cat: LabelCat; re: string }[] = [
    { cat: 'ssn',     re: 'ssn|ss#|social security(?: number| no\\.?)?|tax id(?: number| no\\.?)?|tin|ein|sin|national (?:id|insurance)(?: number| no\\.?)?|nino' },
    { cat: 'dob',     re: 'dob|d\\.o\\.b\\.?|date of birth|birth ?date|birthday' },
    { cat: 'account', re: '(?:policy|claim|account|acct|member|customer|certificate|contract|reference|ref|membership|subscriber|group|patient|employee|file)\\s*(?:no\\.?|number|num\\.?|#|id)' },
    { cat: 'idDoc',   re: "passport(?:\\s*(?:no\\.?|number|#))?|driver'?s?\\s*licen[sc]e(?:\\s*(?:no\\.?|number|#))?|licen[sc]e\\s*(?:no\\.?|number|#)|id\\s*(?:no\\.?|number|#)|identification(?: number)?" },
    { cat: 'phone',   re: 'phone(?:\\s*(?:no\\.?|number|#))?|telephone|tel\\.?|mobile(?:\\s*(?:no\\.?|number|#))?|cell(?:\\s*phone)?|fax' },
    { cat: 'email',   re: 'e-?mail(?: address)?' },
    { cat: 'name',    re: '(?:full |insured |applicant |claimant |patient |customer |member |employee )?name|insured|policy ?holder|claimant|applicant|beneficiary' },
];
const LABEL_ONLY = LABELS.map(l => ({ cat: l.cat, re: new RegExp(`^(?:${l.re})\\s*[:#.\\-]*$`, 'i') }));
const LABEL_INLINE = LABELS.map(l => ({ cat: l.cat, re: new RegExp(`^(?:${l.re})\\s*[:#]\\s*(\\S.*)$`, 'i') }));

const DATE_RE = /^(?:\d{1,4}[\/.-]\d{1,2}[\/.-]\d{1,4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9},? \d{4})$/;

function valueOk(cat: LabelCat, v: string): boolean {
    const t = v.trim();
    if (t.length < 3 || t.length > 60) return false;
    if (LABEL_ONLY.some(l => l.re.test(t.replace(/\s*[:#]+$/, '')))) return false;   // another label, not a value
    if (/^(n\/?a|none|nil|null|unknown|tbd|not applicable)$/i.test(t)) return false;
    switch (cat) {
        case 'dob':   return DATE_RE.test(t);
        case 'email': return /@/.test(t);
        case 'name':  return /^(?:Mr\.?|Mrs\.?|Ms\.?|Dr\.?)?\s*[A-Z][a-z'-]+(?:\s+(?:[A-Z]\.?|[A-Z][a-z'-]+))+$/.test(t);
        default:      return /\d/.test(t) && (t.match(/\d/g) || []).length >= 3;
    }
}

interface Cell { start: number; end: number; x: number; y: number; w: number; h: number; str: string }

/** Merges adjacent same-line segments (gap < ~1 line height) into cells so "POLICY" + "NUMBER:" form one label. */
function buildCells(text: string, segs: TextSeg[]): Cell[] {
    const cells: Cell[] = [];
    let cur: Cell | null = null;
    let prev: TextSeg | null = null;
    for (const sg of segs) {
        const sameLine = prev && Math.abs(sg.y - prev.y) <= Math.max(2, sg.h * 0.5);
        const gap = prev ? sg.x - (prev.x + prev.w) : Infinity;
        if (cur && prev && sameLine && gap < sg.h * 0.9 && sg.start >= prev.end) {
            cur.end = sg.end; cur.w = sg.x + sg.w - cur.x; cur.h = Math.max(cur.h, sg.h);
        } else {
            if (cur) cells.push(cur);
            cur = { start: sg.start, end: sg.end, x: sg.x, y: sg.y, w: sg.w, h: sg.h, str: '' };
        }
        prev = sg;
    }
    if (cur) cells.push(cur);
    for (const c of cells) c.str = text.slice(c.start, c.end);
    return cells;
}

/**
 * Finds values that are printed beside a label (same line, to its right), or in the column beneath a
 * label/table header, using the segment positions. Complements the regex rules, which only see text order.
 */
export function findLabelledByLayout(text: string, segs: TextSeg[]): (Range & { category: PiiCategoryId })[] {
    const cells = buildCells(text, segs);
    const out: (Range & { category: PiiCategoryId })[] = [];
    const labelOf = (c: Cell) => { const t = c.str.trim(); return LABEL_ONLY.find(l => l.re.test(t)); };
    const isLabel = (c: Cell) => !!labelOf(c);

    cells.forEach((c, ci) => {
        const t = c.str.trim();
        // "Label: value" inside a single cell (colon/# required to avoid false positives).
        for (const l of LABEL_INLINE) {
            const m = l.re.exec(t);
            if (m && valueOk(l.cat, m[1])) {
                const idx = c.str.lastIndexOf(m[1]);
                out.push({ category: l.cat, start: c.start + idx, end: c.start + idx + m[1].trimEnd().length });
                return;
            }
        }
        const lab = labelOf(c);
        if (!lab) return;

        // Value to the right on the same line.
        const right = cells.find((o, oi) => oi > ci && Math.abs(o.y - c.y) <= Math.max(2, c.h * 0.5) && o.x >= c.x + c.w - 1);
        const rightIsLabel = right ? isLabel(right) : false;
        if (right && !rightIsLabel) {
            if (valueOk(lab.cat, right.str)) out.push({ category: lab.cat, start: right.start, end: right.start + right.str.trimEnd().length });
            return;
        }

        // Column beneath (table header, or a stacked label/value form).
        const tableMode = rightIsLabel || cells.some(o => o !== c && Math.abs(o.y - c.y) <= Math.max(2, c.h * 0.5) && isLabel(o));
        const tol = Math.max(3, c.h * 0.6);
        const below = cells
            .filter(o => o.y > c.y + c.h * 0.4 && o.x < c.x + c.w + tol && o.x + o.w > c.x - tol)
            .sort((a, b) => a.y - b.y);
        let prevY = c.y, misses = 0;
        for (const o of below) {
            if (o.y - prevY > Math.max(o.h, c.h) * 2.6) break;           // end of the table/column
            if (isLabel(o)) break;                                       // next header/label
            if (valueOk(lab.cat, o.str)) { out.push({ category: lab.cat, start: o.start, end: o.start + o.str.trimEnd().length }); misses = 0; }
            else if (++misses >= 2) break;
            prevY = o.y;
            if (!tableMode) break;                                       // stacked form: one value only; tables: whole column
        }
    });
    return out;
}
