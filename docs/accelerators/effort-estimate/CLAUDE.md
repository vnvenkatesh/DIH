# Effort Estimate

Top-down effort estimator for a template programme. Sidebar: after FetchDoc (tool id `effortEstimate`). Client-side only, no AI, no server route. File: `components/EffortEstimate.tsx` (pure `computeEstimate()` exported).

## Flow (3 steps)
1. **Scope:** number of templates; complexity mix = standard 60/20/15/5 % (largest-remainder split so counts add up) or user-entered counts; hours per template per tier (default 6 / 12 / 30 / 60); PMO % (default 17.5, range 15–20 shown in results).
2. **Activities:** tick which apply; each has a % and an accelerator-saving %, and a BA/Build/QA split (normalised to 100).
3. **Estimate:** manual vs "with accelerators" totals, saving %, hours by role (BA, Build, QA, PMO), per-activity table, CSV download, Save to Project.

## Model
- `formHours = Σ tier count × hours`.
- Per-template activities (Analyze & document 20%, Rationalize 5%, Dynamic fields 10%, Business rules 10%, Build 40%, Unit test 15% = 100%): `formHours × share`.
- Project-level activities: `formHours × %` (default on: Integration 10, SIT 20, Support UAT 10, Regression 10, Deploy 4, Train 3, Hypercare 8; default off: Vendor testing 5, Performance 5, BAU changes build 5). Based on `formHours`, NOT on ticked per-template work, so they scale with count/complexity only.
- Unticked = removed (shares not re-normalised). PMO = PMO % × (BA + Build + QA). Accelerated hours = manual × (1 − saving %).
- Defaults (shares, splits, savings) are planning assumptions I proposed, not measured data — the owner should calibrate them. Custom activities can be added (% of formHours).
- Reference: 100 templates at defaults → 1,350 form hours; manual ≈ 2,617 h, with accelerators ≈ 2,221 h.

## Gotchas
- State is in memory (tool stays mounted); not persisted except via Save to Project / CSV.
- Possible follow-up: import the tier counts from a Cluster run; named assumption profiles.
