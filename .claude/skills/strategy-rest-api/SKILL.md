---
name: strategy-rest-api
description: Read Strategy's metadata (projects, folders, object definitions, dependencies) through the Library REST API as the signed-in user, in a MIA app - the template's metadata method, the read-only rule, the calls that answer and their shapes, the lineage in one call, probing an environment and recording anonymised fixtures. Use when an app reads Strategy objects rather than Mosaic data, when you add an endpoint, write a probe, or record fixtures.
---

# Strategy's Library REST API in a MIA app

An app may read Strategy itself, not only Mosaic data: its projects, folders and objects, and what each object is made of. It does so through Strategy Library's REST API, as the signed-in person, with the session's own OAuth token (rule 1). An app that reads only this needs no Mosaic model (F-158).

## Identity and headers
- **The token.** The session's access token, the same one Mosaic gets, goes in `X-MSTR-AuthToken`. Library also takes it as `Authorization: Bearer` (F-065). A project's objects need `X-MSTR-ProjectID`. No cookie jar: Library's cookies never reach the browser.
- **The template's way in.** `LibraryClient.metadata(method, path, { projectId?, query?, body? })` (src/mosaic/library.ts, F-163):
  - GET, or POST only;
  - the query is encoded for you: an array repeats the parameter, undefined leaves it out;
  - one refresh on a 401;
  - Library's status, code and ticket in the error, never the token;
  - the audit line holds method, path with query, status and time, never a header or a body.
  It names no endpoint: the app keeps its paths in its own code, in one file of endpoints, each with a zod schema of the part of the answer it uses.
- **Where to get a client:**
  - web app: `h.library(s, route)`, every call in the person's audit under `route`;
  - scripts: `libraryFor(config, oauth, session)` from src/dev/stored-login.ts, on a stored login (D-002);
  - MIA Assistant's read-only "mia" tools: `ToolDeps.library()` (F-163). Never give the model a generic HTTP tool or a token.
- **An app without a Mosaic model** (F-158). It leaves `mosaic` and `identityCheckQuestion` out of src/app.config.ts:
  - the person's Strategy user ID comes from `GET /api/sessions/userInfo`;
  - `h.userId(s)` owns drafts and preferences;
  - `h.asUser` throws.

## Read only
- The app's own metadata client is the only caller of `metadata()`. It allows GET on any path, and POST only on the searches that read and change nothing:
  - `/api/searches/dependents/relationships/query`;
  - `/api/searches/objects`;
  - `/api/metadataSearches/results`.

  Anything else is refused before any network call, and a test says so.
- Never PUT, PATCH or DELETE, never a changeset, never `Prefer: respond-async`.
- Page by 200 (`offset`, `limit`), never `limit=-1`: a search's `totalItems` runs to thousands.

## What answers (Strategy One 11.6.11, Managed Cloud, F-164)
| Purpose | Call | Answer |
|---|---|---|
| Version | `GET /api/status` | `iServerVersion`, `webVersion`, `deploymentType` |
| Projects | `GET /api/projects` | an array: `id`, `name`, `status` (0 = loaded) |
| Root folders | `GET /api/folders/preDefined?folderType=7,20&showNavigationPath=true` | `{ preDefined[] }`, each with `folderType` |
| A root's or a folder's items | `GET /api/folders/preDefined/{type}`, `GET /api/folders/{id}?type=8,3,55,18&offset&limit` | a plain array: `id, name, type, subtype, hidden, dateModified, owner`; reports and documents add `viewMedia` and `certifiedInfo`. No ancestors or iconPath |
| Search | `GET /api/searches/results?name=…&pattern=4&type=3&type=55&getAncestors=true&limit=…` | `{ totalItems, result[] }`; items with `viewMedia`, `certifiedInfo`, `ancestors` |
| Names of IDs | `POST /api/searches/objects` `{ projectIdAndObjectIds: [{ projectId, objectIds }] }` | `{ totalItems, result[] }` (Quick Search must be on) |
| One object | `GET /api/objects/{id}?type={type}` | name, type, subtype, viewMedia, ancestors, acl; a shortcut adds `targetInfo` |
| Dashboard or document | `GET /api/v2/dossiers/{id}/definition`, `GET /api/documents/{id}/definition` | `datasets[] { id, name, availableObjects[], rows, columns, pageBy }`; each answers for both kinds |
| Report, cube | `GET /api/model/reports/{id}?showExpressionAs=tree`, `GET /api/model/cubes/{id}?…` | a report on a cube: `sourceType: "cube"`, `dataSource.cube`, `grid`; a cube: `template { rows, columns, pageBy }`, `sourceType` |
| Multi-table cube (779) | `GET /api/cubes/{id}` | `result.definition.availableObjects`; `/api/model/cubes` answers 400 with no message |
| Metric, fact, attribute, table | `GET /api/model/{metrics,facts,attributes,tables}/{id}` | expression trees with `target { objectId, subType }`; a fact's `expressions[].tables`; an attribute's `forms[].expressions[].tables` and `lookupTable`; a table's `physicalTable { tableName, namespace, columns[] }` |
| Who uses an object | `POST /api/metadataSearches/results?usesObject={id};{type}&type=…` then `GET …?searchId=…&offset&limit`. Not Quick Search's `usesObjectId`: it answered no item where the metadata search found 1 to 15 (F-174) | the POST answers `{ id, totalItems }`, the GET a plain array |

## The lineage in one call
- **The call.** `POST /api/searches/dependents/relationships/query` with `{ usedByOneOf: [ids], relationshipSearchFlags: 3, scope: { depth: 10, typeMap: {} } }`. It answers `relationships.usesObjects[] { objectId, type, depth, usesObjectIds[] }`: the edges, in one call of a few hundred ms.
- **The type map.** **An empty `typeMap` follows every type.** A map follows only the types it names as keys, so a partial map stops halfway.
- **The chain.** It runs dashboard → datasets, metrics, attributes; dataset → metrics, attributes (and report → cube); metric → metric, fact; attribute and fact → **columns** (26).
- **Tables.** Logical tables (15) and database tables (53) show only under a multi-table cube. A column's logical table comes from the attribute's or the fact's definition (its `tables`). The table's `physicalTable.columns[].information.objectId` holds the same IDs as the relationship query's columns.
- **One way only.** It goes down only: `usesOneOf` answers 400 ERR006.
- **What a dashboard uses, not what its datasets hold (F-173).** The dashboard links straight to the attributes and metrics it uses, some of them its filters' only, and its dataset reports have no `usesObjectIds`. To say which dataset gives which object, read the dashboard's definition (`datasets[].availableObjects`). A selected report or cube does get its own chain.
- **Facts.** A simple metric's definition is one embedded aggregation (`agg_metric`, `isEmbedded`), with no fact in it: the metric's facts come only from this query (F-170). A walk of definitions alone misses them, and their tables and columns.
- **Leaves** (columns, functions) have no `usesObjectIds` at all (F-169). The answer lists the selected object at depth 0.
- **Names.** Quick Search names the IDs 50 at a time, and leaves some out (12 of 251 here, F-171): name those from their definitions, or by kind and ID.

## Dashboards and documents
- Both are type 55. Subtype 14081 holds both; 14084, 14087 and 14088 are dashboards; 14082 is a document.
- `viewMedia` tells them apart: a dashboard when `(viewMedia & 0xE8000000) === 0x60000000` (mstrio-py's rule). A folder's listing gives it for reports and documents; when an item has none, read the object or a search result.

## What fails, and what it means
- **403 ERR017** ("does not have Execute access to …"): the person may not read that object, or one it is built on. Mark the object not readable and carry on.
- **404 on a metric** whose reference is `isEmbedded: true`: it lives inside its parent and has no definition of its own. Do not read it.
- **500 on some metrics, reports and logical tables**: retry, then mark them not readable, with the status ("Strategy did not answer"), not as a refusal.
- **One session, several readers.** When the pages and MIA Assistant share a cache of reads in flight, a reader whose own run is cancelled must not fail the others waiting on the same read: they read it again (F-177).
- **400** from `/api/model/cubes` on a multi-table cube: use `/api/cubes/{id}`.
- **An administrator-grade account** ("Bypass all object security access checks") sees almost everything: it still gets 403 ERR017 on an object built on one it may not execute (F-164). Test the "not readable" path with a normal user's account when there is one, or on those objects (F-162).
- **The company's SSO** signs in whatever account the browser already has. Sign in stored logins from a private window with `npm run login -- --user <id> --no-open`, and check the name it prints (F-161).

## Probing an environment and recording fixtures
- **A probe first.** Before building on an environment, a probe calls each endpoint once with a stored login. It prints status, time, top-level fields and array counts, never a body. The answers go to the data folder with secrets masked, with a file of field paths and types for the findings (the first such app: `npm run metadata-probe`). Write what answered, what failed and the shapes that differ into the findings.
- **Fixtures from the same probe** (`--record`, F-165): one file per answer, an index of the call behind each, anonymised. IDs, types, numbers and structure stay as they are; of the texts, only Strategy's own enumerations under an allowlist of keys (type, subType, dataType…). Everything else goes:
  - names become their type and a counter, the same for the same ID in every file, and users likewise by their ID;
  - physical names and expression texts become placeholders, and an element's ID keeps its form with its value replaced;
  - dates stay only under the metadata's own date keys: elsewhere a date is a filter's value;
  - secrets go, and so does a text holding an address or a host, whole;
  - any other text becomes a placeholder, even a lower-case word: it may be a login or a filter's value.
- **Read the folders through the app's own endpoint definitions,** so every call a page makes is in the sample.
- **Choose small objects:** their whole walk must fit in the sample.
- **Check before replacing anything.** Write the recording to a git-ignored staging folder. Replace the fixtures only when these checks are clean:
  - a positive check: every string has a form the anonymiser writes, every key is an identifier;
  - no replaced original among the values the anonymiser did not write itself;
  - no address, host, token, or the users' and environment's own names.

  Otherwise exit non-zero and leave the fixtures as they were. A test then guards the committed fixtures with the same positive check.
- **Tests run on a fake library** that serves those files by method, path and query, and fails loudly on a call with no fixture.
