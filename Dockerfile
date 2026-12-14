FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY db ./db
COPY public ./public
COPY hub ./hub
COPY preview ./preview
COPY data ./data
COPY gallery ./gallery
USER node
EXPOSE 3000
CMD ["node", "src/server.js"]
