# Moida DB 이미지: Postgres 17 + pgvector(의미 검색) + pg_bigm(한국어 키워드 검색)
FROM pgvector/pgvector:pg17

ARG PG_MAJOR=17
ARG PG_BIGM_VERSION=1.2-20250903
# pg_bigm 소스는 저장소에 둔다 (2026-12-18): 빌드할 때 GitHub에 닿지 않게. 회사망처럼 GitHub 내려받기가 막힌 곳에서도 빌드된다.
# 태그 v1.2-20250903(커밋 735dceba)을 git archive로 묶은 것이고, 판을 올릴 때는 파일 · 아래 sha256 · ARG를 함께 바꾼다
ARG PG_BIGM_SHA256=17047593a2a765e2ccc03c0ce083b5bb4f050d0b81e78e742bf9b1f8d2a0acad
COPY pg_bigm-${PG_BIGM_VERSION}.tar.gz /tmp/pg_bigm.tar.gz

# libicu-dev: Postgres 17 헤더(pg_locale.h)가 unicode/ucol.h를 읽는다. 예전엔 postgresql-server-dev가 끌고 왔지만
# 2026-12에 새로 받은 베이스 이미지에서 빠져 pg_bigm 빌드가 깨졌다. 빌드할 때만 깔고 아래에서 지운다 (런타임 libicu는 postgres가 쥔다)
RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends build-essential libicu-dev "postgresql-server-dev-${PG_MAJOR}"; \
    echo "${PG_BIGM_SHA256}  /tmp/pg_bigm.tar.gz" | sha256sum -c -; \
    mkdir -p /tmp/pg_bigm; \
    tar -xzf /tmp/pg_bigm.tar.gz -C /tmp/pg_bigm --strip-components=1; \
    make -C /tmp/pg_bigm USE_PGXS=1; \
    make -C /tmp/pg_bigm USE_PGXS=1 install; \
    rm -rf /tmp/pg_bigm /tmp/pg_bigm.tar.gz; \
    apt-get purge -y --auto-remove build-essential libicu-dev "postgresql-server-dev-${PG_MAJOR}"; \
    rm -rf /var/lib/apt/lists/*
