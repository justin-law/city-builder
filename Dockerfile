# The game server: builds the browser game and serves it, with the shared region, on one port.
FROM node:24-slim
# (Debian, so glibc: DuckDB's prebuilt binary needs it. Its S3 and HTTPS reads need the CA certificates the slim image leaves out.)
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
# DuckDB's extensions for reading Overture (server/terrain/overture.ts), into ~/.duckdb now rather than downloaded by every new
# container. If this can't reach them, the first survey downloads them, and if that fails too the water comes from Overpass.
RUN node --input-type=module -e "import { DuckDBInstance } from '@duckdb/node-api'; const c = await (await DuckDBInstance.create(':memory:')).connect(); await c.run('INSTALL httpfs; INSTALL spatial;'); console.log('DuckDB extensions installed');" || echo "DuckDB extensions not installed: the server downloads them when it first needs them"
COPY . .
RUN npm run build
# The host sets PORT. The region is saved in DATA_DIR: mount a persistent volume there
# (on Railway, add a volume with the mount path /data), or the world resets on every deploy.
ENV PORT=8787 DATA_DIR=/data
EXPOSE 8787
# Run node directly (not through npm), so the stop signal reaches the server and it saves before exiting.
# Memory: each city's thread is capped at CITY_HEAP_MB (shardPool.ts), so a city that grows too big is stopped and started
# again with a line in the log, rather than the host killing the whole server without one. Past 80% of the container's limit
# (or MEMORY_MB) cities with nobody in them sleep early (front.ts).
# No --max-old-space-size here: it is V8's for the whole process and wins over every city thread's own limit. With 256 here,
# each city was held to 470 MB whatever CITY_HEAP_MB said, and New York, past that a few seconds after each start, stayed
# down from 2026-11-14 to 2026-11-17 (tests/heapLimit.test.ts).
CMD ["node", "--import", "tsx", "server/main.ts"]
