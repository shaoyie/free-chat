FROM node:24-bookworm-slim AS base
WORKDIR /app
COPY package*.json ./
FROM base AS build
RUN npm ci --no-audit
COPY index.html shared.js vite.config.js ./
COPY web web
COPY examples/cats examples/cats
RUN npm run build
FROM base
RUN npm ci --omit=dev --no-audit && npm cache clean --force
COPY --from=build /app/dist dist
COPY shared.js .
COPY server server
USER node
EXPOSE 3000
CMD ["node","server/index.js"]
