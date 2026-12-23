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
// Resources & timeline: delivery hours (BA+Build+QA) are spread over a Lead / Senior / Junior pyramid, functional roles (Dev / QA / BA) by level follow size rules; PMO roles and an independent QA team sit alongside.
// Each role is on the project for a window (default: Manager and Lead throughout, Senior joins late and stays, Junior joins later
// and leaves early). People = role hours / (window months x hours per person per month, default 180), shown month by month.
// Phases (incl. Integration and Vendor testing as their own bars) overlap 25 % with durations proportional to their hours: a tentative plan.
// Price = total hours × blended rate × (1 + contingency).

import React, { useMemo, useRef, useState } from 'react';
import SaveToProjectButton from './SaveToProjectButton';
import { buildAssumptions } from './effortEstimateAssumptions';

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
type Fn = 'ba' | 'dev' | 'qa';
type Group = 'pmo' | Level | 'iqa';
type RoleKey = 'mgr' | 'manager' | 'md' | 'arch' | 'dlead' | 'lead_dq' | 'lead_dev' | 'lead_qa' | 'lead_ba' | 'sr_dev' | 'sr_qa' | 'sr_ba' | 'jr_dev' | 'jr_qa' | 'jr_ba' | 'iqa';
const LEVELS: { id: Level; label: string }[] = [{ id: 'lead', label: 'Lead' }, { id: 'senior', label: 'Senior' }, { id: 'junior', label: 'Junior' }];
const ROLE_DEFS: { id: RoleKey; label: string; color: string; group: Group }[] = [
    { id: 'mgr', label: 'Senior Manager (PMO)', color: 'bg-slate-600', group: 'pmo' },
    { id: 'manager', label: 'Manager', color: 'bg-slate-500', group: 'pmo' },
    { id: 'md', label: 'Managing Director', color: 'bg-slate-400', group: 'pmo' },
    { id: 'arch', label: 'Architect', color: 'bg-purple-500', group: 'pmo' },
    { id: 'dlead', label: 'Delivery Lead', color: 'bg-fuchsia-500', group: 'pmo' },
    { id: 'lead_dq', label: 'Dev + QA Lead', color: 'bg-indigo-600', group: 'lead' },
    { id: 'lead_dev', label: 'Dev Lead', color: 'bg-indigo-500', group: 'lead' },
    { id: 'lead_qa', label: 'QA Lead', color: 'bg-indigo-400', group: 'lead' },
    { id: 'lead_ba', label: 'BA Lead', color: 'bg-indigo-300', group: 'lead' },
    { id: 'sr_dev', label: 'Senior Dev', color: 'bg-sky-600', group: 'senior' },
    { id: 'sr_qa', label: 'Senior QA', color: 'bg-sky-500', group: 'senior' },
    { id: 'sr_ba', label: 'Senior BA', color: 'bg-sky-400', group: 'senior' },
    { id: 'jr_dev', label: 'Junior Dev', color: 'bg-emerald-600', group: 'junior' },
    { id: 'jr_qa', label: 'Junior QA', color: 'bg-emerald-500', group: 'junior' },
    { id: 'jr_ba', label: 'Junior BA', color: 'bg-emerald-400', group: 'junior' },
    { id: 'iqa', label: 'E2E QA', color: 'bg-amber-500', group: 'iqa' },
];
const WIN_GROUPS: { id: Exclude<Group, 'pmo'>; label: string; color: string }[] = [
    { id: 'lead', label: 'Leads', color: 'bg-indigo-500' }, { id: 'senior', label: 'Seniors', color: 'bg-sky-500' },
    { id: 'junior', label: 'Juniors', color: 'bg-emerald-500' }, { id: 'iqa', label: 'E2E QA', color: 'bg-amber-500' },
];
const WEEKS_PER_MONTH = 4.345;
const WRAP_MONTHS = 1;   // closing month(s): production deployment + hypercare, no Juniors / E2E QA

interface Win { start: number; end: number }   // % of the project duration
const DEFAULT_WINDOWS: Record<Group, Win> = {
    pmo: { start: 0, end: 100 },       // PMO across all months
    lead: { start: 0, end: 100 },      // joins early, stays throughout
    senior: { start: 20, end: 100 },   // joins slightly late, continues
    junior: { start: 35, end: 85 },    // joins late, drops early
    iqa: { start: 40, end: 100 },      // independent end-to-end QA joins once build is well under way
};

/** PMO assumptions. MD and Senior Manager are small shares of the delivery hours; the Manager is funded first from the PMO budget (pct % of BA + Build + QA);
 *  the Architect (very large projects) and Delivery Lead (largest) are lifted with whatever the budget still has. */
interface PmoCfg { smPct: number; smFront: number; mdPct: number; mdCap: number; pct: number; archAbove: number; archMin: number; archMax: number; mgrAfter: number; dleadPerWeek: number }
const DEFAULT_PMO: PmoCfg = { smPct: 5, smFront: 2, mdPct: 1, mdCap: 5, pct: 17.5, archAbove: 10000, archMin: 20, archMax: 40, mgrAfter: 4, dleadPerWeek: 30 };
const ramp = (x: number, a: number, b: number) => (b <= a ? (x >= b ? 1 : 0) : Math.min(1, Math.max(0, (x - a) / (b - a))));

/** Senior Manager hours by month: smPct % of the delivery hours, double weight in the first `front` months, in steps of 10 h (minimum 10). */
function smProfile(total: number, n: number, front: number): number[] {
    if (n <= 0 || total <= 0) return [];
    const w = Array.from({ length: n }, (_, m) => (m < front ? 2 : 1)), sw = w.reduce((a, b) => a + b, 0);
    return w.map(x => Math.max(10, Math.round((total * x) / sw / 10) * 10));
}

function pmoHours(delivery: number, Dn: number, c: PmoCfg, hpm: number, dleadOn: boolean, managerOn: boolean) {
    const weeks = Dn * WEEKS_PER_MONTH;
    const md = delivery > 0 ? Math.min((c.mdPct / 100) * delivery, c.mdCap * Dn) : 0;
    const sm = smProfile((c.smPct / 100) * delivery, Dn, c.smFront).reduce((a, b) => a + b, 0);
    const archPW = delivery > c.archAbove ? c.archMin + (c.archMax - c.archMin) * ramp(delivery, c.archAbove, c.archAbove * 2) : 0;
    const archAsk = archPW * weeks, dlAsk = dleadOn ? c.dleadPerWeek * weeks : 0, ask = archAsk + dlAsk;
    const budget = (c.pct / 100) * delivery;
    // Manager first: from month 1 to the end, in 45 h blocks (a quarter of full-time), at least one block every month even if that goes over the budget.
    const q4 = hpm / 4, N = managerOn ? Dn : 0;
    const room0 = budget - md - sm - 0.25 * ask;
    const manager = N > 0 ? Math.min(hpm * N, Math.max(q4 * N, Math.floor(room0 / q4) * q4)) : 0;
    const f = ask > 0 ? Math.min(1, Math.max(0, (budget - md - sm - manager - 0.25 * ask) / (0.75 * ask))) : 1;
    const arch = archAsk * (0.25 + 0.75 * f), dlead = dlAsk * (0.25 + 0.75 * f);
    const total = sm + manager + md + arch + dlead;
    return { sm, md, manager, arch, dlead, archPerWeek: archPW * (0.25 + 0.75 * f), mgrMonths: N, budget, trimmed: ask > 0 && f < 0.999, trimPct: Math.round(f * 100), over: total > budget + 1e-6, total };
}

/** Staffing rules. Size = delivery hours. Seniors per function grow with every doubling of size (a log scale, so growth is exponential in scope):
 *  Dev / QA seniors = 1 + floor(log2(size / base) / stepDevQa), BA seniors use a wider step. One combined Dev + QA lead for small projects, separate leads above
 *  `leadSplitAt`, and a BA Lead plus a Delivery Lead above `baLeadAt`. Juniors are `jrPerSenior` per senior, and the duration is the number of months the team needs to finish the hours (minimum `minMonths`). */
interface StaffCfg { baseHours: number; stepDevQa: number; stepBa: number; leadSplitAt: number; baLeadAt: number; jrPerSenior: number; minMonths: number }
const DEFAULT_STAFF: StaffCfg = { baseHours: 2500, stepDevQa: 1.6, stepBa: 3, leadSplitAt: 8000, baLeadAt: 16000, jrPerSenior: 1, minMonths: 5 };

function staffRules(H: number, c: StaffCfg) {
    const k = H > 0 ? Math.max(0, Math.log2(Math.max(H, 1e-9) / Math.max(1, c.baseHours))) : 0;
    const n = (step: number) => 1 + Math.floor(k / Math.max(0.1, step));
    const top = H >= c.baLeadAt;
    return { leadMode: (top ? 'top' : H >= c.leadSplitAt ? 'split' : 'combined') as 'combined' | 'split' | 'top', nDev: n(c.stepDevQa), nQa: n(c.stepDevQa), nBa: n(c.stepBa), dlead: top };
}

interface PlanOpts { mode: 'auto' | 'duration'; durMonths: number; hoursPerMonth: number; pyramid: Record<Level, number>; windows: Record<Group, Win>; pmo: PmoCfg; staff: StaffCfg }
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

/** `t` = delivery totals (BA, Build, QA incl. independent QA) for the scenario.
 *  Team: leads and seniors by the size rules, juniors `jrPerSenior` per senior, everyone 180 h a month (`hpm`) while on the project. The hours are handed out
 *  Leads first, then Seniors (stepping down from 180 to 90 h if the pool cannot pay for everyone), then Juniors take what is left. In "auto" mode the duration
 *  is the months the team needs (minimum `minMonths`); in "duration" mode people scale up (seniors and juniors) to finish in the months given. */
function buildPlan(rows: Row[], view: 'accel' | 'manual', t: Totals, o: PlanOpts) {
    const rk = view === 'accel' ? 'roleAccel' : 'roleManual';
    const phases = PHASES.map(p => ({
        ...p, hours: rows.filter(r => r.a.phase === p.id).reduce((n, r) => n + r[rk].ba + r[rk].build + r[rk].qa, 0) + (p.id === 'test' ? t.iqa : 0),
    })).filter(p => p.hours > 0.01);
    const hpm = Math.max(1, o.hoursPerMonth);
    const unit = hpm / 2;
    const delivery = t.ba + t.build + t.qa;
    const F: Record<Fn, number> = { ba: t.ba, dev: t.build, qa: t.qa - t.iqa };   // function hours, independent QA excluded
    const poolHours = F.ba + F.dev + F.qa;
    const P = Math.round(poolHours / unit);                                         // units of 90 h to hand out
    const sr = staffRules(delivery, o.staff);
    const defOf = (id: RoleKey) => ROLE_DEFS.find(d => d.id === id)!;
    const FN_OF: Partial<Record<RoleKey, Fn[]>> = { lead_dq: ['dev', 'qa'], lead_dev: ['dev'], lead_qa: ['qa'], lead_ba: ['ba'], sr_dev: ['dev'], sr_qa: ['qa'], sr_ba: ['ba'], jr_dev: ['dev'], jr_qa: ['qa'], jr_ba: ['ba'], iqa: ['qa'] };

    // Joins/leaves snap to whole months so each month shows who is on the project.
    const win = (id: RoleKey, Dm: number) => {
        const nM = Dm > 0 ? Math.max(1, Math.ceil(Dm - 1e-9)) : 0;
        const w = o.windows[defOf(id).group];
        // The last month(s) (production deployment + hypercare) are light: only PMO, Leads and Seniors stay. Juniors and E2E QA wrap up before prod.
        const wrap = (defOf(id).group === 'junior' || defOf(id).group === 'iqa') && nM > WRAP_MONTHS ? WRAP_MONTHS : 0;
        const cap = nM - wrap;
        const startM = w.start <= 0 ? 0 : Math.min(cap - 1, Math.round((Dm * w.start) / 100));
        const endM = w.end >= 100 ? cap : Math.min(cap, Math.max(startM + 1, Math.round((Dm * w.end) / 100)));
        return { startM, endM, winM: Math.max(1, endM - startM), nM };
    };

    // People per role at scale s (s = 1 is the rule team; s > 1 when the duration is squeezed).
    const largest = (n: number, weights: number[]) => {
        const sw = weights.reduce((a, b) => a + b, 0) || 1, raw = weights.map(w => (n * w) / sw), out = raw.map(Math.floor);
        let rest = n - out.reduce((a, b) => a + b, 0);
        raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f).forEach(({ i }) => { if (rest > 0) { out[i]++; rest--; } });
        return out;
    };
    const rolesFor = (s: number) => {
        const heads: Partial<Record<RoleKey, number>> = {};
        const leadIds: RoleKey[] = sr.leadMode === 'combined' ? ['lead_dq'] : sr.leadMode === 'split' ? ['lead_dev', 'lead_qa'] : ['lead_dev', 'lead_qa', 'lead_ba'];
        leadIds.forEach(id => { if ((FN_OF[id] ?? []).some(fn => F[fn] > 0)) heads[id] = 1; });
        const nRule: Record<Fn, number> = { dev: sr.nDev, qa: sr.nQa, ba: sr.nBa };
        const fns = (['dev', 'qa', 'ba'] as Fn[]).filter(fn => F[fn] > 0);
        let seniors = 0;
        fns.forEach(fn => { const n = Math.ceil(nRule[fn] * s - 1e-9); heads[`sr_${fn}` as RoleKey] = n; seniors += n; });
        const j = largest(Math.ceil(o.staff.jrPerSenior * seniors - 1e-9), fns.map(fn => F[fn]));
        fns.forEach((fn, i) => { if (j[i] > 0) heads[`jr_${fn}` as RoleKey] = j[i]; });
        return heads;
    };
    const capacity = (D: number, s: number) => { const h = rolesFor(s); return (Object.keys(h) as RoleKey[]).reduce((n, id) => n + (h[id] ?? 0) * 2 * win(id, D).winM, 0); };

    // Duration: the months the rule team needs (never below minMonths) ...
    const minM = Math.max(1, Math.round(o.staff.minMonths));
    let Dnat = 0;
    if (poolHours > 0) for (let n = minM; n <= 240; n++) { Dnat = n; if (capacity(n, 1) >= P) break; }
    // ... or the months the user gives, with seniors and juniors scaled up to fit.
    let Dm = Dnat, scale = 1;
    if (o.mode === 'duration' && poolHours > 0 && o.durMonths > 0) {
        Dm = o.durMonths;
        while (scale < 40 && capacity(Dm, scale) < P) scale = Math.round((scale + 0.25) * 100) / 100;
    }

    // Hand the hours out. One person is on the project for `k` consecutive months at 180 h, except that the first and/or last month may be 90 h
    // (a person never has a 90 h month in the middle). With u half-time units: even u = a 90 h first and last month around 180 h months (or all 180 h
    // when they fill the whole window), odd u = one 90 h end month.
    const personPattern = (u: number, w: { startM: number; endM: number; winM: number }, nM: number, anchor: 'start' | 'end') => {
        const arr = Array.from({ length: nM }, () => 0);
        if (u <= 0) return arr;
        let seq: number[];
        if (u % 2 === 0) seq = u / 2 + 1 <= w.winM ? [1, ...Array.from({ length: u / 2 - 1 }, () => 2), 1] : Array.from({ length: u / 2 }, () => 2);
        else seq = [1, ...Array.from({ length: (u - 1) / 2 }, () => 2)];
        const st = anchor === 'start' ? w.startM : Math.max(w.startM, w.endM - seq.length);
        seq.forEach((x, i) => { if (st + i < nM) arr[st + i] = x; });
        return arr;
    };
    const allocate = (D: number, s: number) => {
        const heads = rolesFor(s);
        const nM = win('mgr', D).nM;
        const ids = ROLE_DEFS.map(d => d.id).filter(id => (heads[id] ?? 0) > 0);
        const pp: Record<string, number[][]> = {};          // role -> person -> units per month
        const roleUnits = (id: RoleKey, U: number, anchor: 'start' | 'end', h = heads[id] ?? 0) => {
            const w = win(id, D), base = Math.floor(U / Math.max(1, h)), extra = U % Math.max(1, h);
            pp[id] = Array.from({ length: h }, (_, i) => personPattern(base + (i < extra ? 1 : 0), w, nM, anchor));
        };
        let left = P;
        const grp = (g: Group) => ids.filter(id => defOf(id).group === g);
        // Leads first (on from the start), then Seniors (kept to the end, so a squeeze makes them join later), then Juniors take what is left.
        grp('lead').forEach(id => { const U = Math.min(2 * win(id, D).winM, left); left -= U; roleUnits(id, U, 'start'); });
        grp('senior').forEach(id => { const U = Math.min((heads[id] ?? 0) * 2 * win(id, D).winM, left); left -= U; roleUnits(id, U, 'end'); });
        const jr = grp('junior'), jd = jr.map(id => (heads[id] ?? 0) * 2 * win(id, D).winM), jt = Math.min(jd.reduce((a, b) => a + b, 0), left);
        const ju = jd.some(x => x > 0) ? largest(jt, jd) : jr.map(() => 0);
        jr.forEach((id, i) => roleUnits(id, Math.min(ju[i], jd[i]), 'start'));
        left -= ju.reduce((a, b) => a + b, 0);
        if (t.iqa > 0) { const w = win('iqa', D), U = Math.max(1, Math.round(t.iqa / unit)), h = Math.max(1, Math.ceil(U / (2 * w.winM))); heads.iqa = h; ids.push('iqa'); roleUnits('iqa', U, 'end', h); }
        const units: Record<string, number[]> = Object.fromEntries(ids.map(id => [id, Array.from({ length: nM }, (_, m) => (pp[id] ?? []).reduce((n, p) => n + p[m], 0))]));
        return { ids, units, pp, short: Math.max(0, left), nM, heads };
    };
    const plan = allocate(Dm, scale);
    const nM = plan.nM;
    const D = Dm * WEEKS_PER_MONTH;
    const placed = schedule(phases, D);

    // Manager: wanted from month 1 whenever the team has `mgrAfter` or more seniors + juniors (counted from the rule team, whatever the squeeze does to them).
    const teamSrj = (() => { const h = rolesFor(1); return (Object.keys(h) as RoleKey[]).filter(id => defOf(id).group === 'senior' || defOf(id).group === 'junior').reduce((n, id) => n + (h[id] ?? 0), 0); })();
    const managerOn = delivery > 0 && teamSrj >= o.pmo.mgrAfter;
    const pm = pmoHours(delivery, Dnat, o.pmo, hpm, sr.dlead && delivery > 0, managerOn);

    const mk = (id: RoleKey, hours: number, profile?: number[]) => {
        const d = defOf(id);
        const monthHours = Array.from({ length: nM }, (_, m) => (profile ? (hours * (profile[m] ?? 0)) / (profile.reduce((a, b) => a + b, 0) || 1) : hours / Math.max(1, nM)));
        const monthHeads = monthHours.map(h => (h > 0 ? 1 : 0));
        const first = monthHours.findIndex(h => h > 0), last = nM - 1 - [...monthHours].reverse().findIndex(h => h > 0);
        return { id, label: d.label, color: d.color, group: d.group, hours, fte: hours / Math.max(1, nM) / hpm, cap: hours > 0 ? 1 : 0, ft: hours > 0 ? 1 : 0, pt: 0, heads: hours > 0 ? 1 : 0, util: hours > 0 ? hours / Math.max(1, nM) / hpm : 0,
            startM: Math.max(0, first), endM: first < 0 ? 0 : last + 1, monthHeads, monthHours, monthCap: monthHeads.map(h => h), hoursByRole: { ba: 0, build: 0, qa: 0 } };
    };
    const mkU = (id: RoleKey) => {
        const d = defOf(id), persons = plan.pp[id] ?? [], units = plan.units[id];
        const monthHours = units.map(x => x * unit), monthCap = units.map(x => x / 2);
        const monthHeads = units.map((_, m) => persons.filter(p => p[m] > 0).length);
        const hours = monthHours.reduce((a, b) => a + b, 0);
        const heads = Math.max(0, ...monthHeads), pk = monthHeads.indexOf(heads);
        const ft = persons.filter(p => p[pk] === 2).length, pt = persons.filter(p => p[pk] === 1).length;
        const first = units.findIndex(x => x > 0), last = units.length - 1 - [...units].reverse().findIndex(x => x > 0);
        const fns = FN_OF[id] ?? [], fw = fns.reduce((n, fn) => n + F[fn], 0) || 1;
        const by = { ba: 0, build: 0, qa: 0 };
        fns.forEach(fn => { by[fn === 'dev' ? 'build' : fn] += (hours * F[fn]) / fw; });
        const capSum = monthHeads.reduce((a, b) => a + b, 0) * hpm;
        return { id, label: d.label, color: d.color, group: d.group, hours, fte: hours / hpm / Math.max(1, units.filter(x => x > 0).length), cap: Math.max(0, ...monthCap), ft, pt, heads, util: capSum > 0 ? hours / capSum : 0,
            startM: Math.max(0, first), endM: first < 0 ? 0 : last + 1, monthHeads, monthHours, monthCap, hoursByRole: by };
    };
    const delivRows = plan.ids.map(mkU).filter(r => r.hours > 0);

    // Manager hours come in 45 h blocks: every month gets one, the earliest months are upgraded to 90 and then 180 while hours remain.
    const mgrLv = Array.from({ length: nM }, () => 0);
    let kUnits = Math.min(Math.round(pm.manager / (hpm / 4)), 4 * nM);      // one person: at most full-time every month
    if (managerOn && nM > 0) {
        for (const target of [1, 2, 4]) for (let m = 0; m < nM; m++) { const add = target - mgrLv[m]; if (add > 0 && kUnits >= add) { mgrLv[m] = target; kUnits -= add; } }
        for (let i = 0; kUnits > 0; i++) { mgrLv[i % nM]++; kUnits--; }
    }
    const smPlan = smProfile(pm.sm, nM, o.pmo.smFront).map(h => Math.min(hpm, h));       // one person: at most full-time every month
    const smPlanH = smPlan.reduce((a, b) => a + b, 0), mgrPlanH = mgrLv.reduce((a, b) => a + b, 0) * (hpm / 4);
    const pmoRows = [mk('mgr', smPlanH, smPlan)];
    if (managerOn && mgrPlanH > 0) pmoRows.push(mk('manager', mgrPlanH, mgrLv));
    ([['md', pm.md], ['arch', pm.arch], ['dlead', pm.dlead]] as [RoleKey, number][]).forEach(([id, h]) => { if (h > 0) pmoRows.push(mk(id, h)); });
    pmoRows.sort((a, b) => ROLE_DEFS.findIndex(d => d.id === a.id) - ROLE_DEFS.findIndex(d => d.id === b.id));
    const all = [...pmoRows, ...delivRows];

    const totalCapByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthCap[m], 0));
    const totalHeadsByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthHeads[m], 0));
    const totalHoursByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthHours[m], 0));
    const byId = Object.fromEntries(all.map(r => [r.id, r])) as Partial<Record<RoleKey, (typeof all)[number]>>;
    const mgrRow = byId.mgr ?? mk('mgr', 0);
    return {
        Dm, D, Dnat, scale, short: plan.short, phases: placed, all, byId, nM, totalHeadsByMonth, totalHoursByMonth, totalCapByMonth, hpm, pmo: { ...pm, sm: smPlanH, manager: mgrPlanH, total: smPlanH + mgrPlanH + pm.md + pm.arch + pm.dlead, over: smPlanH + mgrPlanH + pm.md + pm.arch + pm.dlead > pm.budget + 1e-6 }, rules: sr, managerOn,
        mgr: { fte: mgrRow.fte, heads: mgrRow.heads, hours: mgrRow.hours },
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

/** Collapsible group of related parameters; the summary shows the current outcome so a closed group still tells you something. */
const Section: React.FC<{ title: string; summary?: string; defaultOpen?: boolean; nested?: boolean; children: React.ReactNode }> = ({ title, summary, defaultOpen, nested, children }) => (
    <details open={defaultOpen} className={`group rounded-lg border ${nested ? 'border-slate-100 dark:border-slate-700/60 bg-slate-50/60 dark:bg-slate-900/20' : 'border-slate-200 dark:border-slate-700'}`}>
        <summary className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 cursor-pointer select-none px-3 py-2 list-none [&::-webkit-details-marker]:hidden">
            <span className="text-slate-400 text-xs transition-transform group-open:rotate-90">▶</span>
            <span className={`${nested ? 'text-xs' : 'text-sm'} font-semibold text-slate-700 dark:text-slate-200`}>{title}</span>
            {summary && <span className="text-xs text-slate-400 truncate">{summary}</span>}
        </summary>
        <div className="px-3 pb-3 pt-1">{children}</div>
    </details>
);

const card = 'bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 p-5 shadow-sm';
const TABS = ['Scope', 'Activities', 'Estimate', 'Resources & Timeline', 'Summary', 'Assumptions'] as const;
type Tab = typeof TABS[number];

// ── Component ─────────────────────────────────────────────────────────────────

const EffortEstimate: React.FC = () => {
    const [tab, setTab] = useState<Tab>('Scope');
    const scopeRef = useRef<HTMLDivElement>(null);
    const toggleAll = (open: boolean) => scopeRef.current?.querySelectorAll('details').forEach(d => { d.open = open; });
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
    const [mode, setMode] = useState<'auto' | 'duration'>('auto');
    const [durValue, setDurValue] = useState(6);
    const [durUnit, setDurUnit] = useState<'weeks' | 'months'>('months');
    const [hoursPerMonth, setHoursPerMonth] = useState(180);
    const [pyramid, setPyramid] = useState<Record<Level, number>>({ lead: 10, senior: 30, junior: 60 });
    const [windows, setWindows] = useState<Record<Group, Win>>(DEFAULT_WINDOWS);
    const [staffCfg, setStaffCfg] = useState<StaffCfg>(DEFAULT_STAFF);
    // pricing
    const [rate, setRate] = useState(80);
    const [contingency, setContingency] = useState(0);

    const counts = mixMode === 'default' ? defaultCounts(templateCount, tiers) : customCounts;
    const totalForms = tiers.reduce((n, t) => n + (counts[t.id] ?? 0), 0);
    const formHours = tiers.reduce((n, t) => n + (counts[t.id] ?? 0) * t.hours, 0);

    const calc = useMemo(() => computeEstimate(acts, formHours, iqaPct), [acts, formHours, iqaPct]);
    const durMonths = durUnit === 'months' ? durValue : durValue / WEEKS_PER_MONTH;
    const planOpts: PlanOpts = { mode, durMonths, hoursPerMonth, pyramid, windows, pmo: pmoCfg, staff: staffCfg };
    const planAccel = useMemo(() => buildPlan(calc.rows, 'accel', calc.accel, planOpts), [calc, mode, durMonths, hoursPerMonth, pyramid, windows, pmoCfg, staffCfg]);
    const planManual = useMemo(() => buildPlan(calc.rows, 'manual', calc.manual, planOpts), [calc, mode, durMonths, hoursPerMonth, pyramid, windows, pmoCfg, staffCfg]);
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
    const resetAll = () => { setActs(DEFAULT_ACTIVITIES); setTiers(DEFAULT_TIERS); setIqaPct(40); setPmoCfg(DEFAULT_PMO); setStaffCfg(DEFAULT_STAFF); };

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

    const setStaff = (k: keyof StaffCfg, v: number) => setStaffCfg(c => ({ ...c, [k]: v }));
    // What the rules give at different sizes (same hours-per-form as the current scope)
    const perForm = totalForms > 0 ? (shown.ba + shown.build + shown.qa) / totalForms : 0;
    const preview = [100, 250, 500, 1000, 2000].map(n => ({ forms: n, hours: n * perForm, r: staffRules(n * perForm, staffCfg) }));

    const csv = () => {
        const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const lines: (string | number)[][] = [
            ['Effort Estimate'], ['Templates', totalForms], ...tiers.map(t => [`${t.label} (${t.hours}h each)`, counts[t.id] ?? 0]), ['E2E QA % of Build', iqaPct], ['Senior Manager h (total)', Math.round(plan.pmo.sm)], ['Manager h (total)', Math.round(plan.pmo.manager)], ['MD h (total)', Math.round(plan.pmo.md)], ['Architect h/week', f1(plan.pmo.archPerWeek)], [],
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

    const assumptions = buildAssumptions({
        scenario: view === 'accel' ? 'with accelerators' : 'manual', forms: totalForms, formHours, iqaPct, rate, contingency, hoursPerMonth,
        tiers: tiers.map(t => ({ label: t.label, hoursEach: t.hours, count: counts[t.id] ?? 0 })),
        activities: calc.rows.map(r => ({ name: r.a.name, level: r.a.group, saving: r.a.saving, locked: !!r.a.locked, basis: r.a.unit ? `${r.a.unit.count} × ${r.a.unit.hoursEach} h` : `${r.a.pct}%` })),
        mode, durMonths, planMonths: plan.Dm, ruleMonths: plan.Dnat, staff: staffCfg, windows, pmo: pmoCfg, wrapMonths: WRAP_MONTHS, weeksPerMonth: WEEKS_PER_MONTH, managerOn: plan.managerOn, hasArchitect: plan.pmo.arch > 0,
    });
    const toXlPlan = (pl: typeof planAccel) => ({
        Dm: pl.Dm, D: pl.D, nM: pl.nM, heads: pl.heads, peakHeads: pl.peakHeads, pmo: pl.pmo, all: pl.all, totalHeadsByMonth: pl.totalHeadsByMonth, totalHoursByMonth: pl.totalHoursByMonth,
        phases: pl.phases.map(x => ({ label: x.label, hours: x.hours, start: x.start, end: x.end })),
    });
    const [xlBusy, setXlBusy] = useState(false);
    const excel = async () => {
        setXlBusy(true);
        try {
            const { exportEffortExcel } = await import('./EffortEstimateExcel');
            await exportEffortExcel({
                assumptions, scenario: view === 'accel' ? 'with accelerators' : 'manual', forms: totalForms, formHours, iqaPct, rate, contingency, hoursPerMonth, weeksPerMonth: WEEKS_PER_MONTH,
                tiers: tiers.map(t => ({ label: t.label, hoursEach: t.hours, count: counts[t.id] ?? 0 })),
                activities: calc.rows.map(r => ({
                    name: r.a.name, level: r.a.group, saving: r.a.saving, manual: r.manual, accel: r.accel, roleManual: r.roleManual, roleAccel: r.roleAccel,
                    basis: r.a.unit ? `${r.a.unit.count} × ${r.a.unit.hoursEach} h (${r.a.unit.label})` : r.a.group === 'form' ? `${r.a.pct}% of per-form hours` : `${r.a.pct}% of form-level hours`,
                })),
                manual: tot.manual, accel: tot.accel, planManual: toXlPlan(planManual), planAccel: toXlPlan(planAccel), plan: toXlPlan(plan),
            });
        } finally { setXlBusy(false); }
    };

    const getPayload = () => ({
        templates: totalForms, mix: Object.fromEntries(tiers.map(t => [t.label, { count: counts[t.id], hoursEach: t.hours }])), independentQaPct: iqaPct, pmo: { seniorManagerHours: Math.round(plan.pmo.sm), mdHours: Math.round(plan.pmo.md), architectHours: Math.round(plan.pmo.arch) },
        activities: calc.rows.map(r => ({ name: r.a.name, level: r.a.group, pct: r.a.pct, unit: r.a.unit, saving: r.a.saving, manualHours: Math.round(r.manual), acceleratedHours: Math.round(r.accel) })),
        manual: Object.fromEntries(Object.entries(tot.manual).map(([k, v]) => [k, Math.round(v)])),
        accelerated: Object.fromEntries(Object.entries(tot.accel).map(([k, v]) => [k, Math.round(v)])),
        pricing: { currency: 'USD', blendedRate: rate, contingencyPct: contingency, manual: Math.round(price(tot.manual.total)), accelerated: Math.round(price(tot.accel.total)) },
        plan: { scenario: view, months: Math.round(plan.Dm * 10) / 10, hoursPerPersonPerMonth: hoursPerMonth, monthlyPeople: plan.totalHeadsByMonth, heads: Object.fromEntries(plan.all.map(r => [r.label, r.heads])), phases: plan.phases.map(p => ({ phase: p.label, startWeek: Math.round(p.start * 10) / 10, endWeek: Math.round(p.end * 10) / 10, hours: Math.round(p.hours) })) },
    });

    // ── Render ──
    const tickStep = plan.D <= 16 ? 1 : plan.D <= 40 ? 4 : plan.D <= 80 ? 8 : 13;
    const ticks = Array.from({ length: Math.floor(plan.D / tickStep) + 1 }, (_, i) => i * tickStep);
    const maxHeads = Math.max(1, ...plan.totalHeadsByMonth);
    const warnings: string[] = [];
    plan.all.filter(r => r.group === 'pmo' && r.util > 1.05).forEach(r => warnings.push(`${r.label} would be at ${Math.round(r.util * 100)}% load over this duration — lengthen it or reduce their weekly hours.`));
    if (plan.pmo.trimmed) warnings.push(`To stay within the ${pmoCfg.pct}% PMO budget the Manager is funded first; the Architect and Delivery Lead are trimmed to ${plan.pmo.trimPct}% of the way from their minimum to what the size rules ask.`);
    if (plan.pmo.over) warnings.push(`PMO is ${fmt(plan.pmo.total)} h against a ${pmoCfg.pct}% budget of ${fmt(plan.pmo.budget)} h — the Manager always has at least a 45 h block every month, so it can run over; raise the budget if you want it to fit.`);
    if (plan.fteTotal > 30) warnings.push(`This needs about ${f1(plan.fteTotal)} people working full time in parallel — consider a longer duration.`);
    if (mode === 'duration' && plan.Dm > 0 && plan.Dm < 1) warnings.push('A duration under a month is unlikely to be realistic for this effort.');
    if (mode === 'auto' && plan.Dm > 36) warnings.push('The resulting duration is over 3 years — reduce scope or raise the number of juniors per senior.');
    if (plan.short > 0) warnings.push(`The team cannot absorb ${fmt(plan.short * plan.hpm / 2)} h in ${f1(plan.Dm)} months even after scaling up — lengthen the duration.`);
    if (mode === 'duration' && plan.scale > 1) warnings.push(`To finish in ${f1(plan.Dm)} months the Senior and Junior headcount is scaled up ×${f1(plan.scale)} (the rule team finishes in ${plan.Dnat} months).`);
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
                        <button onClick={excel} disabled={xlBusy} className="text-xs font-semibold px-3 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60">{xlBusy ? 'Preparing…' : 'Excel'}</button>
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
                <div ref={scopeRef} className={`${card} space-y-3`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-slate-500 dark:text-slate-400">Parameters are grouped; each group's header shows its current result. Open only what you want to change.</p>
                        <span className="text-xs"><button onClick={() => toggleAll(true)} className="text-indigo-500 hover:underline">Expand all</button> · <button onClick={() => toggleAll(false)} className="text-indigo-500 hover:underline">Collapse all</button></span>
                    </div>
                    <Section title="Forms &amp; complexity" summary={`${totalForms} forms · ${fmt(formHours)} h of form-level effort`} defaultOpen>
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
                    </Section>
                    <Section title="E2E QA" summary={`${iqaPct}% of Build · ${fmt(shown.iqa)} h`}>
                        <div className="mt-2 flex flex-wrap items-center gap-3"><Num value={iqaPct} onChange={setIqaPct} suffix="% of Build effort" width="w-20" ariaLabel="E2E QA percent of build" /><span className="text-xs text-slate-400">A separate team covering end-to-end testing, on top of the form-level QA. Currently {fmt(shown.iqa)} h.</span></div>
                    </Section>
                    <Section title="PMO" summary={`${fmt(shown.pmo)} h · ${f1(shown.ba + shown.build + shown.qa > 0 ? (shown.pmo / (shown.ba + shown.build + shown.qa)) * 100 : 0)}% of delivery hours${plan.pmo.over ? ' · over budget' : ''}`}>
                        <div className="space-y-2">
                        <Section nested title="Budget" summary={`${pmoCfg.pct}% → ${fmt(plan.pmo.budget)} h budget, ${fmt(plan.pmo.total)} h planned`} defaultOpen>
                        <div className="grid gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">PMO budget: <Num value={pmoCfg.pct} onChange={v => setPmo('pct', v)} suffix="% of BA + Build + QA (typically 15–20)" width="w-16" ariaLabel="PMO budget percent" /><span className={plan.pmo.over ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}>→ budget {fmt(plan.pmo.budget)} h, planned {fmt(plan.pmo.total)} h{plan.pmo.over ? ' — over budget (the Manager always keeps a block every month)' : ''}</span></div>
                        </div>
                        </Section>
                        <Section nested title="Managing Director &amp; Senior Manager" summary={`MD ${fmt(plan.pmo.md)} h · Senior Manager ${fmt(plan.pmo.sm)} h`}>
                        <div className="grid gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">Managing Director: <Num value={pmoCfg.mdPct} onChange={v => setPmo('mdPct', v)} suffix="% of the delivery hours, at most" width="w-14" ariaLabel="Managing Director percent" /><Num value={pmoCfg.mdCap} onChange={v => setPmo('mdCap', v)} suffix="h / month" width="w-14" ariaLabel="Managing Director monthly cap" /><span className="text-slate-400">→ {fmt(plan.pmo.md)} h</span></div>
                            <div className="flex flex-wrap items-center gap-2">Senior Manager: <Num value={pmoCfg.smPct} onChange={v => setPmo('smPct', v)} suffix="% of the delivery hours, double weight in the first" width="w-14" ariaLabel="Senior Manager percent" /><Num value={pmoCfg.smFront} onChange={v => setPmo('smFront', Math.floor(v))} suffix="months (steps of 10 h, at least 10 h a month)" width="w-12" ariaLabel="Senior Manager front-loaded months" /><span className="text-slate-400">→ {fmt(plan.pmo.sm)} h{plan.byId.mgr ? ` (${plan.byId.mgr.monthHours.map(h => Math.round(h)).join(' / ')} h per month)` : ''}</span></div>
                        </div>
                        </Section>
                        <Section nested title="Manager" summary={plan.managerOn ? `${fmt(plan.pmo.manager)} h, month 1 to the end` : 'not needed'}>
                        <div className="grid gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">Manager, from month 1 to the end when any month has at least
                                <Num value={pmoCfg.mgrAfter} onChange={v => setPmo('mgrAfter', Math.floor(v))} suffix="seniors + juniors: takes what the budget leaves in 45 h blocks, heaviest first" width="w-14" ariaLabel="Seniors plus juniors at which a Manager is added" />
                                <span className="text-slate-400">→ {plan.managerOn && plan.byId.manager ? `${fmt(plan.pmo.manager)} h (${plan.byId.manager.monthHours.map(h => Math.round(h)).join(' / ')} h per month)` : 'not needed'}</span>
                            </div>
                        </div>
                        </Section>
                        <Section nested title="Architect &amp; Delivery Lead" summary={`Architect ${fmt(plan.pmo.arch)} h · Delivery Lead ${fmt(plan.pmo.dlead)} h`}>
                        <div className="grid gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">Delivery Lead, on the largest projects: <Num value={pmoCfg.dleadPerWeek} onChange={v => setPmo('dleadPerWeek', v)} suffix="h / week" width="w-14" ariaLabel="Delivery Lead hours per week" /><span className="text-slate-400">→ {plan.rules.dlead ? `${fmt(plan.pmo.dlead)} h` : `added above ${fmt(staffCfg.baLeadAt)} delivery hours`}</span></div>
                            <div className="flex flex-wrap items-center gap-2">Architect, only above
                                <Num value={pmoCfg.archAbove} onChange={v => setPmo('archAbove', v)} suffix="delivery hours:" width="w-20" ariaLabel="Delivery hours above which an architect is added" />
                                <Num value={pmoCfg.archMin} onChange={v => setPmo('archMin', v)} suffix="–" width="w-14" ariaLabel="Architect minimum hours per week" />
                                <Num value={pmoCfg.archMax} onChange={v => setPmo('archMax', v)} suffix="h / week (reaches the top at twice that size)" width="w-14" ariaLabel="Architect maximum hours per week" />
                                <span className="text-slate-400">→ {plan.pmo.archPerWeek > 0 ? `${fmt(plan.pmo.arch)} h (${f1(plan.pmo.archPerWeek)} h / week)` : `not needed at ${fmt(shown.ba + shown.build + shown.qa)} h`}</span>
                            </div>
                        </div>
                        </Section>
                        </div>
                    </Section>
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
                                        <td className="py-1.5 pr-3 text-left">E2E QA — end-to-end <span className="text-[10px] text-slate-400">{iqaPct}% of Build</span></td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.iqa)}</td><td className="py-1.5 px-2">{fmt(tot.accel.iqa)}</td>
                                        <td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">{fmt(shown.iqa)}</td>
                                    </tr>
                                    <tr className="text-right tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                                        <td className="py-1.5 pr-3 text-left">Subtotal before PMO</td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.total - tot.manual.pmo)}</td><td className="py-1.5 px-2">{fmt(tot.accel.total - tot.accel.pmo)}</td>
                                        <td className="py-1.5 px-2">{fmt(shown.ba)}</td><td className="py-1.5 px-2">{fmt(shown.build)}</td><td className="py-1.5 px-2">{fmt(shown.qa)}</td>
                                    </tr>
                                    <tr className="border-b border-slate-100 dark:border-slate-700/60 text-right tabular-nums text-slate-700 dark:text-slate-200">
                                        <td className="py-1.5 pr-3 text-left">PMO — Senior Manager {fmt(plan.pmo.sm)} h{plan.pmo.manager > 0 ? ` + Manager ${fmt(plan.pmo.manager)} h` : ''} + MD {fmt(plan.pmo.md)} h{plan.pmo.arch > 0 ? ` + Architect ${fmt(plan.pmo.arch)} h` : ''}{plan.pmo.dlead > 0 ? ` + Delivery Lead ${fmt(plan.pmo.dlead)} h` : ''} <span className="text-[10px] text-slate-400">spread over the {plan.Dm}-month plan</span></td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.pmo)}</td><td className="py-1.5 px-2">{fmt(tot.accel.pmo)}</td><td className="py-1.5 px-2" colSpan={3}>—</td>
                                    </tr>
                                    <tr className="text-right tabular-nums font-bold text-slate-900 dark:text-white">
                                        <td className="py-1.5 pr-3 text-left">Total</td>
                                        <td className="py-1.5 px-2">{fmt(tot.manual.total)}</td><td className="py-1.5 px-2">{fmt(tot.accel.total)}</td><td className="py-1.5 px-2" colSpan={3} />
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400">Per-form activities use {fmt(formHours)} h (forms × hours per tier); project-level percentages are of that same figure, so they scale with the number and complexity of forms. Integration and vendor testing are count × hours each. E2E QA is a percentage of the Build hours. PMO is not a percentage: it follows the duration set on the Resources &amp; Timeline tab. Accelerator savings are planning assumptions, not measured results.</p>
                    </div>
                </>
            )}

            {/* ── Resources & Timeline ── */}
            {tab === 'Resources & Timeline' && (
                <div className="space-y-4">
                    <div className={`${card} space-y-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="inline-flex rounded-lg border border-slate-300 dark:border-slate-600 overflow-hidden text-xs font-semibold" role="group" aria-label="Planning mode">
                                <button onClick={() => setMode('auto')} className={`px-3 py-1.5 ${mode === 'auto' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>Auto — the rules set the team and the duration</button>
                                <button onClick={() => setMode('duration')} className={`px-3 py-1.5 ${mode === 'duration' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>I set the duration — the team scales</button>
                            </div>
                            <p className="text-xs text-slate-400">Scenario: <b>{view === 'accel' ? 'with accelerators' : 'manual'}</b> ({fmt(shown.total)} h) — change it in the header.</p>
                        </div>
                        <Section nested title="Planning settings" summary={`${mode === 'auto' ? `Auto · ${f1(plan.Dm)} months` : `Target ${f1(durMonths)} months`} · ${hoursPerMonth} h per person per month · hours mix ${LEVELS.map(l => pyramid[l.id]).join('/')}`}>
                        <div className="space-y-4 mt-2">
                        <div className="flex flex-wrap items-end gap-x-8 gap-y-3 text-xs text-slate-500 dark:text-slate-400">
                            {mode === 'duration' ? (
                                <div>
                                    <p className="font-semibold mb-1">Target duration</p>
                                    <span className="inline-flex items-center gap-2">
                                        <Num value={durValue} onChange={setDurValue} width="w-20" ariaLabel="Duration" />
                                        <select value={durUnit} onChange={e => setDurUnit(e.target.value as 'weeks' | 'months')} aria-label="Duration unit" className="text-sm px-2 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100"><option value="weeks">weeks</option><option value="months">months</option></select>
                                        <span>≈ {f1(durMonths)} months · the rule team would take {plan.Dnat}</span>
                                    </span>
                                </div>
                            ) : (
                                <div>
                                    <p className="font-semibold mb-1">Duration (from the team and the hours)</p>
                                    <span className="text-sm text-slate-700 dark:text-slate-200">{plan.Dm} months <span className="text-xs text-slate-400">(never below {staffCfg.minMonths})</span></span>
                                </div>
                            )}
                            <div>
                                <p className="font-semibold mb-1">Full-time hours per person per month <span className="font-normal text-slate-400">(half-time = half)</span></p>
                                <Num value={hoursPerMonth} onChange={setHoursPerMonth} suffix="h" width="w-20" ariaLabel="Hours per person per month" />
                            </div>
                            <div>
                                <p className="font-semibold mb-1">Hours mix by level (Lead / Senior / Junior)</p>
                                <span className="inline-flex items-center gap-2">
                                    {LEVELS.map(l => <Num key={l.id} value={pyramid[l.id]} onChange={v => setPyramid(p => ({ ...p, [l.id]: v }))} suffix="%" width="w-14" prefix={l.label} ariaLabel={`${l.label} percent`} />)}
                                </span>
                            </div>
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                            <p className="font-semibold mb-1">When each role is on the project <span className="font-normal text-slate-400">(% of the duration: joins at – leaves at)</span></p>
                            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                {WIN_GROUPS.map(r => (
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
                        <details className="text-xs text-slate-500 dark:text-slate-400">
                            <summary className="cursor-pointer font-semibold">Staffing rules — how the team shape grows with size</summary>
                            <div className="mt-2 space-y-3">
                                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                                    <span className="inline-flex items-center gap-1">Base size <Num value={staffCfg.baseHours} onChange={v => setStaff('baseHours', v)} suffix="h (≈ 100 forms)" width="w-20" ariaLabel="Base size in delivery hours" /></span>
                                    <span className="inline-flex items-center gap-1">+1 Senior Dev / QA per doubling × <Num value={staffCfg.stepDevQa} onChange={v => setStaff('stepDevQa', v)} suffix="(log2 step)" width="w-14" ariaLabel="Senior Dev and QA step" /></span>
                                    <span className="inline-flex items-center gap-1">+1 Senior BA per <Num value={staffCfg.stepBa} onChange={v => setStaff('stepBa', v)} suffix="doublings" width="w-14" ariaLabel="Senior BA step" /></span>
                                    <span className="inline-flex items-center gap-1">Separate Dev / QA leads from <Num value={staffCfg.leadSplitAt} onChange={v => setStaff('leadSplitAt', v)} suffix="h" width="w-20" ariaLabel="Delivery hours where Dev and QA leads split" /></span>
                                    <span className="inline-flex items-center gap-1">BA Lead + Delivery Lead from <Num value={staffCfg.baLeadAt} onChange={v => setStaff('baLeadAt', v)} suffix="h" width="w-20" ariaLabel="Delivery hours where BA Lead and Delivery Lead are added" /></span>
                                    <span className="inline-flex items-center gap-1">Juniors per senior <Num value={staffCfg.jrPerSenior} onChange={v => setStaff('jrPerSenior', v)} width="w-14" ariaLabel="Juniors per senior" /></span>
                                    <span className="inline-flex items-center gap-1">Minimum duration <Num value={staffCfg.minMonths} onChange={v => setStaff('minMonths', Math.floor(v))} suffix="months" width="w-14" ariaLabel="Minimum duration in months" /></span>
                                    <button onClick={() => setStaffCfg(DEFAULT_STAFF)} className="text-indigo-500 hover:underline">Reset</button>
                                </div>
                                <table className="text-xs tabular-nums">
                                    <thead><tr className="text-left text-slate-400"><th className="pr-4 py-1 font-semibold">Forms</th><th className="pr-4 font-semibold">Delivery h</th><th className="pr-4 font-semibold">Leads</th><th className="pr-4 font-semibold">Senior Dev</th><th className="pr-4 font-semibold">Senior QA</th><th className="pr-4 font-semibold">Senior BA</th><th className="font-semibold">Delivery Lead</th></tr></thead>
                                    <tbody className="text-slate-700 dark:text-slate-200">
                                        {preview.map(p => (
                                            <tr key={p.forms} className="border-t border-slate-100 dark:border-slate-700/60">
                                                <td className="pr-4 py-1">{p.forms}</td><td className="pr-4">{fmt(p.hours)}</td>
                                                <td className="pr-4">{p.r.leadMode === 'combined' ? 'Dev + QA' : p.r.leadMode === 'split' ? 'Dev, QA' : 'Dev, QA, BA'}</td>
                                                <td className="pr-4">{p.r.nDev}</td><td className="pr-4">{p.r.nQa}</td><td className="pr-4">{p.r.nBa}</td><td>{p.r.dlead ? 'yes' : '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                <p className="text-slate-400">Everyone works 180 h a month while on the project. Juniors are {staffCfg.jrPerSenior} per senior (split Dev / QA / BA by the work), a Manager is added when any month has {pmoCfg.mgrAfter} or more seniors + juniors. The duration is the months this team needs to finish the hours, never below {staffCfg.minMonths}. If the hours cannot pay for everyone, Leads keep 180 h, Seniors step down to 90 h, and Juniors get what is left. Sizes use this scope's hours per form.</p>
                            </div>
                        </details>
                        </div>
                        </Section>
                        {warnings.map(w => <p key={w} className="text-xs text-amber-600 dark:text-amber-400">⚠ {w}</p>)}
                    </div>

                    <div className="bg-white dark:bg-slate-800 rounded-xl"><Section title="Resource mix" summary={`${plan.heads} people in total · ${f1(plan.Dm)} months · peak ${plan.peakHeads} on the project at once · ${hoursPerMonth} h per person per month`}>
                        <div className="space-y-3 mt-2">
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead><tr className="text-xs text-slate-500 dark:text-slate-400 text-right border-b border-slate-200 dark:border-slate-700">
                                    <th className="py-1.5 pr-3 text-left font-semibold">Role</th><th className="py-1.5 px-2 font-semibold">People</th><th className="py-1.5 px-2 font-semibold">On project</th><th className="py-1.5 px-2 font-semibold">Avg. load</th>
                                    <th className="py-1.5 px-2 font-semibold">BA h</th><th className="py-1.5 px-2 font-semibold">Build h</th><th className="py-1.5 px-2 font-semibold">QA h</th><th className="py-1.5 px-2 font-semibold">Total h</th>
                                </tr></thead>
                                <tbody className="tabular-nums text-right text-slate-700 dark:text-slate-200">
                                    {plan.all.map(r => (
                                        <tr key={r.id} className="border-b border-slate-100 dark:border-slate-700/60">
                                            <td className="py-1.5 pr-3 text-left"><span className={`inline-block w-2.5 h-2.5 rounded-sm mr-2 ${r.color}`} />{r.label}{r.heads > 1 && <span className="text-[10px] text-slate-400"> ×{r.heads}</span>}</td>
                                            <td className="py-1.5 px-2 font-semibold">{r.heads}{r.group !== 'pmo' && <div className="text-[10px] font-normal text-slate-400 whitespace-nowrap">{[r.ft ? `${r.ft}×${hoursPerMonth}h` : '', r.pt ? `${r.pt}×${hoursPerMonth / 2}h` : ''].filter(Boolean).join(' + ')}</div>}</td><td className="py-1.5 px-2">{monthLabel(r)}</td><td className="py-1.5 px-2">{r.heads ? `${Math.round(r.util * 100)}%` : '—'}</td>
                                            {r.group === 'pmo'
                                                ? <><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td><td className="py-1.5 px-2">—</td></>
                                                : <><td className="py-1.5 px-2">{fmt(r.hoursByRole.ba)}</td><td className="py-1.5 px-2">{fmt(r.hoursByRole.build)}</td><td className="py-1.5 px-2">{fmt(r.hoursByRole.qa)}</td></>}
                                            <td className="py-1.5 px-2">{fmt(r.hours)}</td>
                                        </tr>
                                    ))}
                                    <tr className="font-semibold text-slate-800 dark:text-slate-100"><td className="py-1.5 pr-3 text-left">Total</td><td className="py-1.5 px-2">{plan.heads}</td><td /><td /><td className="py-1.5 px-2">{fmt(shown.ba)}</td><td className="py-1.5 px-2">{fmt(shown.build)}</td><td className="py-1.5 px-2">{fmt(shown.qa)}</td><td className="py-1.5 px-2">{fmt(shown.total)}</td></tr>
                                </tbody>
                            </table>
                        </div>
                        <p className="text-xs text-slate-400">Every Lead, Senior, Junior and E2E QA month is a multiple of {hoursPerMonth / 2} h ({hoursPerMonth / 2} = half-time person, {hoursPerMonth} = full-time). Hours are handed out Leads first, then Seniors (stepping down to {hoursPerMonth / 2} h if the pool is short), then Juniors take what is left. Avg. load is how full the people's {hoursPerMonth} h months are. In “team” mode the duration is set by the most constrained role. The PMO roles are one person each, present every month (hours = duration × the weekly / monthly figures on the Scope tab). Delivery roles follow the staffing rules above; E2E QA is sized on its own.</p>
                        </div>
                    </Section></div>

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
                                                <td className="py-1.5 pr-3 text-left sticky left-0 bg-white dark:bg-slate-800">Load</td>{plan.totalHeadsByMonth.map((h, m) => <td key={m} className="py-1.5 px-2">{h && plan.totalCapByMonth[m] > 0 ? `${Math.round((plan.totalHoursByMonth[m] / (plan.totalCapByMonth[m] * hoursPerMonth)) * 100)}%` : '–'}</td>)}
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
                                <p className="text-xs text-slate-400">Hours are spread evenly across the months a role is on the project (partial first/last months carry proportionally fewer hours). PMO (Senior Manager, Manager, MD, Architect, Delivery Lead) runs throughout; Leads join early and stay; Seniors join later and stay; Juniors join later still and roll off early; E2E QA joins once build is well under way — change the join/leave points above.</p>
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

            {/* ── Assumptions ── */}
            {tab === 'Assumptions' && (
                <div className="space-y-4">
                    <p className="text-xs text-slate-400">What was considered for this estimate. It is built from the current inputs, so it updates as you change them. Only the To Be Shared group is included in the Excel export.</p>
                    {([['shared', 'To Be Shared', 'Goes to the client — included in the Excel export.'], ['internal', 'Internal', 'For our team only — not exported.']] as const).map(([aud, head, note]) => (
                        <div key={aud} className={`${card} space-y-3 ${aud === 'internal' ? 'border-amber-300 dark:border-amber-800' : ''}`}>
                            <div>
                                <p className="text-base font-bold text-slate-800 dark:text-slate-100">{head}</p>
                                <p className="text-xs text-slate-400">{note}</p>
                            </div>
                            <div className="grid gap-4 lg:grid-cols-2">
                                {assumptions.filter(g => g.audience === aud).map(g => (
                                    <div key={g.title} className="rounded-lg border border-slate-100 dark:border-slate-700/60 p-3">
                                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">{g.title}</p>
                                        <ul className="list-disc pl-5 space-y-1.5 text-sm text-slate-600 dark:text-slate-300">
                                            {g.items.map((t, k) => <li key={k}>{t}</li>)}
                                        </ul>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ))}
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
                                <li>E2E QA {iqaPct}% of Build · PMO {fmt(shown.pmo)} h (Senior Manager {fmt(plan.pmo.sm)} h, Manager {fmt(plan.pmo.manager)} h, MD {fmt(plan.pmo.md)} h{plan.pmo.arch > 0 ? `, Architect ${f1(plan.pmo.archPerWeek)} h/week` : ''})</li>
                            </ul>
                        </div>
                        <div>
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">Team &amp; timeline ({view === 'accel' ? 'with accelerators' : 'manual'})</p>
                            <ul className="text-sm text-slate-600 dark:text-slate-300 space-y-0.5">
                                <li>{plan.heads} people: {plan.all.filter(r => r.heads > 0).map(r => `${r.label} ${r.heads}`).join(', ')}</li>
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
