import ipaddress, re, shutil, socket, tempfile
from pathlib import Path
from urllib.parse import urlparse
import yt_dlp
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from app.douyin import parse_douyin, download_douyin

ROOT=Path(__file__).resolve().parent
app=FastAPI(title="ZH Media Tool",version="3.0.0")
class LinkIn(BaseModel):
    url:str=Field(min_length=8,max_length=4096)

def extract_url(raw):
    candidates=re.findall(r"https?://[^\s<>\"']+",raw.strip(),flags=re.I)
    cleaned=[x.rstrip("，。；：！？、）》】」』,.;!?") for x in candidates]
    if not cleaned and raw.strip().lower().startswith(("http://","https://")): cleaned=[raw.strip()]
    if not cleaned: raise HTTPException(400,"没有识别到链接，请粘贴完整分享文案或网址。")
    return next((x for x in cleaned if (urlparse(x).hostname or "").lower().endswith("douyin.com")),cleaned[0])

def checked_url(raw):
    url=extract_url(raw);u=urlparse(url)
    if u.scheme not in ("http","https") or not u.hostname: raise HTTPException(400,"请输入有效网址")
    host=u.hostname.lower()
    if host=="localhost" or host.endswith((".local",".internal")): raise HTTPException(400,"不允许访问本地或内网地址")
    try:
        for item in socket.getaddrinfo(host,None):
            if not ipaddress.ip_address(item[4][0]).is_global: raise HTTPException(400,"不允许访问本地或内网地址")
    except socket.gaierror: raise HTTPException(400,"无法识别链接域名")
    return url

def is_douyin(url):
    host=(urlparse(url).hostname or "").lower()
    return host=="douyin.com" or host.endswith(".douyin.com")

@app.get("/",include_in_schema=False)
def home(): return FileResponse(ROOT/"static"/"index.html")
@app.get("/health")
def health(): return {"ok":True,"version":"3.0.0"}

@app.post("/api/parse")
def parse(body:LinkIn):
    url=checked_url(body.url)
    try:
        if is_douyin(url): return parse_douyin(url)
        with yt_dlp.YoutubeDL({"quiet":True,"no_warnings":True,"noplaylist":True,"skip_download":True,"socket_timeout":25,"retries":1,"extractor_retries":1}) as ydl:
            info=ydl.extract_info(url,download=False)
        if not info: raise RuntimeError("没有获取到媒体信息")
        formats=[]
        for f in info.get("formats") or []:
            if not f.get("url") or f.get("vcodec") in (None,"none"): continue
            formats.append({"format_id":str(f.get("format_id","")),"height":f.get("height"),"width":f.get("width"),
                "fps":f.get("fps"),"ext":f.get("ext") or "mp4","filesize":f.get("filesize") or f.get("filesize_approx"),
                "has_audio":f.get("acodec") not in (None,"none"),"note":f.get("format_note") or ""})
        formats.sort(key=lambda x:((x["height"] or 0),bool(x["has_audio"]),x["filesize"] or 0),reverse=True)
        return {"platform":"yt-dlp","type":"video","title":info.get("title") or "公开视频","duration":info.get("duration"),
            "thumbnail":info.get("thumbnail"),"uploader":info.get("uploader"),"formats":formats[:40],"items":[],
            "source_note":"平台当前提供的媒体版本，不保证是上传前原始母版。"}
    except HTTPException: raise
    except Exception as exc:
        msg=str(exc)[:220]
        if is_douyin(url): raise HTTPException(422,"抖音解析失败："+msg)
        raise HTTPException(422,"暂时无法解析。内容可能需要登录、付费权限，或平台当前不支持。")

@app.post("/api/download")
def download(body:LinkIn,format_id:str=Query(default="best",max_length=80)):
    url=checked_url(body.url);tmp=Path(tempfile.mkdtemp(prefix="zhmedia-"))
    try:
        if is_douyin(url):
            target,filename,media_type=download_douyin(url,format_id,str(tmp))
        else:
            fmt=format_id if re.fullmatch(r"[A-Za-z0-9_+./-]{1,80}",format_id) else "best"
            yfmt=(fmt+"+bestaudio/best") if fmt!="best" else "best"
            opts={"quiet":True,"no_warnings":True,"noplaylist":True,"outtmpl":str(tmp/"%(title).100B [%(id)s].%(ext)s"),
                "format":yfmt,"merge_output_format":"mp4","socket_timeout":45,"retries":2,"overwrites":True}
            with yt_dlp.YoutubeDL(opts) as ydl: ydl.download([url])
            found=[p for p in tmp.iterdir() if p.is_file() and p.stat().st_size>0]
            if not found: raise RuntimeError("下载结果为空")
            target=max(found,key=lambda p:p.stat().st_size);filename=target.name;media_type="application/octet-stream"
        return FileResponse(target,filename=filename,media_type=media_type,background=BackgroundTask(shutil.rmtree,tmp,ignore_errors=True))
    except HTTPException:
        shutil.rmtree(tmp,ignore_errors=True);raise
    except Exception as exc:
        shutil.rmtree(tmp,ignore_errors=True)
        raise HTTPException(422,"下载失败："+str(exc)[:220])

app.mount("/static",StaticFiles(directory=ROOT/"static"),name="static")
