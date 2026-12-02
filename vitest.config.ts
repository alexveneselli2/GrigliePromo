// Kit v0.5.1 (F-120): vitest's default exclusions leave .claude/ in, so `npm run check` also ran the tests of every
// Claude Code worktree under .claude/worktrees/ (another session's branch, a whole copy of the repo): the count was not
// the repo's, an older worktree could fail the check, and the doubled load made slow tests flaky.
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
});
