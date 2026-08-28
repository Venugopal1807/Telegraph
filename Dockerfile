# Portable alternative to render.yaml — same build, any container host.
FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
# Production install only: the build output needs no devDependencies at runtime.
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/app/web ./app/web
EXPOSE 8787
CMD ["node", "dist/miner/service/src/server.js"]
