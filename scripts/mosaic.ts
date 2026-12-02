// Developer CLI: run read-only SQL on Mosaic as a test user, through that user's stored login (D-002).
//   npm run mosaic -- --user hq "SELECT SUM(\"<metric>\") AS total FROM \"<model>\""   (the model of src/app.config.ts)
//   npm run mosaic -- --user hq --file query.sql
//   npm run mosaic -- --user hq --semantics        (the semantics of every model the app reads, as the app's agents get them)
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { appConfig } from "../src/app.config.js";
import { loadConfig } from "../src/config.js";
import { sessionFor } from "../src/dev/stored-login.js";
import { projectValue } from "../src/evals/identity-check.js";
import { callText, withMosaic } from "../src/mosaic/client.js";
import { appModels, appMosaic, readSemantics } from "../src/mosaic/sourced.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { user: { type: "string", default: Object.keys(appConfig.testUsers)[0] }, file: { type: "string" }, semantics: { type: "boolean", default: false } },
});
const sqls = values.file ? readFileSync(values.file, "utf8").split(/^-- next$/m) : positionals;
if (sqls.length === 0 && !values.semantics) {
  console.error('usage: npm run mosaic -- --user <id> "<sql>" ["<sql>" …] | --file <file> (queries separated by a "-- next" line)');
  process.exit(2);
}

const appModel = appMosaic();
if (!appModel) {
  console.error("This app reads no Mosaic model (no mosaic in src/app.config.ts): npm run mosaic has no model to query (F-158).");
  process.exit(2);
}
const mosaicModel = appModel;
const config = loadConfig();
const { session } = await sessionFor(config, values.user!);
await withMosaic(config.mosaicMcpUrl, session, async (client) => {
  const project = projectValue(await callText(client, "get_projects", {}), mosaicModel.project);
  if (values.semantics) {
    const { tools } = await client.listTools();
    const schema = tools.find((t) => t.name === "get_semantics")?.inputSchema;
    console.log(`get_semantics input: ${JSON.stringify(schema?.properties ?? {})}`);
    const { text, failed } = await readSemantics(client, project, appModels(mosaicModel));
    if (text) console.log(text);
    for (const f of failed) console.log(`ERROR get_semantics of "${f.model}": ${f.error}`);
  }
  for (const sql of sqls.map((s) => s.trim()).filter(Boolean)) {
    const started = Date.now();
    console.log(`\n-- as ${values.user}\n${sql}`);
    try {
      console.log(await callText(client, "query", { project, query: sql }));
    } catch (e) {
      console.log(`ERROR ${e instanceof Error ? e.message : String(e)}`);
    }
    console.log(`(${Date.now() - started} ms)`);
  }
});
