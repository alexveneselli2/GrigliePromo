---
name: kit-harvest
description: Turn the step we finished into MIA Kit material (findings, kit inventory, skill updates, hypothesis status, time spent). Use at the end of every step and for the kit v0.1 write-up.
---

# Kit harvest

We build this app to learn what the MIA Kit should contain. A harvest takes about five minutes and leaves the repo ready for the next step.

1. Findings: add one entry to docs/findings.md for each new fact, with the next F number, the finding, the evidence (command and a short extract of the output) and the impact. Facts only; anything uncertain becomes an open question. Write in English, like the rest of the kit; keep data values as Mosaic returns them, with the translation in brackets the first time.
2. Kit inventory: for each file created or changed in this step, update the table in docs/findings.md with its role:
   - template: reusable in any MIA app as it is
   - parameterised: reusable once a value moves to app.config.ts or .env.local (say which)
   - app-specific: belongs to this app only
   If a generic file contains app-specific content, move that content to the app's four places now: src/app.config.ts, src/app/ (and its own assets in public/), the domain skill, evals/golden-questions.yaml. `npm run check` catches names of the app's model, data and users in the template (test/generic.test.ts, D-013).
   The kit's template files (CLAUDE.md, Layout) stay generic: if you had to change one, say why in a finding, so the kit gets the fix.
3. Skills: rules learned while fixing behaviour go into a skill, not into code or prompts:
   - Mosaic and SQL engine behaviour → runtime-skills/mosaic-analyst (generic: placeholders, no names from any model; the worked example goes in the domain skill)
   - KPIs, model notes, worked SQL, wording, business rules → the app's domain skill (kpi-fashion in the reference app)
   - Setting up an app on a new model → .claude/skills/mia-new-app
   - Authentication → .claude/skills/strategy-mcp-auth
   - Hosting and deployment → .claude/skills/render-deploy
   - Look, shell and views → .claude/skills/mia-ui. A change to app.css or to the kit's pages (welcome, identity check, home) is template: list it in the inventory as such, so the kit takes it at the next harvest and the next app starts with the same look. Kit v3.2 shipped Sprint 0's styles from before its restyle; v3.2.1 closed that gap.
4. Hypotheses: update the status lines in docs/brief.md with the evidence (eval report path or finding ID).
5. Step log: add a row with step, date, time spent (ask me if you don't know) and result.
6. Propose a commit message: "Pn: <what changed>".
