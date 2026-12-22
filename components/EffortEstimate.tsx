// Effort Estimate — top-down effort, team and price estimate for a template programme.
// Pure client-side, no AI. A sticky header keeps the number of forms (the key driver) always visible with
// live totals; tabs: Scope · Activities · Estimate · Resources & Timeline · Summary (pricing).
//
// Model (all numbers editable in the UI):
//   form-level hours    = Σ tier (forms × hours per form)                  e.g. 100 forms → 60×6 + 20×12 + 15×30 + 5×60 = 1,350
//   per-template activity = form-level hours × share %                       (Analyze, Rationalize, Dynamic fields, Business rules, Build, Unit test)
//   project activity      = form-level hours × %                              (SIT, UAT, Performance, Regression, BAU, Deploy, Train, Hypercare)
//   counted activity      = count × hours each                                (Integration, Vendor testing: every one adds effort)
//   each activity's hours are split BA / Build / QA; PMO = PMO % × (BA + Build + QA)
//   "with accelerators"   = each activity's hours reduced by its saving %
// Resources & timeline: delivery hours (BA+Build+QA) are spread over a Lead / Senior / Junior pyramid, Manager = PMO hours.
// Phases are laid out with a 25 % overlap and durations proportional to their hours (a tentative plan, not a schedule).
// Price = total hours × blended rate × (1 + contingency).

import React, { useMemo, useState } from 'react';
import SaveToProjectButton from './SaveToProjectButton';

// ── Types & defaults ─────────────────────────────────────────────────────────

type Role = 'ba' | 'build' | 'qa';
const ROLES: { id: Role; label: string }[] = [{ id: 'ba', label: 'BA' }, { id: 'build', label: 'Build' }, { id: 'qa', label: 'QA' }];

type PhaseId = 'discovery' | 'build' | 'test' | 'uat' | 'release' | 'hypercare';
const PHASES: { id: PhaseId; label: string; color: string }[] = [
    { id: 'discovery', label: 'Discovery & design',         color: 'bg-sky-500' },
    { id: 'build',     label: 'Build & unit test',          color: 'bg-indigo-500' },
    { id: 'test',      label: 'Testing (SIT, regression…)', color: 'bg-violet-500' },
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
}

interface Tier { id: 'simple' | 'medium' | 'complex' | 'super'; label: string; hours: number; defaultPct: number }

const DEFAULT_TIERS: Tier[] = [
    { id: 'simple',  label: 'Simple',        hours: 6,  defaultPct: 60 },
    { id: 'medium',  label: 'Medium',        hours: 12, defaultPct: 20 },
    { id: 'complex', label: 'Complex',       hours: 30, defaultPct: 15 },
    { id: 'super',   label: 'Super complex', hours: 60, defaultPct: 5 },
];

const sp = (ba: number, build: number, qa: number): Record<Role, number> => ({ ba, build, qa });

const DEFAULT_ACTIVITIES: Activity[] = [
    // Per template: shares of the per-form hours (default 100% in total)
    { id: 'analyze',   name: 'Analyze & document',            group: 'form', phase: 'discovery', enabled: true, pct: 20, saving: 15, split: sp(90, 10, 0),  hint: 'Study the existing template and document it. Skip if current documentation is reliable.' },
    { id: 'rationalize', name: 'Rationalize',                 group: 'form', phase: 'discovery', enabled: true, pct: 5,  saving: 40, split: sp(80, 20, 0),  hint: 'Find duplicates / near-duplicates and decide what to retire or merge (Cluster).' },
    { id: 'fields',    name: 'Identify dynamic fields',       group: 'form', phase: 'discovery', enabled: true, pct: 10, saving: 35, split: sp(60, 40, 0),  hint: 'Find variable content and map it to the data schema (Dynamic Fields).' },
    { id: 'rules',     name: 'Business rules',                group: 'form', phase: 'discovery', enabled: true, pct: 10, saving: 30, split: sp(90, 10, 0),  hint: 'Extract and confirm conditional / calculation rules. Untick if mock-ups already carry proper business rules.' },
    { id: 'build',     name: 'Build',                         group: 'form', phase: 'build',     enabled: true, pct: 40, saving: 10, split: sp(0, 100, 0),  hint: 'Build the template in the target CCM tool.' },
    { id: 'unit',      name: 'Unit test (with mocked-up data)', group: 'form', phase: 'build',   enabled: true, pct: 15, saving: 30, split: sp(0, 40, 60),  hint: 'Developer / QA unit testing on mock data (Test Cases + Test Data).' },
    // Counted: every integration / vendor adds effort
    { id: 'integration', name: 'Integration',                 group: 'project', phase: 'build', enabled: true,  pct: 0, unit: { label: 'integrations', count: 2, hoursEach: 80 }, saving: 0, split: sp(10, 80, 10), hint: 'Each upstream data source or downstream channel/system to connect. Enter how many.' },
    { id: 'vendor',    name: 'Vendor testing',                group: 'project', phase: 'test',  enabled: false, pct: 0, unit: { label: 'vendors', count: 1, hoursEach: 60 },       saving: 0, split: sp(20, 10, 70), hint: 'Each print / mail / delivery vendor to certify with. Enter how many.' },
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

interface Totals { ba: number; build: number; qa: number; pmo: number; total: number }
interface Row { a: Activity; manual: number; accel: number; roleManual: Record<Role, number>; roleAccel: Record<Role, number> }

function roleHours(hours: number, split: Record<Role, number>): Record<Role, number> {
    const sum = split.ba + split.build + split.qa || 1;
    return { ba: (hours * split.ba) / sum, build: (hours * split.build) / sum, qa: (hours * split.qa) / sum };
}

function totalsOf(rows: Row[], key: 'roleManual' | 'roleAccel', pmoPct: number): Totals {
    const t = { ba: 0, build: 0, qa: 0 };
    rows.forEach(r => ROLES.forEach(({ id }) => { t[id] += r[key][id]; }));
    const pmo = ((t.ba + t.build + t.qa) * pmoPct) / 100;
    return { ...t, pmo, total: t.ba + t.build + t.qa + pmo };
}

export function computeEstimate(acts: Activity[], formHours: number, pmoPct: number) {
    const rows: Row[] = acts.filter(a => a.enabled).map(a => {
        const manual = a.unit ? a.unit.count * a.unit.hoursEach : (formHours * a.pct) / 100;
        const accel = manual * (1 - Math.min(100, a.saving) / 100);
        return { a, manual, accel, roleManual: roleHours(manual, a.split), roleAccel: roleHours(accel, a.split) };
    });
    return {
        rows,
        manual: totalsOf(rows, 'roleManual', pmoPct),
        accel: totalsOf(rows, 'roleAccel', pmoPct),
        manualLow: totalsOf(rows, 'roleManual', 15).total, manualHigh: totalsOf(rows, 'roleManual', 20).total,
        accelLow: totalsOf(rows, 'roleAccel', 15).total, accelHigh: totalsOf(rows, 'roleAccel', 20).total,
    };
}

// ── Resources & timeline ─────────────────────────────────────────────────────

type Level = 'lead' | 'senior' | 'junior';
const LEVELS: { id: Level; label: string }[] = [{ id: 'lead', label: 'Lead' }, { id: 'senior', label: 'Senior' }, { id: 'junior', label: 'Junior' }];
const WEEKS_PER_MONTH = 4.345;

interface PlanOpts { mode: 'duration' | 'team'; durWeeks: number; team: Record<'mgr' | Level, number>; prodHours: number; pyramid: Record<Level, number> }
interface PlacedPhase { id: PhaseId; label: string; color: string; hours: number; start: number; end: number }

/** Lays phases out (durations ∝ hours, 25 % overlap, hypercare after release) scaled to `D` weeks, with the weekly FTE curve. */
function schedule(phases: { id: PhaseId; label: string; color: string; hours: number }[], D: number, prod: number) {
    const total = phases.reduce((n, p) => n + p.hours, 0);
    if (!phases.length || total <= 0 || D <= 0) return { placed: [] as PlacedPhase[], curve: [] as number[], peak: 0, avg: 0 };
    const w = phases.map(p => Math.max(p.hours / total, 0.05));
    const raw: { s: number; e: number }[] = [];
    phases.forEach((p, i) => {
        const ov = i === 0 || p.id === 'hypercare' ? 0 : 0.25;
        const s = i === 0 ? 0 : raw[i - 1].e - ov * w[i];
        raw.push({ s, e: s + w[i] });
    });
    const k = D / raw[raw.length - 1].e;
    const placed: PlacedPhase[] = phases.map((p, i) => ({ ...p, start: raw[i].s * k, end: raw[i].e * k }));
    const n = Math.max(1, Math.min(104, Math.ceil(D)));
    const curve = Array.from({ length: n }, (_, i) => {
        const t = ((i + 0.5) * D) / n;
        return placed.reduce((sum, p) => (t >= p.start && t <= p.end ? sum + p.hours / ((p.end - p.start) * prod) : sum), 0);
    });
    return { placed, curve, peak: Math.max(...curve), avg: total / (D * prod) };
}

function buildPlan(rows: Row[], view: 'accel' | 'manual', t: Totals, o: PlanOpts) {
    const rk = view === 'accel' ? 'roleAccel' : 'roleManual';
    const phases = PHASES.map(p => ({
        ...p, hours: rows.filter(r => r.a.phase === p.id).reduce((n, r) => n + r[rk].ba + r[rk].build + r[rk].qa, 0),
    })).filter(p => p.hours > 0.01);
    const psum = o.pyramid.lead + o.pyramid.senior + o.pyramid.junior || 1;
    const share: Record<Level, number> = { lead: o.pyramid.lead / psum, senior: o.pyramid.senior / psum, junior: o.pyramid.junior / psum };
    const prod = Math.max(1, o.prodHours);

    let D = o.durWeeks;
    if (o.mode === 'team') {
        const D0 = 10, s0 = schedule(phases, D0, prod);
        const needs = LEVELS.map(l => (share[l.id] > 0 ? (D0 * share[l.id] * s0.peak) / Math.max(o.team[l.id], 0.01) : 0));
        needs.push(t.pmo > 0 ? t.pmo / (Math.max(o.team.mgr, 0.01) * prod) : 0);
        D = Math.max(...needs, 0);
    }
    const s = schedule(phases, D, prod);
    const levels = LEVELS.map(l => {
        const fte = share[l.id] * s.peak;
        const heads = o.mode === 'duration' ? (fte > 0 ? Math.max(1, Math.ceil(fte - 1e-9)) : 0) : o.team[l.id];
        const avgFte = share[l.id] * s.avg;
        return {
            id: l.id, label: l.label, share: share[l.id], fte, avgFte, heads,
            util: heads > 0 ? avgFte / heads : 0,
            hours: { ba: t.ba * share[l.id], build: t.build * share[l.id], qa: t.qa * share[l.id], total: (t.ba + t.build + t.qa) * share[l.id] },
        };
    });
    const mgrFte = D > 0 ? t.pmo / (D * prod) : 0;
    const mgr = { fte: mgrFte, heads: o.mode === 'duration' ? (t.pmo > 0 ? Math.max(1, Math.ceil(mgrFte - 1e-9)) : 0) : o.team.mgr, hours: t.pmo };
    const heads = levels.reduce((n, l) => n + l.heads, 0) + mgr.heads;
    return { D, ...s, levels, mgr, heads, phases: s.placed };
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
    const [customCounts, setCustomCounts] = useState<Record<string, number>>({ simple: 60, medium: 20, complex: 15, super: 5 });
    const [tiers, setTiers] = useState<Tier[]>(DEFAULT_TIERS);
    const [pmoPct, setPmoPct] = useState(17.5);
    const [acts, setActs] = useState<Activity[]>(DEFAULT_ACTIVITIES);
    const [view, setView] = useState<'accel' | 'manual'>('accel');
    const [expanded, setExpanded] = useState<string | null>(null);
    // resources & timeline
    const [mode, setMode] = useState<'duration' | 'team'>('duration');
    const [durValue, setDurValue] = useState(6);
    const [durUnit, setDurUnit] = useState<'weeks' | 'months'>('months');
    const [hoursPerWeek, setHoursPerWeek] = useState(40);
    const [utilPct, setUtilPct] = useState(85);
    const [pyramid, setPyramid] = useState<Record<Level, number>>({ lead: 10, senior: 30, junior: 60 });
    const [team, setTeam] = useState<Record<'mgr' | Level, number>>({ mgr: 1, lead: 1, senior: 3, junior: 6 });
    // pricing
    const [rate, setRate] = useState(80);
    const [contingency, setContingency] = useState(0);

    const counts = mixMode === 'default' ? defaultCounts(templateCount, tiers) : customCounts;
    const totalForms = tiers.reduce((n, t) => n + (counts[t.id] ?? 0), 0);
    const formHours = tiers.reduce((n, t) => n + (counts[t.id] ?? 0) * t.hours, 0);

    const calc = useMemo(() => computeEstimate(acts, formHours, pmoPct), [acts, formHours, pmoPct]);
    const shown = view === 'accel' ? calc.accel : calc.manual;
    const saving = calc.manual.total > 0 ? Math.round(((calc.manual.total - calc.accel.total) / calc.manual.total) * 100) : 0;
    const formShare = acts.filter(a => a.group === 'form' && a.enabled).reduce((n, a) => n + a.pct, 0);

    const durWeeks = durUnit === 'months' ? durValue * WEEKS_PER_MONTH : durValue;
    const prodHours = (hoursPerWeek * utilPct) / 100;
    const planOpts: PlanOpts = { mode, durWeeks, team, prodHours, pyramid };
    const plan = useMemo(() => buildPlan(calc.rows, view, shown, planOpts), [calc, view, shown, mode, durWeeks, team, prodHours, pyramid]);
    const planAccel = useMemo(() => buildPlan(calc.rows, 'accel', calc.accel, planOpts), [calc, mode, durWeeks, team, prodHours, pyramid]);
    const planManual = useMemo(() => buildPlan(calc.rows, 'manual', calc.manual, planOpts), [calc, mode, durWeeks, team, prodHours, pyramid]);

    const price = (hours: number) => hours * rate * (1 + contingency / 100);

    const setAct = (id: string, patch: Partial<Activity>) => setActs(prev => prev.map(a => (a.id === id ? { ...a, ...patch } : a)));
    const setUnit = (id: string, patch: Partial<NonNullable<Activity['unit']>>) => setActs(prev => prev.map(a => (a.id === id && a.unit ? { ...a, unit: { ...a.unit, ...patch } } : a)));
    const setTier = (id: Tier['id'], hours: number) => setTiers(prev => prev.map(t => (t.id === id ? { ...t, hours } : t)));
    const switchToCustomMix = () => { setCustomCounts({ ...defaultCounts(templateCount, tiers) }); setMixMode('custom'); };
    const addCustom = () => setActs(prev => [...prev, { id: `custom-${Date.now().toString(36)}`, name: 'Custom activity', group: 'project', phase: 'test', enabled: true, pct: 5, saving: 0, split: sp(34, 33, 33), hint: 'Your own activity — % of the form-level hours.', custom: true }]);
    const resetAll = () => { setActs(DEFAULT_ACTIVITIES); setTiers(DEFAULT_TIERS); setPmoPct(17.5); };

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
        const s = buildPlan(calc.rows, view, shown, { ...planOpts, mode: 'duration' });
        setTeam({ mgr: Math.max(1, s.mgr.heads), lead: Math.max(1, s.levels[0].heads), senior: Math.max(1, s.levels[1].heads), junior: Math.max(1, s.levels[2].heads) });
        setMode('team');
    };

    const csv = () => {
        const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const lines: (string | number)[][] = [
            ['Effort Estimate'], ['Templates', totalForms], ...tiers.map(t => [`${t.label} (${t.hours}h each)`, counts[t.id] ?? 0]), ['PMO %', pmoPct], [],
            ['Activity', 'Level', 'Manual hours', 'With accelerators', 'BA (manual)', 'Build (manual)', 'QA (manual)', 'BA (accel)', 'Build (accel)', 'QA (accel)'],
            ...calc.rows.map(r => [r.a.name + (r.a.unit ? ` (${r.a.unit.count} ${r.a.unit.label})` : ''), r.a.group === 'form' ? 'Per template' : 'Project', Math.round(r.manual), Math.round(r.accel), ...ROLES.map(x => Math.round(r.roleManual[x.id])), ...ROLES.map(x => Math.round(r.roleAccel[x.id]))]),
            [], ['Role', 'Manual hours', 'With accelerators'],
            ['BA', Math.round(calc.manual.ba), Math.round(calc.accel.ba)], ['Build', Math.round(calc.manual.build), Math.round(calc.accel.build)],
            ['QA', Math.round(calc.manual.qa), Math.round(calc.accel.qa)], ['PMO', Math.round(calc.manual.pmo), Math.round(calc.accel.pmo)],
            ['Total hours', Math.round(calc.manual.total), Math.round(calc.accel.total)],
            [], ['Pricing (USD)', 'Manual', 'With accelerators'], ['Blended rate / hour', rate, rate], ['Contingency %', contingency, contingency],
            ['Ballpark price', Math.round(price(calc.manual.total)), Math.round(price(calc.accel.total))],
            [], [`Team plan (${view === 'accel' ? 'with accelerators' : 'manual'})`, 'Heads', 'Avg FTE'],
            ['Manager (PMO)', plan.mgr.heads, f1(plan.mgr.fte)], ...plan.levels.map(l => [l.label, l.heads, f1(l.avgFte)]),
            ['Duration (weeks)', f1(plan.D)], [], ['Phase', 'Start week', 'End week', 'Hours'],
            ...plan.phases.map(p => [p.label, f1(p.start + 1), f1(p.end), Math.round(p.hours)]),
        ];
        const blob = new Blob(['﻿' + lines.map(l => l.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = 'effort-estimate.csv'; a.click(); URL.revokeObjectURL(url);
    };

    const getPayload = () => ({
        templates: totalForms, mix: Object.fromEntries(tiers.map(t => [t.label, { count: counts[t.id], hoursEach: t.hours }])), pmoPct,
        activities: calc.rows.map(r => ({ name: r.a.name, level: r.a.group, pct: r.a.pct, unit: r.a.unit, saving: r.a.saving, manualHours: Math.round(r.manual), acceleratedHours: Math.round(r.accel) })),
        manual: Object.fromEntries(Object.entries(calc.manual).map(([k, v]) => [k, Math.round(v)])),
        accelerated: Object.fromEntries(Object.entries(calc.accel).map(([k, v]) => [k, Math.round(v)])),
        pricing: { currency: 'USD', blendedRate: rate, contingencyPct: contingency, manual: Math.round(price(calc.manual.total)), accelerated: Math.round(price(calc.accel.total)) },
        plan: { scenario: view, weeks: Math.round(plan.D * 10) / 10, heads: { manager: plan.mgr.heads, ...Object.fromEntries(plan.levels.map(l => [l.id, l.heads])) }, phases: plan.phases.map(p => ({ phase: p.label, startWeek: Math.round(p.start * 10) / 10, endWeek: Math.round(p.end * 10) / 10, hours: Math.round(p.hours) })) },
    });

    // ── Render ──
    const tickStep = plan.D <= 16 ? 1 : plan.D <= 40 ? 4 : plan.D <= 80 ? 8 : 13;
    const ticks = Array.from({ length: Math.floor(plan.D / tickStep) + 1 }, (_, i) => i * tickStep);
    const peakCurve = Math.max(...plan.curve, 0.0001);
    const warnings: string[] = [];
    if (plan.avg > 30) warnings.push(`This needs about ${f1(plan.avg)} full-time people on average — consider a longer duration.`);
    if (mode === 'duration' && plan.D > 0 && plan.D < 4) warnings.push('A duration under 4 weeks is unlikely to be realistic for this effort.');
    if (mode === 'team' && plan.D > 156) warnings.push('The resulting duration is over 3 years — add people or reduce scope.');
    if (pyramid.lead + pyramid.senior + pyramid.junior === 0) warnings.push('Set a non-zero Lead / Senior / Junior mix.');

    return (
        <div className="max-w-6xl mx-auto space-y-4">
            {/* Sticky header: the number of forms drives everything */}
            <div className={`${card} sticky top-0 z-20 !py-3`}>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <div>
                        <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">Number of forms</label>
                        <input type="number" min={0} value={totalForms} aria-label="Number of forms" onChange={e => changeForms(num(e.target.value))}
                            className="w-28 text-2xl font-bold px-2 py-0.5 rounded border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-700 text-slate-900 dark:text-white tabular-nums" />
                        <p className="text-[11px] text-slate-400 mt-0.5">{tiers.map(t => `${counts[t.id] ?? 0} ${t.label.split(' ')[0]}`).join(' · ')}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-6 flex-1 min-w-[260px]">
                        <div><p className="text-[11px] text-slate-400">Manual</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{fmt(calc.manual.total)} h</p></div>
                        <div><p className="text-[11px] text-emerald-600 dark:text-emerald-400">With accelerators</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{fmt(calc.accel.total)} h</p></div>
                        <div><p className="text-[11px] text-slate-400">Ballpark ({view === 'accel' ? 'accel.' : 'manual'})</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{usd(price(shown.total))}</p></div>
                        <div><p className="text-[11px] text-slate-400">Team / duration</p><p className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">{plan.heads} · {f1(plan.D / WEEKS_PER_MONTH)} mo</p></div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 overflow-hidden text-xs font-semibold" role="group" aria-label="Scenario">
                            {(['accel', 'manual'] as const).map(v => <button key={v} onClick={() => setView(v)} className={`px-3 py-1.5 ${view === v ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>{v === 'accel' ? 'With accelerators' : 'Manual'}</button>)}
                        </div>
                        <button onClick={csv} className="text-xs font-semibold px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">CSV</button>
                        <SaveToProjectButton accelerator="Effort Estimate" title={`Effort estimate — ${totalForms} templates`}
                            summary={`${fmt(calc.manual.total)} h manual, ${fmt(calc.accel.total)} h with accelerators; ${usd(price(calc.accel.total))} (accel.)`} getPayload={getPayload} />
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
                            <button onClick={() => setMixMode('default')} className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${mixMode === 'default' ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'}`}>Standard mix (60 / 20 / 15 / 5 %)</button>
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
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">PMO effort</p>
                        <div className="mt-2 flex items-center gap-3"><Num value={pmoPct} onChange={setPmoPct} suffix="% of BA + Build + QA" width="w-20" ariaLabel="PMO percent" /><span className="text-xs text-slate-400">Typical range 15–20%; the Estimate tab also shows both ends.</span></div>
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
                                {g === 'form' ? `Per-form work — share of the per-form hours (ticked total ${formShare}%)` : `Project-level work — % of the ${fmt(formHours)} h per-form total, or count × hours`}
                            </p>
                            {acts.filter(a => a.group === g).map(a => (
                                <div key={a.id} className={`rounded-lg border px-3 py-2 ${a.enabled ? 'border-slate-200 dark:border-slate-700' : 'border-slate-100 dark:border-slate-800 opacity-60'}`}>
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <label className="flex items-center gap-2 flex-1 min-w-[220px] cursor-pointer">
                                            <input type="checkbox" checked={a.enabled} onChange={e => setAct(a.id, { enabled: e.target.checked })} />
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
                            <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{fmt(calc.manual.total)} <span className="text-base font-medium text-slate-400">h</span></p>
                            <p className="text-xs text-slate-400 mt-1">≈ {fmt(calc.manual.total / 8)} person-days · PMO 15–20%: {fmt(calc.manualLow)}–{fmt(calc.manualHigh)} h</p>
                        </div>
                        <div className={`${card} border-emerald-300 dark:border-emerald-800`}>
                            <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">With our accelerators</p>
                            <p className="text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{fmt(calc.accel.total)} <span className="text-base font-medium text-slate-400">h</span></p>
                            <p className="text-xs text-slate-400 mt-1">≈ {fmt(calc.accel.total / 8)} person-days · PMO 15–20%: {fmt(calc.accelLow)}–{fmt(calc.accelHigh)} h</p>
                        </div>
                        <div className={card}>
                            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Saving</p>
                            <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">{saving}%</p>
                            <p className="text-xs text-slate-400 mt-1">{fmt(calc.manual.total - calc.accel.total)} hours · {totalForms} forms, {calc.rows.length} activities</p>
                        </div>
                    </div>
                    <div className={`${card} space-y-4`}>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Hours by role <span className="font-normal text-slate-400">({view === 'accel' ? 'with accelerators' : 'manual'} — switch in the header)</span></p>
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                            {([['BA', shown.ba], ['Build', shown.build], ['QA', shown.qa], [`PMO (${pmoPct}%)`, shown.pmo], ['Total', shown.total]] as [string, number][]).map(([l, v], i) => (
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
                                    <tr className="text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                                        <td className="py-1.5 pr-3 text-left">Subtotal before PMO</td>
                                        <td className="py-1.5 px-2">{fmt(calc.manual.total - calc.manual.pmo)}</td><td className="py-1.5 px-2">{fmt(calc.accel.total - calc.accel.pmo)}</td>
                                        <td className="py-1.5 px-2">{fmt(shown.ba)}</td><td className="py-1.5 px-2">{fmt(shown.build)}</td><td className="py-1.5 px-2">{fmt(shown.qa)}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400">Per-form activities use {fmt(formHours)} h (forms × hours per tier); project-level percentages are of that same figure, so they scale with the number and complexity of forms. Integration and vendor testing are count × hours each. Accelerator savings are planning assumptions, not measured results.</p>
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
                                        <span>≈ {f1(durWeeks)} weeks</span>
                                    </span>
                                </div>
                            ) : (
                                <div>
                                    <p className="font-semibold mb-1 flex items-center gap-2">Team size <button onClick={useRecommendedTeam} className="text-indigo-500 hover:underline font-normal">start from the recommendation for {f1(durWeeks)} weeks</button></p>
                                    <span className="inline-flex flex-wrap items-center gap-3">
                                        {([['mgr', 'Manager'], ['lead', 'Lead'], ['senior', 'Senior'], ['junior', 'Junior']] as const).map(([k, l]) =>
                                            <span key={k} className="inline-flex items-center gap-1">{l}<Num value={team[k]} onChange={v => setTeam(t => ({ ...t, [k]: Math.floor(v) }))} width="w-14" ariaLabel={`${l} headcount`} /></span>)}
                                    </span>
                                </div>
                            )}
                            <div>
                                <p className="font-semibold mb-1">Productive hours per person</p>
                                <span className="inline-flex items-center gap-2"><Num value={hoursPerWeek} onChange={setHoursPerWeek} suffix="h/week ×" width="w-14" ariaLabel="Hours per week" /><Num value={utilPct} onChange={v => setUtilPct(Math.min(100, v))} suffix="% = " width="w-14" ariaLabel="Utilisation percent" /><b className="text-slate-700 dark:text-slate-200">{f1(prodHours)} h</b></span>
                            </div>
                            <div>
                                <p className="font-semibold mb-1">Delivery mix (Lead / Senior / Junior)</p>
                                <span className="inline-flex items-center gap-2">
                                    {LEVELS.map(l => <Num key={l.id} value={pyramid[l.id]} onChange={v => setPyramid(p => ({ ...p, [l.id]: v }))} suffix="%" width="w-14" prefix={l.label} ariaLabel={`${l.label} percent`} />)}
                                </span>
                            </div>
                        </div>
                        {pyramid.lead + pyramid.senior + pyramid.junior !== 100 && <p className="text-xs text-amber-600 dark:text-amber-400">The mix adds up to {pyramid.lead + pyramid.senior + pyramid.junior}% — scaled to 100%.</p>}
                        {warnings.map(w => <p key={w} className="text-xs text-amber-600 dark:text-amber-400">⚠ {w}</p>)}
                    </div>

                    <div className={`${card} space-y-3`}>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Resource mix</p>
                            <p className="text-xs text-slate-400">{plan.heads} people · {f1(plan.D)} weeks (≈ {f1(plan.D / WEEKS_PER_MONTH)} months) · average {f1(plan.avg + plan.mgr.fte)} FTE, peak {f1(plan.peak + plan.mgr.fte)} FTE</p>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-right border-b border-slate-200 dark:border-slate-700">
                                    <th className="py-1.5 pr-3 text-left font-semibold">Role</th><th className="py-1.5 px-2 font-semibold">People</th><th className="py-1.5 px-2 font-semibold">Avg. load</th>
                                    <th className="py-1.5 px-2 font-semibold">BA h</th><th className="py-1.5 px-2 font-semibold">Build h</th><th className="py-1.5 px-2 font-semibold">QA h</th><th className="py-1.5 px-2 font-semibold">Total h</th>
                                </tr></thead>
                                <tbody className="tabular-nums text-right text-slate-700 dark:text-slate-200">
                                    <tr className="border-b border-slate-100 dark:border-slate-700/60">
                                        <td className="py-1.5 pr-3 text-left">Manager (PMO)</td><td className="py-1.5 px-2 font-semibold">{plan.mgr.heads}</td><td className="py-1.5 px-2">{plan.mgr.heads ? `${Math.round((plan.mgr.fte / plan.mgr.heads) * 100)}%` : '—'}</td>
                                        <td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">{fmt(plan.mgr.hours)}</td>
                                    </tr>
                                    {plan.levels.map(l => (
                                        <tr key={l.id} className="border-b border-slate-100 dark:border-slate-700/60">
                                            <td className="py-1.5 pr-3 text-left">{l.label} <span className="text-[10px] text-slate-400">{Math.round(l.share * 100)}%</span></td><td className="py-1.5 px-2 font-semibold">{l.heads}</td><td className="py-1.5 px-2">{l.heads ? `${Math.round(l.util * 100)}%` : '—'}</td>
                                            <td className="py-1.5 px-2">{fmt(l.hours.ba)}</td><td className="py-1.5 px-2">{fmt(l.hours.build)}</td><td className="py-1.5 px-2">{fmt(l.hours.qa)}</td><td className="py-1.5 px-2">{fmt(l.hours.total)}</td>
                                        </tr>
                                    ))}
                                    <tr className="font-semibold text-slate-800 dark:text-slate-100"><td className="py-1.5 pr-3 text-left">Total</td><td className="py-1.5 px-2">{plan.heads}</td><td /><td className="py-1.5 px-2">{fmt(shown.ba)}</td><td className="py-1.5 px-2">{fmt(shown.build)}</td><td className="py-1.5 px-2">{fmt(shown.qa)}</td><td className="py-1.5 px-2">{fmt(shown.total)}</td></tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400">People are sized for the peak load (when phases overlap), so average load is below 100%. Each level takes its share of BA, Build and QA hours. In “team” mode the duration is set by the most constrained level.</p>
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
                                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 pt-2">People over time (delivery team, FTE)</p>
                                <div className="flex items-end ml-44 mr-2 h-20 gap-px" aria-label="Team load by week">
                                    {plan.curve.map((v, i) => (
                                        <div key={i} className="flex-1 bg-indigo-400/80 dark:bg-indigo-500/70 rounded-t" style={{ height: `${(v / peakCurve) * 100}%` }} title={`~week ${Math.round(((i + 0.5) * plan.D) / plan.curve.length) + 1}: ${f1(v)} FTE`} />
                                    ))}
                                </div>
                                <p className="text-xs text-slate-400">Phase length follows its share of the effort, with each phase starting when the previous one is about three-quarters done (hypercare starts after release). This is a planning sketch — not a resourced schedule; calendar dates, holidays and dependencies are not modelled.</p>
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
                                { title: 'Manual', t: calc.manual, tone: '' },
                                { title: 'With our accelerators', t: calc.accel, tone: 'border-emerald-300 dark:border-emerald-800' },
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
                                <p className="text-3xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums mt-1">{usd(price(calc.manual.total - calc.accel.total))}</p>
                                <p className="text-xs text-slate-400 mt-1">{saving}% · {fmt(calc.manual.total - calc.accel.total)} hours</p>
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="w-full text-sm max-w-3xl">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-right border-b border-slate-200 dark:border-slate-700">
                                    <th className="py-1.5 pr-3 text-left font-semibold">Role</th><th className="py-1.5 px-2 font-semibold">Manual h</th><th className="py-1.5 px-2 font-semibold">Manual $</th><th className="py-1.5 px-2 font-semibold">With accel. h</th><th className="py-1.5 px-2 font-semibold">With accel. $</th>
                                </tr></thead>
                                <tbody className="tabular-nums text-right text-slate-700 dark:text-slate-200">
                                    {([['BA', 'ba'], ['Build', 'build'], ['QA', 'qa'], ['PMO', 'pmo']] as const).map(([l, k]) => (
                                        <tr key={k} className="border-b border-slate-100 dark:border-slate-700/60">
                                            <td className="py-1.5 pr-3 text-left">{l}</td><td className="py-1.5 px-2">{fmt(calc.manual[k])}</td><td className="py-1.5 px-2">{usd(price(calc.manual[k]))}</td><td className="py-1.5 px-2">{fmt(calc.accel[k])}</td><td className="py-1.5 px-2">{usd(price(calc.accel[k]))}</td>
                                        </tr>
                                    ))}
                                    <tr className="font-semibold text-slate-900 dark:text-white"><td className="py-1.5 pr-3 text-left">Total</td><td className="py-1.5 px-2">{fmt(calc.manual.total)}</td><td className="py-1.5 px-2">{usd(price(calc.manual.total))}</td><td className="py-1.5 px-2">{fmt(calc.accel.total)}</td><td className="py-1.5 px-2">{usd(price(calc.accel.total))}</td></tr>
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
                                <li>PMO {pmoPct}% of delivery hours</li>
                            </ul>
                        </div>
                        <div>
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">Team &amp; timeline ({view === 'accel' ? 'with accelerators' : 'manual'})</p>
                            <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-0.5">
                                <li>{plan.heads} people: Manager {plan.mgr.heads}, Lead {plan.levels[0].heads}, Senior {plan.levels[1].heads}, Junior {plan.levels[2].heads}</li>
                                <li>≈ {f1(plan.D)} weeks ({f1(plan.D / WEEKS_PER_MONTH)} months)</li>
                                <li className="text-xs text-slate-400">Manual: {planManual.heads} people / {f1(planManual.D / WEEKS_PER_MONTH)} months · With accelerators: {planAccel.heads} people / {f1(planAccel.D / WEEKS_PER_MONTH)} months (same planning settings)</li>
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
