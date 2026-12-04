// The app module of Griglie Promo: the grid's routes on top of the generic server (src/web/server.ts).
// Every read goes to Mosaic with the signed-in person's token (h.asUser) and keeps its SQL (h.queries, rule 8); the
// session's read cache (h.cache) serves the pages again until Refresh. No filter by user: Strategy's security filters
// decide which promos and figures come back (rule 2).
import type { Request } from "express";
import type { Session } from "../web/session.js";
import type { AppHelpers, AppModule, SessionData } from "../web/server.js";
import { readFamiglie, readPromos, readSpazi, type Famiglia, type Promo, type Spazio } from "./data.js";
import { REPARTO_TO_SPAZI } from "./rules.js";

export interface PromoData {
  promo: Promo;
  famiglie: Famiglia[];
  spazi: Spazio[];
  repartoToSpazi: Record<string, string[]>;
}

/** The person's promos, read once per session */
async function promos(h: AppHelpers, s: Session<SessionData>, route: string, force = false) {
  return h.cache(s).get<Promo[]>(
    "promos",
    () =>
      h.asUser(s, async (client, ctx) => {
        const q = h.queries(s, client, ctx.projectId, route);
        return { value: await readPromos(q), sources: q.sources };
      }),
    force,
  );
}

const refresh = (req: Request) => req.query.refresh === "1";

export const appModule: AppModule = {
  routes(app, h) {
    app.get(
      "/api/griglia/promos",
      h.api(
        "griglia/promos",
        async (req, res, s) => {
          const { entry, hit } = await promos(h, s, "griglia/promos", refresh(req));
          res.locals.timing = { cache: hit ? "hit" : "miss", queries: entry.ran };
          res.json({ promos: entry.value, sources: entry.sources, at: entry.at, ms: entry.ms, cached: hit });
        },
        { timed: true },
      ),
    );

    app.get(
      "/api/griglia/promo/:code",
      h.api(
        "griglia/promo",
        async (req, res, s) => {
          const code = String(req.params.code ?? "");
          // Only a promo of the person's own list: the list is what Strategy lets them see
          const list = (await promos(h, s, "griglia/promo")).entry.value;
          const promo = list.find((p) => p.code === code);
          if (!promo) {
            res.status(404).json({ error: "promo not found" });
            return;
          }
          const { entry, hit } = await h.cache(s).get<PromoData>(
            `promo:${code}`,
            () =>
              h.asUser(s, async (client, ctx) => {
                const q = h.queries(s, client, ctx.projectId, "griglia/promo");
                const [famiglie, spazi] = await Promise.all([readFamiglie(q, code), readSpazi(q, code)]);
                return { value: { promo, famiglie, spazi, repartoToSpazi: REPARTO_TO_SPAZI }, sources: q.sources };
              }),
            refresh(req),
          );
          res.locals.timing = { cache: hit ? "hit" : "miss", queries: entry.ran };
          res.json({ ...entry.value, sources: entry.sources, at: entry.at, ms: entry.ms, cached: hit });
        },
        { timed: true },
      ),
    );
  },
  actions: {},
};
