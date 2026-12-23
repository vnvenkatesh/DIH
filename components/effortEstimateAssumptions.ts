// Effort Estimate — the assumptions behind the numbers, generated from the live inputs so they never drift from the model.
// Used by the Assumptions tab and the Excel export. Accelerator-specific; no other accelerator imports it.

export interface AssumptionInput {
    scenario: 'with accelerators' | 'manual';
    forms: number; formHours: number; iqaPct: number; rate: number; contingency: number; hoursPerMonth: number;
    tiers: { label: string; hoursEach: number; count: number }[];
    activities: { name: string; level: 'form' | 'project'; basis: string; saving: number; locked: boolean }[];
    mode: 'auto' | 'duration'; durMonths: number; planMonths: number; ruleMonths: number;
    staff: { baseHours: number; stepDevQa: number; stepBa: number; leadSplitAt: number; baLeadAt: number; jrPerSenior: number; minMonths: number };
    windows: Record<'lead' | 'senior' | 'junior' | 'iqa', { start: number; end: number }>;
    pmo: { smPct: number; smFront: number; mdPct: number; mdCap: number; pct: number; archAbove: number; archMin: number; archMax: number; mgrAfter: number; dleadPerWeek: number };
    wrapMonths: number; weeksPerMonth: number; managerOn: boolean; hasArchitect: boolean;
}
export interface AssumptionGroup { title: string; audience: 'shared' | 'internal'; items: string[] }

const n = (x: number) => Math.round(x).toLocaleString();
const d1 = (x: number) => (Math.round(x * 10) / 10).toString();

export function buildAssumptions(i: AssumptionInput): AssumptionGroup[] {
    const core = i.activities.filter(a => a.locked), extra = i.activities.filter(a => !a.locked && a.level === 'form'), proj = i.activities.filter(a => a.level === 'project');
    const saved = i.activities.filter(a => a.saving > 0);
    const w = i.windows, s = i.staff, p = i.pmo;
    const win = (x: { start: number; end: number }) => `${x.start}–${x.end}% of the duration`;
    return [
        { title: 'Scope and sizing', audience: 'shared', items: [
            `${i.forms} forms. Mix: ${i.tiers.map(t => `${t.count} ${t.label.toLowerCase()} (${d1(t.hoursEach)} h each)`).join(', ')}.`,
            `Form-level effort = forms × hours per complexity tier = ${n(i.formHours)} h. Everything else is sized from this figure.`,
            `Core per-form activities (always included): ${core.map(a => `${a.name} (${a.basis})`).join('; ') || 'none'}. Together they make up the hours per form.`,
            extra.length ? `Optional per-form activities included on top: ${extra.map(a => `${a.name} (${a.basis})`).join('; ')}.` : 'No optional per-form activities are included.',
            proj.length ? `Project-level activities included: ${proj.map(a => `${a.name} (${a.basis})`).join('; ')}.` : 'No project-level activities are included.',
            'Each activity is split between BA, Build and QA using its own split percentages.',
            'Anything not listed as an activity is not part of this estimate.',
        ] },
        { title: 'Accelerators', audience: 'shared', items: [
            `Scenario shown: ${i.scenario}. The estimate is shown both manually and with accelerators.`,
            saved.length ? `Accelerator savings are planning assumptions, not measured results: ${saved.map(a => `${a.name} −${d1(a.saving)}%`).join(', ')}.` : 'No accelerator savings are set.',
            'Savings apply to the activity hours before PMO. PMO is sized from the resulting delivery hours.',
        ] },
        { title: 'E2E QA', audience: 'shared', items: [
            `End-to-end QA is a separate team sized at ${i.iqaPct}% of Build hours and counted in QA.`,
            `E2E QA joins at ${w.iqa.start}% of the duration and wraps up before production deployment: no E2E QA hours in the last ${i.wrapMonths} month${i.wrapMonths > 1 ? 's' : ''}.`,
        ] },
        { title: 'Team and staffing rules', audience: 'shared', items: [
            i.mode === 'auto'
                ? `Auto mode: the team shape comes from rules and the duration is the result (${d1(i.planMonths)} months, never below ${s.minMonths}).`
                : `Fixed duration: ${d1(i.durMonths)} months requested (the rule team would take ${d1(i.ruleMonths)}); seniors and juniors are scaled up to fit.`,
            `Everyone works ${i.hoursPerMonth} h per month when full-time. Leads, Seniors, Juniors and E2E QA are allocated in ${i.hoursPerMonth / 2} h half-time units: ${i.hoursPerMonth / 2} h only in a person's first and/or last month, ${i.hoursPerMonth} h in every middle month.`,
            `Team size follows the delivery hours: base size ${n(s.baseHours)} h (about 100 forms), +1 Senior Dev / QA per doubling × ${s.stepDevQa}, +1 Senior BA per ${s.stepBa} doublings.`,
            `Leads: one combined Dev + QA lead below ${n(s.leadSplitAt)} h; separate Dev and QA leads from ${n(s.leadSplitAt)} h; a BA Lead and a Delivery Lead from ${n(s.baLeadAt)} h.`,
            `Juniors: ${s.jrPerSenior} per senior, split between Dev / QA / BA by the work. If hours run short they are handed out in the order Lead, Senior, Junior.`,
            `When roles are on the project: Leads ${win(w.lead)}; Seniors ${win(w.senior)}; Juniors ${win(w.junior)}; E2E QA ${win(w.iqa)}.`,
            `The last ${i.wrapMonths} month${i.wrapMonths > 1 ? 's' : ''} (production deployment and hypercare) are light: only PMO, Leads and Seniors stay; no Juniors or E2E QA.`,
            'Minimum duration is a planning floor for onboarding, requirement reviews and approvals, and business availability.',
        ] },
        { title: 'PMO', audience: 'internal', items: [
            `PMO budget is about ${d1(p.pct)}% of the overall estimate, shared by Senior Manager, Manager, MD and (if any) Architect and Delivery Lead. PMO hours do not change with duration.`,
            `Manager: from month 1 to the end once the rule team has ${p.mgrAfter}+ senior and junior people (${i.managerOn ? 'applies to this estimate' : 'not needed at this size'}); hours come in 45 h blocks and the Manager takes first call on the PMO budget, ahead of the Senior Manager.`,
            `Senior Manager: about ${d1(p.smPct)}% of delivery hours, heavier in the first ${p.smFront} months, in steps of 10 h per month, as low as 10 h a month.`,
            `Managing Director: about ${d1(p.mdPct)}% of delivery hours, at most ${p.mdCap} h a month.`,
            i.hasArchitect
                ? `Architect: added above ${n(p.archAbove)} delivery hours at ${p.archMin}–${p.archMax} h per week, as the budget allows.`
                : `Architect: only added above ${n(p.archAbove)} delivery hours (${p.archMin}–${p.archMax} h per week); not needed here.`,
            `Delivery Lead: only for the largest programmes, about ${p.dleadPerWeek} h per week.`,
            `One person cannot work more than ${i.hoursPerMonth} h a month, so Senior Manager and Manager hours are capped in short plans.`,
        ] },
        { title: 'Timeline', audience: 'shared', items: [
            'Phases (discovery, build, integration, testing, vendor testing, UAT, deploy and training, hypercare) have durations proportional to their hours and overlap by about 25%.',
            `A month is ${i.weeksPerMonth} weeks. The timeline is a tentative plan, not a committed schedule.`,
        ] },
        { title: 'Pricing', audience: 'internal', items: [
            `Blended rate $${n(i.rate)} per hour applied to every hour, PMO included; contingency ${d1(i.contingency)}%.`,
            'All amounts are in USD. They are ballpark figures for planning, not a quote.',
            'Client-side effort, environments, licences, travel and any work outside the activities listed above are not priced.',
        ] },
    ];
}
