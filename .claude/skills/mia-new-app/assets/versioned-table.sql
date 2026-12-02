-- Versioned records (kit v0.5; v0.5.1 adds one first version per record, the change kind and the view with flags): the
-- write-back table of an app whose records people edit, such as a sheet it replaces. Every save is one INSERT of a complete new version (the kit's write-back: INSERT … ON CONFLICT (key) DO NOTHING,
-- keyed on the approved draft's id); nothing is updated or deleted. src/writeback/versioned.ts builds the row and puts
-- a refused save in the person's words. Replace every <placeholder>; keep the names of the keys and the index, or
-- declare yours in the app's VersionedTable.
-- Mosaic: the table and its "current" view share most column names, so name the table's copies apart in the model
-- ("<name> - version", F-104). A write-back table outside the main model's source needs a live model of its own, or a
-- model built from both (F-102, F-105).

CREATE TABLE <record>_version (
  version_id       varchar(40)  PRIMARY KEY,                      -- the approved draft's id (an import's own key)
  <record>_key     varchar(40)  NOT NULL,                         -- the record, the same in all its versions
  base_version_id  varchar(40)  NULL REFERENCES <record>_version, -- the version the person started from; NULL for a first version
  change_kind      varchar(12)  NOT NULL DEFAULT 'edit'           -- import, edit, confirm (values unchanged, saved together), restore
                   CHECK (change_kind IN ('import', 'edit', 'confirm', 'restore')),
  change_note      varchar(300) NOT NULL DEFAULT '',              -- what changed, written by the app
  -- the record's own fields: every one in every version, so any version is complete on its own
  <field>          <type>       NOT NULL DEFAULT '',
  -- who
  saved_by_user    varchar(64)  NOT NULL,                         -- the approver's Strategy user ID
  saved_at         timestamptz  NOT NULL DEFAULT now(),           -- Mosaic reads it back in UTC with no zone (F-111)
  source           varchar(30)  NOT NULL                          -- the app's id, or the import
);

-- One child per version: two people who start from the same version cannot both save; the second save is refused by
-- the database (no lost update) and the app asks them to reload. History stays a straight line.
CREATE UNIQUE INDEX <record>_version_one_child ON <record>_version (base_version_id) WHERE base_version_id IS NOT NULL;
-- One first version per record (kit v0.5.1, F-133): two people who both save a record's first value at once cannot
-- both start its history. Declare it as `oneRoot` in the app's VersionedTable, so the refusal reads as a stale save.
CREATE UNIQUE INDEX <record>_version_one_root ON <record>_version (<record>_key) WHERE base_version_id IS NULL;
CREATE INDEX <record>_version_latest ON <record>_version (<record>_key, saved_at DESC, version_id DESC);

-- What the pages read: the latest version of each record. Map this view in Mosaic when the pages need only the latest
-- version, and the table (its columns named apart, F-104) for History.
CREATE VIEW <record>_current AS
SELECT *
FROM (
  SELECT v.*, row_number() OVER (PARTITION BY <record>_key ORDER BY saved_at DESC, version_id DESC) AS rn,
         count(*) OVER (PARTITION BY <record>_key) AS versions
  FROM <record>_version v
) latest
WHERE rn = 1;

-- Or (kit v0.5.1, from the fourth app's second module): every version with two flags, the one object to map in Mosaic when the
-- pages need the latest version, a weekly baseline and History. Flags are integers 1 or 0, not booleans: Mosaic reads
-- them as numbers, and "= 1" on a boolean fails in PostgreSQL.
--   is_current     1 = the record's version today: filter on it for every total, or each record counts once per version;
--   is_week_start  1 = the version as it stood on Monday 00:00 UTC (or the import, if later): the week's baseline.
-- Mosaic: on a model that links this view to another object (Salesforce's, say), a query at version level names no
-- column of the other object and selects the record's key only under a flag filter; read the two sides apart and join
-- them in code (F-147, mosaic-analyst). Order versions by is_current or the base link, never by saved_at alone: Mosaic
-- gives whole seconds (F-134).
CREATE VIEW <record>_versions AS
WITH monday AS (
  SELECT date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS t
), v AS (
  SELECT f.*,
         (f.saved_at < m.t OR f.change_kind = 'import') AS baseline_candidate,
         row_number() OVER (PARTITION BY f.<record>_key ORDER BY f.saved_at DESC, f.version_id DESC) AS rn
  FROM <record>_version f CROSS JOIN monday m
), b AS (
  SELECT v.*,
         row_number() OVER (PARTITION BY v.<record>_key, v.baseline_candidate ORDER BY v.saved_at DESC, v.version_id DESC) AS rn_base
  FROM v
)
SELECT version_id, <record>_key, base_version_id, <field>, change_kind, change_note, saved_by_user, saved_at,
       CASE WHEN rn = 1 THEN 1 ELSE 0 END                             AS is_current,
       CASE WHEN baseline_candidate AND rn_base = 1 THEN 1 ELSE 0 END AS is_week_start
FROM b;

-- The app's database user inserts only (npm run db-role -- --table <record>_version --create)
