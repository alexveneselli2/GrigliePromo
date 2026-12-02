# NSIS (makensis) for building the Windows installer on a Mac without it (scripts/portable.ts): Debian's own package,
# with the Windows stubs and plugins built by the distribution. Built once as the local image mia-nsis.
FROM debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends nsis \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
ENTRYPOINT ["makensis"]
