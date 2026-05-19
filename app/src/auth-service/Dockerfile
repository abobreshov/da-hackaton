FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare yarn@4.9.1 --activate
WORKDIR /app
# Build context is the yarn workspace root (app/). Copy the whole tree so
# workspace: protocol deps (@app/contracts) resolve.
COPY . .
RUN yarn install --immutable
RUN yarn workspace @app/contracts build
RUN yarn workspace @app/auth-service build
# Prune to production deps for this workspace only.
RUN yarn workspaces focus --production @app/auth-service

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src/auth-service/dist ./dist
COPY --from=builder /app/src/auth-service/package.json ./
EXPOSE 3003 4003
CMD ["node", "dist/main"]
