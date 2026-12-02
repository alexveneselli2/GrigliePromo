---
name: docker-deploy
description: Run a MIA app in one Docker container, ready to run, on a host its organisation runs or on the computer whose browser signs in - the Dockerfile, the entrypoint, .dockerignore, the operator's one command (deploy.sh, package.sh) and DEPLOY.md; PUBLIC_URL and hosted mode, the loopback run, settings in the image and secrets from an env file at run time, the data folder and its starting files, the database's name and Docker on a Mac without Docker Desktop. Use when the app must run for its users somewhere other than a Render demo.
---

# One container, ready to run

The fourth app on the kit runs this way, beside the Render demo of D-007 (render-deploy). Kit v0.5.1 took its first files; kit v0.5.2 takes the ready-to-run image and the operator's one command, made generic. The assets: `Dockerfile`, `docker-entrypoint.sh`, `.dockerignore`, `deploy.sh`, `package.sh` and `DEPLOY.md`.

**Tested.** On 13 Nov 2026 the fourth app's image ran Q-16's three in a container on the signing-in Mac, with Colima as the Docker engine (F-153):
- a signed-in session;
- a MIA Assistant turn, the Agent SDK's child process in node:22-slim;
- a write-back save, visible in Mosaic.

The install, the update and the rollback ran with `deploy.sh` (CS-D-054 in its repository). The hosted way, behind a proxy with PUBLIC_URL, has served the pages and sent the login to Strategy; run the three again on the host before the first users.

## Use it in an app

1. **Copy the files.** `Dockerfile`, `docker-entrypoint.sh`, `.dockerignore`, `deploy.sh` and `package.sh` go to the app's root. Keep the three scripts executable: `git add --chmod=+x` if git took them as 100644, and `git ls-files -s` shows 100755.
2. **Set the app's values once:**
   - `APP` at the top of deploy.sh and package.sh: one name for the container, the image, the volume (`<app>-data`), the env file (`~/<app>.env`) and the package;
   - optionally `DB_HOST` and `DB_IP` in deploy.sh (below);
   - the Strategy environment in the Dockerfile (`ENV STRATEGY_BASE_URL=…`), or leave it to the env file;
   - the data folder's starting files: `ARG SEED_FILES="…"` in the Dockerfile (files in var/, such as people's links), and one `!var/<file>` line each in .dockerignore. package.sh reads the Dockerfile's list.
3. **Write DEPLOY.md** from `assets/DEPLOY.md`: the app's name, its address, its database, who sends the package. Keep the operator's section first: it is the page they need.
4. **Before the first users**, the app's owner checks it on the host (DEPLOY.md, "4. Check").

## The one-command flow (CS-D-054)
- **The app's owner** commits, then runs `./package.sh`. It makes `<app>-<date>-<commit>.tar.gz`: the committed source (`git archive`, so never .env.local, the importer's data or the rest of var/), the starting files and a VERSION file. It refuses while tracked files have uncommitted changes.
- **The operator** unpacks it and runs `./deploy.sh`:
  - it builds the image, keeps the running version's image as `previous`, replaces the container and waits for it to be healthy (about 90 s at most);
  - it keeps the data in its named volume, and removes the app's older images: their tags, then the untagged images they leave, by the label `mia.app=<app>` every build of the app carries. It never touches another app's or another team's images on a shared host (F-155), nor one a container uses;
  - with Docker's classic builder (a CLI with no buildx, such as Colima's static one), an update also leaves the old version's own build steps as untagged images with no label: a few MB, the source copy, unless the dependencies changed. deploy.sh leaves them, since it cannot tell them from another app's. `docker image ls -a` shows them; on a host that runs only this app, `docker image prune` removes them. With BuildKit (Docker's default where buildx is installed) there are none;
  - it ends with "<app> <version> is up", or with the log: a failed build leaves the running version untouched, and a new version that does not start is replaced by the one before, started again by itself (F-156).
- **`./deploy.sh --rollback`** goes back to the version before.
- **Two settings, as environment variables:** `DEPLOY_ENV_FILE` (the env file; default `~/<app>.env`) and `DEPLOY_PUBLISH` (docker's -p: 3000:3000 hosted, 127.0.0.1:3000:3000 on the computer that signs in).

## Two ways to run, one image
- **On the computer whose browser signs in**, with no PUBLIC_URL. The callback is `http://127.0.0.1:<port>/`, which Strategy accepts with no administrator (F-016, F-017). The image sets `MIA_LISTEN_HOST=0.0.0.0`, so the server listens on the container's interfaces and `-p 127.0.0.1:…` reaches it. A server listening on 127.0.0.1 inside a container is unreachable from outside while Docker's own health check still says healthy (F-152).
- **Hosted behind the organisation's proxy**, with PUBLIC_URL (D-007):
  - The proxy gives the app its own https address, passes Host and X-Forwarded-Proto, and does not buffer MIA Assistant's server-sent events.
  - `PUBLIC_URL` is that address exactly, with **no trailing slash**: it is the OAuth callback. A Strategy administrator must allow it in Workstation (Model Context Protocol section; F-031, F-032).
  - Run `npm run probe -- --callback <PUBLIC_URL>` from a developer's machine before the first users and before every demo: a registration was lost once (F-034).

## Settings and secrets
- **In the image:** every setting that is not a secret (PORT, MIA_LISTEN_HOST, MIA_DATA_DIR, the email delivery, and the Strategy environment if the app sets it).
- **The secrets** (ANTHROPIC_API_KEY, DATABASE_URL) come from an env file at run time (`--env-file`), never from the image, never from git (rule 3):
  - Keep the file outside the build folder: `COPY . .` copies whatever .dockerignore lets through, and .dockerignore leaves out `*.env` as a second guard.
  - Never pass .env.local itself: Docker keeps quotes and inline comments in the values.
  - The env file wins over the image's settings.
- The agents' child process gets none of the app's settings (kit v0.5.1 `inheritedEnv`, F-151).
- The entrypoint stops with a message when STRATEGY_BASE_URL is missing or the data folder is not writable. It warns when ANTHROPIC_API_KEY is missing: the app runs with MIA Assistant off.

## The data folder and its starting files
- `/data` (MIA_DATA_DIR, D-019) holds the approvals, the outbox, the audit and the app's own files. A named volume (`<app>-data`) survives updates and is writable by the image's user, uid 1000. A host folder must be given to uid 1000.
- The starting files (the Dockerfile's SEED_FILES) move to `seed/` in the image. At every start the entrypoint copies to /data only those /data does not have yet, so an update never overwrites them.
- If they hold people's names or emails, keep the image and the package on internal hosts.
- Sessions stay in memory: after an update people sign in again.
- **One container at a time:** the files in /data are not shared between instances.

## The database's name (F-153)
- A container may not resolve a name that only a VPN's or an intranet's DNS knows: Docker's virtual machine on a Mac (Colima) does not use the Mac's VPN DNS.
- The write-back then fails with `ENOTFOUND`, though the address is reachable. Public names, such as Strategy's, resolve.
- Check with `docker exec <app> getent hosts <db host>`.
- Fix with `--add-host <db host>:<ip>`: deploy.sh adds it when `DB_HOST` and `DB_IP` are set and the host cannot resolve the name, which is always on a Mac, since macOS has no getent. Or write the IP or the full name in DATABASE_URL.

## Docker on a Mac without Docker Desktop
- **Why:** Docker Desktop's licence is paid for a company of Strategy's size. Colima runs the same engine with no licence and no administrator password (F-153).
- **Install:** Colima, Lima and the static Docker CLI, from their official releases (check the checksums), into `~/.local/bin`.
  - `export PATH="$HOME/.local/bin:$PATH"` in the shell's profile.
  - `colima start --vm-type vz --cpu 2 --memory 4 --disk 20` the first time (about a minute); `colima start` after a restart; `colima stop` when done.
- The image builds in about half a minute after the first time, and weighs about 1 GB.

## The files
- **`Dockerfile`:** node:22-slim; `npm ci`, because tsx is a dev dependency and runs the TypeScript sources; SEED_FILES; the settings in ENV; `/healthz` as Docker's health check; `docker-entrypoint.sh` as the entrypoint, as user node.
- **`docker-entrypoint.sh`:** checks STRATEGY_BASE_URL and the data folder, copies the starting files, then runs `node --import tsx src/web/main.ts`. It runs under node:22-slim's /bin/sh (dash).
- **`.dockerignore`:** what never goes into the image:
  - secrets and local files: .env, .env*.local, `*.env` (the operator's env file), db/.env*, `var/*` but the starting files;
  - customer data: db/data/, import reports, eval reports;
  - Claude Code's worktrees, under .claude/worktrees/: whole copies of the repository, hundreds of MB. The root patterns match at the root only, so the worktrees need their own line.
- **`deploy.sh`, `package.sh`:** the one-command flow above; the app's values at the top, nothing else to edit.
- **`DEPLOY.md`:** the operator's guide, the one-command section first.
- test/generic.test.ts scans all of them, so none names an app.
