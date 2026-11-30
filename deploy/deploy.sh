#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f deploy/.env ]]; then
    echo "Создайте deploy/.env на основе deploy/.env.example." >&2
    exit 1
fi
if [[ ! -s schedule.xls ]]; then
    echo "Скопируйте файл расписания в корень проекта и назовите schedule.xls." >&2
    exit 1
fi
if [[ ! -s deploy/db-root-password ]]; then
    if ! command -v openssl >/dev/null 2>&1; then
        echo "Для создания пароля MariaDB требуется openssl." >&2
        exit 1
    fi
    (umask 077 && openssl rand -hex 32 > deploy/db-root-password)
fi
chmod 600 deploy/db-root-password

compose=(docker compose --env-file deploy/.env -f deploy/compose.yml)
if ! docker info >/dev/null 2>&1; then
    compose=(sudo docker compose --env-file deploy/.env -f deploy/compose.yml)
fi

"${compose[@]}" up -d --build --remove-orphans web caddy
"${compose[@]}" ps
