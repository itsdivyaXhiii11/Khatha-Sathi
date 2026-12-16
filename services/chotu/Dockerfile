# Chotu local companion service (Groq chat + Gnani STT/TTS + ECAPA voice check).
# Build:  docker build -t chotu-service services/chotu
# Run:    docker run -p 8790:8790 --env-file .local/chotu/.env -e CHOTU_HOST=0.0.0.0 chotu-service
# WARNING: this service has NO auth and spends your Groq/Gnani keys.
# Do not expose it publicly without a proxy/auth in front. Local/LAN use only
# until an auth layer exists.
FROM python:3.12-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./services/chotu

ENV CHOTU_HOST=0.0.0.0 CHOTU_PORT=8790 CHOTU_DATA_DIR=/data/chotu
VOLUME /data
EXPOSE 8790
CMD ["sh", "-c", "mkdir -p $CHOTU_DATA_DIR && exec python -m uvicorn services.chotu.server:app --host $CHOTU_HOST --port $CHOTU_PORT --app-dir /srv"]
