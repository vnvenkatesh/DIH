// Effort Estimate — top-down effort, team and price estimate for a template programme.
// Pure client-side, no AI. A sticky header keeps the number of forms (the key driver) always visible with
// live totals; tabs: Scope · Activities · Estimate · Resources & Timeline · Summary (pricing).
//
// Model (all numbers editable in the UI):
//   form-level hours    = Σ tier (forms × hours per form)                  e.g. 100 forms → 60×6 + 20×12 + 15×30 + 5×60 = 1,350
//   per-template activity = form-level hours × share %                       (Analyze, Rationalize, Dynamic fields, Business rules, Build, Unit test)
//   project activity      = form-level hours × %                              (SIT, UAT, Performance, Regression, BAU, Deploy, Train, Hypercare)
//   counted activity      = count × hours each                                (Integration, Vendor testing: every one adds effort)
//   each activity's hours are split BA / Build / QA; independent QA = % of Build; PMO (Senior Manager, MD, Architect) comes from the timeline
//   "with accelerators"   = each activity's hours reduced by its saving %
// Resources & timeline: delivery hours (BA+Build+QA) are spread over a Lead / Senior / Junior pyramid, PMO roles and an independent QA team sit alongside.
// Each role is on the project for a window (default: Manager and Lead throughout, Senior joins late and stays, Junior joins later
// and leaves early). People = role hours / (window months x hours per person per month, default 180), shown month by month.
// Phases (incl. Integration and Vendor testing as their own bars) overlap 25 % with durations proportional to their hours: a tentative plan.
// Price = total hours × blended rate × (1 + contingency).

import React, { useMemo, useState } from 'react';
import SaveToProjectButton from './SaveToProjectButton';

// ── Types & defaults ─────────────────────────────────────────────────────────

type Role = 'ba' | 'build' | 'qa';
const ROLES: { id: Role; label: string }[] = [{ id: 'ba', label: 'BA' }, { id: 'build', label: 'Build' }, { id: 'qa', label: 'QA' }];

type PhaseId = 'discovery' | 'build' | 'integration' | 'test' | 'vendor' | 'uat' | 'release' | 'hypercare';
const PHASES: { id: PhaseId; label: string; color: string }[] = [
    { id: 'discovery', label: 'Discovery & design',         color: 'bg-sky-500' },
    { id: 'build',     label: 'Build & unit test',          color: 'bg-indigo-500' },
    { id: 'integration', label: 'Integration',            color: 'bg-teal-500' },
    { id: 'test',      label: 'Testing (SIT, regression…)', color: 'bg-violet-500' },
    { id: 'vendor',    label: 'Vendor testing',             color: 'bg-orange-500' },
    { id: 'uat',       label: 'UAT support',                color: 'bg-amber-500' },
    { id: 'release',   label: 'Deploy & training',          color: 'bg-emerald-500' },
    { id: 'hypercare', label: 'Hypercare',                  color: 'bg-rose-500' },
];

interface Activity {
    id: string;
    name: string;
    group: 'form' | 'project';
    phase: PhaseId;
    enabled: boolean;
    pct: number;                         // form: share of per-form hours; project: % of form-level hours (unused when `unit` is set)
    unit?: { label: string; count: number; hoursEach: number };   // counted activities: count × hours each
    saving: number;                      // % reduction with accelerators
    split: Record<Role, number>;         // BA / Build / QA % (normalised when used)
    hint: string;
    custom?: boolean;
    locked?: boolean;                    // core per-form activity: always on, cannot be unticked
}

interface Tier { id: 'static' | 'simple' | 'medium' | 'complex' | 'super'; label: string; hours: number; defaultPct: number }

const DEFAULT_TIERS: Tier[] = [
    { id: 'static',  label: 'Static',        hours: 2,  defaultPct: 0 },
    { id: 'simple',  label: 'Simple',        hours: 6,  defaultPct: 60 },
    { id: 'medium',  label: 'Medium',        hours: 12, defaultPct: 20 },
    { id: 'complex', label: 'Complex',       hours: 30, defaultPct: 15 },
    { id: 'super',   label: 'Super complex', hours: 60, defaultPct: 5 },
];

const sp = (ba: number, build: number, qa: number): Record<Role, number> => ({ ba, build, qa });

const DEFAULT_ACTIVITIES: Activity[] = [
    // Per template. Core (locked): Analyze & document + Build + Unit test = the per-form hours (6 / 12 / 30 / 60), shares add up to 100%.
    // Optional extras (Rationalize, Dynamic fields, Business rules) are % of the per-form hours added on top when ticked.
    { id: 'analyze',   name: 'Analyze & document',            group: 'form', phase: 'discovery', enabled: true, locked: true, pct: 25, saving: 15, split: sp(90, 10, 0),  hint: 'Study the existing template and document it.' },
    { id: 'rationalize', name: 'Rationalize',                 group: 'form', phase: 'discovery', enabled: true, pct: 5,  saving: 40, split: sp(80, 20, 0),  hint: 'Optional extra, % of the per-form hours on top. Find duplicates / near-duplicates and decide what to retire or merge (Cluster).' },
    { id: 'fields',    name: 'Identify dynamic fields',       group: 'form', phase: 'discovery', enabled: true, pct: 10, saving: 35, split: sp(60, 40, 0),  hint: 'Optional extra, % of the per-form hours on top. Find variable content and map it to the data schema (Dynamic Fields).' },
    { id: 'rules',     name: 'Business rules',                group: 'form', phase: 'discovery', enabled: true, pct: 10, saving: 30, split: sp(90, 10, 0),  hint: 'Optional extra, % of the per-form hours on top. Extract and confirm conditional / calculation rules. Untick if mock-ups already carry proper business rules.' },
    { id: 'build',     name: 'Build',                         group: 'form', phase: 'build',     enabled: true, locked: true, pct: 55, saving: 10, split: sp(0, 100, 0),  hint: 'Build the template in the target CCM tool.' },
    { id: 'unit',      name: 'Unit test (with mocked-up data)', group: 'form', phase: 'build',   enabled: true, locked: true, pct: 20, saving: 30, split: sp(0, 40, 60),  hint: 'Developer / QA unit testing on mock data (Test Cases + Test Data).' },
    // Counted: every integration / vendor adds effort
    { id: 'integration', name: 'Integration',                 group: 'project', phase: 'integration', enabled: true,  pct: 0, unit: { label: 'integrations', count: 2, hoursEach: 80 }, saving: 0, split: sp(10, 80, 10), hint: 'Each upstream data source or downstream channel/system to connect. Enter how many.' },
    { id: 'vendor',    name: 'Vendor testing',                group: 'project', phase: 'vendor', enabled: false, pct: 0, unit: { label: 'vendors', count: 1, hoursEach: 60 },       saving: 0, split: sp(20, 10, 70), hint: 'Each print / mail / delivery vendor to certify with. Enter how many.' },
    // Project-level: % of the form-level hours
    { id: 'sit',       name: 'SIT (system integration test)', group: 'project', phase: 'test',    enabled: true,  pct: 20, saving: 10, split: sp(10, 20, 70), hint: 'End-to-end system integration testing (Output Validator helps).' },
    { id: 'uat',       name: 'Support UAT',                   group: 'project', phase: 'uat',     enabled: true,  pct: 10, saving: 0,  split: sp(50, 20, 30), hint: 'Support business user acceptance testing and fix defects.' },
    { id: 'perf',      name: 'Performance testing',           group: 'project', phase: 'test',    enabled: false, pct: 5,  saving: 0,  split: sp(0, 30, 70),  hint: 'Volume and throughput testing. Tick for high-volume or batch runs.' },
    { id: 'regression', name: 'Regression',                   group: 'project', phase: 'test',    enabled: true,  pct: 10, saving: 30, split: sp(0, 10, 90),  hint: 'Re-test unchanged content after changes (Visual Compare / PDF Compare).' },
    { id: 'bau',       name: 'Business-as-usual changes build', group: 'project', phase: 'build', enabled: false, pct: 5,  saving: 20, split: sp(20, 70, 10), hint: 'Changes arriving during the project. Tick if a BAU stream runs in parallel.' },
    { id: 'deploy',    name: 'Deploy',                        group: 'project', phase: 'release', enabled: true,  pct: 4,  saving: 0,  split: sp(0, 70, 30),  hint: 'Release packaging, deployment and smoke test.' },
    { id: 'train',     name: 'Train',                         group: 'project', phase: 'release', enabled: true,  pct: 3,  saving: 0,  split: sp(70, 30, 0),  hint: 'Train business users / support on the new templates.' },
    { id: 'hypercare', name: 'Hypercare',                     group: 'project', phase: 'hypercare', enabled: true, pct: 8,  saving: 0,  split: sp(20, 50, 30), hint: 'Post go-live support and defect fixing.' },
];

// ── Calculation ───────────────────────────────────────────────────────────────

/** Splits n across the tiers by weights using largest remainders so the counts add up to n. */
function splitCounts(n: number, weights: number[]): number[] {
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const raw = weights.map(w => (n * w) / total);
    const out = raw.map(Math.floor);
    let left = n - out.reduce((a, b) => a + b, 0);
    raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac).forEach(({ i }) => { if (left > 0) { out[i]++; left--; } });
    return out;
}
function defaultCounts(n: number, tiers: Tier[]): Record<string, number> {
    const out = splitCounts(n, tiers.map(t => t.defaultPct));
    return Object.fromEntries(tiers.map((t, i) => [t.id, out[i]]));
}

interface Totals { ba: number; build: number; qa: number; iqa: number; pmo: number; total: number }   // qa includes the independent QA hours (iqa)
interface Row { a: Activity; manual: number; accel: number; roleManual: Record<Role, number>; roleAccel: Record<Role, number> }

function roleHours(hours: number, split: Record<Role, number>): Record<Role, number> {
    const sum = split.ba + split.build + split.qa || 1;
    return { ba: (hours * split.ba) / sum, build: (hours * split.build) / sum, qa: (hours * split.qa) / sum };
}

function totalsOf(rows: Row[], key: 'roleManual' | 'roleAccel', iqaPct: number): Totals {
    const t = { ba: 0, build: 0, qa: 0 };
    rows.forEach(r => ROLES.forEach(({ id }) => { t[id] += r[key][id]; }));
    const iqa = (t.build * iqaPct) / 100;      // independent end-to-end QA = % of build effort
    return { ba: t.ba, build: t.build, qa: t.qa + iqa, iqa, pmo: 0, total: t.ba + t.build + t.qa + iqa };
}

/** Delivery hours (BA + Build + QA incl. independent QA). PMO is added later because it depends on the duration. */
export function computeEstimate(acts: Activity[], formHours: number, iqaPct: number) {
    const rows: Row[] = acts.filter(a => a.enabled || a.locked).map(a => {
        const manual = a.unit ? a.unit.count * a.unit.hoursEach : (formHours * a.pct) / 100;
        const accel = manual * (1 - Math.min(100, a.saving) / 100);
        return { a, manual, accel, roleManual: roleHours(manual, a.split), roleAccel: roleHours(accel, a.split) };
    });
    return { rows, manual: totalsOf(rows, 'roleManual', iqaPct), accel: totalsOf(rows, 'roleAccel', iqaPct) };
}

// ── Resources & timeline ─────────────────────────────────────────────────────

type Level = 'lead' | 'senior' | 'junior';
type RoleKey = 'mgr' | 'md' | 'arch' | Level | 'iqa';
const LEVELS: { id: Level; label: string }[] = [{ id: 'lead', label: 'Lead' }, { id: 'senior', label: 'Senior' }, { id: 'junior', label: 'Junior' }];
const ROLE_ROWS: { id: RoleKey; label: string; color: string }[] = [
    { id: 'mgr', label: 'Senior Manager (PMO)', color: 'bg-slate-500' }, { id: 'md', label: 'Managing Director', color: 'bg-slate-400' },
    { id: 'arch', label: 'Architect', color: 'bg-purple-500' },
    { id: 'lead', label: 'Lead', color: 'bg-indigo-500' }, { id: 'senior', label: 'Senior', color: 'bg-sky-500' }, { id: 'junior', label: 'Junior', color: 'bg-emerald-500' },
    { id: 'iqa', label: 'Independent QA', color: 'bg-amber-500' },
];
const PMO_IDS: RoleKey[] = ['mgr', 'md', 'arch'];
const WEEKS_PER_MONTH = 4.345;

interface Win { start: number; end: number }   // % of the project duration
const DEFAULT_WINDOWS: Record<RoleKey, Win> = {
    mgr: { start: 0, end: 100 }, md: { start: 0, end: 100 }, arch: { start: 0, end: 100 },   // PMO across all months
    lead: { start: 0, end: 100 },      // joins early, stays throughout
    senior: { start: 20, end: 100 },   // joins slightly late, continues
    junior: { start: 35, end: 85 },    // joins late, drops early
    iqa: { start: 40, end: 100 },      // independent end-to-end QA joins once build is well under way
};

/** PMO assumptions: one Senior Manager throughout (hours/week grow with project size), MD oversight, and an Architect on very large projects. */
interface PmoCfg { smMin: number; smMax: number; sizeLow: number; sizeHigh: number; mdPerMonth: number; archAbove: number; archMin: number; archMax: number }
const DEFAULT_PMO: PmoCfg = { smMin: 20, smMax: 40, sizeLow: 2000, sizeHigh: 10000, mdPerMonth: 4, archAbove: 10000, archMin: 20, archMax: 40 };
const ramp = (x: number, a: number, b: number) => (b <= a ? (x >= b ? 1 : 0) : Math.min(1, Math.max(0, (x - a) / (b - a))));

function pmoHours(delivery: number, Dm: number, c: PmoCfg) {
    const weeks = Dm * WEEKS_PER_MONTH;
    const smPerWeek = delivery > 0 ? c.smMin + (c.smMax - c.smMin) * ramp(delivery, c.sizeLow, c.sizeHigh) : 0;
    const archPerWeek = delivery > c.archAbove ? c.archMin + (c.archMax - c.archMin) * ramp(delivery, c.archAbove, c.archAbove * 2) : 0;
    const sm = smPerWeek * weeks, md = delivery > 0 ? c.mdPerMonth * Dm : 0, arch = archPerWeek * weeks;
    return { smPerWeek, archPerWeek, sm, md, arch, total: sm + md + arch };
}

interface PlanOpts { mode: 'duration' | 'team'; durMonths: number; team: Record<RoleKey, number>; hoursPerMonth: number; pyramid: Record<Level, number>; windows: Record<RoleKey, Win>; pmo: PmoCfg }
interface PlacedPhase { id: PhaseId; label: string; color: string; hours: number; start: number; end: number }

/** Lays phases out (durations proportional to hours, 25 % overlap, hypercare after release) scaled to `D` weeks. */
function schedule(phases: { id: PhaseId; label: string; color: string; hours: number }[], D: number): PlacedPhase[] {
    const total = phases.reduce((n, p) => n + p.hours, 0);
    if (!phases.length || total <= 0 || D <= 0) return [];
    const w = phases.map(p => Math.max(p.hours / total, 0.05));
    const raw: { s: number; e: number }[] = [];
    phases.forEach((p, i) => {
        const ov = i === 0 || p.id === 'hypercare' ? 0 : 0.25;
        const st = i === 0 ? 0 : raw[i - 1].e - ov * w[i];
        raw.push({ s: st, e: st + w[i] });
    });
    const k = D / raw[raw.length - 1].e;
    return phases.map((p, i) => ({ ...p, start: raw[i].s * k, end: raw[i].e * k }));
}

/** `t` = delivery totals (BA, Build, QA incl. independent QA) for the scenario; PMO hours are derived here from the duration. */
function buildPlan(rows: Row[], view: 'accel' | 'manual', t: Totals, o: PlanOpts) {
    const rk = view === 'accel' ? 'roleAccel' : 'roleManual';
    const phases = PHASES.map(p => ({
        ...p, hours: rows.filter(r => r.a.phase === p.id).reduce((n, r) => n + r[rk].ba + r[rk].build + r[rk].qa, 0) + (p.id === 'test' ? t.iqa : 0),
    })).filter(p => p.hours > 0.01);
    const psum = o.pyramid.lead + o.pyramid.senior + o.pyramid.junior || 1;
    const share: Record<Level, number> = { lead: o.pyramid.lead / psum, senior: o.pyramid.senior / psum, junior: o.pyramid.junior / psum };
    const hpm = Math.max(1, o.hoursPerMonth);
    const delivery = t.ba + t.build + t.qa;
    const levelBase = t.ba + t.build + (t.qa - t.iqa);     // everything except the independent QA team
    const deliv: Record<RoleKey, number> = { mgr: 0, md: 0, arch: 0, lead: levelBase * share.lead, senior: levelBase * share.senior, junior: levelBase * share.junior, iqa: t.iqa };
    const FIT: RoleKey[] = ['lead', 'senior', 'junior', 'iqa'];
    // Joins/leaves snap to whole months so each month shows who is on the project.
    const win = (r: RoleKey, Dm: number) => {
        const nM = Dm > 0 ? Math.max(1, Math.ceil(Dm - 1e-9)) : 0;
        const w = o.windows[r];
        const startM = w.start <= 0 ? 0 : Math.min(nM - 1, Math.round((Dm * w.start) / 100));
        const endM = w.end >= 100 ? nM : Math.min(nM, Math.max(startM + 1, Math.round((Dm * w.end) / 100)));
        return { startM, endM, winM: Math.max(1, endM - startM), nM };
    };

    // Duration: as given, or (team mode) the fewest whole months in which every delivery role fits the headcount entered.
    let Dm = o.durMonths;
    if (o.mode === 'team') {
        Dm = 0;
        if (FIT.some(id => deliv[id] > 0)) {
            for (let n = 1; n <= 240; n++) {
                Dm = n;
                if (FIT.every(id => deliv[id] <= o.team[id] * hpm * win(id, n).winM + 1e-6)) break;
            }
        }
    }
    const D = Dm * WEEKS_PER_MONTH;
    const pm = pmoHours(delivery, Dm, o.pmo);
    const roleHoursTotal: Record<RoleKey, number> = { ...deliv, mgr: pm.sm, md: pm.md, arch: pm.arch };
    const placed = schedule(phases, D);
    const nM = win('mgr', Dm).nM;

    const all = ROLE_ROWS.filter(r => (r.id !== 'arch' && r.id !== 'iqa') || roleHoursTotal[r.id] > 0).map(r => {
        const hours = roleHoursTotal[r.id];
        const { startM, endM, winM } = win(r.id, Dm);
        const fte = hours / (winM * hpm);
        // PMO roles are always one person (part-time); delivery roles follow the duration / team inputs.
        const heads = PMO_IDS.includes(r.id) ? (hours > 0 ? 1 : 0) : o.mode === 'duration' ? (hours > 0 ? Math.max(1, Math.ceil(fte - 1e-9)) : 0) : o.team[r.id];
        const monthHeads: number[] = [], monthHours: number[] = [];
        for (let m = 0; m < nM; m++) {
            const overlap = Math.max(0, Math.min(m + 1, endM) - Math.max(m, startM));
            monthHeads.push(overlap > 1e-6 && hours > 0 ? heads : 0);
            monthHours.push(hours * (overlap / winM));
        }
        const level = LEVELS.some(l => l.id === r.id) ? (r.id as Level) : null;
        const hoursByRole = level ? { ba: t.ba * share[level], build: t.build * share[level], qa: (t.qa - t.iqa) * share[level] }
            : r.id === 'iqa' ? { ba: 0, build: 0, qa: t.iqa } : { ba: 0, build: 0, qa: 0 };
        return { id: r.id, label: r.label, color: r.color, share: level ? share[level] : 0, hours, fte, heads, util: heads > 0 ? fte / heads : 0, startM, endM, monthHeads, monthHours, hoursByRole };
    });
    const totalHeadsByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthHeads[m], 0));
    const totalHoursByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthHours[m], 0));
    const mgrRow = all.find(r => r.id === 'mgr')!;
    const byId = Object.fromEntries(all.map(r => [r.id, r])) as Partial<Record<RoleKey, (typeof all)[number]>>;
    return {
        Dm, D, phases: placed, all, byId, nM, totalHeadsByMonth, totalHoursByMonth, hpm, pmo: pm,
        mgr: { fte: mgrRow.fte, heads: mgrRow.heads, hours: mgrRow.hours },
        levels: all.filter(r => LEVELS.some(l => l.id === r.id)).map(r => ({ id: r.id as Level, label: r.label, share: r.share, fte: r.fte, heads: r.heads, util: r.util, hours: { ...r.hoursByRole, total: r.hours } })),
        heads: all.reduce((n, r) => n + r.heads, 0),
        fteTotal: all.reduce((n, r) => n + r.fte, 0),
        peakHeads: Math.max(0, ...totalHeadsByMonth),
    };
}

// ── Small UI helpers ──────────────────────────────────────────────────────────

const fmt = (n: number) => Math.round(n).toLocaleString();
const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;
const f1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString();
const num = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

const Num: React.FC<{ value: number; onChange: (v: number) => void; suffix?: string; width?: string; ariaLabel: string; prefix?: string }> = ({ value, onChange, suffix, width = 'w-16', ariaLabel, prefix }) => (
    <span className="inline-flex items-center gap-1">
        {prefix && <span className="text-xs text-slate-500 dark:text-slate-400">{prefix}</span>}
        <input type="number" min={0} step="any" value={Number.isFinite(value) ? value : 0} aria-label={ariaLabel}
            onChange={e => onChange(num(e.target.value))}
            className={`${width} text-sm px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-right`} />
        {suffix && <span className="text-xs text-slate-500 dark:text-slate-400">{suffix}</span>}
    </span>
);

const card = 'bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm';
const TABS = ['Scope', 'Activities', 'Estimate', 'Resources & Timeline', 'Summary'] as const;
type Tab = typeof TABS[number];

// ── Component ─────────────────────────────────────────────────────────────────

const EffortEstimate: React.FC = () => {
    const [tab, setTab] = useState<Tab>('Scope');
    const [templateCount, setTemplateCount] = useState(100);
    const [mixMode, setMixMode] = useState<'default' | 'custom'>('default');
    const [customCounts, setCustomCounts] = useState<Record<string, number>>({ static: 0, simple: 60, medium: 20, complex: 15, super: 5 });
    const [tiers, setTiers] = useState<Tier[]>(DEFAULT_TIERS);
    const [iqaPct, setIqaPct] = useState(40);
    const [pmoCfg, setPmoCfg] = useState<PmoCfg>(DEFAULT_PMO);
    const [acts, setActs] = useState<Activity[]>(DEFAULT_ACTIVITIES);
    const [view, setView] = useState<'accel' | 'manual'>('accel');
    const [expanded, setExpanded] = useState<string | null>(null);
    // resources & timeline
    const [mode, setMode] = useState<'duration' | 'team'>('duration');
    const [durValue, setDurValue] = useState(6);
    const [durUnit, setDurUnit] = useState<'weeks' | 'months'>('months');
    const [hoursPerMonth, setHoursPerMonth] = useState(180);
    const [pyramid, setPyramid] = useState<Record<Level, number>>({ lead: 10, senior: 30, junior: 60 });
    const [windows, setWindows] = useState<Record<RoleKey, Win>>(DEFAULT_WINDOWS);
    const [team, setTeam] = useState<Record<RoleKey, number>>({ mgr: 1, md: 1, arch: 1, lead: 1, senior: 2, junior: 4, iqa: 2 });
    // pricing
    const [rate, setRate] = useState(80);
    const [contingency, setContingency] = useState(0);

    const counts = mixMode === 'default' ? defaultCounts(templateCount, tiers) : customCounts;
    const totalForms = tiers.reduce((n, t) => n + (counts[t.id] ?? 0), 0);
    const formHours = tiers.reduce((n, t) => n + (counts[t.id] ?? 0) * t.hours, 0);

    const calc = useMemo(() => computeEstimate(acts, formHours, iqaPct), [acts, formHours, iqaPct]);
    const durMonths = durUnit === 'months' ? durValue : durValue / WEEKS_PER_MONTH;
    const planOpts: PlanOpts = { mode, durMonths, team, hoursPerMonth, pyramid, windows, pmo: pmoCfg };
    const planAccel = useMemo(() => buildPlan(calc.rows, 'accel', calc.accel, planOpts), [calc, mode, durMonths, team, hoursPerMonth, pyramid, windows, pmoCfg]);
    const planManual = useMemo(() => buildPlan(calc.rows, 'manual', calc.manual, planOpts), [calc, mode, durMonths, team, hoursPerMonth, pyramid, windows, pmoCfg]);
    const plan = view === 'accel' ? planAccel : planManual;
    // Totals including PMO (which comes from the timeline).
    const withPmo = (d: Totals, p: typeof planAccel): Totals => ({ ...d, pmo: p.pmo.total, total: d.ba + d.build + d.qa + p.pmo.total });
    const tot = { manual: withPmo(calc.manual, planManual), accel: withPmo(calc.accel, planAccel) };
    const shown = view === 'accel' ? tot.accel : tot.manual;
    const saving = tot.manual.total > 0 ? Math.round(((tot.manual.total - tot.accel.total) / tot.manual.total) * 100) : 0;
    const formShare = acts.filter(a => a.locked).reduce((n, a) => n + a.pct, 0);
    const setPmo = (k: keyof PmoCfg, v: number) => setPmoCfg(c => ({ ...c, [k]: v }));

    const price = (hours: number) => hours * rate * (1 + contingency / 100);

    const setAct = (id: string, patch: Partial<Activity>) => setActs(prev => prev.map(a => (a.id === id ? { ...a, ...patch } : a)));
    const setUnit = (id: string, patch: Partial<NonNullable<Activity['unit']>>) => setActs(prev => prev.map(a => (a.id === id && a.unit ? { ...a, unit: { ...a.unit, ...patch } } : a)));
    const setTier = (id: Tier['id'], hours: number) => setTiers(prev => prev.map(t => (t.id === id ? { ...t, hours } : t)));
    const switchToCustomMix = () => { setCustomCounts({ ...defaultCounts(templateCount, tiers) }); setMixMode('custom'); };
    const addCustom = () => setActs(prev => [...prev, { id: `custom-${Date.now().toString(36)}`, name: 'Custom activity', group: 'project', phase: 'test', enabled: true, pct: 5, saving: 0, split: sp(34, 33, 33), hint: 'Your own activity — % of the form-level hours.', custom: true }]);
    const resetAll = () => { setActs(DEFAULT_ACTIVITIES); setTiers(DEFAULT_TIERS); setIqaPct(40); setPmoCfg(DEFAULT_PMO); };

    // The header count drives everything. In a custom mix it rescales the mix proportionally.
    const changeForms = (n: number) => {
        const v = Math.max(0, Math.floor(n));
        setTemplateCount(v);
        if (mixMode === 'custom') {
            const cur = tiers.map(t => customCounts[t.id] ?? 0);
            const w = cur.some(x => x > 0) ? cur : tiers.map(t => t.defaultPct);
            const next = splitCounts(v, w);
            setCustomCounts(Object.fromEntries(tiers.map((t, i) => [t.id, next[i]])));
        }
    };
    const changeTierCount = (id: string, v: number) => {
        const next = { ...customCounts, [id]: Math.floor(v) };
        setCustomCounts(next);
        setTemplateCount(tiers.reduce((n, t) => n + (next[t.id] ?? 0), 0));
    };

    const useRecommendedTeam = () => {
        const rec = buildPlan(calc.rows, view, view === 'accel' ? calc.accel : calc.manual, { ...planOpts, mode: 'duration' });
        const h = (id: RoleKey) => Math.max(1, rec.byId[id]?.heads ?? 1);
        setTeam({ mgr: 1, md: 1, arch: 1, lead: h('lead'), senior: h('senior'), junior: h('junior'), iqa: h('iqa') });
        setMode('team');
    };

    const csv = () => {
        const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const lines: (string | number)[][] = [
            ['Effort Estimate'], ['Templates', totalForms], ...tiers.map(t => [`${t.label} (${t.hours}h each)`, counts[t.id] ?? 0]), ['Independent QA % of Build', iqaPct], ['Senior Manager h/week', f1(plan.pmo.smPerWeek)], ['MD h/month', pmoCfg.mdPerMonth], ['Architect h/week', f1(plan.pmo.archPerWeek)], [],
            ['Activity', 'Level', 'Manual hours', 'With accelerators', 'BA (manual)', 'Build (manual)', 'QA (manual)', 'BA (accel)', 'Build (accel)', 'QA (accel)'],
            ...calc.rows.map(r => [r.a.name + (r.a.unit ? ` (${r.a.unit.count} ${r.a.unit.label})` : ''), r.a.group === 'form' ? 'Per template' : 'Project', Math.round(r.manual), Math.round(r.accel), ...ROLES.map(x => Math.round(r.roleManual[x.id])), ...ROLES.map(x => Math.round(r.roleAccel[x.id]))]),
            [], ['Role', 'Manual hours', 'With accelerators'],
            ['BA', Math.round(tot.manual.ba), Math.round(tot.accel.ba)], ['Build', Math.round(tot.manual.build), Math.round(tot.accel.build)],
            ['QA', Math.round(tot.manual.qa), Math.round(tot.accel.qa)], ['PMO', Math.round(tot.manual.pmo), Math.round(tot.accel.pmo)],
            ['Total hours', Math.round(tot.manual.total), Math.round(tot.accel.total)],
            [], ['Pricing (USD)', 'Manual', 'With accelerators'], ['Blended rate / hour', rate, rate], ['Contingency %', contingency, contingency],
            ['Ballpark price', Math.round(price(tot.manual.total)), Math.round(price(tot.accel.total))],
            [], [`Team plan (${view === 'accel' ? 'with accelerators' : 'manual'})`, 'People', 'Hours', `${hoursPerMonth} hours per person per month`],
            ...plan.all.map(r => [r.label, r.heads, Math.round(r.hours)]),
            ['Duration (months)', f1(plan.Dm)], [],
            ['Monthly allocation (people)', ...Array.from({ length: plan.nM }, (_, m) => `Month ${m + 1}`)],
            ...plan.all.map(r => [r.label, ...r.monthHeads]), ['Total people', ...plan.totalHeadsByMonth], ['Total hours', ...plan.totalHoursByMonth.map(Math.round)],
            [], ['Phase', 'Start week', 'End week', 'Hours'],
            ...plan.phases.map(p => [p.label, f1(p.start + 1), f1(p.end), Math.round(p.hours)]),
        ];
        const blob = new Blob(['﻿' + lines.map(l => l.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = 'effort-estimate.csv'; a.click(); URL.revokeObjectURL(url);
    };

    const getPayload = () => ({
        templates: totalForms, mix: Object.fromEntries(tiers.map(t => [t.label, { count: counts[t.id], hoursEach: t.hours }])), independentQaPct: iqaPct, pmo: { seniorManagerHours: Math.round(plan.pmo.sm), mdHours: Math.round(plan.pmo.md), architectHours: Math.round(plan.pmo.arch) },
        activities: calc.rows.map(r => ({ name: r.a.name, level: r.a.group, pct: r.a.pct, unit: r.a.unit, saving: r.a.saving, manualHours: Math.round(r.manual), acceleratedHours: Math.round(r.accel) })),
        manual: Object.fromEntries(Object.entries(tot.manual).map(([k, v]) => [k, Math.round(v)])),
        accelerated: Object.fromEntries(Object.entries(tot.accel).map(([k, v]) => [k, Math.round(v)])),
        pricing: { currency: 'USD', blendedRate: rate, contingencyPct: contingency, manual: Math.round(price(tot.manual.total)), accelerated: Math.round(price(tot.accel.total)) },
        plan: { scenario: view, months: Math.round(plan.Dm * 10) / 10, hoursPerPersonPerMonth: hoursPerMonth, monthlyPeople: plan.totalHeadsByMonth, heads: { manager: plan.mgr.heads, independentQa: plan.byId.iqa?.heads ?? 0, ...Object.fromEntries(plan.levels.map(l => [l.id, l.heads])) }, phases: plan.phases.map(p => ({ phase: p.label, startWeek: Math.round(p.start * 10) / 10, endWeek: Math.round(p.end * 10) / 10, hours: Math.round(p.hours) })) },
    });

    // ── Render ──
    const tickStep = plan.D <= 16 ? 1 : plan.D <= 40 ? 4 : plan.D <= 80 ? 8 : 13;
    const ticks = Array.from({ length: Math.floor(plan.D / tickStep) + 1 }, (_, i) => i * tickStep);
    const maxHeads = Math.max(1, ...plan.totalHeadsByMonth);
    const warnings: string[] = [];
    if (plan.fteTotal > 30) warnings.push(`This needs about ${f1(plan.fteTotal)} people working full time in parallel — consider a longer duration.`);
    if (mode === 'duration' && plan.Dm > 0 && plan.Dm < 1) warnings.push('A duration under a month is unlikely to be realistic for this effort.');
    if (mode === 'team' && plan.Dm > 36) warnings.push('The resulting duration is over 3 years — add people or reduce scope.');
    if (pyramid.lead + pyramid.senior + pyramid.junior === 0) warnings.push('Set a non-zero Lead / Senior / Junior mix.');
    const monthLabel = (r: { startM: number; endM: number; hours: number }) => (r.hours > 0 ? `M${Math.floor(r.startM + 1e-9) + 1}–M${Math.max(1, Math.ceil(r.endM - 1e-9))}` : '—');

    return (
        <div className="max-w-6xl mx-auto space-y-4">
            {/* Sticky header: the number of forms drives everything */}
            <div className={`${card} sticky top-0 z-30 !py-3 shadow-md`}>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">Number of forms</label>
                        <input type="number" min={0} value={totalForms} aria-label="Number of forms" onChange={e => changeForms(num(e.target.value))}
                            className="w-28 text-2xl font-bold px-2 py-0.5 rounded border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-700 text-slate-900 dark:text-white tabular-nums" />
                        <p className="text-[11px] text-slate-400 mt-0.5">{tiers.map(t => `${counts[t.id] ?? 0} ${t.label.split(' ')[0]}`).join(' · ')}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-6 flex-1 min-w-[260px]">
                        <div><p className="text-[11px] text-slate-400">Manual</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{fmt(tot.manual.total)} h</p></div>
                        <div><p className="text-[11px] text-emerald-600 dark:text-emerald-400">With accelerators</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{fmt(tot.accel.total)} h</p></div>
                        <div><p className="text-[11px] text-slate-400">Ballpark ({view === 'accel' ? 'accel.' : 'manual'})</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{usd(price(shown.total))}</p></div>
                        <div><p className="text-[11px] text-slate-400">Team / duration</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{plan.heads} · {f1(plan.Dm)} mo</p></div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 overflow-hidden text-xs font-semibold" role="group" aria-label="Scenario">
                            {(['accel', 'manual'] as const).map(v => <button key={v} onClick={() => setView(v)} className={`px-3 py-1.5 ${view === v ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>{v === 'accel' ? 'With accelerators' : 'Manual'}</button>)}
                        </div>
                        <button onClick={csv} className="text-xs font-semibold px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">CSV</button>
                        <SaveToProjectButton accelerator="Effort Estimate" title={`Effort estimate — ${totalForms} templates`}
                            summary={`${fmt(tot.manual.total)} h manual, ${fmt(tot.accel.total)} h with accelerators; ${usd(price(tot.accel.total))} (accel.)`} getPayload={getPayload} />
                    </div>
                </div>
                <div className="flex flex-wrap gap-1 mt-3 -mb-1" role="tablist">
                    {TABS.map(t => (
                        <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                            className={`px-3 py-1.5 text-sm font-semibold rounded-t-lg border-b-2 ${tab === t ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400' : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}>{t}</button>
                    ))}
                </div>
            </div>

            {/* ── Scope ── */}
            {tab === 'Scope' && (
                <div className={`${card} space-y-5`}>
                    <div>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Complexity mix</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">Change the number of forms in the header at any time; the mix follows it.</p>
                        <div className="flex flex-wrap gap-2 mt-2">
                            <button onClick={() => setMixMode('default')} className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${mixMode === 'default' ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'}`}>Standard mix (0 static · 60 / 20 / 15 / 5 %)</button>
                            <button onClick={switchToCustomMix} className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${mixMode === 'custom' ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'}`}>I know the mix</button>
                        </div>
                        <div className="mt-3 overflow-x-auto">
                            <table className="text-sm w-full max-w-2xl">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-left"><th className="py-1 pr-4 font-semibold">Tier</th><th className="py-1 pr-4 font-semibold">Forms</th><th className="py-1 pr-4 font-semibold">Hours per form</th><th className="py-1 font-semibold text-right">Hours</th></tr></thead>
                                <tbody>
                                    {tiers.map(t => (
                                        <tr key={t.id} className="border-t border-slate-100 dark:border-slate-700">
                                            <td className="py-1.5 pr-4 text-slate-700 dark:text-slate-200">{t.label}</td>
                                            <td className="py-1.5 pr-4">
                                                {mixMode === 'default'
                                                    ? <span className="tabular-nums text-slate-700 dark:text-slate-200">{counts[t.id]}</span>
                                                    : <Num value={customCounts[t.id] ?? 0} onChange={v => changeTierCount(t.id, v)} ariaLabel={`${t.label} forms`} />}
                                            </td>
                                            <td className="py-1.5 pr-4"><Num value={t.hours} onChange={v => setTier(t.id, v)} suffix="h" ariaLabel={`${t.label} hours per form`} /></td>
                                            <td className="py-1.5 text-right tabular-nums text-slate-700 dark:text-slate-200">{fmt((counts[t.id] ?? 0) * t.hours)}</td>
                                        </tr>
                                    ))}
                                    <tr className="border-t border-slate-300 dark:border-slate-600 font-semibold text-slate-800 dark:text-slate-100">
                                        <td className="py-1.5 pr-4">Total</td><td className="py-1.5 pr-4 tabular-nums">{totalForms}</td><td />
                                        <td className="py-1.5 text-right tabular-nums">{fmt(formHours)} h</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400 mt-2">Tip: Cluster's complexity tiers can tell you the real mix — enter its counts under “I know the mix”.</p>
                    </div>
                    <div>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Independent QA</p>
                        <div className="mt-2 flex flex-wrap items-center gap-3"><Num value={iqaPct} onChange={setIqaPct} suffix="% of Build effort" width="w-20" ariaLabel="Independent QA percent of build" /><span className="text-xs text-slate-400">A separate team covering end-to-end testing, on top of the form-level QA. Currently {fmt(shown.iqa)} h.</span></div>
                    </div>
                    <div>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">PMO <span className="font-normal text-slate-400">— from the timeline, so it grows with the duration (set it on Resources &amp; Timeline)</span></p>
                        <div className="mt-2 grid gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">Senior Manager (one person, throughout):
                                <Num value={pmoCfg.smMin} onChange={v => setPmo('smMin', v)} suffix="–" width="w-14" ariaLabel="Senior Manager minimum hours per week" />
                                <Num value={pmoCfg.smMax} onChange={v => setPmo('smMax', v)} suffix="h / week, rising with size from" width="w-14" ariaLabel="Senior Manager maximum hours per week" />
                                <Num value={pmoCfg.sizeLow} onChange={v => setPmo('sizeLow', v)} suffix="to" width="w-20" ariaLabel="Size where Senior Manager hours start to rise" />
                                <Num value={pmoCfg.sizeHigh} onChange={v => setPmo('sizeHigh', v)} suffix="delivery hours" width="w-20" ariaLabel="Size where Senior Manager hours peak" />
                                <span className="text-slate-400">→ now {f1(plan.pmo.smPerWeek)} h / week</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">Managing Director: <Num value={pmoCfg.mdPerMonth} onChange={v => setPmo('mdPerMonth', v)} suffix="h / month" width="w-14" ariaLabel="Managing Director hours per month" /></div>
                            <div className="flex flex-wrap items-center gap-2">Architect, only above
                                <Num value={pmoCfg.archAbove} onChange={v => setPmo('archAbove', v)} suffix="delivery hours:" width="w-20" ariaLabel="Delivery hours above which an architect is added" />
                                <Num value={pmoCfg.archMin} onChange={v => setPmo('archMin', v)} suffix="–" width="w-14" ariaLabel="Architect minimum hours per week" />
                                <Num value={pmoCfg.archMax} onChange={v => setPmo('archMax', v)} suffix="h / week (reaches the top at twice that size)" width="w-14" ariaLabel="Architect maximum hours per week" />
                                <span className="text-slate-400">→ {plan.pmo.archPerWeek > 0 ? `now ${f1(plan.pmo.archPerWeek)} h / week` : `not needed at ${fmt(shown.ba + shown.build + shown.qa)} h`}</span>
                            </div>
                        </div>
                    </div>
                    <div className="flex justify-end"><button onClick={() => setTab('Activities')} className="px-5 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700">Next: activities →</button></div>
                </div>
            )}

            {/* ── Activities ── */}
            {tab === 'Activities' && (
                <div className={`${card} space-y-5`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Which activities apply?</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">Untick what isn't needed (for example Business rules when mock-ups already carry them). For Integration and Vendor testing enter how many — each one adds effort. “Roles” sets the BA / Build / QA split.</p>
                        </div>
                        <button onClick={resetAll} className="text-xs text-indigo-500 hover:underline">Reset assumptions</button>
                    </div>
                    {(['form', 'project'] as const).map(g => (
                        <div key={g} className="space-y-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                {g === 'form' ? `Per-form work — Analyze & document + Build + Unit test are mandatory and make up the per-form hours (now ${formShare}%); the others are optional extras on top` : `Project-level work — % of the ${fmt(formHours)} h per-form total, or count × hours`}
                            </p>
                            {acts.filter(a => a.group === g).map(a => (
                                <div key={a.id} className={`rounded-lg border px-3 py-2 ${a.enabled ? 'border-slate-200 dark:border-slate-700' : 'border-slate-100 dark:border-slate-800 opacity-60'}`}>
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <label className="flex items-center gap-2 flex-1 min-w-[220px] cursor-pointer">
                                            <input type="checkbox" checked={a.enabled || !!a.locked} disabled={a.locked} title={a.locked ? 'Mandatory — part of the per-form hours' : undefined} onChange={e => setAct(a.id, { enabled: e.target.checked })} />
                                            {a.custom
                                                ? <input value={a.name} onChange={e => setAct(a.id, { name: e.target.value })} className="flex-1 text-sm px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100" aria-label="Activity name" />
                                                : <span className="text-sm font-medium text-slate-800 dark:text-slate-100">{a.name}</span>}
                                        </label>
                                        {a.unit ? (
                                            <span className="inline-flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                                                <Num value={a.unit.count} onChange={v => setUnit(a.id, { count: Math.floor(v) })} suffix={a.unit.label} width="w-14" ariaLabel={`Number of ${a.unit.label}`} />
                                                × <Num value={a.unit.hoursEach} onChange={v => setUnit(a.id, { hoursEach: v })} suffix="h each" width="w-16" ariaLabel={`${a.name} hours each`} />
                                                = <b className="text-slate-700 dark:text-slate-200 tabular-nums">{fmt(a.unit.count * a.unit.hoursEach)} h</b>
                                            </span>
                                        ) : <Num value={a.pct} onChange={v => setAct(a.id, { pct: v })} suffix="%" ariaLabel={`${a.name} percent`} />}
                                        <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400" title="Effort saved when our accelerators are used">saving <Num value={a.saving} onChange={v => setAct(a.id, { saving: Math.min(100, v) })} suffix="%" width="w-14" ariaLabel={`${a.name} accelerator saving`} /></span>
                                        <button onClick={() => setExpanded(expanded === a.id ? null : a.id)} className="text-xs text-indigo-500 hover:underline">Roles {expanded === a.id ? '▴' : '▾'}</button>
                                        {a.custom && <button onClick={() => setActs(p => p.filter(x => x.id !== a.id))} className="text-xs text-red-500 hover:underline">Remove</button>}
                                    </div>
                                    <p className="text-xs text-slate-400 mt-0.5 ml-6">{a.hint}</p>
                                    {expanded === a.id && (
                                        <div className="mt-2 ml-6 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                                            {ROLES.map(r => <span key={r.id} className="inline-flex items-center gap-1">{r.label}<Num value={a.split[r.id]} onChange={v => setAct(a.id, { split: { ...a.split, [r.id]: v } })} suffix="%" width="w-14" ariaLabel={`${a.name} ${r.label} split`} /></span>)}
                                            {a.split.ba + a.split.build + a.split.qa !== 100 && <span className="text-amber-600 dark:text-amber-400">Adds up to {a.split.ba + a.split.build + a.split.qa}% — scaled to 100%.</span>}
                                            {a.custom && (
                                                <label className="inline-flex items-center gap-1">Timeline phase
                                                    <select value={a.phase} onChange={e => setAct(a.id, { phase: e.target.value as PhaseId })} className="text-xs px-1 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100">
                                                        {PHASES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                                                    </select>
                                                </label>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    ))}
                    <button onClick={addCustom} className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-indigo-400">+ Add an activity</button>
                    <div className="flex justify-between">
                        <button onClick={() => setTab('Scope')} className="px-4 py-2 rounded-lg text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300">← Back</button>
                        <button onClick={() => setTab('Estimate')} className="px-5 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700">Show estimate →</button>
                    </div>
                </div>
            )}

            {/* ── Estimate ── */}
            {tab === 'Estimate' && (
                <>
                    <div className="grid gap-4 md:grid-cols-3">
                        <div className={card}>
                            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Manual (no accelerators)</p>
                            <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{fmt(tot.manual.total)} <span className="text-base font-medium text-slate-400">h</span></p>
                            <p className="text-xs text-slate-400 mt-1">≈ {fmt(tot.manual.total / 8)} person-days · PMO {fmt(tot.manual.pmo)} h</p>
                        </div>
                        <div className={`${card} border-emerald-300 dark:border-emerald-800`}>
                            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">With our accelerators</p>
                            <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{fmt(tot.accel.total)} <span className="text-base font-medium text-slate-400">h</span></p>
                            <p className="text-xs text-slate-400 mt-1">≈ {fmt(tot.accel.total / 8)} person-days · PMO {fmt(tot.accel.pmo)} h</p>
                        </div>
                        <div className={card}>
                            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Saving</p>
                            <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">{saving}%</p>
                            <p className="text-xs text-slate-400 mt-1">{fmt(tot.manual.total - tot.accel.total)} hours · {totalForms} forms, {calc.rows.length} activities</p>
                        </div>
                    </div>
                    <div className={`${card} space-y-4`}>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Hours by role <span className="font-normal text-slate-400">({view === 'accel' ? 'with accelerators' : 'manual'} — switch in the header)</span></p>
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                            {([['BA', shown.ba], ['Build', shown.build], ['QA', shown.qa], ['PMO', shown.pmo], ['Total', shown.total]] as [string, number][]).map(([l, v], i) => (
                                <div key={l} className={`rounded-lg px-3 py-2 ${i === 4 ? 'bg-indigo-50 dark:bg-indigo-900/30' : 'bg-slate-50 dark:bg-slate-700/40'}`}>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">{l}</p>
                                    <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">{fmt(v)} <span className="text-xs font-medium text-slate-400">h</span></p>
                                </div>
                            ))}
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-right border-b border-slate-200 dark:border-slate-700">
                                    <th className="py-1.5 pr-3 text-left font-semibold">Activity</th><th className="py-1.5 px-2 font-semibold">Manual h</th><th className="py-1.5 px-2 font-semibold">With accel. h</th>
                                    <th className="py-1.5 px-2 font-semibold">BA</th><th className="py-1.5 px-2 font-semibold">Build</th><th className="py-1.5 px-2 font-semibold">QA</th>
                                </tr></thead>
                                <tbody>
                                    {calc.rows.map(r => {
                                        const rh = view === 'accel' ? r.roleAccel : r.roleManual;
                                        return (
                                            <tr key={r.a.id} className="border-b border-slate-100 dark:border-slate-700/60 text-right tabular-nums text-slate-700 dark:text-slate-200">
                                                <td className="py-1.5 pr-3 text-left">{r.a.name}{r.a.unit ? ` (${r.a.unit.count})` : ''} <span className="text-[10px] text-slate-400">{r.a.group === 'form' ? 'per form' : 'project'}</span></td>
                                                <td className="py-1.5 px-2">{fmt(r.manual)}</td><td className="py-1.5 px-2">{fmt(r.accel)}</td>
                                                <td className="py-1.5 px-2">{fmt(rh.ba)}</td><td className="py-1.5 px-2">{fmt(rh.build)}</td><td className="py-1.5 px-2">{fmt(rh.qa)}</td>
                                            </tr>
                                        );
                                    })}
                                    <tr className="border-b border-slate-100 dark:border-slate-700/60 text-right tabular-nums text-slate-700 dark:text-slate-200">
                                        <td className="py-1.5 pr-3 text-left">Independent QA — end-to-end <span className="text-[10px] text-slate-400">{iqaPct}% of Build</span></td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.iqa)}</td><td className="py-1.5 px-2">{fmt(tot.accel.iqa)}</td>
                                        <td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">{fmt(shown.iqa)}</td>
                                    </tr>
                                    <tr className="text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                                        <td className="py-1.5 pr-3 text-left">Subtotal before PMO</td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.total - tot.manual.pmo)}</td><td className="py-1.5 px-2">{fmt(tot.accel.total - tot.accel.pmo)}</td>
                                        <td className="py-1.5 px-2">{fmt(shown.ba)}</td><td className="py-1.5 px-2">{fmt(shown.build)}</td><td className="py-1.5 px-2">{fmt(shown.qa)}</td>
                                    </tr>
                                    <tr className="border-b border-slate-100 dark:border-slate-700/60 text-right tabular-nums text-slate-700 dark:text-slate-200">
                                        <td className="py-1.5 pr-3 text-left">PMO — Senior Manager {fmt(plan.pmo.sm)} h + MD {fmt(plan.pmo.md)} h{plan.pmo.arch > 0 ? ` + Architect ${fmt(plan.pmo.arch)} h` : ''} <span className="text-[10px] text-slate-400">over {f1(plan.Dm)} months</span></td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.pmo)}</td><td className="py-1.5 px-2">{fmt(tot.accel.pmo)}</td><td className="py-1.5 px-2" colSpan={3}>—</td>
                                    </tr>
                                    <tr className="text-right tabular-nums font-bold text-slate-900 dark:text-white">
                                        <td className="py-1.5 pr-3 text-left">Total</td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.total)}</td><td className="py-1.5 px-2">{fmt(tot.accel.total)}</td><td className="py-1.5 px-2" colSpan={3} />
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400">Per-form activities use {fmt(formHours)} h (forms × hours per tier); project-level percentages are of that same figure, so they scale with the number and complexity of forms. Integration and vendor testing are count × hours each. Independent QA is a percentage of the Build hours. PMO is not a percentage: it follows the duration set on the Resources &amp; Timeline tab. Accelerator savings are planning assumptions, not measured results.</p>
                    </div>
                </>
            )}

            {/* ── Resources & Timeline ── */}
            {tab === 'Resources & Timeline' && (
                <div className="space-y-4">
                    <div className={`${card} space-y-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 overflow-hidden text-xs font-semibold" role="group" aria-label="Planning mode">
                                <button onClick={() => setMode('duration')} className={`px-3 py-1.5 ${mode === 'duration' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>I set the duration → people needed</button>
                                <button onClick={() => setMode('team')} className={`px-3 py-1.5 ${mode === 'team' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>I set the team → duration</button>
                            </div>
                            <p className="text-xs text-slate-400">Scenario: <b>{view === 'accel' ? 'with accelerators' : 'manual'}</b> ({fmt(shown.total)} h) — change it in the header.</p>
                        </div>
                        <div className="flex flex-wrap items-end gap-x-8 gap-y-3 text-xs text-slate-500 dark:text-slate-400">
                            {mode === 'duration' ? (
                                <div>
                                    <p className="font-semibold mb-1">Target duration</p>
                                    <span className="inline-flex items-center gap-2">
                                        <Num value={durValue} onChange={setDurValue} width="w-20" ariaLabel="Duration" />
                                        <select value={durUnit} onChange={e => setDurUnit(e.target.value as 'weeks' | 'months')} aria-label="Duration unit" className="text-sm px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100"><option value="weeks">weeks</option><option value="months">months</option></select>
                                        <span>≈ {f1(durMonths)} months</span>
                                    </span>
                                </div>
                            ) : (
                                <div>
                                    <p className="font-semibold mb-1 flex items-center gap-2">Team size <button onClick={useRecommendedTeam} className="text-indigo-500 hover:underline font-normal">start from the recommendation for {f1(durMonths)} months</button></p>
                                    <span className="inline-flex flex-wrap items-center gap-3">
                                        {ROLE_ROWS.filter(r => !PMO_IDS.includes(r.id) && plan.byId[r.id]).map(r => <span key={r.id} className="inline-flex items-center gap-1">{r.label}<Num value={team[r.id]} onChange={v => setTeam(t => ({ ...t, [r.id]: Math.floor(v) }))} width="w-14" ariaLabel={`${r.label} headcount`} /></span>)}
                                    </span>
                                </div>
                            )}
                            <div>
                                <p className="font-semibold mb-1">Hours per person per month</p>
                                <Num value={hoursPerMonth} onChange={setHoursPerMonth} suffix="h" width="w-20" ariaLabel="Hours per person per month" />
                            </div>
                            <div>
                                <p className="font-semibold mb-1">Delivery mix (Lead / Senior / Junior)</p>
                                <span className="inline-flex items-center gap-2">
                                    {LEVELS.map(l => <Num key={l.id} value={pyramid[l.id]} onChange={v => setPyramid(p => ({ ...p, [l.id]: v }))} suffix="%" width="w-14" prefix={l.label} ariaLabel={`${l.label} percent`} />)}
                                </span>
                            </div>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                            <p className="font-semibold mb-1">When each role is on the project <span className="font-normal text-slate-400">(% of the duration: joins at – leaves at)</span></p>
                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                {ROLE_ROWS.filter(r => !PMO_IDS.includes(r.id) && plan.byId[r.id]).map(r => (
                                    <span key={r.id} className="inline-flex items-center gap-1">
                                        <span className={`inline-block w-2.5 h-2.5 rounded-sm ${r.color}`} />{r.label}
                                        <Num value={windows[r.id].start} onChange={v => setWindows(w => ({ ...w, [r.id]: { ...w[r.id], start: Math.min(v, w[r.id].end - 1) } }))} width="w-14" ariaLabel={`${r.label} joins at percent`} suffix="–" />
                                        <Num value={windows[r.id].end} onChange={v => setWindows(w => ({ ...w, [r.id]: { ...w[r.id], end: Math.min(100, Math.max(v, w[r.id].start + 1)) } }))} width="w-14" ariaLabel={`${r.label} leaves at percent`} suffix="%" />
                                    </span>
                                ))}
                                <button onClick={() => setWindows(DEFAULT_WINDOWS)} className="text-indigo-500 hover:underline">Reset</button>
                            </div>
                        </div>
                        {pyramid.lead + pyramid.senior + pyramid.junior !== 100 && <p className="text-xs text-amber-600 dark:text-amber-400">The mix adds up to {pyramid.lead + pyramid.senior + pyramid.junior}% — scaled to 100%.</p>}
                        {warnings.map(w => <p key={w} className="text-xs text-amber-600 dark:text-amber-400">⚠ {w}</p>)}
                    </div>

                    <div className={`${card} space-y-3`}>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Resource mix</p>
                            <p className="text-xs text-slate-400">{plan.heads} people in total · {f1(plan.Dm)} months · peak {plan.peakHeads} on the project at once · {hoursPerMonth} h per person per month</p>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-right border-b border-slate-200 dark:border-slate-700">
                                    <th className="py-1.5 pr-3 text-left font-semibold">Role</th><th className="py-1.5 px-2 font-semibold">People</th><th className="py-1.5 px-2 font-semibold">On project</th><th className="py-1.5 px-2 font-semibold">Avg. load</th>
                                    <th className="py-1.5 px-2 font-semibold">BA h</th><th className="py-1.5 px-2 font-semibold">Build h</th><th className="py-1.5 px-2 font-semibold">QA h</th><th className="py-1.5 px-2 font-semibold">Total h</th>
                                </tr></thead>
                                <tbody className="tabular-nums text-right text-slate-700 dark:text-slate-200">
                                    {plan.all.map(r => (
                                        <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700/60">
                                            <td className="py-1.5 pr-3 text-left"><span className={`inline-block w-2.5 h-2.5 rounded-sm mr-2 ${r.color}`} />{r.label}{LEVELS.some(l => l.id === r.id) && <span className="text-[10px] text-slate-400"> {Math.round(r.share * 100)}%</span>}</td>
                                            <td className="py-1.5 px-2 font-semibold">{r.heads}</td><td className="py-1.5 px-2">{monthLabel(r)}</td><td className="py-1.5 px-2">{r.heads ? `${Math.round(r.util * 100)}%` : '—'}</td>
                                            {PMO_IDS.includes(r.id)
                                                ? <><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td></>
                                                : <><td className="py-1.5 px-2">{fmt(r.hoursByRole.ba)}</td><td className="py-1.5 px-2">{fmt(r.hoursByRole.build)}</td><td className="py-1.5 px-2">{fmt(r.hoursByRole.qa)}</td></>}
                                            <td className="py-1.5 px-2">{fmt(r.hours)}</td>
                                        </tr>
                                    ))}
                                    <tr className="font-semibold text-slate-800 dark:text-slate-100"><td className="py-1.5 pr-3 text-left">Total</td><td className="py-1.5 px-2">{plan.heads}</td><td /><td /><td className="py-1.5 px-2">{fmt(shown.ba)}</td><td className="py-1.5 px-2">{fmt(shown.build)}</td><td className="py-1.5 px-2">{fmt(shown.qa)}</td><td className="py-1.5 px-2">{fmt(shown.total)}</td></tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400">People = role hours ÷ (months on the project × {hoursPerMonth} h), rounded up. Avg. load is how full those people are while on the project. In “team” mode the duration is set by the most constrained role. The Senior Manager, MD and Architect are one part-time person each, present every month (hours = duration × the weekly / monthly figures on the Scope tab); Independent QA is sized on its own.</p>
                    </div>

                    <div className={`${card} space-y-3`}>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Month-wise resource allocation</p>
                        {plan.nM > 0 ? (
                            <>
                                <div className="overflow-x-auto">
                                    <table className="text-sm min-w-full">
                                        <thead><tr className="text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                                            <th className="py-1.5 pr-3 text-left font-semibold sticky left-0 bg-white dark:bg-slate-800">Role</th>
                                            {Array.from({ length: plan.nM }, (_, m) => <th key={m} className="py-1.5 px-2 text-center font-semibold whitespace-nowrap">Month {m + 1}</th>)}
                                        </tr></thead>
                                        <tbody className="tabular-nums text-center text-slate-700 dark:text-slate-200">
                                            {plan.all.map(r => (
                                                <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700/60">
                                                    <td className="py-1.5 pr-3 text-left whitespace-nowrap sticky left-0 bg-white dark:bg-slate-800"><span className={`inline-block w-2.5 h-2.5 rounded-sm mr-2 ${r.color}`} />{r.label}</td>
                                                    {r.monthHeads.map((h, m) => (
                                                        <td key={m} className="py-1 px-2" title={h ? `${r.label}: ${h} people, ${fmt(r.monthHours[m])} h in month ${m + 1}` : `${r.label}: not on the project`}>
                                                            {h ? <><span className={`inline-block min-w-[1.75rem] rounded px-1.5 py-0.5 font-bold text-white ${r.color}`}>{h}</span><div className="text-[10px] text-slate-400">{fmt(r.monthHours[m])} h</div></> : <span className="text-slate-300 dark:text-slate-600">–</span>}
                                                        </td>
                                                    ))}
                                                </tr>
                                            ))}
                                            <tr className="font-semibold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-700/60">
                                                <td className="py-1.5 pr-3 text-left sticky left-0 bg-white dark:bg-slate-800">Total people</td>{plan.totalHeadsByMonth.map((h, m) => <td key={m} className="py-1.5 px-2">{h}</td>)}
                                            </tr>
                                            <tr className="text-slate-600 dark:text-slate-300">
                                                <td className="py-1.5 pr-3 text-left sticky left-0 bg-white dark:bg-slate-800">Hours</td>{plan.totalHoursByMonth.map((h, m) => <td key={m} className="py-1.5 px-2">{fmt(h)}</td>)}
                                            </tr>
                                            <tr className="text-slate-500 dark:text-slate-400">
                                                <td className="py-1.5 pr-3 text-left sticky left-0 bg-white dark:bg-slate-800">Load</td>{plan.totalHeadsByMonth.map((h, m) => <td key={m} className="py-1.5 px-2">{h ? `${Math.round((plan.totalHoursByMonth[m] / (h * hoursPerMonth)) * 100)}%` : '–'}</td>)}
                                            </tr>
                                        </tbody>
                                    </table>
                                </div>
                                <div className="flex items-end gap-2 h-28 pt-2" aria-label="People on the project by month">
                                    {plan.totalHeadsByMonth.map((tot, m) => (
                                        <div key={m} className="flex-1 flex flex-col items-center justify-end h-full min-w-[18px]">
                                            <div className="w-full max-w-[56px] flex flex-col-reverse rounded-t overflow-hidden" style={{ height: `${(tot / maxHeads) * 100}%` }} title={`Month ${m + 1}: ${tot} people`}>
                                                {plan.all.map(r => r.monthHeads[m] ? <div key={r.id} className={r.color} style={{ height: `${(r.monthHeads[m] / tot) * 100}%` }} /> : null)}
                                            </div>
                                            <span className="text-[10px] text-slate-400 mt-1">M{m + 1}</span>
                                        </div>
                                    ))}
                                </div>
                                <p className="text-xs text-slate-400">Hours are spread evenly across the months a role is on the project (partial first/last months carry proportionally fewer hours). PMO (Senior Manager, MD, Architect) runs throughout; Lead joins early and stays; Senior joins later and stays; Junior joins later still and rolls off early; Independent QA joins once build is well under way — change the join/leave points above.</p>
                            </>
                        ) : <p className="text-sm text-slate-400">Nothing to plan — tick some activities and set a duration or team.</p>}
                    </div>

                    <div className={`${card} space-y-3`}>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Tentative timeline</p>
                        {plan.D > 0 && plan.phases.length > 0 ? (
                            <>
                                <div className="relative ml-44 mr-2 h-5 text-[10px] text-slate-400">
                                    {ticks.map(t => <span key={t} className="absolute -translate-x-1/2" style={{ left: `${(t / plan.D) * 100}%` }}>W{t + 1}</span>)}
                                </div>
                                <div className="space-y-1.5">
                                    {plan.phases.map(p => (
                                        <div key={p.id} className="flex items-center">
                                            <span className="w-44 shrink-0 pr-3 text-xs text-slate-600 dark:text-slate-300 truncate" title={p.label}>{p.label}</span>
                                            <div className="relative flex-1 h-6 mr-2 bg-slate-100 dark:bg-slate-700/40 rounded">
                                                <div className={`absolute top-0 h-6 rounded ${p.color} flex items-center justify-center text-[10px] font-semibold text-white overflow-hidden whitespace-nowrap`}
                                                    style={{ left: `${(p.start / plan.D) * 100}%`, width: `${Math.max(((p.end - p.start) / plan.D) * 100, 1.5)}%` }}
                                                    title={`${p.label}: week ${f1(p.start + 1)}–${f1(p.end)} · ${fmt(p.hours)} h`}>
                                                    {(p.end - p.start) / plan.D > 0.1 ? `${fmt(p.hours)} h` : ''}
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                <p className="text-xs text-slate-400">Integration and Vendor testing have their own bars (shown when ticked on the Activities tab). Phase length follows its share of the effort, with each phase starting when the previous one is about three-quarters done (hypercare starts after release). A planning sketch — calendar dates, holidays and dependencies are not modelled.</p>
                            </>
                        ) : <p className="text-sm text-slate-400">Nothing to plot — tick some activities and set a duration or team.</p>}
                    </div>
                </div>
            )}

            {/* ── Summary ── */}
            {tab === 'Summary' && (
                <div className="space-y-4">
                    <div className={`${card} space-y-4`}>
                        <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Blended rate (USD per hour)
                                <div className="mt-1"><Num value={rate} onChange={setRate} prefix="$" suffix="/ h" width="w-24" ariaLabel="Blended rate per hour" /></div>
                            </label>
                            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Contingency / risk
                                <div className="mt-1"><Num value={contingency} onChange={setContingency} suffix="%" width="w-20" ariaLabel="Contingency percent" /></div>
                            </label>
                            <p className="text-xs text-slate-400 max-w-sm">The rate applies to every hour, PMO included. Ballpark figures in USD for planning — not a quote.</p>
                        </div>
                        <div className="grid gap-4 md:grid-cols-3">
                            {[
                                { title: 'Manual', t: tot.manual, tone: '' },
                                { title: 'With our accelerators', t: tot.accel, tone: 'border-emerald-300 dark:border-emerald-800' },
                            ].map(s => (
                                <div key={s.title} className={`rounded-xl border p-4 ${s.tone || 'border-slate-200 dark:border-slate-700'}`}>
                                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">{s.title}</p>
                                    <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{usd(price(s.t.total))}</p>
                                    <p className="text-xs text-slate-400 mt-1">{fmt(s.t.total)} h × ${rate}{contingency ? ` + ${contingency}% contingency` : ''}</p>
                                    <p className="text-xs text-slate-400">≈ {usd(price(s.t.total) / Math.max(1, totalForms))} per form</p>
                                </div>
                            ))}
                            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4">
                                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Saving with accelerators</p>
                                <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">{usd(price(tot.manual.total - tot.accel.total))}</p>
                                <p className="text-xs text-slate-400 mt-1">{saving}% · {fmt(tot.manual.total - tot.accel.total)} hours</p>
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-sm max-w-3xl">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-right border-b border-slate-200 dark:border-slate-700">
                                    <th className="py-1.5 pr-3 text-left font-semibold">Role</th><th className="py-1.5 px-2 font-semibold">Manual h</th><th className="py-1.5 px-2 font-semibold">Manual $</th><th className="py-1.5 px-2 font-semibold">With accel. h</th><th className="py-1.5 px-2 font-semibold">With accel. $</th>
                                </tr></thead>
                                <tbody className="tabular-nums text-right text-slate-700 dark:text-slate-200">
                                    {([['BA', 'ba'], ['Build', 'build'], ['QA (incl. independent QA)', 'qa'], ['PMO', 'pmo']] as const).map(([l, k]) => (
                                        <tr key={k} className="border-b border-slate-100 dark:border-slate-700/60">
                                            <td className="py-1.5 pr-3 text-left">{l}</td><td className="py-1.5 px-2">{fmt(calc.manual[k])}</td><td className="py-1.5 px-2">{usd(price(calc.manual[k]))}</td><td className="py-1.5 px-2">{fmt(calc.accel[k])}</td><td className="py-1.5 px-2">{usd(price(calc.accel[k]))}</td>
                                        </tr>
                                    ))}
                                    <tr className="font-semibold text-slate-900 dark:text-white"><td className="py-1.5 pr-3 text-left">Total</td><td className="py-1.5 px-2">{fmt(tot.manual.total)}</td><td className="py-1.5 px-2">{usd(price(tot.manual.total))}</td><td className="py-1.5 px-2">{fmt(tot.accel.total)}</td><td className="py-1.5 px-2">{usd(price(tot.accel.total))}</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className={`${card} grid gap-4 md:grid-cols-2`}>
                        <div>
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">Scope</p>
                            <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-0.5">
                                <li>{totalForms} forms: {tiers.map(t => `${counts[t.id] ?? 0} ${t.label.toLowerCase()}`).join(', ')}</li>
                                <li>Activities: {calc.rows.map(r => r.a.name + (r.a.unit ? ` (${r.a.unit.count})` : '')).join(', ')}</li>
                                <li>Independent QA {iqaPct}% of Build · PMO {fmt(shown.pmo)} h (Senior Manager {f1(plan.pmo.smPerWeek)} h/week, MD {pmoCfg.mdPerMonth} h/month{plan.pmo.arch > 0 ? `, Architect ${f1(plan.pmo.archPerWeek)} h/week` : ''})</li>
                            </ul>
                        </div>
                        <div>
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">Team &amp; timeline ({view === 'accel' ? 'with accelerators' : 'manual'})</p>
                            <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-0.5">
                                <li>{plan.heads} people: Sr Manager 1, MD 1{plan.byId.arch ? ', Architect 1' : ''}, Lead {plan.levels[0].heads}, Senior {plan.levels[1].heads}, Junior {plan.levels[2].heads}, Independent QA {plan.byId.iqa?.heads ?? 0}</li>
                                <li>≈ {f1(plan.Dm)} months ({f1(plan.D)} weeks)</li>
                                <li className="text-xs text-slate-400">Manual: {planManual.heads} people / {f1(planManual.Dm)} months · With accelerators: {planAccel.heads} people / {f1(planAccel.Dm)} months (same planning settings)</li>
                            </ul>
                            <button onClick={() => setTab('Resources & Timeline')} className="text-xs text-indigo-500 hover:underline mt-1">Edit team &amp; timeline</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default EffortEstimate;
export { DEFAULT_ACTIVITIES, DEFAULT_TIERS, defaultCounts, buildPlan };
