FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare yarn@4.9.1 --activate
WORKDIR /app
COPY . .
RUN yarn install --immutable
RUN yarn workspace @app/contracts build
RUN yarn workspace @app/bff build
RUN yarn workspaces focus --production @app/bff

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/src/bff/dist ./dist
COPY --from=builder /app/src/bff/package.json ./
EXPOSE 3006
CMD ["node", "dist/main"]
