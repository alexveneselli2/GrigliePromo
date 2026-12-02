// Discovery of the app's Mosaic model, as the test users, through their stored logins (D-002). Step PM, mia-new-app skill.
//   npm run discover -- --list [--user hq] [--project "<name>"]   projects, and the models of one project, as one user
//   npm run discover                                             as every test user: who Mosaic runs as, and the semantics
//                                                                of each model in src/app.config.ts (model, then any
//                                                                extraModels, F-102), one file per model in docs/model/
//   npm run discover -- --metric "<metric>"                      also each user's total of that metric, and a draft of
//                                                                the identity question in docs/model/identity-question.yaml
//   --users hq,roma                                              only these test users
// Reads metadata and one total per user. Prints no token; Mosaic user IDs are masked.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { appConfig } from "../src/app.config.js";
import { loadConfig, mask } from "../src/config.js";
import { sessionFor } from "../src/dev/stored-login.js";
import { compareColumns, identityQuestionDraft, identitySql, sameMosaicUser } from "../src/evals/discovery.js";
import { identityCheckQuestion, mosaicUser, projectValue } from "../src/evals/identity-check.js";
import { callText, withMosaic } from "../src/mosaic/client.js";
import { adaptColumns, appModels, appMosaic, semanticColumns } from "../src/mosaic/sourced.js";
import { numbersIn, parseMosaicTable } from "../src/mosaic/table.js";

const OUT = fileURLToPath(new URL("../docs/model/", import.meta.url));
const testUsers = Object.keys(appConfig.testUsers);
// Discovery reads the app's Mosaic model: an app without one (F-158) has nothing to discover
const appModel = appMosaic();
if (!appModel) {
  console.error("This app reads no Mosaic model (no mosaic in src/app.config.ts): npm run discover has nothing to read (F-158).");
  process.exit(2);
}
const { project: projectName, model } = appModel;
const models = appModels(appModel);
/** docs/model/semantics.<user>.md for the app's model, semantics.<user>.<model in lower case and dashes>.md for each other */
const semanticsFile = (user: string, m: string) => `semantics.${user}${m === model ? "" : `.${m.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`}.md`;

const { values } = parseArgs({
  options: {
    list: { type: "boolean", default: false },
    user: { type: "string" },
    users: { type: "string" },
    project: { type: "string" },
    metric: { type: "string" },
  },
});
const config = loadConfig();
const message = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e));

if (values.list) {
  const user = values.user ?? testUsers[0]!;
  const { session } = await sessionFor(config, user);
  await withMosaic(config.mosaicMcpUrl, session, async (client) => {
    const projects = await callText(client, "get_projects", {});
    console.log(`Projects visible to ${user}:\n${projects}\n`);
    const name = values.project ?? projectName;
    const { tools } = await client.listTools();
    console.log(`get_models input: ${JSON.stringify(tools.find((t) => t.name === "get_models")?.inputSchema?.properties ?? {})}`);
    console.log(`Models in "${name}":\n${await callText(client, "get_models", { project: projectValue(projects, name) })}`);
  });
  process.exit(0);
}

const users = values.users ? values.users.split(",").map((u) => u.trim()) : testUsers;
const unknown = users.filter((u) => !testUsers.includes(u));
if (unknown.length) throw new Error(`not test users of this app: ${unknown.join(", ")} (src/app.config.ts lists ${testUsers.join(", ")})`);

mkdirSync(OUT, { recursive: true });
/** Per model, each user's column names */
const columns: Record<string, Record<string, Set<string>>> = Object.fromEntries(models.map((m) => [m, {}]));
const who: Record<string, string | undefined> = {};
const totals: Record<string, number | undefined> = {};
let failures = 0;
console.log(`${models.length > 1 ? `Models ${models.map((m) => `"${m}"`).join(", ")}` : `Model "${model}"`} in project "${projectName}" (src/app.config.ts), as ${users.join(", ")}\n`);

for (const user of users) {
  try {
    const { session } = await sessionFor(config, user);
    await withMosaic(config.mosaicMcpUrl, session, async (client) => {
      const project = projectValue(await callText(client, "get_projects", {}), projectName);
      const me = await mosaicUser(client, project, model);
      who[user] = me.value;
      console.log(`${user.padEnd(8)} Mosaic user ${me.value ? mask(me.value) : `unknown (${me.error})`}`);
      for (const m of models) {
        let semantics: string;
        try {
          semantics = await callText(client, "get_semantics", { project, model: m });
        } catch (e) {
          failures++;
          console.log(`         "${m}": get_semantics FAILED: ${message(e)}`);
          continue;
        }
        const name = semanticsFile(user, m);
        writeFileSync(join(OUT, name), `<!-- get_semantics of "${m}" in "${projectName}" as test user ${user}, ${new Date().toISOString()}. Written by npm run discover. -->\n\n${semantics}\n`);
        columns[m]![user] = semanticColumns(semantics);
        console.log(`         "${m}": ${columns[m]![user]!.size} columns listed; saved docs/model/${name}`);
      }
      if (values.metric) {
        const own = columns[model]![user] ?? new Set<string>();
        if (!own.has(values.metric)) console.log(`         "${values.metric}" is not among the names this session lists for "${model}": check the spelling in the semantics`);
        const sql = adaptColumns(identitySql(values.metric, model), own);
        const started = Date.now();
        try {
          totals[user] = numbersIn(parseMosaicTable(await callText(client, "query", { project, query: sql })))[0];
        } catch (e) {
          console.log(`         ${message(e)}`);
        }
        console.log(`         ${sql} → ${totals[user] ?? "(no number)"} (${Date.now() - started} ms)`);
      }
    });
  } catch (e) {
    failures++;
    console.log(`${user.padEnd(8)} FAILED: ${message(e)}`);
  }
}

console.log("");
for (const group of sameMosaicUser(who)) {
  failures++;
  console.log(`PROBLEM: ${group.join(" and ")} run as the same Strategy user. Sign the wrong one in again (npm run login -- --user <id>) in a browser session where no other Strategy user is signed in.`);
}
for (const m of models) {
  if (Object.keys(columns[m]!).length < 2) continue;
  const compared = compareColumns(columns[m]!);
  const differing = Object.entries(compared.onlyFor);
  const of = models.length > 1 ? ` of "${m}"` : "";
  if (differing.length === 0) console.log(`Column names${of}: the same ${compared.common.length} for every user.`);
  for (const [user, names] of differing) console.log(`Column names${of} only ${user}'s session lists: ${names.join(", ")}`);
  if (differing.length) console.log("The app maps names to each session's semantics (F-033); record the difference in docs/findings.md.");
}

if (values.metric) {
  const draft = identityQuestionDraft({
    id: identityCheckQuestion() ?? "X01",
    project: projectName,
    model,
    metric: values.metric,
    totals,
    referenceDate: new Date().toISOString().slice(0, 10),
  });
  writeFileSync(join(OUT, "identity-question.yaml"), draft.yaml);
  console.log(`\nDraft identity question saved in docs/model/identity-question.yaml:\n\n${draft.yaml}`);
  for (const p of draft.problems) console.log(`PROBLEM: ${p}`);
  if (draft.problems.length) failures++;
}
process.exit(failures ? 1 : 0);
