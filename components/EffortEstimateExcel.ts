// Effort Estimate — formatted Excel export (exceljs, loaded on demand).
// Tabs: Summary · Build Details · Resources & Timeline. Totals and prices are live formulas, so editing the
// blended rate / contingency cell on the Summary tab re-prices the workbook.
// Accelerator-specific file: nothing else imports it except EffortEstimate.tsx.

export interface XlTotals { ba: number; build: number; qa: number; iqa: number; pmo: number; total: number }
export interface XlRoleHours { ba: number; build: number; qa: number }
export interface XlActivity { name: string; level: 'form' | 'project'; basis: string; saving: number; manual: number; accel: number; roleManual: XlRoleHours; roleAccel: XlRoleHours }
export interface XlPmo { sm: number; manager: number; md: number; arch: number; archPerWeek: number; dlead: number; total: number }
export interface XlPlanRole { label: string; group: 'pmo' | 'lead' | 'senior' | 'junior' | 'iqa'; heads: number; hours: number; fte: number; util: number; startM: number; endM: number; monthHeads: number[]; monthHours: number[] }
export interface XlPlan {
    Dm: number; D: number; nM: number; heads: number; peakHeads: number; pmo: XlPmo; all: XlPlanRole[];
    totalHeadsByMonth: number[]; totalHoursByMonth: number[];
    phases: { label: string; hours: number; start: number; end: number }[];
}
import type { AssumptionGroup } from './effortEstimateAssumptions';

export interface XlData {
    assumptions: AssumptionGroup[];
    scenario: 'with accelerators' | 'manual';
    forms: number; formHours: number; iqaPct: number; rate: number; contingency: number; hoursPerMonth: number;
    tiers: { label: string; hoursEach: number; count: number }[];
    activities: XlActivity[];
    manual: XlTotals; accel: XlTotals;
    planManual: XlPlan; planAccel: XlPlan; plan: XlPlan;
    weeksPerMonth: number;
}

const INK = 'FF0F172A', BRAND = 'FF4F46E5', BRAND_LIGHT = 'FFE0E7FF', GREEN = 'FF059669', GREEN_LIGHT = 'FFD1FAE5', GREY = 'FFF1F5F9', LINE = 'FFCBD5E1', INPUT = 'FFFEF9C3';
const GROUP_COLOR: Record<XlPlanRole['group'], { dark: string; light: string; name: string }> = {
    pmo: { dark: 'FF64748B', light: 'FFE2E8F0', name: 'PMO' },
    lead: { dark: 'FF6366F1', light: 'FFE0E7FF', name: 'Lead' },
    senior: { dark: 'FF0EA5E9', light: 'FFE0F2FE', name: 'Senior' },
    junior: { dark: 'FF10B981', light: 'FFD1FAE5', name: 'Junior' },
    iqa: { dark: 'FFF59E0B', light: 'FFFEF3C7', name: 'E2E QA' },
};
const PHASE_COLORS = ['FF6366F1', 'FF0EA5E9', 'FF14B8A6', 'FF10B981', 'FF84CC16', 'FFF59E0B', 'FFF97316', 'FFEC4899', 'FF8B5CF6'];
const HRS = '#,##0', USD = '$#,##0', PCT = '0%';

export async function exportEffortExcel(d: XlData): Promise<void> {
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Document Intelligence Hub';
    wb.created = new Date();

    type WS = InstanceType<typeof ExcelJS.Workbook>['worksheets'][number];
    const thin = { style: 'thin' as const, color: { argb: LINE } };
    const box = { top: thin, left: thin, bottom: thin, right: thin };
    const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
    const setup = (ws: WS, widths: number[]) => {
        widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
        ws.views = [{ showGridLines: false }];
        ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    };
    const title = (ws: WS, row: number, text: string, sub: string, span: number) => {
        ws.mergeCells(row, 1, row, span);
        const c = ws.getCell(row, 1);
        c.value = text; c.font = { size: 18, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(BRAND); c.alignment = { vertical: 'middle', indent: 1 };
        ws.getRow(row).height = 30;
        ws.mergeCells(row + 1, 1, row + 1, span);
        const s = ws.getCell(row + 1, 1);
        s.value = sub; s.font = { italic: true, size: 10, color: { argb: 'FF64748B' } }; s.alignment = { indent: 1 };
    };
    const section = (ws: WS, row: number, text: string, span: number) => {
        ws.mergeCells(row, 1, row, span);
        const c = ws.getCell(row, 1);
        c.value = text; c.font = { bold: true, size: 12, color: { argb: INK } }; c.fill = fill(BRAND_LIGHT); c.alignment = { vertical: 'middle', indent: 1 };
        ws.getRow(row).height = 20;
    };
    const header = (ws: WS, row: number, labels: (string | number)[], startCol = 1, color = INK) => {
        labels.forEach((l, i) => {
            const c = ws.getCell(row, startCol + i);
            c.value = l; c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 }; c.fill = fill(color); c.border = box;
            c.alignment = { horizontal: i === 0 && startCol === 1 ? 'left' : 'center', vertical: 'middle', wrapText: true };
        });
        ws.getRow(row).height = 28;
    };
    const body = (ws: WS, row: number, values: (string | number | { formula: string; result?: number })[], fmts: (string | undefined)[], opts: { bold?: boolean; bg?: string; startCol?: number } = {}) => {
        values.forEach((v, i) => {
            const c = ws.getCell(row, (opts.startCol ?? 1) + i);
            c.value = v as never; c.border = box;
            if (fmts[i]) c.numFmt = fmts[i]!;
            c.font = { bold: !!opts.bold, size: 10 };
            c.alignment = { horizontal: i === 0 && (opts.startCol ?? 1) === 1 ? 'left' : 'right', vertical: 'middle', wrapText: i === 0 };
            if (opts.bg) c.fill = fill(opts.bg);
        });
    };
    const label = (ws: WS, row: number, col: number, text: string, bold = false) => { const c = ws.getCell(row, col); c.value = text; c.font = { bold, size: 10 }; return c; };
    const colL = (n: number) => { let s = ''; for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s; return s; };
    const price = (hCell: string) => `${hCell}*Summary!$C$5*(1+Summary!$C$6/100)`;
    const saveWord = d.scenario === 'manual' ? 'manual (no accelerators)' : 'with accelerators';

    // ═════════════════════════════ Summary ═════════════════════════════
    const sm = wb.addWorksheet('Summary', { properties: { tabColor: { argb: BRAND } } });
    setup(sm, [34, 16, 16, 16, 16, 16]);
    title(sm, 1, 'Effort Estimate — Summary', `${d.forms} forms · scenario shown on the Resources & Timeline tab: ${saveWord} · generated ${new Date().toLocaleDateString()}`, 6);

    section(sm, 4, 'Pricing inputs (edit the yellow cells — prices below recalculate)', 6);
    label(sm, 5, 1, 'Blended rate (USD per hour)', true); label(sm, 6, 1, 'Contingency / risk (%)', true);
    [[5, d.rate, USD], [6, d.contingency, '0.0']].forEach(([r, v, f]) => {
        const c = sm.getCell(r as number, 3); c.value = v as number; c.numFmt = f as string; c.fill = fill(INPUT); c.border = box; c.font = { bold: true, color: { argb: 'FF1D4ED8' } };
    });
    sm.getCell(5, 4).value = 'Applies to every hour, PMO included. Ballpark USD for planning — not a quote.'; sm.getCell(5, 4).font = { italic: true, size: 9, color: { argb: 'FF64748B' } };

    section(sm, 8, 'Hours and price by role', 6);
    header(sm, 9, ['Role', 'Manual h', 'Manual $', 'With accelerators h', 'With accelerators $', 'Saving h']);
    const roleRows: [string, keyof XlTotals][] = [['BA', 'ba'], ['Build', 'build'], ['QA (incl. independent QA)', 'qa'], ['PMO', 'pmo']];
    roleRows.forEach(([l, k], i) => {
        const r = 10 + i;
        body(sm, r, [l, d.manual[k], { formula: price(`B${r}`) }, d.accel[k], { formula: price(`D${r}`) }, { formula: `B${r}-D${r}` }], [undefined, HRS, USD, HRS, USD, HRS]);
    });
    body(sm, 14, ['Total', { formula: 'SUM(B10:B13)' }, { formula: 'SUM(C10:C13)' }, { formula: 'SUM(D10:D13)' }, { formula: 'SUM(E10:E13)' }, { formula: 'SUM(F10:F13)' }], [undefined, HRS, USD, HRS, USD, HRS], { bold: true, bg: GREY });
    body(sm, 15, ['Price per form', '', { formula: `IF(${d.forms}>0,C14/${d.forms},0)` }, '', { formula: `IF(${d.forms}>0,E14/${d.forms},0)` }, ''], [undefined, undefined, USD, undefined, USD, undefined]);
    body(sm, 16, ['Person-days (8 h)', { formula: 'B14/8' }, '', { formula: 'D14/8' }, '', ''], [undefined, HRS, undefined, HRS, undefined, undefined]);

    section(sm, 18, 'Saving with accelerators', 6);
    label(sm, 19, 1, 'Hours saved', true); label(sm, 20, 1, 'Saving %', true); label(sm, 21, 1, 'Price saved (USD)', true);
    ([[19, 'F14', HRS], [20, 'IF(B14>0,F14/B14,0)', PCT], [21, 'C14-E14', USD]] as const).forEach(([r, f, nf]) => {
        const c = sm.getCell(r, 2); c.value = { formula: f }; c.numFmt = nf; c.font = { bold: true, size: 12, color: { argb: GREEN } }; c.fill = fill(GREEN_LIGHT); c.border = box;
    });

    section(sm, 23, 'Scope', 6);
    header(sm, 24, ['Form complexity', 'Forms', 'Hours each', 'Hours']);
    d.tiers.forEach((t, i) => body(sm, 25 + i, [t.label, t.count, t.hoursEach, { formula: `B${25 + i}*C${25 + i}` }], [undefined, '0', '0.0', HRS]));
    const tEnd = 24 + d.tiers.length;
    body(sm, tEnd + 1, ['Total forms / form-level hours', { formula: `SUM(B25:B${tEnd})` }, '', { formula: `SUM(D25:D${tEnd})` }], [undefined, '0', undefined, HRS], { bold: true, bg: GREY });
    label(sm, tEnd + 2, 1, `E2E QA: ${d.iqaPct}% of Build hours.`);
    label(sm, tEnd + 3, 1, `Activities: ${d.activities.map(a => a.name).join(', ')}`);

    const tl = tEnd + 5;
    section(sm, tl, 'Team & timeline', 6);
    header(sm, tl + 1, ['', 'Manual', 'With accelerators']);
    body(sm, tl + 2, ['People (all roles)', d.planManual.heads, d.planAccel.heads], [undefined, '0', '0']);
    body(sm, tl + 3, ['Peak people in a month', d.planManual.peakHeads, d.planAccel.peakHeads], [undefined, '0', '0']);
    body(sm, tl + 4, ['Duration (months)', d.planManual.Dm, d.planAccel.Dm], [undefined, '0.0', '0.0']);
    body(sm, tl + 5, ['Duration (weeks)', d.planManual.D, d.planAccel.D], [undefined, '0.0', '0.0']);
    label(sm, tl + 7, 1, `Team on this tab: ${d.plan.all.filter(r => r.heads > 0).map(r => `${r.label} ${r.heads}`).join(', ')}`);
    sm.getCell(tl + 7, 1).font = { size: 9, italic: true, color: { argb: 'FF64748B' } };

    // ═════════════════════════════ Build Details ═════════════════════════════
    const bd = wb.addWorksheet('Build Details', { properties: { tabColor: { argb: GREEN } } });
    setup(bd, [42, 12, 28, 10, 12, 12, 10, 10, 10, 10, 10, 10]);
    title(bd, 1, 'Effort Estimate — Build Details', 'Every activity, how it is sized, and how the hours split across BA / Build / QA. Totals are formulas.', 12);
    section(bd, 3, 'Activities', 12);
    bd.mergeCells(4, 5, 4, 6); bd.mergeCells(4, 7, 4, 9); bd.mergeCells(4, 10, 4, 12);
    [[4, 5, 'Hours'], [4, 7, 'Manual — by role'], [4, 10, 'With accelerators — by role']].forEach(([r, c, t]) => {
        const x = bd.getCell(r as number, c as number); x.value = t as string; x.font = { bold: true, size: 10 }; x.alignment = { horizontal: 'center' }; x.fill = fill(GREY); x.border = box;
    });
    header(bd, 5, ['Activity', 'Level', 'Basis', 'Saving %', 'Manual h', 'With accel. h', 'BA', 'Build', 'QA', 'BA', 'Build', 'QA']);
    const a0 = 6;
    d.activities.forEach((a, i) => {
        const r = a0 + i;
        body(bd, r, [a.name, a.level === 'form' ? 'Per form' : 'Project', a.basis, a.saving / 100, a.manual, a.accel, a.roleManual.ba, a.roleManual.build, a.roleManual.qa, a.roleAccel.ba, a.roleAccel.build, a.roleAccel.qa],
            [undefined, undefined, undefined, PCT, HRS, HRS, HRS, HRS, HRS, HRS, HRS, HRS], { bg: i % 2 ? GREY : undefined });
        bd.getCell(r, 2).alignment = { horizontal: 'center' }; bd.getCell(r, 3).alignment = { horizontal: 'left', wrapText: true };
    });
    const aN = a0 + d.activities.length - 1;
    const sumCols = [5, 6, 7, 8, 9, 10, 11, 12];
    const iq = aN + 1, sub = aN + 2, pm = aN + 3, tot = aN + 4;
    const iqVals = [d.manual.iqa, d.accel.iqa, 0, 0, d.manual.iqa, 0, 0, d.accel.iqa];
    body(bd, iq, ['E2E QA — end-to-end', 'Project', `${d.iqaPct}% of Build hours`, '', ...iqVals], [undefined, undefined, undefined, undefined, HRS, HRS, HRS, HRS, HRS, HRS, HRS, HRS]);
    bd.getCell(iq, 2).alignment = { horizontal: 'center' };
    body(bd, sub, ['Subtotal before PMO', '', '', '', ...sumCols.map(c => ({ formula: `SUM(${colL(c)}${a0}:${colL(c)}${iq})` }))], [undefined, undefined, undefined, undefined, HRS, HRS, HRS, HRS, HRS, HRS, HRS, HRS], { bold: true, bg: GREY });
    body(bd, pm, ['PMO (see breakdown below)', '', '', '', d.manual.pmo, d.accel.pmo, '', '', '', '', '', ''], [undefined, undefined, undefined, undefined, HRS, HRS]);
    body(bd, tot, ['Total', '', '', '', { formula: `E${sub}+E${pm}` }, { formula: `F${sub}+F${pm}` }, '', '', '', '', '', ''], [undefined, undefined, undefined, undefined, HRS, HRS], { bold: true, bg: BRAND_LIGHT });
    bd.getCell(tot, 5).font = { bold: true, size: 11 }; bd.getCell(tot, 6).font = { bold: true, size: 11, color: { argb: GREEN } };

    const pmoStart = tot + 2;
    section(bd, pmoStart, 'PMO breakdown', 12);
    header(bd, pmoStart + 1, ['Role', '', 'Note', '', 'Manual h', 'With accel. h']);
    const pmoLines: [string, string, (p: XlPmo) => number][] = [
        ['Senior Manager', 'About 5% of delivery hours, heavier at the start', p => p.sm],
        ['Manager', 'From month 1 once the team has 4+ senior/junior people; 45 h blocks', p => p.manager],
        ['Managing Director', 'About 1% of delivery hours, max 5 h a month', p => p.md],
        ['Architect', d.planAccel.pmo.arch > 0 || d.planManual.pmo.arch > 0 ? 'Added above 10,000 delivery hours' : 'Not needed at this size', p => p.arch],
        ['Delivery Lead', 'Large programmes only', p => p.dlead],
    ];
    pmoLines.forEach(([l, n, f], i) => { body(bd, pmoStart + 2 + i, [l, '', n, '', f(d.planManual.pmo), f(d.planAccel.pmo)], [undefined, undefined, undefined, undefined, HRS, HRS]); bd.getCell(pmoStart + 2 + i, 3).alignment = { horizontal: 'left', wrapText: true }; });
    const pEnd = pmoStart + 1 + pmoLines.length;
    body(bd, pEnd + 1, ['PMO total', '', '', '', { formula: `SUM(E${pmoStart + 2}:E${pEnd})` }, { formula: `SUM(F${pmoStart + 2}:F${pEnd})` }], [undefined, undefined, undefined, undefined, HRS, HRS], { bold: true, bg: GREY });
    label(bd, pEnd + 3, 1, 'Per-form activities use form-level hours (forms × hours per tier); project activities are a % of that figure or count × hours each. Accelerator savings are planning assumptions, not measured results.').font = { size: 9, italic: true, color: { argb: 'FF64748B' } };
    bd.views = [{ showGridLines: false, state: 'frozen', ySplit: 5 }];

    // ═════════════════════════════ Resources & Timeline ═════════════════════════════
    const p = d.plan, nM = p.nM;
    const rt = wb.addWorksheet('Resources & Timeline', { properties: { tabColor: { argb: 'FFF59E0B' } } });
    const monthCols = Math.max(nM, 6);
    setup(rt, [30, 12, 11, 11, 11, 11, 11, 11, ...Array(Math.max(0, monthCols - 4)).fill(9)]);
    const span = Math.max(9, nM + 3);
    title(rt, 1, 'Effort Estimate — Resources & Timeline', `Scenario: ${saveWord} · ${p.Dm.toFixed(1)} months (${p.D.toFixed(1)} weeks) · ${d.hoursPerMonth} h per person per month`, span);

    section(rt, 4, 'Team', span);
    header(rt, 5, ['Role', 'Level', 'People', 'Hours', 'Avg FTE', 'Utilisation', 'Starts (month)', 'Ends (month)']);
    const t0 = 6;
    p.all.filter(r => r.heads > 0 || r.hours > 0).forEach((r, i) => {
        const g = GROUP_COLOR[r.group];
        body(rt, t0 + i, [r.label, g.name, r.heads, r.hours, r.fte, r.util, r.startM + 1, Math.max(r.endM, 1)], [undefined, undefined, '0', HRS, '0.0', PCT, '0', '0']);
        const c = rt.getCell(t0 + i, 1); c.fill = fill(g.light); c.font = { bold: true, size: 10, color: { argb: INK } };
        rt.getCell(t0 + i, 2).alignment = { horizontal: 'center' }; rt.getCell(t0 + i, 2).fill = fill(g.dark); rt.getCell(t0 + i, 2).font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
    });
    const tN = t0 + p.all.filter(r => r.heads > 0 || r.hours > 0).length - 1;
    body(rt, tN + 1, ['Total', '', { formula: `SUM(C${t0}:C${tN})` }, { formula: `SUM(D${t0}:D${tN})` }, { formula: `SUM(E${t0}:E${tN})` }, '', '', ''], [undefined, undefined, '0', HRS, '0.0'], { bold: true, bg: GREY });

    const mh = tN + 4;
    section(rt, mh - 1, `Monthly hours by role (180 h = full-time, 90 h = half-time)`, span);
    const monthLabels = Array.from({ length: nM }, (_, m) => `Month ${m + 1}`);
    header(rt, mh, ['Role', ...monthLabels, 'Total h']);
    const rows = p.all.filter(r => r.hours > 0);
    rows.forEach((r, i) => {
        const row = mh + 1 + i, g = GROUP_COLOR[r.group];
        body(rt, row, [r.label, ...r.monthHours, { formula: `SUM(B${row}:${colL(1 + nM)}${row})` }], [undefined, ...monthLabels.map(() => HRS), HRS]);
        rt.getCell(row, 1).fill = fill(g.light); rt.getCell(row, 1).font = { bold: true, size: 10 };
        r.monthHours.forEach((h, m) => { const c = rt.getCell(row, 2 + m); if (h > 0) { c.fill = fill(g.dark); c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } }; } else { c.value = null; c.fill = fill('FFFAFAFA'); } });
    });
    const mhN = mh + rows.length;
    body(rt, mhN + 1, ['Total hours', ...Array.from({ length: nM }, (_, m) => ({ formula: `SUM(${colL(2 + m)}${mh + 1}:${colL(2 + m)}${mhN})` })), { formula: `SUM(${colL(2 + nM)}${mh + 1}:${colL(2 + nM)}${mhN})` }], [undefined, ...monthLabels.map(() => HRS), HRS], { bold: true, bg: GREY });

    const hc = mhN + 4;
    section(rt, hc - 1, 'People on the project each month', span);
    header(rt, hc, ['Role', ...monthLabels, 'Peak']);
    rows.forEach((r, i) => {
        const row = hc + 1 + i, g = GROUP_COLOR[r.group];
        body(rt, row, [r.label, ...r.monthHeads, { formula: `MAX(B${row}:${colL(1 + nM)}${row})` }], [undefined, ...monthLabels.map(() => '0;;"–"'), '0']);
        rt.getCell(row, 1).fill = fill(g.light); rt.getCell(row, 1).font = { bold: true, size: 10 };
        rt.getRow(row).eachCell((c, col) => { if (col > 1) c.alignment = { horizontal: 'center' }; });
    });
    const hcN = hc + rows.length;
    body(rt, hcN + 1, ['Total people', ...Array.from({ length: nM }, (_, m) => ({ formula: `SUM(${colL(2 + m)}${hc + 1}:${colL(2 + m)}${hcN})` })), { formula: `MAX(B${hcN + 1}:${colL(1 + nM)}${hcN + 1})` }], [undefined, ...monthLabels.map(() => '0'), '0'], { bold: true, bg: GREY });
    body(rt, hcN + 2, ['Capacity (people × h/month)', ...Array.from({ length: nM }, (_, m) => ({ formula: `${colL(2 + m)}${hcN + 1}*${d.hoursPerMonth}` })), ''], [undefined, ...monthLabels.map(() => HRS)]);
    body(rt, hcN + 3, ['Utilisation', ...Array.from({ length: nM }, (_, m) => ({ formula: `IF(${colL(2 + m)}${hcN + 2}>0,${colL(2 + m)}${mhN + 1}/${colL(2 + m)}${hcN + 2},0)` })), ''], [undefined, ...monthLabels.map(() => PCT)]);
    rt.getRow(hcN + 1).eachCell((c, col) => { if (col > 1) c.alignment = { horizontal: 'center' }; });

    const gt = hcN + 7;
    section(rt, gt - 1, 'Phase timeline (shaded months overlap the phase; weeks are project weeks)', span);
    header(rt, gt, ['Phase', 'Start wk', 'End wk', 'Hours']);
    header(rt, gt, monthLabels, 5);
    const wpm = d.weeksPerMonth;
    p.phases.forEach((ph, i) => {
        const row = gt + 1 + i, color = PHASE_COLORS[i % PHASE_COLORS.length];
        body(rt, row, [ph.label, ph.start + 1, ph.end, ph.hours], [undefined, '0.0', '0.0', HRS]);
        rt.getCell(row, 1).font = { bold: true, size: 10 };
        for (let m = 0; m < nM; m++) {
            const c = rt.getCell(row, 5 + m); c.border = box;
            const ms = m * wpm, me = (m + 1) * wpm;
            if (ph.start < me && ph.end > ms) c.fill = fill(color);
        }
    });
    label(rt, gt + p.phases.length + 3, 1, 'Phases overlap by about 25% and have durations proportional to their hours — a tentative plan, not a committed schedule.').font = { size: 9, italic: true, color: { argb: 'FF64748B' } };

    // ═════════════════════════════ Assumptions ═════════════════════════════
    const as = wb.addWorksheet('Assumptions', { properties: { tabColor: { argb: 'FF64748B' } } });
    setup(as, [26, 6, 120]);
    title(as, 1, 'Effort Estimate — Assumptions', 'What was considered for this estimate (shareable assumptions only). Generated from the inputs used for this workbook.', 3);
    let ar = 4;
    d.assumptions.filter(g => g.audience === 'shared').forEach(g => {
        section(as, ar++, g.title, 3);
        g.items.forEach((t, k) => {
            const nc = as.getCell(ar, 2); nc.value = k + 1; nc.font = { size: 10, color: { argb: 'FF64748B' } }; nc.alignment = { horizontal: 'center', vertical: 'top' };
            as.mergeCells(ar, 3, ar, 3);
            const c = as.getCell(ar, 3); c.value = t; c.font = { size: 10 }; c.alignment = { wrapText: true, vertical: 'top' };
            as.getRow(ar).height = Math.max(16, Math.ceil(t.length / 120) * 15);
            ar++;
        });
        ar++;
    });

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'effort-estimate.xlsx'; a.click(); URL.revokeObjectURL(url);
}
