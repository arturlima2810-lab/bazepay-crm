FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY --chown=node:node index.html app.js ./
COPY --chown=node:node server ./server
COPY --chown=node:node scripts ./scripts
RUN mkdir -p /var/data && chown node:node /var/data
ENV PORT=3000 CRM_DB_PATH=/var/data/crm.sqlite WA_AUTH_DIR=/var/data/whatsapp
USER node
EXPOSE 3000
CMD ["node", "server/main.mjs"]
