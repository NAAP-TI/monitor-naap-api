FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /preview
COPY tests/fixtures/access-panel/design/package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tests/fixtures/access-panel/design/*.html tests/fixtures/access-panel/design/*.js \
    tests/fixtures/access-panel/design/*.jsx tests/fixtures/access-panel/design/*.mjs \
    tests/fixtures/access-panel/design/*.css ./
RUN npm run build

FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
WORKDIR /lab
COPY --from=build /preview/dist/ ./preview/
COPY tests/local-lab/fixtures.mjs tests/local-lab/gateway.mjs ./
USER 10001:10001
CMD ["node", "fixtures.mjs"]
