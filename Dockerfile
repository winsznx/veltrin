FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
RUN npm install --global pnpm@10.34.10
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
# Only the API, the worker and the packages they use. The web app and the scripts' tools stay out.
RUN pnpm install --frozen-lockfile --prod --filter @veltrin/api... --filter @veltrin/worker...
USER node
