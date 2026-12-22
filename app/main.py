import ipaddress, json, re, shutil, socket, tempfile
from pathlib import Path
from urllib.parse import urlparse
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
import yt_dlp

ROOT=Path(__file__).resolve().parent
app=FastAPI(title="ZH Media Tool",version="2.0.0")
class LinkIn(BaseModel):
    url:str=Field(min_length=8,max_length=4096)
def checked_url(raw):
    raw = raw.strip()
    # Accept a complete platform share caption and extract its embedded HTTP(S) URL.
    candidates = re.findall(r'https?://[^\s<>"\']+', raw, flags=re.I)
    if candidates:
        cleaned = [x.rstrip("，。；：！？、）》】」』,.;!?") for x in candidates]
        douyin = next((x for x in cleaned if "douyin.com" in (urlparse(x).hostname or "").lower()), None)
        raw = douyin or cleaned[0]
    u=urlparse(raw.strip())
    if u.scheme not in ("http","https") or not u.hostname: raise HTTPException(400,"请输入有效的公开视频链接")
    host=u.hostname.lower()
    if host=="localhost" or host.endswith((".local",".internal")): raise HTTPException(400,"不允许访问本地或内网地址")
    try:
        for item in socket.getaddrinfo(host,None):
            if not ipaddress.ip_address(item[4][0]).is_global: raise HTTPException(400,"不允许访问本地或内网地址")
    except socket.gaierror: raise HTTPException(400,"无法识别链接域名")
    return raw.strip()
@app.get("/",include_in_schema=False)
def home(): return FileResponse(ROOT/"static"/"index.html")
@app.get("/health")
def health(): return {"ok":True,"version":"2.0.0"}
@app.post("/api/parse")
def parse(body:LinkIn):
    url=checked_url(body.url)
    parsed=urlparse(url)
    if any(part in ("note","gallery") for part in parsed.path.split("/")):
        raise HTTPException(422,"已识别为抖音图文笔记（不是普通视频）。当前版本的视频提取器不支持该图文类型，因此不会伪装成视频下载。图文图片下载模块仍需接入并完成实测。")
    try:
        with yt_dlp.YoutubeDL({"quiet":True,"no_warnings":True,"noplaylist":True,"skip_download":True,"socket_timeout":20,"retries":1,"extractor_retries":1}) as ydl: info=ydl.extract_info(url,download=False)
    except Exception: raise HTTPException(422,"暂时无法解析该链接。请确认内容公开可访问；需要登录、会员、付费或特殊权限的内容不支持。")
    if not info: raise HTTPException(422,"没有获取到公开视频信息")
    fs=[]
    for f in info.get("formats") or []:
        if not f.get("url") or f.get("vcodec") in (None,"none"): continue
        fs.append({"format_id":str(f.get("format_id","")),"height":f.get("height"),"width":f.get("width"),"fps":f.get("fps"),"ext":f.get("ext") or "mp4","filesize":f.get("filesize") or f.get("filesize_approx"),"has_audio":f.get("acodec") not in (None,"none"),"note":f.get("format_note") or ""})
    fs.sort(key=lambda x:((x["height"] or 0),bool(x["has_audio"]),x["filesize"] or 0),reverse=True)
    return {"title":info.get("title") or "公开视频","duration":info.get("duration"),"thumbnail":info.get("thumbnail"),"uploader":info.get("uploader"),"formats":fs[:30],"source_note":"显示平台当前可提供的媒体版本；不代表上传前原始母版。"}
@app.post("/api/download")
def download(body:LinkIn,format_id:str="best"):
    url=checked_url(body.url)
    parsed=urlparse(url)
    if any(part in ("note","gallery") for part in parsed.path.split("/")):
        raise HTTPException(422,"这是抖音图文笔记，不是视频。当前图片笔记下载模块尚未接入，暂不能下载该内容。")
    tmp=Path(tempfile.mkdtemp(prefix="zhmedia-"))
    fmt=format_id if re.fullmatch(r"[A-Za-z0-9_+./-]{1,80}",format_id) else "best"
    opts={"quiet":True,"no_warnings":True,"noplaylist":True,"outtmpl":str(tmp/"%(title).100B [%(id)s].%(ext)s"),"format":fmt,"merge_output_format":"mp4","socket_timeout":30,"retries":2,"overwrites":True}
    try:
        with yt_dlp.YoutubeDL(opts) as ydl: ydl.download([url])
        candidates=[p for p in tmp.iterdir() if p.is_file() and p.stat().st_size>0]
        if not candidates: raise RuntimeError("下载结果为空")
        target=max(candidates,key=lambda p:p.stat().st_size)
        return FileResponse(target,filename=target.name,media_type="application/octet-stream",background=BackgroundTask(shutil.rmtree,tmp,ignore_errors=True))
    except Exception:
        shutil.rmtree(tmp,ignore_errors=True)
        raise HTTPException(422,"下载失败：该链接可能不支持下载、需要特殊权限，或平台暂时不可用。")
app.mount("/static",StaticFiles(directory=ROOT/"static"),name="static")
