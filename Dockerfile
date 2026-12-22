FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 APP_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg unzip ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/source
COPY zh-private-space-v1.0.1.zip /tmp/source.zip
RUN unzip -q /tmp/source.zip -d /opt && rm /tmp/source.zip
WORKDIR /opt/zh-private-space-v1.0.1
RUN python - <<'PY'
from pathlib import Path
p = Path("app/index.html")
s = p.read_text(encoding="utf-8")
old = "const data=await r.json();if(!r.ok)throw new Error(data.detail||'解析失败');"
new = """const raw=await r.text();let data;try{data=JSON.parse(raw)}catch(_){throw new Error('服务器返回了无法识别的内容，请稍后重试。')}if(!r.ok){const detail=data&&data.detail;const message=typeof detail==='string'?detail:Array.isArray(detail)?detail.map(x=>typeof x==='string'?x:(x&&x.msg)||'请求参数有误').join('；'):detail&&typeof detail==='object'?(detail.message||detail.msg||'服务器暂时无法处理请求'):'解析失败';throw new Error(message)}"""
if old not in s:
    raise SystemExit("expected frontend error handler not found; refusing unsafe patch")
p.write_text(s.replace(old, new), encoding="utf-8")
PY
RUN pip install --no-cache-dir -r requirements.txt
EXPOSE 8080
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
