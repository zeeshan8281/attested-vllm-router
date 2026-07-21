# syntax=docker/dockerfile:1
FROM oven/bun:1.3.13 AS base
WORKDIR /app

# Install workspace deps from the root manifest so @harness-arena/shared resolves.
COPY package.json bun.lock ./
COPY shared/package.json ./shared/package.json
COPY api/package.json ./api/package.json
COPY cli/package.json ./cli/package.json
COPY worker/package.json ./worker/package.json
RUN bun install --frozen-lockfile

# Copy the workspaces the API needs.
COPY shared ./shared
COPY api ./api

WORKDIR /app/api
ENV PORT=8080
EXPOSE 8080
CMD ["bun", "run", "start"]
