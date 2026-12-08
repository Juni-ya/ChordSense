FROM node:20-bookworm-slim

# System dependencies: Python 3 + FFmpeg
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    python3-venv \
    ffmpeg \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Create Python virtual environment and install CPU PyTorch, Demucs, and yt-dlp
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir --upgrade pip \
  && /opt/venv/bin/pip install --no-cache-dir torch torchaudio --index-url https://download.pytorch.org/whl/cpu \
  && /opt/venv/bin/pip install --no-cache-dir demucs yt-dlp

ENV PATH="/opt/venv/bin:$PATH"
ENV YTDLP_PATH="/opt/venv/bin/yt-dlp"
ENV PYTHON_PATH="/opt/venv/bin/python3"

WORKDIR /app

# Install Node dependencies (including devDependencies for tsc) & build TypeScript
COPY server/package*.json ./
RUN npm ci

COPY server/tsconfig.json ./
COPY server/src ./src
COPY server/models ./models
COPY server/scripts ./scripts

RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production

EXPOSE 3001

CMD ["npm", "start"]
