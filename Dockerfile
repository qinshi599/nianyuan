FROM node:22-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
COPY claude-ai ./claude-ai
ENV PORT=3000 DB_PATH=/data/nianyuan.db
VOLUME /data
EXPOSE 3000
CMD ["node","--no-warnings","server.js"]
