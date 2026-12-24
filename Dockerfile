# Multi-stage Dockerfile: builds React 19 + Tailwind v4 Web UI and serves it via FastAPI

FROM node:22-slim AS web-builder
WORKDIR /build/apps/desktop
COPY apps/desktop/package.json apps/desktop/package-lock.json ./
RUN npm ci
COPY apps/desktop/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
WORKDIR /app

COPY --from=ghcr.io/astral-sh/uv:0.6 /uv /usr/local/bin/uv

RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml uv.lock README.md ./
COPY packages/ ./packages/

RUN uv sync --frozen --no-dev

COPY --from=web-builder /build/apps/desktop/dist /app/web-dist

RUN useradd --create-home --uid 1000 memcanvas \
    && mkdir -p /data/workspace \
    && chown -R memcanvas:memcanvas /app /data

USER memcanvas

ENV MEMCANVAS_WEB_DIST=/app/web-dist
ENV MEMCANVAS_WORKSPACES_ROOT=/data
ENV PYTHONUNBUFFERED=1
# Binding to 0.0.0.0 requires MEMCANVAS_AUTH_TOKEN unless explicitly opted out
# (e.g. docker-compose.yml sets MEMCANVAS_ALLOW_INSECURE_NO_AUTH=1 for loopback-only ports).
ENV MEMCANVAS_ALLOW_INSECURE_NO_AUTH=0

EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=3)"

CMD ["/app/.venv/bin/memcanvas-server", "--host", "0.0.0.0", "--port", "8765", "--workspace", "/data/workspace", "--web-dist", "/app/web-dist"]
