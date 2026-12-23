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
EXPOSE 3000

# Serve dist/ and /api/ai/* with the built-in Node server.
CMD ["npm", "start"]
