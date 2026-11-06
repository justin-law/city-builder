# The game server: builds the browser game and serves it, with the shared region, on one port.
FROM node:24-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
# The host sets PORT. The region is saved in DATA_DIR: mount a persistent volume there
# (on Railway, add a volume with the mount path /data), or the world resets on every deploy.
ENV PORT=8787 DATA_DIR=/data
EXPOSE 8787
# Run node directly (not through npm), so the stop signal reaches the server and it saves before exiting.
# Memory: the front's own heap is capped here, and each city's thread at CITY_HEAP_MB (shardPool.ts), so a city that grows
# too big is stopped and started again with a line in the log, rather than the host killing the whole server without one.
# Past 80% of the container's limit (or MEMORY_MB) cities with nobody in them sleep early (front.ts).
CMD ["node", "--max-old-space-size=256", "--import", "tsx", "server/main.ts"]
