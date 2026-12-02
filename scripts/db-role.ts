// Least privilege for the write-back (kit v0.4): can the database user create a role that may only INSERT into the
// write-back table? Reads DATABASE_URL from .env.local itself and prints nothing secret: no URL, no password.
//   npm run db-role -- --table <table>            what the current user may do (reads only)
//   npm run db-role -- --table <table> --create   creates the role <app id>_writer, NOLOGIN, with INSERT on that table only
// The role is created without a password: whoever administers the database gives it one (ALTER ROLE … LOGIN PASSWORD …)
// and puts its URL in DATABASE_URL, so no password ever passes through this script or a terminal log.
import { parseArgs } from "node:util";
import pg from "pg";
import { appConfig } from "../src/app.config.js";
import { loadConfig } from "../src/config.js";
import { connectionFor, safeMessage } from "../src/writeback/writeback.js";

const { values } = parseArgs({ options: { table: { type: "string" }, create: { type: "boolean", default: false } } });
const table = values.table ?? "";
const role = `${appConfig.id.replace(/[^a-z0-9]+/g, "_")}_writer`;
if (!/^[a-z_][a-z0-9_]{0,62}$/.test(table)) {
  console.error("usage: npm run db-role -- --table <table> [--create]");
  process.exit(2);
}
const url = loadConfig().databaseUrl;
if (!url) {
  console.error("DATABASE_URL is not set in .env.local");
  process.exit(2);
}
// The same TLS as the web app's write-back: from the URL's sslmode (D-023)
let connection: ReturnType<typeof connectionFor>;
try {
  connection = connectionFor(url);
} catch (e) {
  console.error(safeMessage(e));
  process.exit(2);
}
console.log(`database TLS: ${connection.tls}`);
const client = new pg.Client({ connectionString: connection.connectionString, ssl: connection.ssl });
try {
  await client.connect();
  const me = await client.query<{ name: string; createrole: boolean; superuser: boolean; insert: boolean; owner: string }>(
    `SELECT current_user AS name, r.rolcreaterole AS createrole, r.rolsuper AS superuser,
       has_table_privilege(current_user, $1, 'INSERT') AS insert, t.tableowner AS owner
     FROM pg_roles r LEFT JOIN pg_tables t ON t.tablename = $1 AND t.schemaname = 'public' WHERE r.rolname = current_user`,
    [table],
  );
  const m = me.rows[0];
  console.log(`database user: may create roles ${m?.createrole}, superuser ${m?.superuser}, may insert into ${table} ${m?.insert}, owns ${table} ${m?.owner === m?.name}`);
  const exists = (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role])).rowCount;
  console.log(`role ${role}: ${exists ? "exists" : "not there"}`);
  if (values.create && !exists) {
    await client.query(`CREATE ROLE "${role}" NOLOGIN`);
    await client.query(`GRANT USAGE ON SCHEMA public TO "${role}"`);
    await client.query(`GRANT INSERT ON "${table}" TO "${role}"`);
    console.log(`created ${role}: NOLOGIN, INSERT on ${table} only. Give it a login and a password as the database's administrator, then use its URL as DATABASE_URL.`);
  }
  const grants = await client.query<{ privilege_type: string; table_name: string }>("SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = $1 ORDER BY 1, 2", [role]);
  if (grants.rowCount) console.log(`${role} may: ${grants.rows.map((g) => `${g.privilege_type} on ${g.table_name}`).join(", ")}`);
} catch (e) {
  console.error(`failed: ${safeMessage(e)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
