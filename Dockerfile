FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    aria2 \
    git \
    curl \
    ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install --upgrade pip \
 && pip install -r requirements.txt

COPY config.py downloader.py widgets.py bot.py ./
RUN mkdir -p /app/downloads /app/data

HEALTHCHECK --interval=45s --timeout=8s --start-period=20s --retries=3 \
  CMD python -c "import os, pathlib; assert pathlib.Path('/proc/1/cmdline').exists() and os.getenv('BOT_TOKEN')" || exit 1

CMD ["python", "bot.py"]
