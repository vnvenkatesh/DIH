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
