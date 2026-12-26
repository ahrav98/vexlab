FROM node:24-alpine

WORKDIR /app

# Install dependencies from the lockfile first so Docker can reuse this layer.
COPY package*.json ./
RUN npm ci

# Copy the app and build the browser files into dist/.
COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
# Keep live sync accounts and workspaces in a Docker volume so they survive a new container.
ENV VEX_SYNC_DATA_DIR=/app/.data/sync
VOLUME ["/app/.data/sync"]
EXPOSE 3000

# Serve dist/ and /api/ai/* with the built-in Node server.
CMD ["npm", "start"]
