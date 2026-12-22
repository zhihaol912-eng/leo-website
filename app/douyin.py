"""Fallback extractor for public Douyin posts when yt-dlp cannot resolve them.

The normal path in app.main uses yt-dlp first. This browser adapter is intentionally
a fallback so a cold Chromium launch is not paid for on every parse.
"""
from playwright.sync_api import sync_playwright

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

EXTRACT_JS = r"""
async () => {
  const toUrls = value => {
    if (!value) return [];
    if (Array.isArray(value)) return value.map(v => typeof v === "string" ? v : (v.url || "")).filter(Boolean);
    if (value.url_list || value.urlList) return toUrls(value.url_list || value.urlList);
    return [];
  };
  const getFormats = video => {
    if (!video) return [];
    const list = video.bitRateList || video.bit_rate || [];
    const out = list.map(f => ({
      url: f.playAddr?.[0]?.url || f.play_addr?.url_list?.[0] || f.playApi || "",
      height: f.height || f.play_addr?.height || 0,
      width: f.width || f.play_addr?.width || 0,
      bitrate: f.bitRate || f.bit_rate || 0,
      quality: f.gearName || f.qualityType || f.quality_type || "",
      codec: f.codecType || f.codec_type || ""
    })).filter(f => f.url);
    if (!out.length) {
      const url = video.playAddr?.[0]?.url || video.play_addr?.url_list?.[0] || video.playApi || "";
      if (url) out.push({url,height:video.height||0,width:video.width||0,bitrate:0,quality:"",codec:""});
    }
    const seen = new Set();
    return out.filter(x => { if (seen.has(x.url)) return false; seen.add(x.url); return true; })
      .sort((a,b) => (b.height-a.height) || (b.bitrate-a.bitrate));
  };

  let detail = window.SSR_RENDER_DATA?.app?.videoDetail || null;
  let aweme = null;
  const href = location.href;
  let id = (href.match(/\/(?:video|note)\/(\d+)/) || [])[1] || "";
  if (detail) id = detail.awemeId || id;
  if ((!detail || (!detail.video && !(detail.images||[]).length)) && id) {
    try {
      const endpoint = "/aweme/v1/web/aweme/detail/?aweme_id=" + encodeURIComponent(id) +
        "&aid=6383&channel=channel_pc_web&device_platform=webapp";
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6500);
      let response;
      try {
        response = await fetch(endpoint, {credentials:"include", signal:controller.signal});
      } finally {
        clearTimeout(timer);
      }
      const json = await response.json();
      if (json.status_code === 0) aweme = json.aweme_detail || null;
    } catch (_) {}
  }

  const title = (detail?.desc || detail?.itemTitle || aweme?.desc || "").trim();
  const author = detail?.authorInfo?.nickname || aweme?.author?.nickname || "";
  const video = detail?.video || aweme?.video || null;
  let formats = getFormats(video);
  const rawImages = detail?.images || aweme?.images || [];
  const items = rawImages.map((entry,index) => {
    const raw = entry.urlList || entry.url_list || entry.displayImage || entry.display_image ||
      entry.downloadUrlList || entry.download_url_list || [];
    const imageUrls = toUrls(raw);
    const videoFormats = getFormats(entry.video);
    const cover = imageUrls[0] || videoFormats[0]?.url || "";
    const ext = (cover.split("?")[0].split(".").pop() || "").toLowerCase();
    return {
      index,
      media_type: videoFormats.length ? "video" : (["gif","apng"].includes(ext) ? "animation" : "image"),
      cover,
      image_urls: imageUrls,
      formats: videoFormats
    };
  });

  const isSlide = !!(detail?.isSlides || detail?.mediaType === 42 ||
    detail?.awemeType === 68 || aweme?.images?.some(x => x.video));
  if (!items.length && video) {
    const cover = toUrls(video.cover || video.originCover || video.dynamicCover)[0] || "";
    items.push({index:0,media_type:"video",cover,image_urls:[],formats});
  }
  if (!items.length) {
    const found = [...document.querySelectorAll("img")]
      .map(img => img.currentSrc || img.src)
      .filter(src => src && /aweme[-_]image/i.test(src));
    [...new Set(found)].forEach((src,index) => items.push({
      index,media_type:"image",cover:src,image_urls:[src],formats:[]
    }));
  }
  const type = isSlide ? "slide" :
    (items.some(x => x.media_type === "video") ? "video" : (items.length ? "image" : "unknown"));
  if (!formats.length && items[0]?.formats?.length) formats = items[0].formats;
  return {type,title,author,aweme_id:id,formats,items};
}
"""

def _open(url):
    playwright = sync_playwright().start()
    browser = None
    try:
        browser = playwright.chromium.launch(
            headless=True,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
        )
        context = browser.new_context(
            viewport={"width": 1280, "height": 800},
            user_agent=UA,
            locale="zh-CN",
        )
        page = context.new_page()
        # The extractor only needs page scripts and public detail JSON; images, fonts and
        # embedded media add weight without helping metadata extraction.
        def trim_heavy_assets(route):
            if route.request.resource_type in ("image", "media", "font"):
                route.abort()
            else:
                route.continue_()
        page.route("**/*", trim_heavy_assets)
        page.goto(url, wait_until="domcontentloaded", timeout=10000)
        # Avoid waiting for networkidle: social pages keep analytics connections open.
        try:
            page.wait_for_function(
                "() => !!(window.SSR_RENDER_DATA?.app?.videoDetail || document.querySelector('video') || [...document.images].some(x => /aweme[-_]image/i.test(x.src)))",
                timeout=1200,
            )
        except Exception:
            pass
        data = page.evaluate(EXTRACT_JS)
        if not isinstance(data, dict) or data.get("type") == "unknown":
            raise RuntimeError("抖音页面没有返回可访问的公开媒体资源；可能需要登录或遇到平台验证。")
        return playwright, browser, context, page, data
    except Exception:
        if browser:
            browser.close()
        playwright.stop()
        raise


def parse_douyin_browser(url):
    playwright = browser = context = None
    try:
        playwright, browser, context, page, data = _open(url)
        image_urls = []
        items = []
        for i, item in enumerate(data.get("items") or []):
            kind = item.get("media_type", "image")
            image_index = None
            if kind in ("image", "animation"):
                choices = item.get("image_urls") or ([item.get("cover")] if item.get("cover") else [])
                if choices:
                    image_index = len(image_urls)
                    image_urls.append(choices[0])
            video_formats = item.get("formats") or []
            if kind == "video" and not video_formats and i == 0:
                video_formats = data.get("formats") or []
            preview = item.get("cover") or (video_formats[0].get("url") if video_formats else None)
            items.append({
                "index": item.get("index", i),
                "media_type": kind,
                "title": ("视频" if kind == "video" else "动图" if kind == "animation" else "图片") + f" {i+1}",
                "thumbnail": preview,
                "preview_url": video_formats[0].get("url") if kind == "video" and video_formats else None,
                "download_id": f"slide_{item.get('index', i)}" if kind == "video" else (f"image_{image_index}" if image_index is not None else None),
                "formats": [
                    {"format_id": f"slide_{item.get('index', i)}_{j}",
                     "height": f.get("height") or None, "width": f.get("width") or None,
                     "bitrate": f.get("bitrate") or None, "ext": "mp4",
                     "has_audio": None, "note": f.get("quality") or f.get("codec") or ""}
                    for j, f in enumerate(video_formats)
                ],
            })
        if not items and data.get("formats"):
            items.append({
                "index": 0, "media_type": "video", "title": "视频 1",
                "thumbnail": None, "preview_url": data["formats"][0].get("url"),
                "download_id": "slide_0",
            })
        formats = []
        for i, item in enumerate(data.get("formats") or []):
            formats.append({
                "format_id": f"f{i}",
                "height": item.get("height") or None,
                "width": item.get("width") or None,
                "bitrate": item.get("bitrate") or None,
                "ext": "mp4",
                "has_audio": None,
                "note": item.get("quality") or item.get("codec") or "",
            })
        payload = {
            "platform": "douyin", "type": data.get("type", "unknown"),
            "title": data.get("title") or "抖音公开内容",
            "uploader": data.get("author") or "",
            "thumbnail": next((x.get("thumbnail") for x in items if x.get("thumbnail")), None),
            "formats": formats, "items": items,
            "source_note": "此为平台当前公开返回的媒体资源，不保证是上传前原始母版。",
        }
        private = {
            "kind": "douyin-browser",
            "items": data.get("items") or [],
            "image_urls": image_urls,
            "formats": data.get("formats") or [],
        }
        return payload, private
    finally:
        if context:
            context.close()
        if browser:
            browser.close()
        if playwright:
            playwright.stop()
