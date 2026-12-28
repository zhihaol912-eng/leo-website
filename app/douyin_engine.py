"""Douyin resolver adapter built on the mature jiji262/douyin-downloader engine.

The upstream project is MIT-licensed. Keep upstream attribution in requirements and
this module. Public posts only: no private/paid/DRM/access-control bypass.
"""
from __future__ import annotations

import asyncio
import json
import subprocess
import threading
import time
import requests
import aiohttp
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from urllib.parse import urlparse

from config import ConfigLoader
from core.api_client import DouyinAPIClient
from core.downloader_base import BaseDownloader
from core.douyin_mobile import fetch_story_detail
from core.url_parser import URLParser
from utils.validators import is_short_url, normalize_short_url


class _MediaExtractor(BaseDownloader):
    async def download(self, parsed_url):
        raise NotImplementedError("metadata-only adapter")


def _extractor(api_client: DouyinAPIClient):
    # Reuse the upstream media URL ranking, no-watermark selection and signed-play
    # fallback without constructing its full filesystem/queue/transcription stack.
    instance = _MediaExtractor.__new__(_MediaExtractor)
    instance.api_client = api_client
    instance._download_error_log_count = 0
    instance._download_error_log_limit = 5
    instance.config = SimpleNamespace(get=lambda key, default=None: {
        "video_quality": "original"
    }.get(key, default))
    return instance


def _is_safe_douyin_cdn_url(url: str) -> bool:
    """Only probe public HTTP(S) URLs on the observed Douyin CDN host family."""
    try:
        parsed = urlparse(url)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.hostname:
            return False
        host = parsed.hostname.rstrip(".").lower()
        return host == "zjcdn.com" or host.endswith(".zjcdn.com")
    except (ValueError, TypeError):
        return False


def _probe_media_size(media: dict) -> int | None:
    """Best-effort size probe; never guess when the CDN hides its length."""
    url = media.get("url")
    if not isinstance(url, str) or not _is_safe_douyin_cdn_url(url):
        return None
    headers = {"User-Agent": "Mozilla/5.0"}
    headers.update(media.get("headers") or {})
    try:
        response = requests.head(url, headers=headers, timeout=(1.0, 1.5), allow_redirects=False)
        try:
            if response.status_code < 400:
                value = response.headers.get("Content-Length")
                if value and value.isdigit() and int(value) > 0:
                    return int(value)
                content_range = response.headers.get("Content-Range", "")
                match = __import__("re").search(r"/(\d+)$", content_range)
                if match:
                    return int(match.group(1))
        finally:
            response.close()
    except requests.RequestException:
        pass
    try:
        range_headers = dict(headers)
        range_headers["Range"] = "bytes=0-0"
        response = requests.get(url, headers=range_headers, timeout=(1.0, 1.5),
                                allow_redirects=False, stream=True)
        try:
            content_range = response.headers.get("Content-Range", "")
            match = __import__("re").search(r"/(\d+)$", content_range)
            if match:
                return int(match.group(1))
            value = response.headers.get("Content-Length")
            if response.status_code == 200 and value and value.isdigit():
                return int(value)
        finally:
            response.close()
    except requests.RequestException:
        pass
    return None


def _probe_remote_video_metadata(url: str, headers: dict | None = None) -> dict:
    """Read actual video metadata from an HTTP(S) CDN URL; reject local/non-web targets."""
    if not isinstance(url, str) or not url:
        return {}
    if not _is_safe_douyin_cdn_url(url):
        return {}
    probe_headers = {"User-Agent": "Mozilla/5.0"}
    probe_headers.update(headers or {})
    header_lines = []
    for key, value in probe_headers.items():
        if isinstance(key, str) and isinstance(value, str) and "\r" not in key + value and "\n" not in key + value:
            header_lines.append(f"{key}: {value}\r\n")
    # Refuse simple HTTP redirects before invoking ffprobe. The candidate URL
    # originates from Douyin's public media metadata; never follow a redirect here.
    try:
        with requests.get(url, headers=probe_headers, timeout=(1.5, 2.0),
                          allow_redirects=False, stream=True) as response:
            if response.is_redirect or response.is_permanent_redirect or response.status_code >= 400:
                return {}
    except requests.RequestException:
        return {}
    command = [
        "ffprobe", "-protocol_whitelist", "http,https,tcp,tls,crypto",
        "-rw_timeout", "5000000", "-v", "error",
        "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,bit_rate",
        "-of", "json",
    ]
    if header_lines:
        command.extend(["-headers", "".join(header_lines)])
    command.append(url)
    try:
        completed = subprocess.run(command, capture_output=True, text=True, timeout=12, check=False)
        if completed.returncode != 0:
            return {}
        streams = json.loads(completed.stdout or "{}").get("streams") or []
        video_stream = next((item for item in streams
                             if isinstance(item, dict) and item.get("codec_type") == "video"), None)
        if not video_stream:
            return {}
        result = dict(video_stream)
        result["has_audio"] = any(
            isinstance(item, dict) and item.get("codec_type") == "audio"
            for item in streams
        )
        return result
    except (OSError, subprocess.SubprocessError, ValueError, TypeError):
        return {}


_SIZE_PROBE_POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix="zh-size-probe")
_SIZE_PROBE_SLOTS = threading.BoundedSemaphore(24)


def _attach_sizes(formats: list[dict]) -> None:
    # Keep both active and queued probes bounded across concurrent parse requests.
    # A probe that misses the short UI deadline may finish later, but cannot create
    # an unbounded number of threads or per-request executors.
    candidates = [item for item in formats if not item.get("filesize")]
    if not candidates:
        return
    futures = []
    for item in candidates:
        if not _SIZE_PROBE_SLOTS.acquire(blocking=False):
            break
        try:
            future = _SIZE_PROBE_POOL.submit(_probe_media_size, item)
            future.add_done_callback(lambda _future: _SIZE_PROBE_SLOTS.release())
            futures.append((item, future))
        except Exception:
            _SIZE_PROBE_SLOTS.release()
    deadline = time.monotonic() + 2.5
    for item, future in futures:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        try:
            size = future.result(timeout=remaining)
            if size:
                item["filesize"] = size
        except Exception:
            continue


async def _video_formats(extractor, video: dict, aweme: dict, *, probe_size: bool = True, probe_original: bool = True) -> list[dict]:
    if not isinstance(video, dict):
        return []
    formats: list[dict] = []
    # The web-detail bit_rate ladder can omit the platform's original source.
    # Probe the independent ratio=default play endpoint before enumerating
    # transcodes. Only promote it when the upstream probe confirms a real
    # video response and its actual byte length is larger than the best
    # advertised playback track.
    if probe_original:
        video_aweme = dict(aweme)
        video_aweme["video"] = video
        candidates = extractor._build_video_url_candidates(video_aweme)
        if candidates:
            choice = SimpleNamespace(source_bytes=None, playback_reason=None, source_first=False)
            try:
                async with aiohttp.ClientSession() as session:
                    promoted = await extractor._maybe_promote_original_candidate(
                        video_aweme, candidates, session, choice=choice
                    )
                if choice.source_first and promoted and promoted[0] != candidates[0]:
                    # The web-detail width/height often describe a low-res preview,
                    # not this ratio=default CDN stream. Probe the actual stream.
                    stream = await asyncio.to_thread(
                        _probe_remote_video_metadata, promoted[0][0], promoted[0][1]
                    )
                    formats.append({
                        "url": promoted[0][0],
                        "headers": promoted[0][1],
                        "height": stream.get("height") or 0,
                        "width": stream.get("width") or 0,
                        "bitrate": stream.get("bit_rate") or 0,
                        "quality": "平台高画质源",
                        "codec": stream.get("codec_name") or "",
                        "fps": stream.get("r_frame_rate") or "",
                        "has_audio": stream.get("has_audio"),
                        "filesize": choice.source_bytes,
                        "is_original": True,
                    })
            except Exception:
                # Original probing is best-effort. Keep the normal playback
                # candidates available if Douyin changes or blocks this route.
                pass
    bit_rates = video.get("bit_rate") or []
    for entry in bit_rates:
        if not isinstance(entry, dict):
            continue
        play_addr = entry.get("play_addr")
        if not isinstance(play_addr, dict):
            continue
        urls = [u for u in (play_addr.get("url_list") or []) if isinstance(u, str) and u]
        if not urls:
            continue
        direct, play, watermarked = extractor._partition_video_candidates(urls)
        candidate = (direct[0] if direct else
                     extractor._sign_play_candidate(play) if play else
                     watermarked)
        if not candidate:
            continue
        url, headers = candidate
        formats.append({
            "url": url,
            "headers": headers,
            "height": entry.get("height") or play_addr.get("height") or 0,
            "width": entry.get("width") or play_addr.get("width") or 0,
            "bitrate": entry.get("bit_rate") or 0,
            "quality": entry.get("gear_name") or entry.get("quality_type") or entry.get("quality") or "",
            "codec": entry.get("codec_type") or "",
        })
    # Keep the main play_addr as a fallback playback source, not as proof of
    # the uploaded original: it may itself be a low-resolution transcode.
    top_play_addr = video.get("play_addr")
    if isinstance(top_play_addr, dict):
        top_urls = [u for u in (top_play_addr.get("url_list") or []) if isinstance(u, str) and u]
        if top_urls:
            top_direct, top_play, _top_watermarked = extractor._partition_video_candidates(top_urls)
            top_candidate = (top_direct[0] if top_direct else
                             extractor._sign_play_candidate(top_play) if top_play else None)
            if top_candidate:
                original_url, original_headers = top_candidate
                existing_original = next((item for item in formats if item["url"] == original_url), None)
                if existing_original is not None:
                    # The original stream can be the same URL as one bitrate entry.
                    # In that case, mark the existing option instead of silently losing
                    # the original label just because URL de-duplication would skip it.
                    existing_original["quality"] = existing_original.get("quality") or "平台播放源"
                    existing_original["height"] = existing_original.get("height") or top_play_addr.get("height") or video.get("height") or 0
                    existing_original["width"] = existing_original.get("width") or top_play_addr.get("width") or video.get("width") or 0
                    existing_original["bitrate"] = existing_original.get("bitrate") or top_play_addr.get("bit_rate") or 0
                else:
                    formats.append({
                        "url": original_url,
                        "headers": original_headers,
                        "height": top_play_addr.get("height") or video.get("height") or 0,
                        "width": top_play_addr.get("width") or video.get("width") or 0,
                        "bitrate": top_play_addr.get("bit_rate") or 0,
                        "quality": "平台播放源",
                        "codec": "",
                        "is_original": False,
                    })
    if not formats:
        video_aweme = dict(aweme)
        video_aweme["video"] = video
        candidates = extractor._build_video_url_candidates(video_aweme)
        if candidates:
            url, headers = candidates[0]
            addr = extractor._pick_preferred_play_addr(video, "highest") or {}
            formats.append({
                "url": url,
                "headers": headers,
                "height": addr.get("height") or 0,
                "width": addr.get("width") or 0,
                "bitrate": addr.get("bit_rate") or 0,
                "quality": "最高可用画质",
                "codec": "",
            })
    # highest pixel area first, then bitrate; preserve stable ordering for equal tiers.
    formats.sort(
        key=lambda f: (
            int(f.get("width") or 0) * int(f.get("height") or 0),
            min(int(f.get("width") or 0), int(f.get("height") or 0)),
            1 if f.get("is_original") else 0,
            int(f.get("bitrate") or 0),
        ),
        reverse=True,
    )
    unique: list[dict] = []
    seen: set[str] = set()
    for item in formats:
        if item["url"] not in seen:
            unique.append(item)
            seen.add(item["url"])
    result = unique[:12]
    if probe_size:
        await asyncio.to_thread(_attach_sizes, result)
    return result


def _image_urls(extractor, image_item: dict) -> list[str]:
    urls = extractor._image_item_url_candidates(image_item)
    if urls:
        return urls
    # Shape variants seen in public note/gallery payloads.
    for key in ("origin_image", "display_image", "download_url", "download_addr"):
        candidate = extractor._extract_first_url(image_item.get(key))
        if candidate:
            return [candidate]
    return []


async def _resolve(url: str) -> tuple[dict, dict]:
    config = ConfigLoader(None)
    async with DouyinAPIClient(config.get_cookies(), proxy=config.get("proxy")) as api:
        resolved = url
        if is_short_url(url):
            resolved = await api.resolve_short_url(normalize_short_url(url), timeout_seconds=8)
            if not resolved:
                raise RuntimeError("抖音短链接跳转失败，请检查链接是否有效。")
        parsed = URLParser.parse(resolved)
        if not parsed:
            raise RuntimeError("抖音链接类型无法识别。")
        aweme_id = parsed.get("aweme_id") or parsed.get("note_id")
        if not aweme_id:
            # Some share URLs carry the item ID outside the canonical route.
            import re
            match = re.search(r"/(?:video|note|gallery|slides)/(\d+)", resolved)
            aweme_id = match.group(1) if match else None
        if not aweme_id:
            raise RuntimeError("没有从抖音链接中找到作品 ID。")

        detail = await api.get_video_detail(str(aweme_id), suppress_error=True)
        if not detail:
            # The upstream project includes an anonymous Android detail endpoint.
            # Use it as a fallback for posts filtered by the web detail API.
            detail = await fetch_story_detail(str(aweme_id), proxy=config.get("proxy") or "")
        if not detail:
            reason = api.detail_failure_reason(str(aweme_id))
            raise RuntimeError("网页端和匿名 App 详情接口都未返回作品详情（" + reason + "）。")
        extractor = _extractor(api)
        gallery_items = extractor._iter_gallery_items(detail)
        items: list[dict] = []
        image_urls_flat: list[str] = []
        item_private: list[dict] = []

        if gallery_items:
            for source_item in gallery_items:
                if not isinstance(source_item, dict):
                    continue
                index = len(items)
                image_candidates = _image_urls(extractor, source_item)
                video_data = source_item.get("video") if isinstance(source_item.get("video"), dict) else {}
                formats = await _video_formats(extractor, video_data, detail, probe_size=True) if video_data else []
                # Preserve both a still image and its attached Live Photo video when
                # the platform exposes both resources for the same gallery entry.
                if image_candidates and formats:
                    # A Live Photo is one gallery entry with two paired assets:
                    # the still image and its short motion clip.
                    selected = image_candidates[0]
                    index = len(items)
                    image_urls_flat.append(image_candidates)
                    items.append({
                        "index": index, "media_type": "live_photo",
                        "title": "实况照片 " + str(index + 1),
                        "thumbnail": selected, "preview_url": selected,
                        "live_video_preview": formats[0]["url"],
                        "download_id": "live_" + str(index),
                        "formats": [
                            {"format_id": "live_" + str(index) + "_" + str(j),
                             "height": f.get("height") or None, "width": f.get("width") or None,
                             "bitrate": f.get("bitrate") or None, "filesize": f.get("filesize"), "ext": "mp4",
                             "is_original": bool(f.get("is_original")),
                             "has_audio": f.get("has_audio"), "note": "原视频" if f.get("is_original") else (f.get("quality") or f.get("codec") or "")}
                            for j, f in enumerate(formats)
                        ],
                    })
                    item_private.append({"index": index, "media_type": "live_photo",
                                         "image_urls": image_candidates, "formats": formats})
                else:
                    if image_candidates:
                        selected = image_candidates[0]
                        image_index = len(image_urls_flat)
                        image_urls_flat.append(image_candidates)
                        path = urlparse(selected).path.lower()
                        image_kind = str(source_item.get("image_type") or source_item.get("format") or "").lower()
                        animation = path.endswith((".gif", ".apng")) or bool(source_item.get("is_animated")) or image_kind in ("gif", "animated")
                        image_index_in_feed = len(items)
                        partial_live = str(source_item.get("live_photo_type") or source_item.get("livePhotoType") or "") == "1"
                        media_type = "animation" if animation else ("live_photo_partial" if partial_live else "image")
                        media_title = ("动图 " if animation else "实况照片（仅原图）" if partial_live else "图片 ") + str(image_index + 1)
                        items.append({
                            "index": image_index_in_feed, "media_type": media_type,
                            "title": media_title,
                            "thumbnail": selected, "preview_url": selected,
                            "download_id": "image_" + str(image_index),
                        })
                        item_private.append({"index": image_index_in_feed, "media_type": "image"})
                    if formats:
                        index = len(items)
                        cover = extractor._extract_first_url(video_data.get("cover") or video_data.get("origin_cover"))
                        items.append({
                            "index": index, "media_type": "video",
                            "title": "视频 " + str(index + 1),
                            "thumbnail": cover, "preview_url": formats[0]["url"],
                            "download_id": "slide_" + str(index),
                            "formats": [
                                {"format_id": "slide_" + str(index) + "_" + str(j),
                                 "height": f.get("height") or None, "width": f.get("width") or None,
                                 "bitrate": f.get("bitrate") or None, "filesize": f.get("filesize"), "ext": "mp4",
                                 "is_original": bool(f.get("is_original")),
                                 "has_audio": f.get("has_audio"), "note": "原视频" if f.get("is_original") else (f.get("quality") or f.get("codec") or "")}
                                for j, f in enumerate(formats)
                            ],
                        })
                        item_private.append({"index": index, "media_type": "video", "formats": formats})
            top_video = detail.get("video") if isinstance(detail.get("video"), dict) else {}
            top_formats = await _video_formats(extractor, top_video, detail, probe_size=True)
        else:
            video = detail.get("video") if isinstance(detail.get("video"), dict) else {}
            top_formats = await _video_formats(extractor, video, detail)
            if top_formats:
                cover = extractor._extract_first_url(video.get("cover") or video.get("origin_cover") or video.get("dynamic_cover"))
                items.append({
                    "index": 0, "media_type": "video", "title": "视频 1",
                    "thumbnail": cover, "preview_url": top_formats[0]["url"],
                    "download_id": "slide_0",
                    "formats": [
                        {"format_id": "slide_0_" + str(j), "height": f.get("height") or None,
                         "width": f.get("width") or None, "bitrate": f.get("bitrate") or None,
                         "ext": "mp4", "filesize": f.get("filesize"), "is_original": bool(f.get("is_original")),
                         "has_audio": f.get("has_audio"), "note": "原视频" if f.get("is_original") else (f.get("quality") or f.get("codec") or "")}
                        for j, f in enumerate(top_formats)
                    ],
                })
                item_private.append({"index": 0, "media_type": "video", "formats": top_formats})
            else:
                raise RuntimeError("抖音作品详情中没有可播放的视频或可下载图片。")

        if not items:
            raise RuntimeError("抖音返回了作品详情，但没有提取到媒体资源。")

        cover = next((x.get("thumbnail") for x in items if x.get("thumbnail")), None)
        author = detail.get("author") if isinstance(detail.get("author"), dict) else {}
        is_gallery = bool(gallery_items) or parsed.get("type") == "gallery"
        formats_public = [
            {"format_id": "slide_0_" + str(i), "height": f.get("height") or None,
             "width": f.get("width") or None, "bitrate": f.get("bitrate") or None,
             "filesize": f.get("filesize"), "ext": "mp4", "is_original": bool(f.get("is_original")),
             "has_audio": f.get("has_audio"), "note": "原视频" if f.get("is_original") else (f.get("quality") or f.get("codec") or "")}
            for i, f in enumerate(top_formats)
        ]
        payload = {
            "platform": "douyin",
            "type": "slide" if is_gallery else "video",
            "content_id": str(aweme_id),
            "title": (detail.get("desc") or "").strip() or "抖音公开内容",
            "uploader": author.get("nickname") or "",
            "duration": (int((detail.get("video") or {}).get("duration") or 0) // 1000)
                        if isinstance(detail.get("video"), dict) else None,
            "thumbnail": cover,
            "formats": formats_public,
            "items": items,
            "source_note": "使用成熟的抖音详情适配器提取平台当前公开返回的媒体资源；不保证是上传前母版。",
        }
        private = {
            "kind": "douyin-api",
            "items": item_private,
            "image_urls": image_urls_flat,
            "formats": top_formats,
        }
        return payload, private


def parse_douyin_mature(url: str) -> tuple[dict, dict]:
    # FastAPI's parse endpoint is a sync route and runs in its worker thread.
    return asyncio.run(_resolve(url))
