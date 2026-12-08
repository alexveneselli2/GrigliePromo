# A MIA app in one container, one instance, ready to run (kit v0.5.2, docker-deploy skill). See DEPLOY.md.
# Copy this file to the app's root with docker-entrypoint.sh, .dockerignore, deploy.sh and package.sh.
# Inside the image: the code, its dependencies, every setting that is not a secret, and the data folder's starting
# files the app lists in SEED_FILES (from var/, when the build folder has them).
# Never inside: the secrets, ANTHROPIC_API_KEY and DATABASE_URL. They come from an env file at run time
# (docker run --env-file), never from the image or git (rule 3); .dockerignore leaves out every env file.
FROM node:22-slim

WORKDIR /app

# Dependencies first, so a code change does not reinstall them. tsx (a dev dependency) runs the TypeScript sources.
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force

COPY . .

# The data folder's starting files: the app's list, names of files in var/ separated by spaces (none: ""), such as
# "prefs.json" (each person's preferences, src/web/prefs.ts). Add one "!var/<name>" line per file to .dockerignore;
# package.sh reads this line.
# They move to seed/, and at every start the entrypoint copies to /data only those that /data does not have yet, so an
# update never overwrites the app's own files. Nothing else of var/ is in the image.
ARG SEED_FILES=""
RUN mkdir -p seed /data \
 && for f in $SEED_FILES; do if [ -f "var/$f" ]; then mv "var/$f" seed/; fi; done \
 && rm -rf var \
 && chmod 0755 docker-entrypoint.sh \
 && chown node:node /data
USER node

# The settings, none of them a secret; the env file may change any of them. Two ways to run (DEPLOY.md):
# - on the computer whose browser signs in, with no PUBLIC_URL: the callback is http://127.0.0.1:<PORT>/, which
#   Strategy accepts with no administrator (F-016, F-017); MIA_LISTEN_HOST lets `-p 127.0.0.1:...` reach it (F-152);
# - hosted behind the organisation's proxy, with PUBLIC_URL (D-007): the callback an administrator allowed.
# Emails stay in the outbox (simulated); with MIA_EMAIL_DELIVERY=strategy they go only to whoever approves them.
# The Strategy environment: set it here for the app, or in the env file:
# ENV STRATEGY_BASE_URL=https://<your Strategy environment>
ENV PORT=3000 \
    MIA_LISTEN_HOST=0.0.0.0 \
    MIA_DATA_DIR=/data \
    MIA_EMAIL_DELIVERY=simulated \
    MIA_EMAIL_TEST_TO_ME=true
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
