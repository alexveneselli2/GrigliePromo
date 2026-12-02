# <App name> in Docker

One container, one instance, ready to run. The image holds the code, its dependencies, every setting that is not a secret and the data folder's starting files, if the app has any. The secrets stay out of it and come from an env file at run time. Fill in every <placeholder>, keep this file in the app's repository, and hand it to the operator with the package.

## For the operator: install and update in one command

**Once, before the first install:**
- Docker on the host. On a Mac without Docker Desktop: Colima (the docker-deploy skill says how).
- The env file you were sent, saved as `~/<app>.env`, outside the folders you unpack. For a hosted install, add one line with the app's address: `PUBLIC_URL=https://<app>.<your domain>`, exactly, with no trailing slash.
- Hosted: your proxy sends that address to port 3000 on this host. It passes Host and X-Forwarded-Proto and does not buffer responses (MIA Assistant streams its answers). Send <the app's owner> the address: a Strategy administrator allows it for the login before anyone signs in.

**Install, and every update** (<the app's owner> sends a new `<app>-<version>.tar.gz`):

```
tar -xzf <app>-<version>.tar.gz
cd <app>-<version>
./deploy.sh
```

`deploy.sh` builds the image, replaces the running container and keeps the data. It ends with "<app> <version> is up", or with what went wrong: a failed build leaves the running version untouched, and a new version that does not start is replaced by the one before, started again by itself. Each version goes in a folder of its own, and the old folders can be deleted.

On the computer whose browser signs in, with no PUBLIC_URL: `DEPLOY_PUBLISH=127.0.0.1:3000:3000 ./deploy.sh`, then open http://127.0.0.1:3000.

**If something is wrong after an update:** `./deploy.sh --rollback` from any version's folder goes back to the version that ran before. `docker logs <app>` shows the log.

The rest of this file is the detail behind these steps.

## 1. The env file: the secrets

Keep it outside the folder you build from (`.dockerignore` also leaves out any `*.env`, as a second guard). It never goes in git or in the image.

```
# ~/<app>.env
STRATEGY_BASE_URL=<https://your Strategy environment, unless the image sets it>
ANTHROPIC_API_KEY=<the Claude API key, no quotes>
DATABASE_URL=<postgresql://… for the write-back, if the app has one; no quotes>
```

Without ANTHROPIC_API_KEY the app runs with MIA Assistant off; without DATABASE_URL the pages read but saving is off. Any other setting of `.env.example` may go here too and wins over the image's (for example `MIA_EMAIL_DELIVERY=strategy`). Do not pass `.env.local` itself: Docker keeps quotes and inline comments as part of the value, and its PORT and MIA_DATA_DIR are a developer's.

## 2. The image and the package

`./package.sh` in the app's repository makes the package to hand over: the source as committed in git (commit first: it refuses while tracked files have uncommitted changes), the data folder's starting files (the Dockerfile's SEED_FILES) and a VERSION file. It never includes the working folder's `.env.local`, the importer's secrets or data, or the rest of `var/`. It writes `../<app>-<date>-<commit>.tar.gz`.

By hand, from the app's folder: `docker build -t <app> .`. If the starting files hold people's names or emails, keep the image on internal hosts and registries.

## 3a. Run it on the computer whose browser signs in

No address to register: Strategy accepts the loopback callback `http://127.0.0.1:<port>/` with no administrator (F-016, F-017). The image listens on all of the container's interfaces (MIA_LISTEN_HOST=0.0.0.0), and `-p 127.0.0.1:…` publishes it on this computer only (F-152).

```
docker run -d --name <app> --restart unless-stopped \
  -p 127.0.0.1:3000:3000 --env-file ~/<app>.env -v <app>-data:/data <app>
```

Open http://127.0.0.1:3000 and log in with Strategy. Use 127.0.0.1, not localhost. If port 3000 is taken, use another number on both sides and in PORT: `-e PORT=3005 -p 127.0.0.1:3005:3005`. The browser shares cookies between 127.0.0.1's ports, so signing in here signs you out of another app on 127.0.0.1 in the same browser.

**The database's name (F-153).** If DATABASE_URL names the server by a name that only a VPN's or the intranet's DNS knows, the container may not resolve it (`ENOTFOUND`, "Not saved: the app cannot reach the database") even when the VPN is on: Docker's virtual machine on a Mac does not use the Mac's VPN DNS. Add `--add-host <db host>:<ip>` to `docker run` (deploy.sh does it when DB_HOST and DB_IP are set), or write the IP or the full name in DATABASE_URL. Check it with `docker exec <app> getent hosts <db host>`.

## 3b. Run it hosted, behind the organisation's proxy

- Its own https address (for example <app>.<your domain>), forwarded to port 3000 of the container. The proxy passes Host and X-Forwarded-Proto and does not buffer responses, because MIA Assistant streams its answers (server-sent events).
- `PUBLIC_URL=https://<app>.<your domain>` in the env file: exactly the address, with no trailing slash.
- Before the first login, a Strategy administrator allows the address as a callback in Workstation (Model Context Protocol section; F-031, F-032), and the app's owner checks it with `npm run probe -- --callback <PUBLIC_URL>` (F-034).

```
docker run -d --name <app> --restart unless-stopped \
  -p 3000:3000 --env-file ~/<app>.env -v <app>-data:/data <app>
```

The network: outbound HTTPS to the Strategy environment and to api.anthropic.com; TCP to the database if the app writes back. If the host does not resolve the database's name, map it as in 3a.

## 4. Check

- `curl http://127.0.0.1:3000/healthz` prints `ok`, and `docker ps` shows the container as healthy.
- `docker logs <app>` shows the address, and "Data folder: <file> copied from the image." on the first start only, for each starting file.
- Then sign in; ask MIA Assistant a question; save one record, if the app saves.

## The data folder

`<app>-data` is a named Docker volume: it survives restarts and updates, and Docker makes it writable by the image's user. It holds the approvals, the outbox, the audit, and the app's own files (people's links, preferences). At every start the container copies the image's starting files only if the folder does not have them yet, so an update never overwrites them; to start again from the image's files, `docker volume rm <app>-data` (that also deletes the audit).

A host folder instead of the volume (`-v /srv/<app>/data:/data`) must be writable by uid 1000: `chown -R 1000:1000 /srv/<app>/data`. The container stops with a message if it is not.

## Notes

- Run one container at a time: the files in /data are not shared between instances.
- Sessions live in memory: after an update, people sign in again.
- Emails: kept in the outbox by default. With `MIA_EMAIL_DELIVERY=strategy`, Strategy sends them, and `MIA_EMAIL_TEST_TO_ME=true` (the image's default) sends each one only to the person who approves it.
