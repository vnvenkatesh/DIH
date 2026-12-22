# Effort Estimate

Top-down effort, team and price estimator for a template programme. Sidebar: after FetchDoc (tool id `effortEstimate`). Client-side only, no AI, no server route. File: `components/EffortEstimate.tsx` (pure `computeEstimate()` and `buildPlan()` exported).

## UI
- **Sticky header, always visible:** *Number of forms* (the key driver) with live Manual / With-accelerators hours, ballpark price, team & duration; scenario switch (With accelerators | Manual) that drives the Estimate, Resources and header figures; CSV and Save to Project. Changing the count updates everything instantly (in a custom mix the tiers rescale proportionally via largest remainder; editing a tier count in a custom mix changes the total).
- **Tabs:** Scope (tier mix, hours per tier, PMO %) · Activities (tick, %, saving, BA/Build/QA split, counts) · Estimate (hours by role/activity) · Resources & Timeline · Summary (pricing).

## Model
- `formHours = Σ tier count × hours` (defaults 6/12/30/60; mix 60/20/15/5 %).
- Per-form activities (Analyze 20, Rationalize 5, Dynamic fields 10, Business rules 10, Build 40, Unit test 15 = 100%): `formHours × share`.
- Counted activities: **Integration** (default 2 × 80 h) and **Vendor testing** (default 1 × 60 h, off): `count × hours each`.
- Other project activities: `formHours × %` (SIT 20, UAT 10, Regression 10, Deploy 4, Train 3, Hypercare 8 on; Performance 5, BAU 5 off). Based on `formHours`, not on ticked per-form work.
- Unticked = removed. PMO = PMO % (default 17.5, shows 15–20 range) × (BA+Build+QA). Accelerated = manual × (1 − saving %).
- Defaults (shares, splits, savings, per-unit hours, pyramid, rate) are proposed planning assumptions, not measured data.

## Resources & timeline (`buildPlan`)
- Delivery hours (BA+Build+QA) are spread over a Lead/Senior/Junior pyramid (default 10/30/60); Manager = PMO hours. Capacity = **180 hours per person per month** (single editable field; there is no hours/week or utilisation concept).
- Each role has a join/leave window as % of the duration, snapped to whole months. Defaults: Manager 0–100% (all months), Lead 0–100% (early, throughout), Senior 20–100% (joins slightly late, continues), Junior 35–85% (joins late, drops early). Editable, with Reset.
- People per role = ceil(role hours ÷ (window months × 180)), constant while on the project; hours are spread evenly over the window. Output: Resource mix table (people, months on project, avg load, BA/Build/QA hours), **month-wise allocation matrix** (people and hours per role per month, total people/hours/load rows), a stacked monthly bar chart, and the phase timeline.
- Mode **duration → people**: duration in weeks or months. Mode **team → duration**: fewest whole months in which every role's hours fit its headcount × 180 × window months ("start from the recommendation" copies the duration-mode heads).
- Timeline phases (`schedule()`): Discovery & design, Build & unit test, **Integration** (own bar), Testing, **Vendor testing** (own bar), UAT support, Deploy & training, Hypercare. Durations ∝ hours (min 5% share), 25% overlap with the previous phase (hypercare none), scaled to the duration. Phases with 0 hours (e.g. unticked Vendor testing) are not drawn. Custom activities choose a phase. A planning sketch only.

## Summary / pricing
Blended rate (USD/h, default 80; all hours incl. PMO) and contingency % (default 0) → price for manual and with-accelerator hours, saving in dollars, per-role table, price per form, scope and team recap. Currency is always USD.

## Reference numbers
100 forms at defaults → 1,350 form hours; manual ≈ 2,647 h, with accelerators ≈ 2,250 h (vendor testing off); 6 months with accelerators → 6 people (Manager 1, Lead 1, Senior 1, Junior 3).

## Gotchas
- State is in memory (tool stays mounted); persisted only via Save to Project / CSV.
- Possible follow-ups: import tier counts from a Cluster run; named assumption profiles; per-level rates; editable phase durations.
