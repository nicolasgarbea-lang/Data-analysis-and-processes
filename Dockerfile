# Multi-stage build: React frontend (Bun) + Python FastAPI backend (LightGBM + HiGHS)
FROM oven/bun:1-slim AS web-builder
WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN bun run build

FROM python:3.11-slim AS runtime
WORKDIR /app

# LightGBM requires libgomp1 (OpenMP runtime)
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend code, config, models, processed data, reports, docs, and built frontend
COPY config.yaml ./
COPY api/ ./api/
COPY src/ ./src/
COPY models/ ./models/
COPY data/processed/ ./data/processed/
COPY data/manual/ ./data/manual/
COPY reports/ ./reports/
COPY docs/ ./docs/
COPY --from=web-builder /app/web/dist ./web/dist

# Hugging Face Spaces runs containers as UID 1000; ensure live cache/log dir is writable
RUN mkdir -p /app/data/live && chmod -R 777 /app/data/live

ENV PYTHONUNBUFFERED=1
ENV PORT=7860
EXPOSE 7860

CMD ["sh", "-c", "uvicorn api.server:app --host 0.0.0.0 --port ${PORT:-7860}"]
