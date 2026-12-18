# Moida DB 이미지: Postgres 17 + pg_bigm(한국어 키워드 검색). pgvector는 쓰는 표가 없어 뺐다 (2026-12-18)
FROM postgres:17

ARG PG_MAJOR=17
ARG PG_BIGM_VERSION=1.2-20250903

# libicu-dev: Postgres 17 헤더(pg_locale.h)가 unicode/ucol.h를 읽는다. 예전엔 postgresql-server-dev가 끌고 왔지만
# 2026-12에 새로 받은 베이스 이미지에서 빠져 pg_bigm 빌드가 깨졌다. 빌드할 때만 깔고 아래에서 지운다 (런타임 libicu는 postgres가 쥔다)
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends build-essential ca-certificates curl libicu-dev "postgresql-server-dev-${PG_MAJOR}"; \
    curl -fsSL "https://github.com/pgbigm/pg_bigm/archive/refs/tags/v${PG_BIGM_VERSION}.tar.gz" -o /tmp/pg_bigm.tar.gz; \
    mkdir -p /tmp/pg_bigm; \
    tar -xzf /tmp/pg_bigm.tar.gz -C /tmp/pg_bigm --strip-components=1; \
    make -C /tmp/pg_bigm USE_PGXS=1; \
    make -C /tmp/pg_bigm USE_PGXS=1 install; \
    rm -rf /tmp/pg_bigm /tmp/pg_bigm.tar.gz; \
    apt-get purge -y --auto-remove build-essential curl libicu-dev "postgresql-server-dev-${PG_MAJOR}"; \
    rm -rf /var/lib/apt/lists/*

# 기준 마이그레이션의 CREATE EXTENSION vector만 지나가게 하는 빈 확장 (db/vector-stub/vector.control)
COPY vector-stub/ /usr/share/postgresql/${PG_MAJOR}/extension/
