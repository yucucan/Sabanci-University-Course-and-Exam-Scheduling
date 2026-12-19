FROM node:22-bookworm-slim

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /srv

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv python3-pip libgomp1 \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY prototype/requirements.txt ./prototype/
RUN python3 -m venv .venv \
  && .venv/bin/pip install --no-cache-dir -r prototype/requirements.txt

COPY . .
RUN npm run build

ENV NODE_ENV=production

EXPOSE 3000
CMD ["./node_modules/.bin/tsx", "scripts/dev.ts"]
