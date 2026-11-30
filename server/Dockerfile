FROM node:22-alpine
WORKDIR /app
COPY server/package*.json server/
RUN cd server && npm ci --omit=dev
COPY server server
COPY web web
RUN mkdir -p /app/files /backups && chown -R node:node /app /backups
USER node
ENV NODE_ENV=production PORT=3000
ENV OES_FILES_DIR=/app/files
EXPOSE 3000
CMD ["node","server/src/index.js"]
