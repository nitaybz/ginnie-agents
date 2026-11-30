# ginnie-agents — Isolated container for running agents via the Claude Agent SDK
# Auth: Claude Code Max subscription (CLAUDE_CODE_OAUTH_TOKEN, no API key needed)

FROM node:22-slim

# Install system tools agents commonly need
RUN apt-get update && apt-get install -y --no-install-recommends \
    curl \
    jq \
    git \
    ca-certificates \
    python3 \
    poppler-utils \
    tesseract-ocr \
    tesseract-ocr-heb \
    tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

# Supabase CLI — agents use this for read-only DB queries via their own PAT.
# The npm package refuses global install, so pull the Linux binary directly.
ARG SUPABASE_CLI_VERSION=2.90.0
RUN ARCH=$(dpkg --print-architecture) \
 && case "$ARCH" in \
      amd64) SUPA_ARCH=amd64 ;; \
      arm64) SUPA_ARCH=arm64 ;; \
      *) echo "Unsupported arch $ARCH" && exit 1 ;; \
    esac \
 && curl -fsSL "https://github.com/supabase/cli/releases/download/v${SUPABASE_CLI_VERSION}/supabase_linux_${SUPA_ARCH}.tar.gz" \
    | tar -xz -C /usr/local/bin supabase \
 && supabase --version

# Create app directory for the SDK runner
RUN mkdir -p /app && chown node:node /app
WORKDIR /app

# Install the Claude Agent SDK at the exact version in docker/package.json
# (mid-run messages depend on it; see ARCHITECTURE.md for how to move the pin).
COPY docker/package.json docker/package-lock.json /app/
RUN npm ci --omit=dev

# Copy entrypoint
COPY docker/entrypoint.mjs /app/entrypoint.mjs
COPY docker/prompt-skills.mjs /app/prompt-skills.mjs
COPY docker/limit-detect.mjs /app/limit-detect.mjs
COPY docker/run-policy.mjs /app/run-policy.mjs
COPY docker/tool-servers.mjs /app/tool-servers.mjs
COPY docker/tool-server-headers.mjs /app/tool-server-headers.mjs
COPY docker/midrun.mjs /app/midrun.mjs
COPY docker/activity.mjs /app/activity.mjs

# Create workspace and Claude config dirs
RUN mkdir -p /workspace /home/node/.claude && chown -R node:node /workspace /home/node/.claude

USER node
WORKDIR /workspace

ENTRYPOINT ["node", "/app/entrypoint.mjs"]
