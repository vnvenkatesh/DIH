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
- Delivery hours (BA+Build+QA) are spread over a Lead/Senior/Junior pyramid (default 10/30/60); Manager = PMO hours. Productive hours/person/week = 40 × 85% utilisation (editable).
- Each activity belongs to a phase (Discovery & design, Build & unit test, Testing, UAT support, Deploy & training, Hypercare); custom activities pick one. `schedule()` lays phases out with durations ∝ hours (min 5% share), 25% overlap with the previous phase (hypercare: none), scaled to the duration; weekly FTE curve; peak and average FTE.
- Mode **duration → people**: heads per level = ceil(share × peak FTE) (min 1); manager = ceil(PMO hours / (duration × productive hours)). Mode **team → duration**: duration = max over levels of the time needed at the entered headcount (computed at a 10-week reference since FTE ∝ 1/duration). "Start from recommendation" copies the duration-mode heads.
- Timeline is a planning sketch (no calendar, holidays or dependencies).

## Summary / pricing
Blended rate (USD/h, default 80; all hours incl. PMO) and contingency % (default 0) → price for manual and with-accelerator hours, saving in dollars, per-role table, price per form, scope and team recap. Currency is always USD.

## Reference numbers
100 forms at defaults → 1,350 form hours; manual ≈ 2,647 h, with accelerators ≈ 2,250 h; 6 months with accelerators → 7 people (1 Manager, 1 Lead, 2 Senior, 3 Junior).

## Gotchas
- State is in memory (tool stays mounted); persisted only via Save to Project / CSV.
- Possible follow-ups: import tier counts from a Cluster run; named assumption profiles; per-level rates; editable phase durations.
