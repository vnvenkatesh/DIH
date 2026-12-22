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
    { id: 'iqa', label: 'Independent QA', color: 'bg-amber-500', group: 'iqa' },
];
const WIN_GROUPS: { id: Exclude<Group, 'pmo'>; label: string; color: string }[] = [
    { id: 'lead', label: 'Leads', color: 'bg-indigo-500' }, { id: 'senior', label: 'Seniors', color: 'bg-sky-500' },
    { id: 'junior', label: 'Juniors', color: 'bg-emerald-500' }, { id: 'iqa', label: 'Independent QA', color: 'bg-amber-500' },
];
const WEEKS_PER_MONTH = 4.345;

interface Win { start: number; end: number }   // % of the project duration
const DEFAULT_WINDOWS: Record<Group, Win> = {
    pmo: { start: 0, end: 100 },       // PMO across all months
    lead: { start: 0, end: 100 },      // joins early, stays throughout
    senior: { start: 20, end: 100 },   // joins slightly late, continues
    junior: { start: 35, end: 85 },    // joins late, drops early
    iqa: { start: 40, end: 100 },      // independent end-to-end QA joins once build is well under way
};

/** PMO assumptions: one Senior Manager throughout (hours/week grow with project size), a Manager once the team is bigger than a few people,
 *  MD oversight, an Architect on very large projects and a Delivery Lead on the biggest ones. */
interface PmoCfg { smInit: number; smSteady: number; smInitMonths: number; smBase: number; smGrowth: number; smCap: number; pct: number; mdPerMonth: number; archAbove: number; archMin: number; archMax: number; mgrAfter: number; dleadPerWeek: number; stdMonths: number }
const DEFAULT_PMO: PmoCfg = { smInit: 40, smSteady: 20, smInitMonths: 2, smBase: 2500, smGrowth: 1, smCap: 174, pct: 17.5, mdPerMonth: 4, archAbove: 10000, archMin: 20, archMax: 40, mgrAfter: 4, dleadPerWeek: 30, stdMonths: 6 };
const ramp = (x: number, a: number, b: number) => (b <= a ? (x >= b ? 1 : 0) : Math.min(1, Math.max(0, (x - a) / (b - a))));

function pmoHours(delivery: number, Dm: number, c: PmoCfg, hpm: number, mgrMonths: number, dleadOn: boolean) {
    const weeks = Dm * WEEKS_PER_MONTH;
    // Senior Manager is costly, so kept low: a heavier start (smInit h/month for the first months) then a lower steady level, both in steps of 10 h/month.
    // At the base size (≈100 forms) that is 40 then 20; hours grow with size as (size / base) ^ growth, capped at roughly full-time.
    const scale = delivery > 0 ? Math.pow(delivery / Math.max(1, c.smBase), Math.max(0, c.smGrowth)) : 0;
    const q = (x: number) => Math.min(Math.max(10, c.smCap), Math.max(10, Math.round(x / 10) * 10));
    const baseInit = delivery > 0 ? q(c.smInit) : 0, baseSteady = delivery > 0 ? Math.min(baseInit, q(c.smSteady)) : 0;
    const wantInit = delivery > 0 ? Math.max(baseInit, q(c.smInit * scale)) : 0;
    const wantSteady = delivery > 0 ? Math.min(wantInit, Math.max(baseSteady, q(c.smSteady * scale))) : 0;
    const smInitMonths = Math.max(0, Math.min(Math.round(c.smInitMonths), Math.floor(Dm + 1e-9)));
    const archPerWeekWant = delivery > c.archAbove ? c.archMin + (c.archMax - c.archMin) * ramp(delivery, c.archAbove, c.archAbove * 2) : 0;
    const md = delivery > 0 ? c.mdPerMonth * Dm : 0;
    const halfH = hpm / 2;
    // PMO budget = pct % of BA + Build + QA, spent in this order of priority:
    //  1. MD (fixed) and the minimum for everyone else: Senior Manager at 10 h/month, Architect / Delivery Lead at 25 % of what the size rules ask;
    //  2. the Manager (months with more than `mgrAfter` seniors + juniors): half-time at least, upgraded to full-time in the earliest months while there is room;
    //  3. whatever is left lifts the Senior Manager (towards the 40 → 20 h/month base, growing with size), the Architect and the Delivery Lead together.
    const budget = (c.pct / 100) * delivery;
    const SM_MIN = 10;
    const withF = (f: number) => {
        const lift = (want: number) => (delivery > 0 ? Math.max(SM_MIN, q(SM_MIN + (want - SM_MIN) * f)) : 0);
        const smInit = lift(wantInit), smSteady = Math.min(smInit, lift(wantSteady));
        const sm = smInit * smInitMonths + smSteady * Math.max(0, Dm - smInitMonths);
        const fa = 0.25 + 0.75 * f;
        const arch = archPerWeekWant * fa * weeks, dlead = dleadOn ? c.dleadPerWeek * fa * weeks : 0;
        return { smInit, smSteady, sm, arch, dlead, archPerWeek: archPerWeekWant * fa, others: sm + arch + dlead };
    };
    const floor = withF(0);
    const room0 = budget - (md + floor.others);
    const q4 = hpm / 4;     // the Manager's smallest block (45 h when full-time is 180)
    const manager = mgrMonths > 0 ? Math.min(hpm * mgrMonths, Math.max(0, Math.floor(room0 / q4) * q4)) : 0;
    const avail = budget - md - manager;
    let f = 1;
    if (withF(1).others > avail) {
        let lo = 0, hi = 1;
        for (let i = 0; i < 28; i++) { const mid = (lo + hi) / 2; if (withF(mid).others <= avail) lo = mid; else hi = mid; }
        f = lo;
    }
    const r = withF(f);
    const total = r.sm + manager + md + r.arch + r.dlead;
    const smPerWeek = weeks > 0 ? r.sm / weeks : 0;
    return { smPerWeek, smInit: r.smInit, smSteady: r.smSteady, smInitMonths, archPerWeek: r.archPerWeek, sm: r.sm, manager, md, arch: r.arch, dlead: r.dlead, mgrMonths, budget, trimmed: f < 0.999, trimPct: Math.round(f * 100), over: total > budget + 1e-6, total };
}

/** Staffing rules. Size = delivery hours. Seniors per function grow with every doubling of size (a log scale, so growth is exponential in scope):
 *  Dev / QA seniors = 1 + floor(log2(size / base) / stepDevQa), BA seniors use a wider step. One combined Dev + QA lead for small projects, separate leads above
 *  `leadSplitAt`, and a BA Lead plus a Delivery Lead above `baLeadAt`. A junior role exists only when it carries at least `minJunior` hours. */
interface StaffCfg { baseHours: number; stepDevQa: number; stepBa: number; leadSplitAt: number; baLeadAt: number; minJunior: number }
const DEFAULT_STAFF: StaffCfg = { baseHours: 2500, stepDevQa: 1.6, stepBa: 3, leadSplitAt: 8000, baLeadAt: 16000, minJunior: 360 };

function staffRules(H: number, c: StaffCfg) {
    const k = H > 0 ? Math.max(0, Math.log2(Math.max(H, 1e-9) / Math.max(1, c.baseHours))) : 0;
    const n = (step: number) => 1 + Math.floor(k / Math.max(0.1, step));
    const top = H >= c.baLeadAt;
    return { leadMode: (top ? 'top' : H >= c.leadSplitAt ? 'split' : 'combined') as 'combined' | 'split' | 'top', nDev: n(c.stepDevQa), nQa: n(c.stepDevQa), nBa: n(c.stepBa), dlead: top };
}

interface PlanOpts { mode: 'duration' | 'team'; durMonths: number; team: Record<RoleKey, number>; hoursPerMonth: number; pyramid: Record<Level, number>; windows: Record<Group, Win>; pmo: PmoCfg; staff: StaffCfg }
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
    const half = (x: number) => Math.max(0, Math.round(x * 2) / 2);
    const delivery = t.ba + t.build + t.qa;
    const F: Record<Fn, number> = { ba: t.ba, dev: t.build, qa: t.qa - t.iqa };   // function hours, independent QA excluded
    const sr = staffRules(delivery, o.staff);

    // Hours per delivery role, tagged by function. Level shares come from the pyramid; the rules decide which roles exist.
    const H: Partial<Record<RoleKey, Record<Fn, number>>> = {};
    const add = (id: RoleKey, fn: Fn, h: number) => { if (h <= 0) return; if (!H[id]) H[id] = { ba: 0, dev: 0, qa: 0 }; H[id]![fn] += h; };
    const lv = (fn: Fn, L: Level) => F[fn] * share[L];
    if (sr.leadMode === 'combined') { add('lead_dq', 'dev', lv('dev', 'lead')); add('lead_dq', 'qa', lv('qa', 'lead')); }
    else { add('lead_dev', 'dev', lv('dev', 'lead')); add('lead_qa', 'qa', lv('qa', 'lead')); }
    add(sr.leadMode === 'top' ? 'lead_ba' : 'sr_ba', 'ba', lv('ba', 'lead'));
    (['ba', 'dev', 'qa'] as Fn[]).forEach(fn => {
        const sid = `sr_${fn}` as RoleKey, jid = `jr_${fn}` as RoleKey;
        add(sid, fn, lv(fn, 'senior'));
        const jh = lv(fn, 'junior');
        add(jh >= o.staff.minJunior ? jid : sid, fn, jh);    // too little junior work → absorbed by the senior
    });
    const ruleN: Partial<Record<RoleKey, number>> = { sr_dev: sr.nDev, sr_qa: sr.nQa, sr_ba: sr.nBa };
    const hoursOf = (id: RoleKey) => (id === 'iqa' ? t.iqa : H[id] ? H[id]!.ba + H[id]!.dev + H[id]!.qa : 0);
    const defOf = (id: RoleKey) => ROLE_DEFS.find(d => d.id === id)!;
    const dIds = ROLE_DEFS.filter(d => d.group !== 'pmo' && hoursOf(d.id) > 1e-9).map(d => d.id);

    // Joins/leaves snap to whole months so each month shows who is on the project.
    const win = (id: RoleKey, Dm: number) => {
        const nM = Dm > 0 ? Math.max(1, Math.ceil(Dm - 1e-9)) : 0;
        const w = o.windows[defOf(id).group];
        const startM = w.start <= 0 ? 0 : Math.min(nM - 1, Math.round((Dm * w.start) / 100));
        const endM = w.end >= 100 ? nM : Math.min(nM, Math.max(startM + 1, Math.round((Dm * w.end) / 100)));
        return { startM, endM, winM: Math.max(1, endM - startM), nM };
    };

    // Duration: as given, or (team mode) the fewest whole months in which every delivery role fits the headcount entered.
    let Dm = o.durMonths;
    if (o.mode === 'team') {
        Dm = 0;
        if (dIds.length) {
            for (let n = 1; n <= 240; n++) {
                Dm = n;
                if (dIds.every(id => hoursOf(id) <= half(o.team[id] ?? 1) * hpm * win(id, n).winM + 1e-6)) break;
            }
        }
    }
    const D = Dm * WEEKS_PER_MONTH;
    const placed = schedule(phases, D);
    const nM = win('mgr', Dm).nM;

    // Everyone works full-time (hpm, e.g. 180 h) or half-time (hpm / 2, e.g. 90 h) a month, so every Lead / Senior / Junior month is a whole number of
    // half-time "units" of 90 h. The estimate's hours are the pool; they are handed out Leads first, then Seniors, then Juniors take what is left.
    const unit = hpm / 2;
    const allocUnits = (D: number) => {
        const U: Partial<Record<RoleKey, number>> = {};
        const lsj = dIds.filter(id => ['lead', 'senior', 'junior'].includes(defOf(id).group));
        let left = Math.round(lsj.reduce((n, id) => n + hoursOf(id), 0) / unit);
        (['lead', 'senior'] as Group[]).forEach(g => dIds.filter(id => defOf(id).group === g).forEach(id => {
            const w = win(id, D);
            const want = Math.max(Math.ceil(hoursOf(id) / unit - 1e-9), (g === 'senior' ? ruleN[id] ?? 1 : 1) * w.winM);   // present every month in its window
            U[id] = Math.min(want, left); left -= U[id]!;
        }));
        const jr = dIds.filter(id => defOf(id).group === 'junior');
        const wsum = jr.reduce((n, id) => n + hoursOf(id), 0) || 1;
        const raw = jr.map(id => (left * hoursOf(id)) / wsum), base = raw.map(Math.floor);
        let rest = left - base.reduce((a, b) => a + b, 0);
        raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f).forEach(({ i }) => { if (rest > 0) { base[i]++; rest--; } });
        jr.forEach((id, i) => { U[id] = jr.length ? base[i] : 0; });
        if (dIds.includes('iqa')) U.iqa = Math.max(1, Math.round(t.iqa / unit));
        return U;
    };
    const spread = (u: number, startM: number, endM: number, n: number) => {
        const w = Math.max(1, endM - startM), b = Math.floor(u / w), x = u % w;
        return Array.from({ length: n }, (_, m) => (m >= startM && m < endM ? b + (m - startM < x ? 1 : 0) : 0));
    };
    const unitsFor = (D: number) => { const U = allocUnits(D); return Object.fromEntries(dIds.map(id => { const w = win(id, D); return [id, spread(U[id] ?? 0, w.startM, w.endM, w.nM)]; })) as Record<string, number[]>; };
    const mkU = (id: RoleKey, units: number[]) => {
        const d = defOf(id);
        const monthHours = units.map(u => u * unit), monthHeads = units.map(u => Math.ceil(u / 2)), monthCap = units.map(u => u / 2);
        const hours = monthHours.reduce((a, b) => a + b, 0);
        const heads = Math.max(0, ...monthHeads), peak = Math.max(0, ...units);
        const pt = peak % 2, ft = Math.floor(peak / 2);
        const first = units.findIndex(u => u > 0), last = units.length - 1 - [...units].reverse().findIndex(u => u > 0);
        const e = H[id], content = hoursOf(id);
        const k = content > 0 ? hours / content : 0;
        const hoursByRole = id === 'iqa' ? { ba: 0, build: 0, qa: hours } : e ? { ba: e.ba * k, build: e.dev * k, qa: e.qa * k } : { ba: 0, build: 0, qa: 0 };
        const capSum = monthHeads.reduce((a, b) => a + b, 0) * hpm;
        return { id, label: d.label, color: d.color, group: d.group, hours, fte: capSum > 0 ? hours / hpm / Math.max(1, units.filter(u => u > 0).length) : 0, cap: peak / 2, ft, pt, heads, util: capSum > 0 ? hours / capSum : 0, startM: Math.max(0, first), endM: first < 0 ? 0 : last + 1, monthHeads, monthHours, monthCap, hoursByRole };
    };
    const mk = (id: RoleKey, hours: number, sizing: (need: number) => { cap: number; heads: number }, profile?: number[]) => {
        const d = defOf(id);
        let { startM, endM } = win(id, Dm);
        const winM = win(id, Dm).winM;
        const need = hours / (winM * hpm);
        const { cap, heads } = sizing(need);
        const monthHeads: number[] = [], monthHours: number[] = [], monthCap: number[] = [];
        const pw = profile ? Array.from({ length: nM }, (_, m) => (Math.min(m + 1, endM) - Math.max(m, startM) > 1e-6 ? (profile[m] ?? 0) : 0)) : null;
        const psum = pw ? pw.reduce((a, b) => a + b, 0) || 1 : 1;
        for (let m = 0; m < nM; m++) {
            const overlap = Math.max(0, Math.min(m + 1, endM) - Math.max(m, startM));
            const on = overlap > 1e-6 && hours > 0 && (!pw || pw[m] > 0);
            monthHeads.push(on ? heads : 0);
            monthCap.push(on ? cap : 0);
            monthHours.push(pw ? (hours * pw[m]) / psum : hours * (overlap / winM));
        }
        if (pw && hours > 0) { const f = pw.findIndex(x => x > 0), l = pw.length - 1 - [...pw].reverse().findIndex(x => x > 0); if (f >= 0) { startM = f; endM = l + 1; } }
        return { id, label: d.label, color: d.color, group: d.group, hours, fte: need, cap, ft: heads, pt: 0, heads, util: cap > 0 ? need / cap : 0, startM, endM, monthHeads, monthHours, monthCap, hoursByRole: { ba: 0, build: 0, qa: 0 } };
    };
    const unitsPlan = unitsFor(Dm);
    const delivRows = dIds.map(id => mkU(id, unitsPlan[id]));
    // PMO is sized for a standard duration, not the one chosen, so effort does not move with the duration.
    const Dref = delivery > 0 ? Math.max(1, Math.round(o.pmo.stdMonths * Math.sqrt(delivery / Math.max(1, o.staff.baseHours)))) : 0;
    // The Manager is needed from the first month in which more than `mgrAfter` seniors + juniors are wanted (by the work, at the standard duration,
    // before any shortage of hours) and stays to the end.
    const demandHeads = (id: RoleKey, D: number) => {
        const need = hoursOf(id) / (win(id, D).winM * hpm);
        return defOf(id).group === 'senior' ? Math.max(ruleN[id] ?? 1, Math.ceil(need - 1e-9)) : Math.max(1, Math.ceil(need - 1e-9));
    };
    const srjIds = dIds.filter(id => defOf(id).group === 'senior' || defOf(id).group === 'junior');
    const firstActiveRef = () => {
        for (let m = 0; m < Dref; m++) if (srjIds.reduce((n, id) => { const w = win(id, Dref); return n + (m >= w.startM && m < w.endM ? demandHeads(id, Dref) : 0); }, 0) > o.pmo.mgrAfter) return m;
        return -1;
    };
    const fRef = delivery > 0 ? firstActiveRef() : -1;
    const mgrMonthsRef = fRef >= 0 ? Dref - fRef : 0;
    const pm = pmoHours(delivery, Dref, o.pmo, hpm, mgrMonthsRef, sr.dlead && delivery > 0);
    const managerOn = pm.manager > 0;
    // Manager hours come in 45 h blocks: every active month gets at least a block, the earliest months are upgraded to 90 and then 180 while hours remain.
    const fPlan = managerOn ? Math.min(Math.max(0, nM - 1), Math.round((fRef / Math.max(1, Dref)) * nM)) : -1;
    const nAct = fPlan >= 0 ? nM - fPlan : 0;
    const mgrLv = Array.from({ length: nM }, () => 0);
    let kUnits = Math.round(pm.manager / (hpm / 4));
    if (nAct > 0) {
        const act = Array.from({ length: nAct }, (_, i) => fPlan + i);
        for (const target of [1, 2, 4]) for (const m of act) { const add = target - mgrLv[m]; if (kUnits <= 0) break; if (add > 0 && kUnits >= add) { mgrLv[m] = target; kUnits -= add; } }
        for (let i = 0; kUnits > 0; i++) { mgrLv[act[i % nAct]]++; kUnits--; }
    }
    const one = (h: number) => () => ({ cap: h > 0 ? 1 : 0, heads: h > 0 ? 1 : 0 });
    const pmoRows = [mk('mgr', pm.sm, one(pm.sm), Array.from({ length: nM }, (_, m) => (m < pm.smInitMonths ? pm.smInit : pm.smSteady)))];
    if (managerOn && nAct > 0) pmoRows.push(mk('manager', pm.manager, one(pm.manager), mgrLv));
    ([['md', pm.md], ['arch', pm.arch], ['dlead', pm.dlead]] as [RoleKey, number][]).forEach(([id, h]) => { if (h > 0) pmoRows.push(mk(id, h, one(h))); });
    pmoRows.sort((a, b) => ROLE_DEFS.findIndex(d => d.id === a.id) - ROLE_DEFS.findIndex(d => d.id === b.id));
    const all = [...pmoRows, ...delivRows];

    const totalCapByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthCap[m], 0));
    const totalHeadsByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthHeads[m], 0));
    const totalHoursByMonth = Array.from({ length: nM }, (_, m) => all.reduce((n, r) => n + r.monthHours[m], 0));
    const byId = Object.fromEntries(all.map(r => [r.id, r])) as Partial<Record<RoleKey, (typeof all)[number]>>;
    const mgrRow = byId.mgr!;
    return {
        Dm, D, Dref, phases: placed, all, byId, nM, totalHeadsByMonth, totalHoursByMonth, totalCapByMonth, hpm, pmo: pm, rules: sr, managerOn,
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
    const [windows, setWindows] = useState<Record<Group, Win>>(DEFAULT_WINDOWS);
    const [team, setTeam] = useState<Record<RoleKey, number>>(() => Object.fromEntries(ROLE_DEFS.map(d => [d.id, 1])) as Record<RoleKey, number>);
    const [teamInit, setTeamInit] = useState(false);
    const [staffCfg, setStaffCfg] = useState<StaffCfg>(DEFAULT_STAFF);
    // pricing
    const [rate, setRate] = useState(80);
    const [contingency, setContingency] = useState(0);

    const counts = mixMode === 'default' ? defaultCounts(templateCount, tiers) : customCounts;
    const totalForms = tiers.reduce((n, t) => n + (counts[t.id] ?? 0), 0);
    const formHours = tiers.reduce((n, t) => n + (counts[t.id] ?? 0) * t.hours, 0);

    const calc = useMemo(() => computeEstimate(acts, formHours, iqaPct), [acts, formHours, iqaPct]);
    const durMonths = durUnit === 'months' ? durValue : durValue / WEEKS_PER_MONTH;
    const planOpts: PlanOpts = { mode, durMonths, team, hoursPerMonth, pyramid, windows, pmo: pmoCfg, staff: staffCfg };
    const planAccel = useMemo(() => buildPlan(calc.rows, 'accel', calc.accel, planOpts), [calc, mode, durMonths, team, hoursPerMonth, pyramid, windows, pmoCfg, staffCfg]);
    const planManual = useMemo(() => buildPlan(calc.rows, 'manual', calc.manual, planOpts), [calc, mode, durMonths, team, hoursPerMonth, pyramid, windows, pmoCfg, staffCfg]);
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

    const useRecommendedTeam = () => {
        const rec = buildPlan(calc.rows, view, view === 'accel' ? calc.accel : calc.manual, { ...planOpts, mode: 'duration' });
        setTeam(Object.fromEntries(ROLE_DEFS.map(d => [d.id, Math.max(1, rec.byId[d.id]?.heads ?? 1)])) as Record<RoleKey, number>);
        setTeamInit(true);
        setMode('team');
    };
    const setStaff = (k: keyof StaffCfg, v: number) => setStaffCfg(c => ({ ...c, [k]: v }));
    // What the rules give at different sizes (same hours-per-form as the current scope)
    const perForm = totalForms > 0 ? (shown.ba + shown.build + shown.qa) / totalForms : 0;
    const preview = [100, 250, 500, 1000, 2000].map(n => ({ forms: n, hours: n * perForm, r: staffRules(n * perForm, staffCfg) }));

    const csv = () => {
        const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
        const lines: (string | number)[][] = [
            ['Effort Estimate'], ['Templates', totalForms], ...tiers.map(t => [`${t.label} (${t.hours}h each)`, counts[t.id] ?? 0]), ['Independent QA % of Build', iqaPct], ['Senior Manager h/month (first months / steady)', `${plan.pmo.smInit} / ${plan.pmo.smSteady}`], ['MD h/month', pmoCfg.mdPerMonth], ['Architect h/week', f1(plan.pmo.archPerWeek)], [],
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
        plan: { scenario: view, months: Math.round(plan.Dm * 10) / 10, hoursPerPersonPerMonth: hoursPerMonth, monthlyPeople: plan.totalHeadsByMonth, heads: Object.fromEntries(plan.all.map(r => [r.label, r.heads])), phases: plan.phases.map(p => ({ phase: p.label, startWeek: Math.round(p.start * 10) / 10, endWeek: Math.round(p.end * 10) / 10, hours: Math.round(p.hours) })) },
    });

    // ── Render ──
    const tickStep = plan.D <= 16 ? 1 : plan.D <= 40 ? 4 : plan.D <= 80 ? 8 : 13;
    const ticks = Array.from({ length: Math.floor(plan.D / tickStep) + 1 }, (_, i) => i * tickStep);
    const maxHeads = Math.max(1, ...plan.totalHeadsByMonth);
    const warnings: string[] = [];
    plan.all.filter(r => r.group === 'pmo' && r.util > 1.05).forEach(r => warnings.push(`${r.label} would be at ${Math.round(r.util * 100)}% load over this duration — lengthen it or reduce their weekly hours.`));
    if (plan.pmo.trimmed) warnings.push(`To stay within the ${pmoCfg.pct}% PMO budget the Manager comes first; the Senior Manager (down to 10 h/month), Architect and Delivery Lead are lifted only ${plan.pmo.trimPct}% of the way from their minimum to what the size rules ask for.`);
    if (plan.pmo.over) warnings.push(`PMO is ${fmt(plan.pmo.total)} h against a ${pmoCfg.pct}% budget of ${fmt(plan.pmo.budget)} h — raise the budget, or lower the Senior Manager growth / Architect hours on the Scope tab.`);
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
                        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">PMO <span className="font-normal text-slate-400">— sized for a standard duration, so changing the project duration does not change effort</span></p>
                        <div className="mt-2 grid gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <div className="flex flex-wrap items-center gap-2">PMO budget: <Num value={pmoCfg.pct} onChange={v => setPmo('pct', v)} suffix="% of BA + Build + QA (typically 15–20)" width="w-16" ariaLabel="PMO budget percent" /><span className={plan.pmo.over ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}>→ budget {fmt(plan.pmo.budget)} h, planned {fmt(plan.pmo.total)} h ({f1(plan.pmo.budget > 0 ? (plan.pmo.total / (plan.pmo.budget / (pmoCfg.pct / 100))) * 100 : 0)}%){plan.pmo.over ? ' — over budget: the Senior Manager, MD, Architect and Delivery Lead alone use more than it leaves for the Manager' : ''}</span></div>
                            <div className="flex flex-wrap items-center gap-2">Standard duration at 2,500 delivery hours: <Num value={pmoCfg.stdMonths} onChange={v => setPmo('stdMonths', v)} suffix="months (grows with the square root of size)" width="w-14" ariaLabel="Standard duration in months" /><span className="text-slate-400">→ {plan.Dref} months for this scope; PMO hours = weekly hours × that, whatever duration you plan</span></div>
                            <div className="flex flex-wrap items-center gap-2">Senior Manager (one person, throughout; kept low — costly):
                                <Num value={pmoCfg.smInit} onChange={v => setPmo('smInit', v)} suffix="h / month for the first" width="w-14" ariaLabel="Senior Manager initial hours per month" />
                                <Num value={pmoCfg.smInitMonths} onChange={v => setPmo('smInitMonths', Math.floor(v))} suffix="months, then" width="w-12" ariaLabel="Senior Manager initial months" />
                                <Num value={pmoCfg.smSteady} onChange={v => setPmo('smSteady', v)} suffix="h / month, at" width="w-14" ariaLabel="Senior Manager steady hours per month" />
                                <Num value={pmoCfg.smBase} onChange={v => setPmo('smBase', v)} suffix="delivery hours (≈ 100 forms); grows with size ^" width="w-20" ariaLabel="Size at which the base Senior Manager hours apply" />
                                <Num value={pmoCfg.smGrowth} onChange={v => setPmo('smGrowth', v)} suffix="(1 = in proportion, higher = faster), capped at" width="w-14" ariaLabel="Senior Manager growth exponent" />
                                <Num value={pmoCfg.smCap} onChange={v => setPmo('smCap', v)} suffix="h / month" width="w-16" ariaLabel="Senior Manager monthly cap" />
                                <span className="text-slate-400">→ now {plan.pmo.smInit} h / month for {plan.pmo.smInitMonths} months, then {plan.pmo.smSteady} h / month ({fmt(plan.pmo.sm)} h in total)</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">Managing Director: <Num value={pmoCfg.mdPerMonth} onChange={v => setPmo('mdPerMonth', v)} suffix="h / month" width="w-14" ariaLabel="Managing Director hours per month" /></div>
                            <div className="flex flex-wrap items-center gap-2">Manager, in the months when more than
                                <Num value={pmoCfg.mgrAfter} onChange={v => setPmo('mgrAfter', Math.floor(v))} suffix="seniors + juniors are on the project, until the end: the PMO budget funds it first, in 45 h blocks, heaviest in the earliest months" width="w-14" ariaLabel="Seniors plus juniors above which a Manager is added" />
                                <span className="text-slate-400">→ {plan.managerOn ? `${fmt(plan.pmo.manager)} h from the first month the team passes the limit to the end (${plan.byId.manager ? plan.byId.manager.monthHours.map(h => Math.round(h)).filter(h => h > 0).join(' / ') : ''} h per month)` : 'not needed'}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">Delivery Lead, on the largest projects: <Num value={pmoCfg.dleadPerWeek} onChange={v => setPmo('dleadPerWeek', v)} suffix="h / week" width="w-14" ariaLabel="Delivery Lead hours per week" /><span className="text-slate-400">→ {plan.rules.dlead ? 'in the team' : `added above ${fmt(staffCfg.baLeadAt)} delivery hours`}</span></div>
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
                                        <td className="py-1.5 pr-3 text-left">PMO — Senior Manager {fmt(plan.pmo.sm)} h{plan.pmo.manager > 0 ? ` + Manager ${fmt(plan.pmo.manager)} h` : ''} + MD {fmt(plan.pmo.md)} h{plan.pmo.arch > 0 ? ` + Architect ${fmt(plan.pmo.arch)} h` : ''}{plan.pmo.dlead > 0 ? ` + Delivery Lead ${fmt(plan.pmo.dlead)} h` : ''} <span className="text-[10px] text-slate-400">sized for a {plan.Dref}-month standard duration</span></td>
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
                                <button onClick={() => (teamInit ? setMode('team') : useRecommendedTeam())} className={`px-3 py-1.5 ${mode === 'team' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}>I set the team → duration</button>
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
                                    <p className="font-semibold mb-1 flex items-center gap-2">Team size in FTE (1 = full-time, 0.5 = half-time) <button onClick={useRecommendedTeam} className="text-indigo-500 hover:underline font-normal">start from the recommendation for {f1(durMonths)} months</button></p>
                                    <span className="inline-flex flex-wrap items-center gap-3">
                                        {plan.all.filter(r => r.group !== 'pmo').map(r => <span key={r.id} className="inline-flex items-center gap-1">{r.label}<Num value={team[r.id]} onChange={v => setTeam(t => ({ ...t, [r.id]: Math.floor(v) }))} width="w-14" ariaLabel={`${r.label} headcount`} /></span>)}
                                    </span>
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
                                    <span className="inline-flex items-center gap-1">Junior role only if ≥ <Num value={staffCfg.minJunior} onChange={v => setStaff('minJunior', v)} suffix="h of work" width="w-16" ariaLabel="Minimum junior hours" /></span>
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
                                <p className="text-slate-400">Juniors fill the remaining hours (Dev first; QA and BA juniors appear once they have enough work), and a Manager is added when seniors + juniors exceed {pmoCfg.mgrAfter}. Sizes use this scope's hours per form, so accelerators and ticked activities shift the thresholds.</p>
                            </div>
                        </details>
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
                        <p className="text-xs text-slate-400">Every Lead, Senior, Junior and Independent QA month is a multiple of {hoursPerMonth / 2} h ({hoursPerMonth / 2} = half-time person, {hoursPerMonth} = full-time). The estimate's hours are handed out Leads first (always on the project through their window), then Seniors, then Juniors take what is left — so when hours are short, Juniors are cut first. Avg. load is how full the people's {hoursPerMonth} h months are. In “team” mode the duration is set by the most constrained role. The PMO roles are one person each, present every month (hours = duration × the weekly / monthly figures on the Scope tab). Delivery roles follow the staffing rules above; Independent QA is sized on its own.</p>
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
                                <p className="text-xs text-slate-400">Hours are spread evenly across the months a role is on the project (partial first/last months carry proportionally fewer hours). PMO (Senior Manager, Manager, MD, Architect, Delivery Lead) runs throughout; Leads join early and stay; Seniors join later and stay; Juniors join later still and roll off early; Independent QA joins once build is well under way — change the join/leave points above.</p>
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
                                <li>Independent QA {iqaPct}% of Build · PMO {fmt(shown.pmo)} h (Senior Manager {plan.pmo.smInit}→{plan.pmo.smSteady} h/month, MD {pmoCfg.mdPerMonth} h/month{plan.pmo.arch > 0 ? `, Architect ${f1(plan.pmo.archPerWeek)} h/week` : ''})</li>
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
