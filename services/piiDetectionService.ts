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
    account: t => all(/(?:account|acct|policy|claim|member|customer|reference|ref|contract|certificate)\s*(?:no\.?|number|num\.?|#|id)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{5,19})/i, t)
        .filter(m => /\d/.test(m[1]))
        .map(m => groupRange(m)).filter((r): r is Range => !!r),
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
