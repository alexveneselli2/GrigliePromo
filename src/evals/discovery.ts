// Discovery of a Mosaic model for a new app (step PM, mia-new-app skill, D-013): the checks behind
// `npm run discover`, kept free of network calls so they can be tested.
import YAML from "yaml";

/** Column names listed for every test user, and those listed for some users only (F-033: they can differ). */
export interface ColumnComparison {
  common: string[];
  onlyFor: Record<string, string[]>;
}

export function compareColumns(byUser: Record<string, Set<string>>): ColumnComparison {
  const users = Object.keys(byUser);
  const all = new Set(users.flatMap((u) => [...byUser[u]!]));
  const common = [...all].filter((c) => users.every((u) => byUser[u]!.has(c))).sort();
  const onlyFor: Record<string, string[]> = {};
  for (const u of users) {
    const own = [...byUser[u]!].filter((c) => !common.includes(c)).sort();
    if (own.length) onlyFor[u] = own;
  }
  return { common, onlyFor };
}

/** Test users that Mosaic runs as the same Strategy user: a stored login that belongs to someone else. */
export function sameMosaicUser(who: Record<string, string | undefined>): string[][] {
  const groups = new Map<string, string[]>();
  for (const [user, id] of Object.entries(who)) if (id) groups.set(id, [...(groups.get(id) ?? []), user]);
  return [...groups.values()].filter((g) => g.length > 1);
}

/** The identity question's SQL: the same for every test user, so only Strategy security filters can change the total. */
export function identitySql(metric: string, model: string): string {
  return `SELECT SUM("${metric}") AS total FROM "${model}"`;
}

export interface IdentityDraft {
  /** a starting evals/golden-questions.yaml for the new model, holding the identity question only */
  yaml: string;
  /** reasons the identity check could not tell the test users apart */
  problems: string[];
}

/**
 * Drafts the identity question from each test user's total of one metric. The user with the largest total is taken
 * as the one with no security filter: the others must not see it, nor each other's totals.
 */
export function identityQuestionDraft(opts: {
  id: string;
  project: string;
  model: string;
  metric: string;
  totals: Record<string, number | undefined>;
  referenceDate: string;
}): IdentityDraft {
  const problems: string[] = [];
  const entries = Object.entries(opts.totals);
  for (const [user, total] of entries) if (total === undefined) problems.push(`${user}: no total (no access to the model or the metric, or an empty result)`);
  const known = entries.filter((e): e is [string, number] => e[1] !== undefined);
  const byTotal = new Map<number, string[]>();
  for (const [user, total] of known) byTotal.set(total, [...(byTotal.get(total) ?? []), user]);
  for (const [total, users] of byTotal) {
    if (users.length > 1) problems.push(`${users.join(" and ")} get the same total (${total}): the identity check cannot tell them apart. Check their security filters, or choose another metric.`);
  }
  if (known.length < 2) problems.push("fewer than two totals: the identity check needs at least one user with a security filter and one without");
  const largest = Math.max(...known.map(([, t]) => t));
  const runs = known.map(([user, total]) => {
    const others = total === largest ? [] : [...new Set(known.filter(([, t]) => t !== total).map(([, t]) => t))];
    return {
      user,
      truth: [total],
      ...(others.length ? { truth_absent: others } : {}),
      expect: { numbers: [total], ...(others.length ? { forbidden_numbers: others } : {}) },
    };
  });
  const file = {
    reference_date: opts.referenceDate,
    project: opts.project,
    model: opts.model,
    questions: [{ id: opts.id, question: `What is the total ${opts.metric}?`, tags: ["identity"], sql: identitySql(opts.metric, opts.model), runs }],
  };
  const header = [
    `# Draft written by npm run discover on ${new Date().toISOString().slice(0, 10)}, as ${known.map(([u]) => u).join(", ") || "no user"}.`,
    "# Start the app's evals/golden-questions.yaml from it (mia-new-app skill): set reference_date to the data's \"today\",",
    "# write the question as a person would ask it, then add the app's golden questions with their reference SQL.",
    "# The truth values come from Mosaic with each user's own token: never edit them by hand.",
    "",
  ].join("\n");
  // Written like the hand-made golden files: short lists inline ([1256731]), no YAML anchors for repeated lists
  const doc = new YAML.Document(file, { aliasDuplicateObjects: false });
  YAML.visit(doc, {
    Seq(_, node) {
      if (node.items.every((item) => YAML.isScalar(item))) node.flow = true;
    },
  });
  return { yaml: header + doc.toString({ flowCollectionPadding: false }), problems };
}
