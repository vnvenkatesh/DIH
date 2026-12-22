// Effort Estimate — top-down effort estimate for migrating / building a set of CCM templates.
// Pure client-side, no AI. Three steps: (1) scope & complexity mix, (2) which activities apply,
// (3) the estimate (total hours split by BA / Build / QA / PMO, manual vs. with our accelerators).
//
// Model (all numbers editable in the UI):
//   form-level hours   = Σ tier (forms × hours per form)                       e.g. 100 forms → 60×6 + 20×12 + 15×30 + 5×60
//   form-level activity = form-level hours × share %          (Analyze, Rationalize, Dynamic fields, Business rules, Build, Unit test)
//   project-level item  = form-level hours × % of effort      (Integration, SIT, UAT, Vendor testing, Performance, Regression, …)
//   each activity's hours are split BA / Build / QA by its own percentages; PMO = PMO % × (BA + Build + QA)
//   "with accelerators" = each activity's hours reduced by its saving % (default savings are conservative assumptions).
// Unticking an activity removes its hours entirely (shares are not re-normalised).

import React, { useMemo, useState } from 'react';
import SaveToProjectButton from './SaveToProjectButton';

type Role = 'ba' | 'build' | 'qa';
const ROLES: { id: Role; label: string }[] = [{ id: 'ba', label: 'BA' }, { id: 'build', label: 'Build' }, { id: 'qa', label: 'QA' }];

interface Activity {
    id: string;
    name: string;
    group: 'form' | 'project';
    enabled: boolean;
    pct: number;                         // form: share of per-form hours; project: % of form-level hours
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
    // Form-level: shares of the per-form hours (default 100% in total)
    { id: 'analyze',   name: 'Analyze & document',            group: 'form', enabled: true, pct: 20, saving: 15, split: sp(90, 10, 0),  hint: 'Study the existing template and document it. Skip if current documentation is reliable.' },
    { id: 'rationalize', name: 'Rationalize',                 group: 'form', enabled: true, pct: 5,  saving: 40, split: sp(80, 20, 0),  hint: 'Find duplicates / near-duplicates and decide what to retire or merge (Cluster).' },
    { id: 'fields',    name: 'Identify dynamic fields',       group: 'form', enabled: true, pct: 10, saving: 35, split: sp(60, 40, 0),  hint: 'Find variable content and map it to the data schema (Dynamic Fields).' },
    { id: 'rules',     name: 'Business rules',                group: 'form', enabled: true, pct: 10, saving: 30, split: sp(90, 10, 0),  hint: 'Extract and confirm conditional / calculation rules. Untick if mock-ups already carry proper business rules.' },
    { id: 'build',     name: 'Build',                         group: 'form', enabled: true, pct: 40, saving: 10, split: sp(0, 100, 0),  hint: 'Build the template in the target CCM tool.' },
    { id: 'unit',      name: 'Unit test (with mocked-up data)', group: 'form', enabled: true, pct: 15, saving: 30, split: sp(0, 40, 60),  hint: 'Developer / QA unit testing on mock data (Test Cases + Test Data).' },
    // Project-level: % of the form-level hours
    { id: 'integration', name: 'Integration',                 group: 'project', enabled: true,  pct: 10, saving: 0,  split: sp(10, 80, 10), hint: 'Connect to upstream data sources and downstream channels / systems.' },
    { id: 'sit',       name: 'SIT (system integration test)', group: 'project', enabled: true,  pct: 20, saving: 10, split: sp(10, 20, 70), hint: 'End-to-end system integration testing (Output Validator helps).' },
    { id: 'uat',       name: 'Support UAT',                   group: 'project', enabled: true,  pct: 10, saving: 0,  split: sp(50, 20, 30), hint: 'Support business user acceptance testing and fix defects.' },
    { id: 'vendor',    name: 'Vendor testing',                group: 'project', enabled: false, pct: 5,  saving: 0,  split: sp(20, 10, 70), hint: 'Print / mail / delivery vendor certification. Tick if an external vendor is involved.' },
    { id: 'perf',      name: 'Performance testing',           group: 'project', enabled: false, pct: 5,  saving: 0,  split: sp(0, 30, 70),  hint: 'Volume and throughput testing. Tick for high-volume or batch runs.' },
    { id: 'regression', name: 'Regression',                   group: 'project', enabled: true,  pct: 10, saving: 30, split: sp(0, 10, 90),  hint: 'Re-test unchanged content after changes (Visual Compare / PDF Compare).' },
    { id: 'bau',       name: 'Business-as-usual changes build', group: 'project', enabled: false, pct: 5,  saving: 20, split: sp(20, 70, 10), hint: 'Changes arriving during the project. Tick if a BAU stream runs in parallel.' },
    { id: 'deploy',    name: 'Deploy',                        group: 'project', enabled: true,  pct: 4,  saving: 0,  split: sp(0, 70, 30),  hint: 'Release packaging, deployment and smoke test.' },
    { id: 'train',     name: 'Train',                         group: 'project', enabled: true,  pct: 3,  saving: 0,  split: sp(70, 30, 0),  hint: 'Train business users / support on the new templates.' },
    { id: 'hypercare', name: 'Hypercare',                     group: 'project', enabled: true,  pct: 8,  saving: 0,  split: sp(20, 50, 30), hint: 'Post go-live support and defect fixing.' },
];

// ── Calculation ───────────────────────────────────────────────────────────────

/** Splits n across the tiers by the default mix using largest remainders so the counts add up to n. */
function defaultCounts(n: number, tiers: Tier[]): Record<string, number> {
    const raw = tiers.map(t => (n * t.defaultPct) / 100);
    const out = raw.map(Math.floor);
    let left = n - out.reduce((a, b) => a + b, 0);
    raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac).forEach(({ i }) => { if (left > 0) { out[i]++; left--; } });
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
        const manual = (formHours * a.pct) / 100;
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
export { DEFAULT_ACTIVITIES, DEFAULT_TIERS, defaultCounts };

const fmt = (n: number) => Math.round(n).toLocaleString();
const num = (v: string) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

const Num: React.FC<{ value: number; onChange: (v: number) => void; suffix?: string; width?: string; ariaLabel: string }> = ({ value, onChange, suffix, width = 'w-16', ariaLabel }) => (
    <span className="inline-flex items-center gap-1">
        <input type="number" min={0} step="any" value={Number.isFinite(value) ? value : 0} aria-label={ariaLabel}
            onChange={e => onChange(num(e.target.value))}
            className={`${width} text-sm px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 text-right`} />
        {suffix && <span className="text-xs text-slate-500 dark:text-slate-400">{suffix}</span>}
    </span>
);

const card = 'bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm';

const EffortEstimate: React.FC = () => {
    const [step, setStep] = useState<1 | 2 | 3>(1);
    const [templateCount, setTemplateCount] = useState(100);
    const [mixMode, setMixMode] = useState<'default' | 'custom'>('default');
    const [customCounts, setCustomCounts] = useState<Record<string, number>>({ simple: 60, medium: 20, complex: 15, super: 5 });
    const [tiers, setTiers] = useState<Tier[]>(DEFAULT_TIERS);
    const [pmoPct, setPmoPct] = useState(17.5);
    const [acts, setActs] = useState<Activity[]>(DEFAULT_ACTIVITIES);
    const [view, setView] = useState<'accel' | 'manual'>('accel');
    const [expanded, setExpanded] = useState<string | null>(null);

    const counts = mixMode === 'default' ? defaultCounts(templateCount, tiers) : customCounts;
    const totalForms = tiers.reduce((n, t) => n + (counts[t.id] ?? 0), 0);
    const formHours = tiers.reduce((n, t) => n + (counts[t.id] ?? 0) * t.hours, 0);

    const calc = useMemo(() => computeEstimate(acts, formHours, pmoPct), [acts, formHours, pmoPct]);

    const shown = view === 'accel' ? calc.accel : calc.manual;
    const saving = calc.manual.total > 0 ? Math.round(((calc.manual.total - calc.accel.total) / calc.manual.total) * 100) : 0;
    const formShare = acts.filter(a => a.group === 'form' && a.enabled).reduce((n, a) => n + a.pct, 0);

    const setAct = (id: string, patch: Partial<Activity>) => setActs(prev => prev.map(a => (a.id === id ? { ...a, ...patch } : a)));
    const setTier = (id: Tier['id'], hours: number) => setTiers(prev => prev.map(t => (t.id === id ? { ...t, hours } : t)));
    const switchToCustomMix = () => { setCustomCounts({ ...defaultCounts(templateCount, tiers) }); setMixMode('custom'); };
    const addCustom = () => setActs(prev => [...prev, { id: `custom-${Date.now().toString(36)}`, name: 'Custom activity', group: 'project', enabled: true, pct: 5, saving: 0, split: sp(34, 33, 33), hint: 'Your own activity — % of the form-level hours.', custom: true }]);
    const resetAll = () => { setActs(DEFAULT_ACTIVITIES); setTiers(DEFAULT_TIERS); setPmoPct(17.5); };

    const csv = () => {
        const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const lines: (string | number)[][] = [
            ['Effort Estimate'], ['Templates', totalForms], ...tiers.map(t => [`${t.label} (${t.hours}h each)`, counts[t.id] ?? 0]), ['PMO %', pmoPct], [],
            ['Activity', 'Level', 'Manual hours', 'With accelerators', 'BA (manual)', 'Build (manual)', 'QA (manual)', 'BA (accel)', 'Build (accel)', 'QA (accel)'],
            ...calc.rows.map(r => [r.a.name, r.a.group === 'form' ? 'Form' : 'Project', Math.round(r.manual), Math.round(r.accel), ...ROLES.map(x => Math.round(r.roleManual[x.id])), ...ROLES.map(x => Math.round(r.roleAccel[x.id]))]),
            [], ['Role', 'Manual hours', 'With accelerators'],
            ['BA', Math.round(calc.manual.ba), Math.round(calc.accel.ba)], ['Build', Math.round(calc.manual.build), Math.round(calc.accel.build)],
            ['QA', Math.round(calc.manual.qa), Math.round(calc.accel.qa)], ['PMO', Math.round(calc.manual.pmo), Math.round(calc.accel.pmo)],
            ['Total', Math.round(calc.manual.total), Math.round(calc.accel.total)],
        ];
        const blob = new Blob(['﻿' + lines.map(l => l.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = 'effort-estimate.csv'; a.click(); URL.revokeObjectURL(url);
    };

    const stepper = (
        <ol className="flex items-center gap-2 text-xs font-semibold">
            {['Scope', 'Activities', 'Estimate'].map((l, i) => {
                const n = (i + 1) as 1 | 2 | 3;
                return (
                    <li key={l} className="flex items-center gap-2">
                        <button onClick={() => (n < step || totalForms > 0) && setStep(n)} className={`flex items-center gap-1.5 ${step === n ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}>
                            <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] text-white ${step === n ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'}`}>{n}</span>{l}
                        </button>
                        {i < 2 && <span className="text-slate-300">—</span>}
                    </li>
                );
            })}
        </ol>
    );

    return (
        <div className="max-w-6xl mx-auto space-y-4">
            <div className={card}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300">Effort Estimate</h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-3xl">
                            Estimate the effort to analyse, build, test and release a set of templates. Answer three short steps; every number is editable. Rule-of-thumb figures — validate them against your own delivery history.
                        </p>
                    </div>
                    {stepper}
                </div>
            </div>

            {/* ── Step 1: scope ── */}
            {step === 1 && (
                <div className={`${card} space-y-5`}>
                    <div>
                        <label className="text-sm font-semibold text-slate-700 dark:text-slate-200">1. How many templates are in scope?</label>
                        <div className="mt-2"><Num value={templateCount} onChange={v => setTemplateCount(Math.floor(v))} width="w-28" ariaLabel="Number of templates" suffix="templates" /></div>
                    </div>

                    <div>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">2. Complexity mix</p>
                        <div className="flex flex-wrap gap-2 mt-2">
                            <button onClick={() => setMixMode('default')} className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${mixMode === 'default' ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'}`}>Use the standard mix (60 / 20 / 15 / 5 %)</button>
                            <button onClick={switchToCustomMix} className={`text-xs font-semibold px-3 py-1.5 rounded-lg border ${mixMode === 'custom' ? 'bg-indigo-600 text-white border-indigo-600' : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'}`}>I know the mix</button>
                        </div>
                        <div className="mt-3 overflow-x-auto">
                            <table className="text-sm w-full max-w-2xl">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-left"><th className="py-1 pr-4 font-semibold">Tier</th><th className="py-1 pr-4 font-semibold">Templates</th><th className="py-1 pr-4 font-semibold">Hours per template</th><th className="py-1 font-semibold text-right">Hours</th></tr></thead>
                                <tbody>
                                    {tiers.map(t => (
                                        <tr key={t.id} className="border-t border-slate-100 dark:border-slate-700">
                                            <td className="py-1.5 pr-4 text-slate-700 dark:text-slate-200">{t.label}</td>
                                            <td className="py-1.5 pr-4">
                                                {mixMode === 'default'
                                                    ? <span className="tabular-nums text-slate-700 dark:text-slate-200">{counts[t.id]}</span>
                                                    : <Num value={customCounts[t.id] ?? 0} onChange={v => setCustomCounts(c => ({ ...c, [t.id]: Math.floor(v) }))} ariaLabel={`${t.label} templates`} />}
                                            </td>
                                            <td className="py-1.5 pr-4"><Num value={t.hours} onChange={v => setTier(t.id, v)} suffix="h" ariaLabel={`${t.label} hours per template`} /></td>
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
                        {mixMode === 'custom' && totalForms !== templateCount && <p className="text-xs text-amber-600 dark:text-amber-400 mt-2">The mix adds up to {totalForms} templates, not {templateCount}. The estimate uses the mix.</p>}
                        <p className="text-xs text-slate-400 mt-2">Tip: Cluster's complexity tiers can tell you the real mix — enter its counts under “I know the mix”.</p>
                    </div>

                    <div>
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">PMO effort</p>
                        <div className="mt-2 flex items-center gap-3"><Num value={pmoPct} onChange={setPmoPct} suffix="% of BA + Build + QA" width="w-20" ariaLabel="PMO percent" /><span className="text-xs text-slate-400">Typical range 15–20%; the estimate also shows both ends.</span></div>
                    </div>

                    <div className="flex justify-end"><button onClick={() => setStep(2)} disabled={totalForms < 1} className="px-5 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40">Next: choose activities →</button></div>
                </div>
            )}

            {/* ── Step 2: activities ── */}
            {step === 2 && (
                <div className={`${card} space-y-5`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">3. Which activities apply?</p>
                            <p className="text-xs text-slate-500 dark:text-slate-400">Untick what isn't needed (for example Business rules when mock-ups already carry them). Edit the % and the accelerator saving; “Roles” sets the BA / Build / QA split.</p>
                        </div>
                        <button onClick={resetAll} className="text-xs text-indigo-500 hover:underline">Reset assumptions</button>
                    </div>

                    {(['form', 'project'] as const).map(g => (
                        <div key={g} className="space-y-2">
                            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                                {g === 'form' ? `Per-template work — share of the per-template hours (ticked total ${formShare}%)` : `Project-level work — % of the ${fmt(formHours)} h per-template total`}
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
                                        <Num value={a.pct} onChange={v => setAct(a.id, { pct: v })} suffix="%" ariaLabel={`${a.name} percent`} />
                                        <span className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400" title="Effort saved when our accelerators are used">saving <Num value={a.saving} onChange={v => setAct(a.id, { saving: Math.min(100, v) })} suffix="%" width="w-14" ariaLabel={`${a.name} accelerator saving`} /></span>
                                        <button onClick={() => setExpanded(expanded === a.id ? null : a.id)} className="text-xs text-indigo-500 hover:underline">Roles {expanded === a.id ? '▴' : '▾'}</button>
                                        {a.custom && <button onClick={() => setActs(p => p.filter(x => x.id !== a.id))} className="text-xs text-red-500 hover:underline">Remove</button>}
                                    </div>
                                    <p className="text-xs text-slate-400 mt-0.5 ml-6">{a.hint}</p>
                                    {expanded === a.id && (
                                        <div className="mt-2 ml-6 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
                                            {ROLES.map(r => <span key={r.id} className="inline-flex items-center gap-1">{r.label}<Num value={a.split[r.id]} onChange={v => setAct(a.id, { split: { ...a.split, [r.id]: v } })} suffix="%" width="w-14" ariaLabel={`${a.name} ${r.label} split`} /></span>)}
                                            {a.split.ba + a.split.build + a.split.qa !== 100 && <span className="text-amber-600 dark:text-amber-400">Adds up to {a.split.ba + a.split.build + a.split.qa}% — scaled to 100%.</span>}
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    ))}
                    <button onClick={addCustom} className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-dashed border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-indigo-400">+ Add an activity</button>

                    <div className="flex justify-between">
                        <button onClick={() => setStep(1)} className="px-4 py-2 rounded-lg text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300">← Back</button>
                        <button onClick={() => setStep(3)} className="px-5 py-2 rounded-lg text-sm font-semibold bg-indigo-600 text-white hover:bg-indigo-700">Show estimate →</button>
                    </div>
                </div>
            )}

            {/* ── Step 3: estimate ── */}
            {step === 3 && (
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
                            <p className="text-xs text-slate-400 mt-1">{fmt(calc.manual.total - calc.accel.total)} hours · {totalForms} templates, {calc.rows.length} activities</p>
                        </div>
                    </div>

                    <div className={`${card} space-y-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Hours by role</p>
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 overflow-hidden text-xs font-semibold">
                                    {(['accel', 'manual'] as const).map(v => <button key={v} onClick={() => setView(v)} className={`px-3 py-1.5 ${view === v ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>{v === 'accel' ? 'With accelerators' : 'Manual'}</button>)}
                                </div>
                                <button onClick={csv} className="text-xs font-semibold px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">Download CSV</button>
                                <SaveToProjectButton
                                    accelerator="Effort Estimate"
                                    title={`Effort estimate — ${totalForms} templates`}
                                    summary={`${fmt(calc.manual.total)} h manual, ${fmt(calc.accel.total)} h with accelerators`}
                                    getPayload={() => ({
                                        templates: totalForms, mix: Object.fromEntries(tiers.map(t => [t.label, { count: counts[t.id], hoursEach: t.hours }])), pmoPct,
                                        activities: calc.rows.map(r => ({ name: r.a.name, level: r.a.group, pct: r.a.pct, saving: r.a.saving, manualHours: Math.round(r.manual), acceleratedHours: Math.round(r.accel) })),
                                        manual: Object.fromEntries(Object.entries(calc.manual).map(([k, v]) => [k, Math.round(v)])),
                                        accelerated: Object.fromEntries(Object.entries(calc.accel).map(([k, v]) => [k, Math.round(v)])),
                                    })}
                                />
                            </div>
                        </div>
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
                                                <td className="py-1.5 pr-3 text-left">{r.a.name} <span className="text-[10px] text-slate-400">{r.a.group === 'form' ? 'per template' : 'project'}</span></td>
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
                        <p className="text-xs text-slate-400">Per-template activities use {fmt(formHours)} h (templates × hours per tier); project-level activities are a % of that same figure, so they scale with the number and complexity of templates. Accelerator savings are planning assumptions, not measured results.</p>
                        <div className="flex justify-between">
                            <button onClick={() => setStep(2)} className="px-4 py-2 rounded-lg text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300">← Edit activities</button>
                            <button onClick={() => setStep(1)} className="px-4 py-2 rounded-lg text-sm border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300">Edit scope</button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};

export default EffortEstimate;
