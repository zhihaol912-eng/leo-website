FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg unzip ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/source
COPY zh-private-space-v1.0.1.zip /tmp/source.zip
RUN unzip -q /tmp/source.zip -d /opt && rm /tmp/source.zip
WORKDIR /opt/zh-private-space-v1.0.1
RUN pip install --no-cache-dir -r requirements.txt
ENV APP_ENV=production
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
