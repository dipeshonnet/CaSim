FROM node:24-bookworm-slim AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
ENV NODE_ENV=production BIND_HOST=0.0.0.0

FROM dependencies AS hub
ARG HUB_BUILD_ID=casim-1.0.0
ENV HUB_BUILD_ID=${HUB_BUILD_ID} HUB_PORT=4100 HUB_DATABASE=/app/data/hub.sqlite
COPY lib ./lib
COPY hub ./hub
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 4100
CMD ["node", "hub/server.mjs"]

FROM dependencies AS case-base
COPY lib ./lib
COPY case-runtime ./case-runtime
RUN mkdir -p /app/data && chown node:node /app/data
USER node

FROM case-base AS rapt
ENV PORT=4101 CASE_DATABASE=/app/data/rapt.sqlite
COPY cases/rapt ./cases/rapt
EXPOSE 4101
CMD ["node", "cases/rapt/server.mjs"]

FROM case-base AS signal
ENV PORT=4102 CASE_DATABASE=/app/data/signal.sqlite
COPY cases/signal ./cases/signal
EXPOSE 4102
CMD ["node", "cases/signal/server.mjs"]
