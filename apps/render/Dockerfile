# Cloud render machine: Node + headless Google Chrome (for its H.264/AAC encoders).
# Built and pushed by `wrangler deploy` (see the "containers" section of apps/web/wrangler.jsonc).
FROM mcr.microsoft.com/playwright:v1.64.1-noble

WORKDIR /app
RUN npm init -y >/dev/null \
  && npm install --omit=dev playwright-core@1.64.1 \
  && npx playwright install --with-deps chrome \
  && rm -rf /root/.npm /tmp/*

COPY server.mjs ./

ENV NODE_ENV=production PORT=8080
EXPOSE 8080
USER pwuser
CMD ["node", "server.mjs"]
