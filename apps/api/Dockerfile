# Montra API and Node job worker. Same image, different command:
#   API (default):  node dist/main.js
#   Worker:         node dist/worker-main.js
#   Migrations:     node node_modules/@montra/db/dist/cli.js migrate   (needs DATABASE_ADMIN_URL or DATABASE_ADMIN_URL_FILE)
#   Key moves:      node dist/crypto-cli.js rewrap                     (ADR-0050 §3, docs/runbooks/key-wrapping.md)
# Build from the repository root:
#   docker build -f apps/api/Dockerfile -t montra/api .
FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS build
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
# `--filter .` keeps the root dev dependencies (TypeScript) available to the package builds.
RUN pnpm install --frozen-lockfile --filter "@montra/api..." --filter .
RUN pnpm --filter "@montra/api..." run build
# Reinstall without the root tooling, from the same lockfile. `pnpm deploy --legacy` resolves versions afresh, so
# the image could differ from what CI tested. Invoice PDFs use two weights of each Noto font, and one of the Chinese
# (ADR-0032): the other weights and the preview images are dropped, about 100 MB.
RUN rm -rf node_modules apps/api/node_modules packages/*/node_modules \
 && pnpm install --frozen-lockfile --prod --filter "@montra/api..." \
 && find node_modules/.pnpm -path '*@expo-google-fonts*' -type f \
      \( -name '*.png' -o -name '*.ttf' ! -name '*_400Regular.ttf' ! -name '*_700Bold.ttf' -o -name 'NotoSansSC_700Bold.ttf' \) \
      -delete \
 && rm -rf apps/api/src apps/api/test apps/api/tsconfig*.json apps/api/vitest.config.ts \
    packages/*/src packages/*/test packages/*/tsconfig*.json packages/*/vitest.config.ts \
 && test -f apps/api/dist/main.js \
 && test -f apps/api/dist/worker-main.js \
 && test -f apps/api/dist/crypto-cli.js \
 && test -f packages/db/dist/cli.js \
 && test -d packages/db/migrations

FROM node:22-bookworm-slim@sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
# The base image still has apt 2.6.1 (CVE-2026-109518, fixed in 2.6.2), Linux-PAM 1.5.2-6+deb12u2 (CVE-2025-6020, fixed
# in deb12u3), zstd 1.5.4+dfsg2-5 (CVE-2026-124851) and zlib 1:1.2.13.dfsg-1 (CVE-2026-85091), both fixed in +deb12u1.
# Also util-linux 2.38.1-5+deb12u3 (CVE-2026-53613, fixed in deb12u4) and glibc 2.36-9+deb12u14 (CVE-2026-136270,
# fixed in deb12u15).
# Nothing here runs apt or PAM, but they ship in the image. Delete this once the base image has the fixes.
RUN apt-get update \
 && apt-get install -y --no-install-recommends --only-upgrade apt libapt-pkg6.0 libpam-modules libpam-modules-bin \
    libpam-runtime libpam0g libzstd1 zlib1g \
    bsdutils libblkid1 libmount1 libsmartcols1 libuuid1 mount util-linux libc-bin libc6 \
 && rm -rf /var/lib/apt/lists/*
# npm, npx, corepack and yarn are not used at runtime. Removing them also removes their dependencies from image scans.
# Aurora requires TLS and its CA is not in Node's trust store. Create the directory first: with --chmod, ADD gives any
# parent directory it has to create the same mode, which locks non-root users out of /etc/ssl.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* \
 && install -d -m 755 /etc/ssl/certs
# When AWS changes this bundle the build fails on the checksum, on purpose: check the new one came from AWS, then update it here
# and in the other Dockerfiles that download it.
ADD --chmod=644 --checksum=sha256:90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
WORKDIR /app
COPY --from=build --chown=node:node /repo ./
WORKDIR /app/apps/api
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]
