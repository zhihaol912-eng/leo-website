from __future__ import annotations

import base64
import ipaddress
import json
import os
import re
import shutil
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse

import requests
import yt_dlp
from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from app.douyin_engine import parse_douyin_mature
from app.motionphoto import convert as motionphoto_convert

ROOT = Path(__file__).resolve().parent
app = FastAPI(title="ZH Media Downloader", version="4.0.0")
CACHE_TTL = 300
CACHE_MAX = 32
_CACHE: dict[str, tuple[float, dict, dict]] = {}
_CACHE_LOCK = threading.RLock()
_JOBS: dict[str, dict] = {}
_JOBS_LOCK = threading.RLock()
_JOB_TTL = 3600
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")


class LinkIn(BaseModel):
    url: str = Field(min_length=8, max_length=4096)


class BundleJobIn(LinkIn):
    selected_ids: list[str] = Field(default_factory=list, max_length=200)
    mode: str = Field(default="selected", max_length=20)


_WEB_AUTH_FAILURES: dict[str, list[float]] = {}
_WEB_AUTH_LOCK = threading.Lock()


def verify_web_download_password(encoded_password: str, request: Request) -> None:
    expected = os.getenv("WEB_DOWNLOAD_PASSWORD", "")
    if not expected:
        raise HTTPException(503, "网站下载验证尚未配置，请稍后再试。")
    try:
        supplied = base64.b64decode(encoded_password, validate=True).decode("utf-8")
    except (ValueError, UnicodeDecodeError):
        supplied = ""
    client = request.client.host if request.client else "unknown"
    now = time.time()
    with _WEB_AUTH_LOCK:
        recent = [stamp for stamp in _WEB_AUTH_FAILURES.get(client, []) if now - stamp < 600]
        if len(recent) >= 5:
            _WEB_AUTH_FAILURES[client] = recent
            raise HTTPException(429, "密码尝试次数过多，请 10 分钟后再试。")
        if not supplied or not secrets.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8")):
            recent.append(now)
            _WEB_AUTH_FAILURES[client] = recent
            raise HTTPException(403, "下载密码不正确。")
        _WEB_AUTH_FAILURES.pop(client, None)


def extract_url(raw: str) -> str:
    candidates = re.findall(r"https?://[^\s<>\"'“”‘’]+", raw.strip(), flags=re.I)
    cleaned = [x.rstrip("，。；：！？、）》】」』,.;!?") for x in candidates]
    if not cleaned and raw.strip().lower().startswith(("http://", "https://")):
        cleaned = [raw.strip()]
    if not cleaned:
        raise HTTPException(400, "没有识别到链接，请粘贴完整分享文案或网址。")
    for candidate in cleaned:
        host = (urlparse(candidate).hostname or "").lower()
        if host == "douyin.com" or host.endswith(".douyin.com"):
            return candidate
    return cleaned[0]


def checked_url(raw: str) -> str:
    url = extract_url(raw)
    u = urlparse(url)
    if u.scheme not in ("http", "https") or not u.hostname:
        raise HTTPException(400, "请输入有效网址。")
    host = u.hostname.lower()
    if host == "localhost" or host.endswith((".local", ".internal")):
        raise HTTPException(400, "不允许访问本地或内网地址。")
    try:
        for item in socket.getaddrinfo(host, None):
            if not ipaddress.ip_address(item[4][0]).is_global:
                raise HTTPException(400, "不允许访问本地或内网地址。")
    except socket.gaierror:
        raise HTTPException(400, "无法识别链接域名。")
    return url


def is_douyin(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host == "douyin.com" or host.endswith(".douyin.com")


def cache_get(url: str):
    now = time.time()
    with _CACHE_LOCK:
        entry = _CACHE.get(url)
        if not entry:
            return None
        expires, payload, private = entry
        if expires < now:
            _CACHE.pop(url, None)
            return None
        return payload, private


def cache_put(url: str, payload: dict, private: dict):
    now = time.time()
    with _CACHE_LOCK:
        expired = [k for k, v in _CACHE.items() if v[0] < now]
        for key in expired:
            _CACHE.pop(key, None)
        if len(_CACHE) >= CACHE_MAX:
            oldest = min(_CACHE, key=lambda k: _CACHE[k][0])
            _CACHE.pop(oldest, None)
        _CACHE[url] = (now + CACHE_TTL, payload, private)


def ydl_options(*, download: bool = False) -> dict:
    return {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": False,
        "skip_download": not download,
        "socket_timeout": 10 if not download else 45,
        "retries": 0 if not download else 3,
        "fragment_retries": 2,
        "extractor_retries": 0,
        "concurrent_fragment_downloads": 4,
        "format_sort": ["res", "fps", "br", "asr"],
        "format_sort_force": True,
        "http_headers": {"User-Agent": UA},
    }


def _video_formats(info: dict) -> list[dict]:
    result = []
    for f in info.get("formats") or []:
        if not f.get("url") or f.get("vcodec") in (None, "none"):
            continue
        result.append({
            "format_id": str(f.get("format_id", "")),
            "height": f.get("height"),
            "width": f.get("width"),
            "fps": f.get("fps"),
            "ext": f.get("ext") or "mp4",
            "filesize": f.get("filesize") or f.get("filesize_approx"),
            "bitrate": f.get("tbr"),
            "has_audio": f.get("acodec") not in (None, "none"),
            "note": f.get("format_note") or f.get("format") or "",
        })
    result.sort(
        key=lambda x: (
            x["height"] or 0,
            x["fps"] or 0,
            bool(x["has_audio"]),
            x["bitrate"] or 0,
            x["filesize"] or 0,
        ),
        reverse=True,
    )
    return result[:50]


def _normalize_video(info: dict, url: str, platform: str) -> tuple[dict, dict]:
    formats = _video_formats(info)
    if not formats:
        raise RuntimeError("没有提取到可用的视频轨道。")
    best_preview = next((f for f in (info.get("formats") or [])
                         if f.get("url") and f.get("vcodec") not in (None, "none")
                         and f.get("acodec") not in (None, "none")), None)
    if best_preview is None:
        best_preview = next((f for f in (info.get("formats") or [])
                             if f.get("url") and f.get("vcodec") not in (None, "none")), None)
    thumb = info.get("thumbnail")
    item = {
        "index": 0,
        "media_type": "video",
        "title": info.get("title") or "视频",
        "thumbnail": thumb,
        "preview_url": best_preview.get("url") if best_preview else None,
        "download_id": "best",
    }
    payload = {
        "platform": platform,
        "type": "video",
        "title": info.get("title") or "公开视频",
        "uploader": info.get("uploader") or "",
        "duration": info.get("duration"),
        "thumbnail": thumb,
        "formats": formats,
        "items": [item],
        "source_note": "默认优先最高可用画质；分离的视频和音频轨道会通过 FFmpeg 合并。",
    }
    private = {"kind": "yt-dlp", "source_url": url, "info": info}
    return payload, private


def _gallery_urls(url: str) -> list[str]:
    # gallery-dl is purpose-built for image galleries; -G resolves intermediary URLs.
    proc = subprocess.run(
        [sys.executable, "-m", "gallery_dl", "--quiet", "-G", url],
        capture_output=True, text=True, timeout=28, check=False,
    )
    if proc.returncode not in (0, 1):
        raise RuntimeError((proc.stderr or "gallery-dl 没有提取到图集。")[-400:])
    values = []
    for line in (proc.stdout or "").splitlines():
        value = line.strip()
        if value.startswith(("http://", "https://")) and value not in values:
            values.append(value)
        if len(values) >= 80:
            break
    if not values:
        raise RuntimeError("gallery-dl 没有返回图片资源。")
    return values


def _gallery_payload(url: str, urls: list[str], platform: str) -> tuple[dict, dict]:
    items = []
    for i, media_url in enumerate(urls):
        path = urlparse(media_url).path.lower()
        kind = "animation" if path.endswith((".gif", ".apng")) else "image"
        items.append({
            "index": i,
            "media_type": kind,
            "title": f"{'动图' if kind == 'animation' else '图片'} {i + 1}",
            "thumbnail": media_url,
            "preview_url": media_url,
            "download_id": f"gallery_{i}",
        })
    return ({
        "platform": platform,
        "type": "gallery",
        "title": "图片合集",
        "uploader": "",
        "thumbnail": urls[0],
        "formats": [],
        "items": items,
        "source_note": "图片及动图按平台返回的原始资源格式保存。",
    }, {"kind": "gallery-dl", "urls": urls})


def _parse_info(url: str):
    with yt_dlp.YoutubeDL(ydl_options()) as ydl:
        info = ydl.extract_info(url, download=False)
    if not info:
        raise RuntimeError("提取器没有返回媒体信息。")
    if info.get("_type") == "playlist" or info.get("entries"):
        entries = [x for x in (info.get("entries") or []) if x]
        video_entries = [x for x in entries if x.get("formats") or x.get("url")]
        if len(video_entries) > 1:
            # Keep the source URL for per-entry download, and present each result in source order.
            items = []
            for i, entry in enumerate(video_entries[:80]):
                fmts = _video_formats(entry)
                if not fmts:
                    continue
                preview = next((f for f in entry.get("formats", [])
                                if f.get("url") and f.get("vcodec") not in (None, "none")), None)
                items.append({
                    "index": i, "media_type": "video",
                    "title": entry.get("title") or f"视频 {i+1}",
                    "thumbnail": entry.get("thumbnail"),
                    "preview_url": preview.get("url") if preview else None,
                    "download_id": f"entry_{i}",
                })
            payload = {
                "platform": "yt-dlp", "type": "playlist",
                "title": info.get("title") or "媒体合集",
                "uploader": info.get("uploader") or "",
                "thumbnail": items[0]["thumbnail"] if items else None,
                "formats": [], "items": items,
                "source_note": "合集内容按照原始顺序排列，可左右滑动逐项查看。",
            }
            return payload, {"kind": "yt-dlp-playlist", "source_url": url, "info": info}
    return _normalize_video(info, url, "douyin" if is_douyin(url) else "yt-dlp")


def _download_yt_dlp(
    url: str,
    format_id: str,
    output_dir: Path,
    entry_index: int | None = None,
    info_cache: dict | None = None,
    progress_callback=None,
) -> Path:
    # Reuse the just-parsed extractor result so download does not re-resolve a slow page.
    if info_cache is not None:
        info = info_cache
    else:
        with yt_dlp.YoutubeDL(ydl_options()) as ydl:
            info = ydl.extract_info(url, download=False)
    entries = [x for x in (info.get("entries") or []) if x] if info.get("entries") else []
    if entry_index is not None:
        if entry_index < 0 or entry_index >= len(entries):
            raise RuntimeError("合集项目编号无效。")
        selected_info = entries[entry_index]
    else:
        selected_info = info
    formats = selected_info.get("formats") or []
    has_video = any(f.get("vcodec") not in (None, "none") for f in formats)
    if not has_video:
        raise RuntimeError("提取结果没有视频轨道，已拒绝生成只有声音的文件。")

    selector = "bestvideo*+bestaudio/best"
    if format_id and format_id != "best":
        selected = next((f for f in formats if str(f.get("format_id")) == str(format_id)), None)
        if selected and selected.get("vcodec") not in (None, "none"):
            if selected.get("acodec") in (None, "none"):
                selector = f"{format_id}+bestaudio/best"
            else:
                selector = f"{format_id}/bestvideo*+bestaudio/best"
    outtmpl = str(output_dir / "%(title).90B [%(id)s].%(ext)s")
    opts = ydl_options(download=True)
    opts.update({
        "outtmpl": outtmpl,
        "format": selector,
        "merge_output_format": "mp4",
        "postprocessor_args": {"merger": ["-movflags", "+faststart"]},
        "overwrites": True,
        "ignoreerrors": False,
    })
    if progress_callback:
        def report_hook(data):
            if data.get("status") == "downloading":
                read = int(data.get("downloaded_bytes") or 0)
                total = int(data.get("total_bytes") or data.get("total_bytes_estimate") or 0)
                progress_callback(read, total)
        opts["progress_hooks"] = [report_hook]
    code = 0
    with yt_dlp.YoutubeDL(opts) as ydl:
        if info_cache is not None:
            ydl.process_ie_result(selected_info, download=True)
        else:
            code = ydl.download([url])
    if code not in (None, 0):
        raise RuntimeError("媒体下载器返回失败状态。")
    files = [p for p in output_dir.iterdir() if p.is_file()
             and p.suffix.lower() in {".mp4", ".mkv", ".webm", ".mov", ".m4v"}
             and p.stat().st_size > 0]
    if not files:
        raise RuntimeError("下载后没有找到有效的视频文件。")
    target = max(files, key=lambda p: p.stat().st_size)
    streams = _probe_streams(target)
    if "video" not in streams:
        target.unlink(missing_ok=True)
        raise RuntimeError("下载结果缺少视频轨道，已拦截错误文件。")
    if any(f.get("acodec") not in (None, "none") for f in formats) or any(
        f.get("vcodec") in (None, "none") for f in formats
    ):
        if "audio" not in streams:
            target.unlink(missing_ok=True)
            raise RuntimeError("音视频合并未成功，已拦截不完整文件。")
    return target


def _probe_streams(path: Path) -> set[str]:
    proc = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type",
         "-of", "json", str(path)],
        capture_output=True, text=True, timeout=15, check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError("无法验证下载文件的音视频轨道。")
    try:
        return {x.get("codec_type") for x in json.loads(proc.stdout).get("streams", [])}
    except Exception as exc:
        raise RuntimeError("下载文件的媒体信息无法读取。") from exc


def _download_image(url: str, target: Path, referer: str = "", progress_callback=None) -> tuple[Path, str, str]:
    headers = {"User-Agent": UA}
    if referer:
        headers["Referer"] = referer
    partial = target.with_suffix(".part")
    try:
        with requests.get(url, headers=headers, timeout=(6, 20), stream=True) as response:
            response.raise_for_status()
            ctype = response.headers.get("content-type", "application/octet-stream").split(";")[0].lower()
            expected = int(response.headers.get("Content-Length") or 0)
            total = 0
            last_progress = 0.0
            if progress_callback:
                progress_callback(0, expected)
            with partial.open("wb") as stream:
                for chunk in response.iter_content(1024 * 256):
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > 100 * 1024 * 1024:
                        raise RuntimeError("单张图片超过 100 MB，已停止下载。")
                    stream.write(chunk)
                    now = time.monotonic()
                    if progress_callback and now - last_progress >= 0.25:
                        progress_callback(total, expected)
                        last_progress = now
            if progress_callback:
                progress_callback(total, expected)
    except Exception:
        partial.unlink(missing_ok=True)
        raise
    if total == 0:
        partial.unlink(missing_ok=True)
        raise RuntimeError("图片文件为空。")
    with partial.open("rb") as stream:
        signature = stream.read(16)
    if signature.startswith(b"\xff\xd8\xff"):
        suffix = ".jpg"
    elif signature.startswith(b"\x89PNG\r\n\x1a\n"):
        suffix = ".png"
    elif signature.startswith((b"GIF87a", b"GIF89a")):
        suffix = ".gif"
    elif signature.startswith(b"RIFF") and signature[8:12] == b"WEBP":
        suffix = ".webp"
    elif signature[4:12] in (b"ftypavif", b"ftypavis"):
        suffix = ".avif"
    else:
        partial.unlink(missing_ok=True)
        raise RuntimeError("下载地址返回的不是有效图片，可能是过期链接或平台拦截页。")
    if not ctype.startswith("image/") and ctype != "application/octet-stream":
        partial.unlink(missing_ok=True)
        raise RuntimeError("下载地址返回了非图片内容，已拦截平台错误页。")
    output = target.with_suffix(suffix)
    partial.replace(output)
    return output, output.name, ctype

def _download_live_photo_assets(
    index: int,
    url: str,
    private: dict,
    output_dir: Path,
    progress_callback=None,
    preferred_quality_index: int = 0,
) -> tuple[Path, Path | None, str | None]:
    entry = next(
        (x for x in (private.get("items") or [])
         if x.get("index") == index and x.get("media_type") == "live_photo"),
        None,
    )
    image_urls = (entry or {}).get("image_urls") or (
        [entry.get("image_url")] if entry and entry.get("image_url") else []
    )
    formats = (entry or {}).get("formats") or []
    if not entry or not image_urls or not formats:
        raise RuntimeError("实况照片资源已过期，请重新解析。")

    image_path = None
    image_failures = []
    for image_url in image_urls[:3]:
        try:
            image_path, _, _ = _download_image(
                image_url,
                output_dir / "实况照片原图",
                "https://www.douyin.com/" if is_douyin(url) else url,
                progress_callback=progress_callback,
            )
            break
        except Exception as exc:
            image_failures.append(str(exc).strip()[:120])
    if image_path is None:
        detail = image_failures[-1] if image_failures else "没有可用的原图地址。"
        raise RuntimeError("实况照片原图下载失败：" + detail)

    if preferred_quality_index < 0 or preferred_quality_index >= len(formats):
        raise RuntimeError("所选实况照片画质不存在，请重新解析后选择。")
    video_path = output_dir / "实况照片动态片段.mp4"
    chosen = formats[preferred_quality_index]
    media_url = chosen.get("url")
    if not media_url:
        return image_path, None, "所选实况照片画质没有可用地址。"
    headers = {"User-Agent": UA, "Referer": "https://www.douyin.com/"}
    headers.update(chosen.get("headers") or {})
    try:
        with requests.get(media_url, headers=headers, timeout=(8, 30), stream=True) as response:
            response.raise_for_status()
            expected = int(response.headers.get("Content-Length") or 0)
            total = 0
            last_progress = 0.0
            if progress_callback:
                progress_callback(0, expected)
            with video_path.open("wb") as stream:
                for chunk in response.iter_content(1024 * 512):
                    if chunk:
                        stream.write(chunk)
                        total += len(chunk)
                        now = time.monotonic()
                        if progress_callback and now - last_progress >= 0.25:
                            progress_callback(total, expected)
                            last_progress = now
            if expected > 0 and total != expected:
                raise RuntimeError("下载文件大小与服务器声明不一致。")
            if progress_callback:
                progress_callback(total, expected)
        if "video" not in _probe_streams(video_path):
            raise RuntimeError("下载结果缺少视频轨道。")
        return image_path, video_path, None
    except Exception as exc:
        video_path.unlink(missing_ok=True)
        # Keep the still image, but never silently switch to another motion-video quality.
        return image_path, None, "动态片段不可用（所选画质未切换）：" + str(exc).strip()[:120]


def _download_gallery_zip(urls: list[str], output_dir: Path, referer: str = "") -> Path:
    if not urls:
        raise RuntimeError("没有可打包的媒体项目。")
    results: list[tuple[int, Path]] = []
    with ThreadPoolExecutor(max_workers=min(5, len(urls))) as pool:
        futures = {
            pool.submit(_download_image, media_url, output_dir / f"media_{i+1:03d}", referer): i
            for i, media_url in enumerate(urls)
        }
        for future, index in [(f, futures[f]) for f in futures]:
            path, _, _ = future.result()
            results.append((index, path))
    zip_path = output_dir / "媒体合集.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for _, path in sorted(results):
            archive.write(path, path.name)
    return zip_path


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(ROOT / "static" / "index.html")


@app.get("/health")
def health():
    return {"ok": True, "version": "4.0.0"}


@app.post("/api/parse")
def parse(body: LinkIn):
    url = checked_url(body.url)
    cached = cache_get(url)
    if cached:
        return cached[0]
    try:
        platform = "douyin" if is_douyin(url) else "yt-dlp"
        if is_douyin(url):
            # Use the maintained Douyin-specific API/client first. It resolves v.douyin.com,
            # classifies /note/ and /gallery/ as gallery, tries aid=6383 then aid=1128,
            # and applies the upstream watermark-free/highest-quality media ranking.
            try:
                payload, private = parse_douyin_mature(url)
            except Exception as mature_error:
                # Do not silently fall through to generic yt-dlp for /note/ URLs:
                # it reports Unsupported URL and wastes time without adding coverage.
                raise RuntimeError("抖音专用解析失败：" + str(mature_error)[:220]) from mature_error
            payload["platform"] = "douyin"
        else:
            try:
                payload, private = _parse_info(url)
                payload["platform"] = platform
            except Exception as ydl_error:
                try:
                    urls = _gallery_urls(url)
                    payload, private = _gallery_payload(url, urls, platform)
                except Exception:
                    raise ydl_error
        if not payload.get("items"):
            raise RuntimeError("没有提取到可展示的媒体项目。")
        cache_put(url, payload, private)
        return payload
    except HTTPException:
        raise
    except Exception as exc:
        detail = str(exc).strip()[:260] or "暂时无法识别该内容。"
        raise HTTPException(422, detail)


def _download_one(format_id: str, url: str, private: dict, tmp: Path, progress_callback=None) -> tuple[Path, str, str, str | None]:
    kind = private.get("kind")
    if format_id.startswith("live_"):
        try:
            parts = format_id.split("_")
            index = int(parts[1])
            preferred_quality_index = int(parts[2]) if len(parts) > 2 else 0
        except (ValueError, IndexError):
            raise RuntimeError("实况照片项目编号无效。")
        if index < 0 or preferred_quality_index < 0:
            raise RuntimeError("实况照片项目编号无效。")
        image_path, video_path, warning = _download_live_photo_assets(
            index, url, private,
            progress_callback=progress_callback,
            preferred_quality_index=preferred_quality_index,
            output_dir=tmp,
        )
        if not video_path:
            # The motion clip is unavailable: return the still image directly, never a ZIP.
            return image_path, "实况照片原图（动态片段不可用）" + image_path.suffix, "image/jpeg" if image_path.suffix.lower() in (".jpg", ".jpeg") else "application/octet-stream", warning
        if image_path.suffix.lower() not in (".jpg", ".jpeg"):
            raise RuntimeError("平台返回的实况原图不是 JPEG，暂时无法合成为手机动态照片；请切换原图来源后重试。")
        try:
            still_bytes = image_path.read_bytes()
            motion_bytes = video_path.read_bytes()
            result = motionphoto_convert.build_motion_photo(
                still_bytes,
                motion_bytes,
                motionphoto_convert.Options(vendor="oppo"),
            )
        except Exception as exc:
            raise RuntimeError("动态照片合成或结构校验失败：" + (str(exc).strip()[:180] or "未知错误")) from exc
        motion_path = tmp / "实况照片.jpg"
        motion_path.write_bytes(result.data)
        return motion_path, "实况照片.jpg", "image/jpeg", None

    if format_id.startswith(("gallery_", "image_")):
        urls = private.get("urls") or private.get("image_urls") or []
        try:
            index = int(format_id.split("_", 1)[1])
        except (ValueError, IndexError):
            raise RuntimeError("媒体项目编号无效。")
        if index < 0 or index >= len(urls):
            raise RuntimeError("媒体项目已过期，请重新解析。")
        candidates = urls[index]
        if isinstance(candidates, str):
            candidates = [candidates]
        failures = []
        for candidate in candidates[:3]:
            try:
                image_path, filename, mime = _download_image(
                    candidate,
                    tmp / ("image_" + str(index + 1)),
                    "https://www.douyin.com/" if is_douyin(url) else url,
                    progress_callback=progress_callback,
                )
                return image_path, filename, mime, None
            except Exception as exc:
                failures.append(str(exc).strip()[:120])
        detail = failures[-1] if failures else "没有可用的图片地址。"
        raise RuntimeError("所有图片镜像均下载失败：" + detail)

    if format_id.startswith("entry_"):
        try:
            index = int(format_id.split("_", 1)[1])
        except (ValueError, IndexError):
            raise RuntimeError("视频项目编号无效。")
        if index < 0:
            raise RuntimeError("视频项目编号无效。")
        path = _download_yt_dlp(url, "best", tmp, entry_index=index, info_cache=private.get("info"),
                                progress_callback=progress_callback)
        return path, path.name, "video/mp4", None

    if format_id.startswith("slide_") or kind in ("douyin-browser", "douyin-api"):
        parts = format_id.split("_")
        try:
            index = int(parts[1]) if len(parts) > 1 else 0
            quality_index = int(parts[2]) if len(parts) > 2 else 0
        except ValueError:
            raise RuntimeError("视频项目编号无效。")
        if index < 0 or quality_index < 0:
            raise RuntimeError("视频项目编号无效。")
        items = private.get("items") or []
        item = next((x for x in items if x.get("index") == index), None)
        variants = (item or {}).get("formats") or private.get("formats") or []
        if not variants:
            raise RuntimeError("没有找到该项目的视频资源。")
        if quality_index >= len(variants):
            raise RuntimeError("所选画质不存在，请重新解析后选择。")
        chosen = variants[quality_index]
        media_url = chosen.get("url")
        if not media_url:
            raise RuntimeError("所选画质没有可用地址。")
        raw = tmp / ("douyin_video_" + str(index + 1) + ".mp4")
        try:
            media_headers = chosen.get("headers") or {}
            with requests.get(media_url, headers={**{"User-Agent": UA, "Referer": "https://www.douyin.com/"},
                                                   **media_headers},
                              timeout=(10, 120), stream=True) as response:
                response.raise_for_status()
                expected = int(response.headers.get("Content-Length") or 0)
                total = 0
                last_progress = 0.0
                if progress_callback:
                    progress_callback(0, expected)
                with raw.open("wb") as stream:
                    for chunk in response.iter_content(1024 * 512):
                        if chunk:
                            stream.write(chunk)
                            total += len(chunk)
                            now = time.monotonic()
                            if progress_callback and now - last_progress >= 0.25:
                                progress_callback(total, expected)
                                last_progress = now
                if progress_callback:
                    progress_callback(total, expected)
            if expected > 0 and total != expected:
                raise RuntimeError("下载文件大小与服务器声明不一致。")
            streams = _probe_streams(raw)
            if "video" in streams and (chosen.get("has_audio") is not True or "audio" in streams):
                return raw, "视频_" + str(index + 1) + ".mp4", "video/mp4", None
            if "video" not in streams:
                raise RuntimeError("所选资源缺少视频轨道。")
            raise RuntimeError("该画质源包含音轨，但下载文件缺少音轨。")
        except Exception as direct_error:
            raw.unlink(missing_ok=True)
            # Never silently replace a user's selected quality with yt-dlp's
            # unrelated default-best format. A failed selection must fail loudly.
            raise RuntimeError(
                "所选画质下载或视频/音轨校验失败；为避免偷偷切换成其他清晰度，"
                "已停止自动回退。请重新解析后重试，或选择其他可用档位。"
            ) from direct_error

    path = _download_yt_dlp(url, format_id, tmp, info_cache=private.get("info"),
                            progress_callback=progress_callback)
    return path, path.name, "video/mp4", None


def _bundle_download(
    selected_ids: list[str],
    payload: dict,
    url: str,
    private: dict,
    tmp: Path,
    progress_callback=None,
) -> Path:
    item_map = {
        str(item.get("download_id")): item
        for item in payload.get("items", [])
        if item.get("download_id")
    }
    allowed = set(item_map)
    if not selected_ids:
        selected_ids = list(item_map)
    selected_ids = list(dict.fromkeys(selected_ids))
    if any(item_id not in allowed for item_id in selected_ids):
        raise RuntimeError("所选媒体项目无效，请重新解析后再试。")
    if not selected_ids:
        raise RuntimeError("没有可打包下载的媒体项目。")

    zip_path = tmp / "ZH_Media_Downloads.zip"
    total = len(selected_ids)
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as archive:
        for number, item_id in enumerate(selected_ids, start=1):
            item = item_map[item_id]
            title = item.get("title") or ("媒体 " + str(number))
            if progress_callback:
                progress_callback(
                    number - 1, total,
                    "正在下载第 " + str(number) + "/" + str(total) + " 项：" + str(title),
                )

            if item.get("media_type") == "live_photo" and item_id.startswith("live_"):
                try:
                    live_index = int(item_id.split("_", 1)[1])
                except (ValueError, IndexError):
                    raise RuntimeError("实况照片项目编号无效。")
                live_dir = tmp / ("item_" + str(number))
                live_dir.mkdir(parents=True, exist_ok=True)
                def transfer_progress(read: int, total_bytes: int) -> None:
                    if progress_callback:
                        progress_callback(
                            number - 1, total,
                            "正在下载第 " + str(number) + "/" + str(total) + " 项：" + str(title),
                            read, total_bytes,
                        )
                image_path, video_path, warning = _download_live_photo_assets(
                    live_index, url, private, live_dir, progress_callback=transfer_progress
                )
                archive.write(image_path, str(number).zfill(2) + "_实况照片原图" + image_path.suffix)
                if video_path:
                    archive.write(video_path, str(number).zfill(2) + "_实况照片动态片段.mp4")
                else:
                    archive.writestr(
                        str(number).zfill(2) + "_实况照片说明.txt",
                        warning or "动态片段未能下载，ZIP 中仅包含原图。",
                    )
            else:
                download_id = (
                    item_id + "_0"
                    if item_id.startswith("slide_") and item.get("media_type") == "video"
                    else item_id
                )
                item_dir = tmp / ("item_" + str(number))
                item_dir.mkdir(parents=True, exist_ok=True)
                def transfer_progress(read: int, total_bytes: int) -> None:
                    if progress_callback:
                        progress_callback(
                            number - 1, total,
                            "正在下载第 " + str(number) + "/" + str(total) + " 项：" + str(title),
                            read, total_bytes,
                        )
                path, filename, _mime, _warning = _download_one(
                    download_id, url, private, item_dir, progress_callback=transfer_progress
                )
                safe = "".join(
                    "_" if ch in ("/" + chr(92) + ':*?"<>|') else ch
                    for ch in Path(filename).name
                ).strip(" .")
                archive.write(
                    path,
                    str(number).zfill(2) + "_" + (safe or ("media_" + str(number))),
                )

            if progress_callback:
                progress_callback(number, total, "已完成第 " + str(number) + "/" + str(total) + " 项")

        if progress_callback:
            progress_callback(total, total, "正在生成 ZIP 文件…")
    return zip_path


def _job_update(job_id: str, **changes) -> None:
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if job:
            job.update(changes)
            job["updated_at"] = time.time()


def _cleanup_old_jobs() -> None:
    now = time.time()
    expired = []
    with _JOBS_LOCK:
        for job_id, job in list(_JOBS.items()):
            if job.get("status") not in ("queued", "running") and now - job.get("updated_at", now) > _JOB_TTL:
                expired.append(_JOBS.pop(job_id))
    for job in expired:
        if job.get("tmp"):
            shutil.rmtree(job["tmp"], ignore_errors=True)


def _run_bundle_job(job_id: str, url: str, selected_ids: list[str], mode: str) -> None:
    tmp = Path(tempfile.mkdtemp(prefix="zhmedia-job-"))
    _job_update(job_id, status="running", message="正在准备媒体资源…", tmp=str(tmp))
    try:
        cached = cache_get(url)
        if not cached:
            _job_update(job_id, message="解析缓存已过期，正在重新识别链接…")
            parse(LinkIn(url=url))
            cached = cache_get(url)
        if not cached:
            raise RuntimeError("解析结果已失效，请重新解析后再试。")
        payload, private = cached

        if mode == "all_images":
            selected_ids = [
                item.get("download_id")
                for item in payload.get("items", [])
                if item.get("media_type") in ("image", "animation", "live_photo", "live_photo_partial")
                and item.get("download_id")
            ]
        elif mode != "selected":
            raise RuntimeError("不支持的打包模式。")
        if not selected_ids:
            raise RuntimeError("没有可打包下载的媒体项目。")

        def report(
            done: int,
            total: int,
            message: str,
            bytes_read: int = 0,
            bytes_total: int = 0,
        ) -> None:
            fraction = min(1.0, bytes_read / bytes_total) if bytes_total > 0 else 0.0
            progress = min(95, int(((done + fraction) / max(total, 1)) * 90))
            _job_update(
                job_id, progress=progress, message=message,
                bytes_read=bytes_read, bytes_total=bytes_total,
            )

        path = _bundle_download(
            selected_ids, payload, url, private, tmp, progress_callback=report
        )
        _job_update(
            job_id, status="completed", progress=100,
            message="打包完成，正在交付文件…",
            file=str(path), filename=path.name, error=None,
        )
    except Exception as exc:
        shutil.rmtree(tmp, ignore_errors=True)
        _job_update(
            job_id, status="failed", progress=0, message="打包失败",
            error=("下载失败：" + (str(exc).strip()[:240] or "请重新解析后再试。")),
            tmp=None,
        )


def _cleanup_bundle_job(job_id: str) -> None:
    with _JOBS_LOCK:
        job = _JOBS.pop(job_id, None)
    if job and job.get("tmp"):
        shutil.rmtree(job["tmp"], ignore_errors=True)


@app.post("/api/download")
def download(body: LinkIn, format_id: str = Query(default="best", max_length=80),
             selected: str = Query(default="", max_length=4096)):
    url = checked_url(body.url)
    tmp = Path(tempfile.mkdtemp(prefix="zhmedia-"))
    try:
        cached = cache_get(url)
        if not cached:
            parse(LinkIn(url=url))
            cached = cache_get(url)
        if not cached:
            raise RuntimeError("解析缓存已失效，请重新解析。")
        payload, private = cached
        if format_id in ("bundle", "all_images"):
            selected_ids = [x for x in selected.split(",") if x] if selected else []
            if format_id == "all_images" and not selected_ids:
                selected_ids = [item.get("download_id") for item in payload.get("items", [])
                                if item.get("media_type") in ("image", "animation", "live_photo", "live_photo_partial") and item.get("download_id")]
            path = _bundle_download(selected_ids, payload, url, private, tmp)
            filename, mime = "ZH_Media_Downloads.zip", "application/zip"
        else:
            path, filename, mime, warning = _download_one(format_id, url, private, tmp)
        response_headers = {"X-ZH-Warning": warning.encode("utf-8").hex()} if not (format_id in ("bundle", "all_images")) and warning else None
        return FileResponse(path, filename=filename, media_type=mime, headers=response_headers,
                            background=BackgroundTask(shutil.rmtree, tmp, ignore_errors=True))
    except HTTPException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(tmp, ignore_errors=True)
        raise HTTPException(422, "下载失败：" + (str(exc).strip()[:240] or "请重新解析后再试。"))



@app.post("/api/download-job")
def create_download_job(body: BundleJobIn):
    url = checked_url(body.url)
    _cleanup_old_jobs()
    with _JOBS_LOCK:
        active = sum(1 for job in _JOBS.values() if job.get("status") in ("queued", "running"))
        if active >= 3:
            raise HTTPException(429, "当前下载任务较多，请稍后再试。")
        job_id = uuid.uuid4().hex
        _JOBS[job_id] = {
            "status": "queued", "progress": 0,
            "message": "下载任务已创建，正在排队…",
            "error": None, "file": None, "filename": None, "tmp": None,
            "created_at": time.time(), "updated_at": time.time(),
        }
    worker = threading.Thread(
        target=_run_bundle_job,
        args=(job_id, url, list(body.selected_ids), body.mode),
        daemon=True,
        name="zhmedia-" + job_id[:8],
    )
    worker.start()
    return {"job_id": job_id, "status": "queued"}


@app.get("/api/jobs/{job_id}")
def get_download_job(job_id: str):
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "下载任务不存在或已过期。")
        return {
            "job_id": job_id, "status": job.get("status"),
            "progress": job.get("progress", 0), "message": job.get("message", ""),
            "bytes_read": job.get("bytes_read", 0), "bytes_total": job.get("bytes_total", 0),
            "error": job.get("error"), "filename": job.get("filename"),
        }


@app.get("/api/jobs/{job_id}/file")
def get_download_job_file(job_id: str):
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "下载任务不存在或已过期。")
        if job.get("status") != "completed" or not job.get("file"):
            raise HTTPException(409, "文件尚未准备完成。")
        path = Path(job["file"])
        filename = job.get("filename") or "ZH_Media_Downloads.zip"
    if not path.is_file():
        raise HTTPException(404, "打包文件已经过期，请重新下载。")
    return FileResponse(
        path, filename=filename, media_type="application/zip",
        background=BackgroundTask(_cleanup_bundle_job, job_id),
    )


@app.post("/api/web/download")
def web_download(
    body: LinkIn,
    request: Request,
    format_id: str = Query(default="best", max_length=80),
    selected: str = Query(default="", max_length=4096),
    x_zh_web_password: str = Header(default="", alias="X-ZH-Web-Password"),
):
    verify_web_download_password(x_zh_web_password, request)
    return download(body, format_id, selected)


@app.post("/api/web/download-job")
def web_create_download_job(
    body: BundleJobIn,
    request: Request,
    x_zh_web_password: str = Header(default="", alias="X-ZH-Web-Password"),
):
    verify_web_download_password(x_zh_web_password, request)
    return create_download_job(body)


@app.get("/api/web/jobs/{job_id}")
def web_get_download_job(
    job_id: str,
    request: Request,
    x_zh_web_password: str = Header(default="", alias="X-ZH-Web-Password"),
):
    verify_web_download_password(x_zh_web_password, request)
    return get_download_job(job_id)


@app.get("/api/web/jobs/{job_id}/file")
def web_get_download_job_file(
    job_id: str,
    request: Request,
    x_zh_web_password: str = Header(default="", alias="X-ZH-Web-Password"),
):
    verify_web_download_password(x_zh_web_password, request)
    return get_download_job_file(job_id)


app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")