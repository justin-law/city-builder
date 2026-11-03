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
CMD ["node", "--import", "tsx", "server/main.ts"]
