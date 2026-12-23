# Effort Estimate

Top-down effort, team and price estimator for a template programme. Sidebar: after FetchDoc (tool id `effortEstimate`). Client-side only, no AI, no server route. File: `components/EffortEstimate.tsx` (pure `computeEstimate()` and `buildPlan()` exported).

## UI
- **Sticky header, always visible:** *Number of forms* (the key driver) with live Manual / With-accelerators hours, ballpark price, team & duration; scenario switch (With accelerators | Manual) that drives the Estimate, Resources and header figures; CSV and Save to Project. Changing the count updates everything instantly (in a custom mix the tiers rescale proportionally via largest remainder; editing a tier count in a custom mix changes the total).
- **Tabs:** Scope (tier mix, hours per tier, independent QA %, PMO assumptions) · Activities (tick, %, saving, BA/Build/QA split, counts) · Estimate (hours by role/activity) · Resources & Timeline · Summary (pricing).

## Model
- `formHours = Σ tier count × hours` (defaults static 2 (0 % of the mix), simple 6, medium 12, complex 30, super 60; mix 60/20/15/5 %). Static forms are a fifth tier, enter their count under "I know the mix".
- Per-form activities (Analyze 20, Rationalize 5, Dynamic fields 10, Business rules 10, Build 40, Unit test 15 = 100%): `formHours × share`.
- Counted activities: **Integration** (default 2 × 80 h) and **Vendor testing** (default 1 × 60 h, off): `count × hours each`.
- Other project activities: `formHours × %` (SIT 20, UAT 10, Regression 10, Deploy 4, Train 3, Hypercare 8 on; Performance 5, BAU 5 off). Based on `formHours`, not on ticked per-form work.
- Unticked = removed. **Independent QA** (end-to-end, separate team) = 40% (editable) of Build hours, added to QA. **PMO is not a percentage**: it comes from the timeline (`pmoHours()`): one Senior Manager throughout at 20–40 h/week (rising linearly with delivery hours from 2,000 to 10,000), MD 4 h/month, and an Architect at 20–40 h/week only when delivery hours exceed 10,000 (top at 2× that). All editable on Scope; PMO hours therefore change with the duration. Accelerated = manual × (1 − saving %).
- Defaults (shares, splits, savings, per-unit hours, pyramid, rate) are proposed planning assumptions, not measured data.

## Resources & timeline (`buildPlan`)
- Delivery hours (BA+Build+QA) are spread over a Lead/Senior/Junior pyramid (default 10/30/60); PMO roles (Senior Manager, MD, Architect: one part-time person each, every month) and an Independent QA role (window 40–100%, sized on its own, counted in the Testing phase) sit alongside the pyramid, which covers everything except independent QA. Capacity = **180 hours per person per month** (single editable field; there is no hours/week or utilisation concept).
- Each role has a join/leave window as % of the duration, snapped to whole months. Defaults: PMO roles 0–100% (all months), Lead 0–100% (early, throughout), Senior 20–100% (joins slightly late, continues), Junior 35–85% (joins late, drops early). Editable, with Reset.
- People per role = ceil(role hours ÷ (window months × 180)), constant while on the project; hours are spread evenly over the window. Output: Resource mix table (people, months on project, avg load, BA/Build/QA hours), **month-wise allocation matrix** (people and hours per role per month, total people/hours/load rows), a stacked monthly bar chart, and the phase timeline.
- Mode **duration → people**: duration in weeks or months. Mode **team → duration**: fewest whole months in which every role's hours fit its headcount × 180 × window months ("start from the recommendation" copies the duration-mode heads).
- Timeline phases (`schedule()`): Discovery & design, Build & unit test, **Integration** (own bar), Testing, **Vendor testing** (own bar), UAT support, Deploy & training, Hypercare. Durations ∝ hours (min 5% share), 25% overlap with the previous phase (hypercare none), scaled to the duration. Phases with 0 hours (e.g. unticked Vendor testing) are not drawn. Custom activities choose a phase. A planning sketch only.

## Summary / pricing
Blended rate (USD/h, default 80; all hours incl. PMO) and contingency % (default 0) → price for manual and with-accelerator hours, saving in dollars, per-role table, price per form, scope and team recap. Currency is always USD.

## Reference numbers
100 forms at defaults → 1,350 form hours; manual ≈ 2,647 h, with accelerators ≈ 2,250 h (vendor testing off); 6 months with accelerators → 6 people (Sr Manager 1, MD 1, Lead 1, Senior 1, Junior 3, Independent QA 1; PMO ≈ 560 h incl. independent QA ≈ 370 h).

## Gotchas
- State is in memory (tool stays mounted); persisted only via Save to Project / CSV.
- Possible follow-ups: import tier counts from a Cluster run; named assumption profiles; per-level rates; editable phase durations.

- **Core per-form activities are locked:** Analyze & document (25%), Build (55%), Unit test (20%) are mandatory and together equal the per-form hours (6/12/30/60); the share must total 100% (shown on the Activities tab). Rationalize, Dynamic fields and Business rules are optional extras, each a % of the per-form hours added **on top** (default on: +5/+10/+10%).

## Staffing rules (Resources & Timeline)
Delivery roles are functional (Dev / QA / BA) × level; the rules in `staffRules()` + `buildPlan()` decide which exist. Size = delivery hours (BA+Build+QA incl. independent QA; ~25 h/form with defaults, so accelerators shift the thresholds). All editable under "Staffing rules", with a live table of what the rules give at 100 / 250 / 500 / 1000 / 2000 forms.
- **Seniors** per function = 1 + floor(log2(size / base 2,500 h) / step): Dev & QA step 1.6 doublings, BA step 3 → 100 forms: 1/1/1; 500: 2 Dev, 2 QA, 1 BA; 1000: 2–3 Dev, 2 QA, 2 BA.
- **Leads:** one combined Dev + QA Lead below 8,000 h; separate Dev Lead and QA Lead from 8,000 h; BA Lead **and** Delivery Lead from 16,000 h. Below that the BA lead share goes to the Senior BA.
- **Juniors:** the remaining hours (pyramid 10/30/60 per function). A Junior Dev/QA/BA role exists only if it carries ≥ 360 h; otherwise the senior absorbs that work (so 100 forms → junior devs only).
- **Manager (PMO):** added when seniors + juniors exceed 4; 10–40 h/week on the same size scale as the Senior Manager. **Delivery Lead:** 30 h/week, counted in PMO hours.
- PMO roles (Senior Manager, Manager, MD, Architect, Delivery Lead) are one person each, all months. Duration mode sizes juniors / independent QA by hours; seniors and leads follow the rules. Team mode takes a headcount per visible role (first switch starts from the recommended team).

## Duration does not change effort; half-person rounding
- **Effort is independent of the planned duration.** PMO hours use a *standard duration* `Dref = round(stdMonths(6) × sqrt(delivery / 2,500 h))` (not the duration being planned), and the Manager appears based on the seniors + juniors needed at `Dref`. Changing duration/team only changes heads, load and the timeline. A PMO role above 105% load for the planned duration raises a warning.
- **Full-time or half-time only:** every person works 180 h/month (full-time) or 90 h/month (half-time; half of the editable full-time figure). Each role's need is rounded up to the nearest 0.5 FTE (`ceilHalf`); seniors are at least half-time per rule-count person. Resource table shows e.g. `1×180h + 1×90h`. Team mode takes FTE per role (0.5 steps). Applies to Lead, Senior, Junior and Independent QA.
- **Senior Manager (costly, kept low):** monthly hours, not weekly: 40 h/month for the first 2 months then 20 h/month at the base size (2,500 delivery hours ≈ 100 forms → 160 h in total). Both levels scale with size as (size/base)^growth (default 1 = in proportion), in steps of 10 h/month, capped at 174 h/month (≈ full-time); the first-months level never drops below the steady one. Total is sized on the standard duration; the monthly matrix puts the heavier months first. **Manager** hours are rounded to multiples of 90 per month (90 = half-time, 180 = full-time, min 90). MD stays 4 h/month. The old weekly SM range inputs are gone; the size scale (2,000–10,000 h) now only drives Manager and Architect hours.

## PMO budget (supersedes the earlier PMO notes)
PMO is capped at `pct` % of BA+Build+QA (default 17.5, typical 15–20, Scope tab). `pmoHours()` spends it in this priority order:
1. **MD** (4 h/month) plus the *minimum* for the rest: Senior Manager **10 h/month**, Architect / Delivery Lead 25% of what the size rules ask.
2. **Manager**: present only in months with more than 4 seniors + juniors (computed at the standard duration so effort is independent of the planned duration). At least half-time (90 h); upgraded to **full-time (180 h) in the earliest months while room remains**, later months stay half-time.
3. **Whatever is left** lifts the Senior Manager (from 10 h/month towards the 40 → 20 h/month base, growing with size as (size/2,500)^growth, cap 174), the Architect and the Delivery Lead together (one factor, binary search). Warning shows how far they were lifted.
If MD + minimums + half-time Manager exceed the budget, PMO is flagged over budget (not cut further). Removed: weekly Manager hour range, the 2,000–10,000 h size scale.

## Hours in whole 90 h units (supersedes the half-person rounding above)
- **Lead / Senior / Junior / Independent QA monthly hours are always multiples of 90** (`allocUnits()` → `spread()` → `mkU()`): the pool is the estimate's lead+senior+junior hours in 90 h units. Priority when hours are short: **Leads** (on the project every month of their window, ≥1 unit), then **Seniors** (rule-count people, ≥1 unit each per month), then **Juniors** take what is left (split by their work content, largest remainder). Independent QA = its hours rounded to units. People that month = ceil(units / 2); the table shows full-time (180) / half-time (90) people for the peak month.
- Role function columns (BA/Build/QA) are scaled from the work content to the allocated hours, so they can differ a little from the estimate's totals; plan totals are within rounding of the estimate.
- **Manager:** needed from the first month in which the *work demands* more than 4 seniors + juniors (at the standard duration, before any shortage) until the end. Hours = what the PMO budget leaves after MD and the minimum Senior Manager / Architect / Delivery Lead, in 45 h blocks (hpm/4), capped at full-time. Each active month gets at least a block, then earliest months are upgraded to 90 and 180 (e.g. 360 h over 5 months = 90, 90, 90, 45, 45).

## Resource model v3 (agreed after discussion — supersedes every Resources/PMO note above)
- **Team shape fixed, duration is the result.** Leads and seniors by the size rules (`staffRules`), juniors = `jrPerSenior` (default 1) per senior split Dev/QA/BA by the work, Independent QA sized by its hours (40% of Build, last part of the project). Everyone is **180 h/month** while present; windows: leads whole project, seniors 20–100%, juniors 35–85%, independent QA 40–100%.
- **Auto mode:** duration = fewest months in which that team can finish the hours, **minimum 5** (`minMonths`). **"I set the duration" mode:** seniors and juniors scale up (×s, in 0.25 steps) until the hours fit; longer than natural keeps the rule team.
- **Hours are handed out in 90 h units**, Leads first (180 h every month), then Seniors (180 h; stepped down to 90 h each if the pool cannot pay for all), then Juniors take what is left. All Lead/Senior/Junior/IQA months are therefore multiples of 90. Role BA/Build/QA columns are scaled from the function(s) a role covers.
- **PMO** (budget `pct` % of BA+Build+QA, default 17.5; effort does not depend on duration except the one-person caps below): MD = 1% of delivery hours, max 5 h/month; Senior Manager = 5% of delivery hours, double weight in the first 2 months, steps of 10 h (min 10); **Manager** from month 1 to the end whenever any month of the natural plan has ≥ 4 seniors + juniors, takes what the budget leaves after MD, SM and 25% of Architect/Delivery Lead, in 45 h blocks (earliest months 90 → 180), at least one block every month even if over budget; Architect (> 10,000 h) and Delivery Lead (≥ 16,000 h) lifted with the remainder. In a squeezed duration one person cannot exceed 180 h/month (Manager, SM), so PMO totals can drop.
- Removed: team-size entry mode, standard-duration (sqrt) rule, SM monthly profile inputs, hours-per-week Manager range.
- **Scope tab layout:** parameters sit in collapsible groups (`Section` component, native `<details>`): Forms & complexity (open by default), Independent QA, PMO with nested Budget (open), MD & Senior Manager, Manager, Architect & Delivery Lead. Each header shows the current result; Expand all / Collapse all on top.

## 90 h only at the edges of a person's stay (latest rule)

- Allocation is done **per person**, not per role. For Lead / Senior / Junior (and Independent QA) a person works **180 h in every middle month**; 90 h appears only in their **first and/or last month** (even unit count → `[90, 180…180, 90]`, odd → `[90, 180…180]`; if the units do not fit the window, all months are 180).
- Anchors: Leads and Juniors start at the window start; Seniors and Independent QA are anchored to the window end (when hours are squeezed they join later and stay until the end).
- Role rows in the month matrix are the sum over persons, so a 3-person role shows 270/540 in edge months.
- Manager activation uses the **rule team** (seniors + juniors from `rolesFor`) reaching `mgrAfter` (4), not the hours that survive allocation, so the Manager exists from month 1 even at 100 forms where juniors can get 0 h.
- Known oddity: at ~100 forms Leads/Seniors absorb the hours first, so juniors may be absent.

## Excel export

- Header **Excel** button (the CSV button stays) downloads `effort-estimate.xlsx`, built by `components/EffortEstimateExcel.ts` with `exceljs` (new dependency, loaded with a dynamic `import()` so it is a separate chunk).
- Tabs: **Summary** (editable blended-rate / contingency cells, hours and price by role for Manual vs With accelerators, saving, scope mix, team & timeline for both scenarios), **Build Details** (activities with basis, saving %, hours and BA/Build/QA split for both scenarios, Independent QA, subtotal, PMO, total, PMO breakdown), **Resources & Timeline** (team table, month-by-month hours coloured by level, people per month, capacity/utilisation, phase Gantt by month). The timeline/resources tabs follow the scenario selected in the header.
- Totals and prices are live formulas; the prices reference `Summary!C5` (rate) and `Summary!C6` (contingency). Row positions on Summary are fixed (rate row 5, contingency row 6, totals row 14).
- The exporter takes a plain `XlData` object built in `EffortEstimate.tsx` (`excel()`); it imports nothing from the component, so no circular dependency.

## Closing month and E2E QA rename

- "Independent QA" is now called **E2E QA** everywhere in the UI and the Excel export (code ids such as `iqa` / `iqaPct` are unchanged).
- The last month (`WRAP_MONTHS = 1`: production deployment + hypercare) is light: **Juniors and E2E QA have no hours in it**; only PMO, Leads and Seniors remain. Implemented in `win()` inside `buildPlan` by capping the window end of the `junior` and `iqa` groups at `nM − WRAP_MONTHS` (only when the plan is longer than that).
- Side effect: with a shorter E2E QA window the same hours need slightly more people (e.g. 1000 forms: 5 → 6 E2E QA).

## Assumptions tab

- Sixth tab **Assumptions** lists what the estimate considers: scope and sizing, accelerators, E2E QA, team and staffing rules, PMO, timeline, pricing. Text is generated from the live inputs by `buildAssumptions()` in `components/effortEstimateAssumptions.ts`, so it updates as inputs change.
- The same list is the fourth sheet of the Excel export (`XlData.assumptions`). When a rule changes in `EffortEstimate.tsx`, update the matching sentence in `effortEstimateAssumptions.ts`.
- Assumptions are grouped by `audience`: **To Be Shared** (scope, accelerators, E2E QA, team and staffing, timeline) and **Internal** (PMO, pricing). The tab shows two headed blocks; the Excel Assumptions sheet exports only the shared groups.
