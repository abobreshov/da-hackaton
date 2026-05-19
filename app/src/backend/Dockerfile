FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare yarn@4.9.1 --activate
WORKDIR /app
COPY . .
RUN yarn install --immutable
RUN yarn workspace @app/contracts build
RUN yarn workspace @app/backend build
RUN yarn workspaces focus --production @app/backend

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src/backend/dist ./dist
COPY --from=builder /app/src/backend/package.json ./
EXPOSE 3004 4004
CMD ["node", "dist/main"]
