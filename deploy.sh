#!/bin/sh
# Griglie Promo: installazione e aggiornamento con un comando (docker-deploy skill del kit v0.5.2, più il Postgres
# dell'app). Si lancia dalla cartella estratta dal pacchetto. Vedi DEPLOY.md.
#   ./deploy.sh              installa, o aggiorna a questa versione (il database e i suoi dati restano)
#   ./deploy.sh --demo       l'app sui dati di prova, senza Strategy: http://127.0.0.1:3001 sul server
#   ./deploy.sh --status     stato dei container e righe nel database
#   ./deploy.sh --rollback   torna alla versione dell'app di prima
#   ./deploy.sh --reset-db   CANCELLA il database e lo ricrea con i dati di test (chiede conferma)
# Impostazioni facoltative, come variabili d'ambiente:
#   DEPLOY_ENV_FILE    il file con STRATEGY_BASE_URL, ANTHROPIC_API_KEY, PUBLIC_URL (default ~/griglie-promo.env)
#   DEPLOY_PUBLISH     -p di docker per l'app (default 127.0.0.1:3000:3000; 3000:3000 dietro un proxy); la porta
#                      interna segue quella esterna
#   DEPLOY_DB_PUBLISH  -p di docker per Postgres (default 127.0.0.1:5433:5432: solo dal server stesso)
set -eu
cd "$(dirname "$0")"

# --- I valori dell'app
APP=griglie-promo
VOLUME="$APP-data"                                   # la cartella dati dell'app (approvazioni, audit)
ENV_FILE="${DEPLOY_ENV_FILE:-$HOME/$APP.env}"
PUBLISH="${DEPLOY_PUBLISH:-127.0.0.1:3000:3000}"
NET="$APP-net"                                       # la rete privata tra app e database
DB="$APP-db"                                         # il container Postgres
DB_VOLUME="$APP-pgdata"                              # i dati di Postgres: sopravvivono agli aggiornamenti
DB_ENV="$HOME/$APP-db.env"                           # password di Postgres, generate qui alla prima installazione
DBURL_ENV="$HOME/$APP-dburl.env"                     # DATABASE_URL dell'app, generato insieme
DB_PUBLISH="${DEPLOY_DB_PUBLISH:-127.0.0.1:5433:5432}"
DEMO="$APP-demo"
DEMO_PUBLISH="127.0.0.1:3001:3001"                 # stessa porta dentro e fuori: l'app costruisce i suoi indirizzi dalla sua
# ---

IMAGE="$APP"
VERSION="$(cat VERSION 2>/dev/null || echo unversioned)"
HOST_PORT="$(echo "$PUBLISH" | awk -F: '{print $(NF-1)}')"
# La porta dentro il container è sempre quella fuori: senza PUBLIC_URL il login torna su http://127.0.0.1:<PORT>/, e
# l'app costruisce quell'indirizzo dalla sua porta. 127.0.0.1:3010:3000 diventa 127.0.0.1:3010:3010 con PORT=3010 (F-253)
PUBLISH="$(echo "$PUBLISH" | awk -F: -v p="$HOST_PORT" '{ out = ""; for (i = 1; i < NF - 1; i++) out = out $i ":"; print out p ":" p }')"
MODE="${1:-}"

say() { printf '%s\n' "$*"; }
fail() { printf 'deploy: %s\n' "$*" >&2; exit 1; }
exists() { docker container inspect "$1" >/dev/null 2>&1; }
secret() { od -An -N24 -tx1 /dev/urandom | tr -d ' \n'; }

command -v docker >/dev/null 2>&1 || fail "docker non è installato, o non è nel PATH."
docker info >/dev/null 2>&1 || fail "docker non è attivo, o questo utente non può usarlo (sudo usermod -aG docker \$USER, poi rientra)."

# Healthy entro circa 90 s, o il motivo per cui non lo è
healthy() {
  i=0
  while [ "$i" -lt 45 ]; do
    state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$1" 2>/dev/null || echo gone)"
    case "$state" in
      "running healthy") return 0 ;;
      *unhealthy*|restarting*|exited*|dead*|gone) return 1 ;;
    esac
    sleep 2
    i=$((i + 1))
  done
  return 1
}

build_app() {
  say "Costruisco l'immagine di $APP $VERSION (qualche minuto la prima volta)..."
  if ! docker build --label "mia.app=$APP" -t "$IMAGE:$VERSION" -t "$IMAGE:latest" . >build.log 2>&1; then
    tail -n 30 build.log >&2
    fail "la build è fallita; build.log in questa cartella ha tutto l'output. La versione attiva non è stata toccata."
  fi
}

# --- Il database: la rete, le password (una volta), l'immagine, il container. Un aggiornamento non lo tocca.
ensure_db() {
  docker network inspect "$NET" >/dev/null 2>&1 || docker network create "$NET" >/dev/null
  if [ ! -f "$DB_ENV" ]; then
    umask 077
    pg="$(secret)"
    app="$(secret)"
    printf 'POSTGRES_PASSWORD=%s\nAPP_DB_PASSWORD=%s\n' "$pg" "$app" >"$DB_ENV"
    printf 'DATABASE_URL=postgresql://griglie_app:%s@%s:5432/griglie\n' "$app" "$DB" >"$DBURL_ENV"
    umask 022
    say "Password del database generate in $DB_ENV e $DBURL_ENV (solo per questo utente)."
  fi
  [ -f "$DBURL_ENV" ] || fail "manca $DBURL_ENV ma esiste $DB_ENV: ricrealo o usa ./deploy.sh --reset-db."
  if exists "$DB"; then
    [ "$(docker inspect -f '{{.State.Running}}' "$DB")" = true ] || docker start "$DB" >/dev/null
    say "Database $DB già presente: dati conservati."
  else
    say "Creo il database $DB con i dati di test..."
    docker build --label "mia.app=$APP" -t "$DB:$VERSION" -t "$DB:latest" db >build-db.log 2>&1 || { tail -n 30 build-db.log >&2; fail "la build del database è fallita (build-db.log)."; }
    docker run -d --name "$DB" --restart unless-stopped --network "$NET" -p "$DB_PUBLISH" \
      --env-file "$DB_ENV" -v "$DB_VOLUME:/var/lib/postgresql/data" "$DB:$VERSION" >/dev/null
  fi
  i=0
  until docker exec "$DB" pg_isready -U postgres -d griglie >/dev/null 2>&1 && docker exec "$DB" psql -U postgres -d griglie -Atc "select 1 from griglie.promo limit 1" >/dev/null 2>&1; do
    i=$((i + 1))
    [ "$i" -lt 60 ] || { docker logs --tail 30 "$DB" >&2; fail "il database non risponde (le righe sopra sono il suo log)."; }
    sleep 2
  done
}

status() {
  for c in "$APP" "$DB" "$DEMO"; do
    if exists "$c"; then
      say "$c: $(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$c") ($(docker inspect -f '{{.Config.Image}}' "$c"))"
    else
      say "$c: non installato"
    fi
  done
  if exists "$DB"; then
    say "Righe nel database:"
    docker exec "$DB" psql -U postgres -d griglie -At -F ' ' -c "
      select 'promo', count(*) from griglie.promo union all
      select 'famiglia', count(*) from griglie.famiglia union all
      select 'kpi_famiglia', count(*) from griglie.kpi_famiglia union all
      select 'spazi', count(*) from griglie.spazi union all
      select 'reparto_spazi', count(*) from griglie.reparto_spazi union all
      select 'griglia_versione', count(*) from griglie.griglia_versione" | sed 's/^/  /'
  fi
}

case "$MODE" in
  --status) status; exit 0 ;;

  --demo)
    build_app
    docker rm -f "$DEMO" >/dev/null 2>&1 || true
    docker tag "$IMAGE:$VERSION" "$IMAGE:demo"
    docker run -d --name "$DEMO" --restart unless-stopped -p "$DEMO_PUBLISH" -e HARNESS_HOST=0.0.0.0 -e HARNESS_PORT=3001 -e PORT=3001 \
      --entrypoint node "$IMAGE:demo" --import tsx harness/start.ts >/dev/null
    if healthy "$DEMO"; then
      say "Demo attiva sui dati di prova, senza Strategy: http://127.0.0.1:3001/harness/login (dal server, o con il tunnel SSH)."
      say "Per fermarla: docker rm -f $DEMO"
      exit 0
    fi
    docker logs --tail 20 "$DEMO" 2>&1
    fail "la demo non è partita; le righe sopra sono il suo log."
    ;;

  --reset-db)
    printf 'Cancello il database %s e TUTTE le griglie salvate, poi lo ricreo con i dati di test. Scrivi SI per confermare: ' "$DB"
    read -r answer
    [ "$answer" = SI ] || fail "annullato."
    docker rm -f "$DB" >/dev/null 2>&1 || true
    docker volume rm "$DB_VOLUME" >/dev/null 2>&1 || true
    rm -f "$DB_ENV" "$DBURL_ENV"
    ensure_db
    if exists "$APP"; then
      say "Riavvio $APP con la nuova password del database..."
      MODE=""
    else
      status
      exit 0
    fi
    ;;

  --rollback)
    docker image inspect "$IMAGE:previous" >/dev/null 2>&1 || fail "non c'è una versione precedente."
    ;;

  "") ;;
  *) fail "opzione sconosciuta: $MODE (usa --demo, --status, --rollback o --reset-db)." ;;
esac

# --- L'app (installazione, aggiornamento, rollback)
[ -f "$ENV_FILE" ] || fail "manca $ENV_FILE: crealo come dice DEPLOY.md (almeno STRATEGY_BASE_URL), oppure prova prima ./deploy.sh --demo."
grep -q '^STRATEGY_BASE_URL=https://' "$ENV_FILE" || fail "in $ENV_FILE manca la riga STRATEGY_BASE_URL=https://... (l'ambiente Strategy di Dimar)."
grep -Eq '^STRATEGY_BASE_URL=https://[^/[:space:]]+$' "$ENV_FILE" || fail "in $ENV_FILE STRATEGY_BASE_URL deve essere solo https://<host>, senza percorso e senza / finale (es. https://strategy.dimar.it)."
grep -q '^ANTHROPIC_API_KEY=.' "$ENV_FILE" || say "Nota: in $ENV_FILE non c'è ANTHROPIC_API_KEY, quindi MIA Assistant sarà spento."
grep -q '^PUBLIC_URL=https://' "$ENV_FILE" || say "Nota: in $ENV_FILE non c'è PUBLIC_URL: il login funziona solo su http://127.0.0.1:$HOST_PORT (tunnel SSH)."

ensure_db

start() {
  # DBURL_ENV prima di ENV_FILE: un DATABASE_URL scritto a mano in ENV_FILE vince
  docker run -d --name "$APP" --restart unless-stopped --network "$NET" -p "$PUBLISH" \
    --env-file "$DBURL_ENV" --env-file "$ENV_FILE" -e PORT="$HOST_PORT" -v "$VOLUME:/data" "$1" >/dev/null
}
# La versione in uso ha sempre un nome, "current": con l'archivio immagini containerd (Docker 29) un'immagine rimasta
# senza nome, anche se un container la usa, sparisce con il prune e non si può più etichettare come "previous" (F-252)
mark_current() { docker tag "$1" "$IMAGE:current"; }

if [ "$MODE" = --rollback ]; then
  docker rm -f "$APP" >/dev/null 2>&1 || true
  start "$IMAGE:previous"
  if healthy "$APP"; then mark_current "$IMAGE:previous"; say "$APP è tornata alla versione precedente: http://127.0.0.1:$HOST_PORT"; exit 0; fi
  docker logs --tail 20 "$APP" 2>&1
  fail "la versione precedente non è partita; le righe sopra sono il suo log."
fi

# La versione in uso, per nome; un'installazione fatta prima di "current" si ritrova per ID, se c'è ancora
if exists "$APP" && ! docker image inspect "$IMAGE:current" >/dev/null 2>&1; then
  docker tag "$(docker container inspect -f '{{.Image}}' "$APP")" "$IMAGE:current" 2>/dev/null || true
fi

build_app

had_previous=no
if exists "$APP"; then
  if docker tag "$IMAGE:current" "$IMAGE:previous" 2>/dev/null; then had_previous=yes; else say "Nota: la versione in uso non ha un'immagine da conservare: niente rollback per questo aggiornamento."; fi
  docker rm -f "$APP" >/dev/null
fi

if start "$IMAGE:$VERSION" 2>start.log && healthy "$APP"; then
  mark_current "$IMAGE:$VERSION"
  for tag in $(docker image ls "$IMAGE" --format '{{.Tag}}'); do
    case "$tag" in latest|previous|current|demo|"$VERSION") ;; *) docker image rm "$IMAGE:$tag" >/dev/null 2>&1 || true ;; esac
  done
  docker image prune -f --filter "label=mia.app=$APP" >/dev/null 2>&1 || true
  say "$APP $VERSION è attiva: http://127.0.0.1:$HOST_PORT (log: docker logs $APP)."
  exit 0
fi

if exists "$APP"; then docker logs --tail 20 "$APP" 2>&1; fi
cat start.log >&2
docker rm -f "$APP" >/dev/null 2>&1 || true
if [ "$had_previous" = yes ]; then
  if start "$IMAGE:previous" 2>>start.log && healthy "$APP"; then
    mark_current "$IMAGE:previous"
    fail "$APP $VERSION non è partita (le righe sopra dicono perché). La versione di prima è di nuovo attiva: http://127.0.0.1:$HOST_PORT"
  fi
  docker rm -f "$APP" >/dev/null 2>&1 || true
  cat start.log >&2
  fail "$APP $VERSION non è partita, e nemmeno quella di prima: $APP è ferma. Le righe sopra dicono perché (di solito una porta già occupata)."
fi
fail "$APP $VERSION non è partita; le righe sopra dicono perché."
