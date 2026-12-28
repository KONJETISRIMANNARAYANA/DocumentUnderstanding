FROM node:24-bookworm-slim AS web
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY public ./public
COPY index.html vite.config.js ./
RUN VITE_API_BASE_URL=/api/v1 npm run build

FROM python:3.12-slim-bookworm
WORKDIR /app
ENV ENVIRONMENT=production PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CORS_ORIGINS=[]
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
# Only the interactive extractor is needed. Avoid the optional Docling/torch stack.
RUN grep -vE '^(docling|pytest|ruff)' requirements.txt > runtime-requirements.txt && pip install --no-cache-dir -r runtime-requirements.txt
COPY backend ./backend
COPY eval ./eval
COPY data ./data
COPY --from=web /build/dist ./dist
COPY hosted.py ./
RUN mkdir -p data/uploads && chown 10001:10001 data/uploads
USER 10001
CMD ["sh", "-c", "exec python -m uvicorn hosted:app --host 0.0.0.0 --port ${PORT:-10000}"]
