FROM node:22-alpine AS builder
RUN corepack enable && corepack prepare yarn@4.9.1 --activate
WORKDIR /app
COPY . .
RUN yarn install --immutable
RUN yarn workspace @app/contracts build
RUN yarn workspace @app/frontend build

FROM nginx:alpine
COPY --from=builder /app/src/frontend/dist /usr/share/nginx/html
COPY src/frontend/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 3007
