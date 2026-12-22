"""Public Douyin media extraction. Does not bypass private/login/paid/DRM controls."""
from pathlib import Path
import zipfile
from playwright.sync_api import sync_playwright

UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

EXTRACT_JS = r"""
async () => {
 const urls = x => {
   if (!x) return [];
   if (Array.isArray(x)) return x.map(v => typeof v === 'string' ? v : (v.url || '')).filter(Boolean);
   return x.url_list || x.urlList ? urls(x.url_list || x.urlList) : [];
 };
 const variants = v => {
   if (!v) return [];
   const src = v.bitRateList || v.bit_rate || [];
   const out = src.map(b => ({
     url: b.playApi || b.playAddr?.[0]?.url || b.play_addr?.url_list?.[0] || '',
     height: b.height || b.play_addr?.height || 0,
     width: b.width || b.play_addr?.width || 0,
     bitrate: b.bitRate || b.bit_rate || 0,
     quality: b.gearName || b.qualityType || b.quality_type || ''
   })).filter(x => x.url);
   if (!out.length) {
     const u = v.playApi || v.playAddr?.[0]?.url || v.play_addr?.url_list?.[0] || '';
     if (u) out.push({url:u,height:v.height||0,width:v.width||0,bitrate:0,quality:''});
   }
   const seen = new Set();
   return out.filter(x => {if(seen.has(x.url))return false;seen.add(x.url);return true;})
     .sort((a,b)=>(b.height-a.height)||(b.bitrate-a.bitrate));
 };
 let vd = window.SSR_RENDER_DATA?.app?.videoDetail || null;
 let aweme = null;
 const href = location.href;
 let id = (href.match(/\/(?:video|note)\/(\d+)/) || [])[1] || '';
 if (vd) id = vd.awemeId || id;
 if ((!vd || (!vd.video && !(vd.images||[]).length)) && id) {
   try {
     const endpoint='/aweme/v1/web/aweme/detail/?aweme_id='+encodeURIComponent(id)+'&aid=6383&channel=channel_pc_web&device_platform=webapp';
     const response=await fetch(endpoint,{credentials:'include'});
     const json=await response.json();
     if(json.status_code===0)aweme=json.aweme_detail||null;
   } catch (_) {}
 }
 const title=(vd?.desc||vd?.itemTitle||aweme?.desc||'').trim();
 const author=vd?.authorInfo?.nickname||aweme?.author?.nickname||'';
 const rawVideo=vd?.video||aweme?.video||null;
 let formats=variants(rawVideo);
 const rawImages=vd?.images||aweme?.images||[];
 const items=rawImages.map((it,index)=>{
   const img=it.urlList||it.url_list||it.displayImage||it.display_image||it.downloadUrlList||it.download_url_list||[];
   const imageUrls=urls(img);
   const vf=variants(it.video);
   return {index,media_type:vf.length?'video':'image',cover:imageUrls[0]||vf[0]?.url||'',image_urls:imageUrls,formats:vf};
 });
 const isSlide=!!(vd?.isSlides||vd?.mediaType===42||vd?.awemeType===68||aweme?.images?.some(x=>x.video));
 if(!items.length&&rawVideo){
   const c=rawVideo.cover||rawVideo.originCover||rawVideo.dynamicCover;
   items.push({index:0,media_type:'video',cover:urls(c)[0]||'',image_urls:[],formats});
 }
 if(!items.length){
   const imgs=[...document.querySelectorAll('img')].map(x=>x.currentSrc||x.src).filter(x=>x&&/aweme[-_]image/i.test(x));
   [...new Set(imgs)].forEach((u,index)=>items.push({index,media_type:'image',cover:u,image_urls:[u],formats:[]}));
 }
 const type=isSlide?'slide':(items.some(x=>x.media_type==='video')?'video':(items.length?'image':'unknown'));
 if(!formats.length&&items[0]?.formats?.length)formats=items[0].formats;
 return {type,title,author,aweme_id:id,formats,items};
}
"""

def _open(url):
    pw=sync_playwright().start()
    browser=None
    try:
        browser=pw.chromium.launch(headless=True,args=["--no-sandbox","--disable-dev-shm-usage","--disable-blink-features=AutomationControlled"])
        context=browser.new_context(viewport={"width":1440,"height":900},user_agent=UA,locale="zh-CN")
        page=context.new_page()
        page.goto(url,wait_until="domcontentloaded",timeout=30000)
        try: page.wait_for_load_state("networkidle",timeout=5000)
        except Exception: pass
        page.wait_for_timeout(1800)
        data=page.evaluate(EXTRACT_JS)
        if not isinstance(data,dict) or data.get("type")=="unknown":
            raise RuntimeError("抖音页面已打开，但没有提取到公开媒体资源；可能需要登录或遇到平台验证。")
        return pw,browser,context,page,data
    except Exception:
        if browser: browser.close()
        pw.stop()
        raise

def parse_douyin(url):
    pw=browser=context=None
    try:
        pw,browser,context,page,data=_open(url)
        formats=[{"format_id":"f"+str(i),"height":f.get("height") or None,
                  "width":f.get("width") or None,"bitrate":f.get("bitrate") or None,
                  "ext":"mp4","has_audio":True,"note":str(f.get("quality") or "")}
                 for i,f in enumerate(data.get("formats") or [])]
        items=[{"index":x.get("index",i),"media_type":x.get("media_type","image"),
                "thumbnail":x.get("cover") or (x.get("image_urls") or [None])[0]}
               for i,x in enumerate(data.get("items") or [])]
        return {"platform":"douyin","type":data["type"],"title":data.get("title") or "抖音公开内容",
                "uploader":data.get("author") or "",
                "thumbnail":next((x["thumbnail"] for x in items if x.get("thumbnail")),None),
                "formats":formats,"items":items,
                "source_note":"只显示平台当前公开返回的媒体版本，不代表上传前原始母版。"}
    finally:
        if context: context.close()
        if browser: browser.close()
        if pw: pw.stop()

def download_douyin(url,format_id,output_dir):
    root=Path(output_dir);root.mkdir(parents=True,exist_ok=True)
    pw=browser=context=None
    try:
        pw,browser,context,page,data=_open(url)
        headers={"Referer":"https://www.douyin.com/","User-Agent":UA}
        items=data.get("items") or []
        if format_id=="all_images":
            chosen=[]
            for item in items:
                if item.get("media_type")=="image":
                    urls=item.get("image_urls") or ([item.get("cover")] if item.get("cover") else [])
                    if urls: chosen.append((item.get("index",len(chosen)),urls[0]))
            if not chosen: raise RuntimeError("没有提取到可下载图片")
            target=root/"douyin_images.zip"
            with zipfile.ZipFile(target,"w",zipfile.ZIP_DEFLATED) as archive:
                for i,u in chosen:
                    r=page.request.get(u,headers=headers,timeout=60000)
                    if not r.ok: raise RuntimeError("图片下载失败，HTTP "+str(r.status))
                    c=r.headers.get("content-type","").lower()
                    ext=".png" if "png" in c else (".webp" if "webp" in c else ".jpg")
                    archive.writestr("image_"+str(i+1).zfill(3)+ext,r.body())
            return target,"抖音图集.zip","application/zip"
        if format_id.startswith("image_"):
            i=int(format_id.split("_",1)[1])
            item=next((x for x in items if x.get("index")==i and x.get("media_type")=="image"),None)
            urls=(item or {}).get("image_urls") or ([item.get("cover")] if item and item.get("cover") else [])
            if not urls: raise RuntimeError("没有找到该图片")
            r=page.request.get(urls[0],headers=headers,timeout=60000)
            if not r.ok: raise RuntimeError("图片下载失败，HTTP "+str(r.status))
            c=r.headers.get("content-type","").lower()
            ext=".png" if "png" in c else (".webp" if "webp" in c else ".jpg")
            target=root/("douyin_image"+ext);target.write_bytes(r.body())
            return target,"抖音图片"+ext,c or "application/octet-stream"
        source=data.get("formats") or []
        if format_id.startswith("slide_"):
            i=int(format_id.split("_",1)[1])
            item=next((x for x in items if x.get("index")==i and x.get("media_type")=="video"),None)
            source=(item or {}).get("formats") or []
            index=0
        else:
            index=int(format_id[1:]) if format_id.startswith("f") else 0
        if not source: raise RuntimeError("没有可下载的视频版本")
        index=max(0,min(index,len(source)-1))
        r=page.request.get(source[index]["url"],headers=headers,timeout=120000)
        if not r.ok: raise RuntimeError("视频下载失败，HTTP "+str(r.status))
        if not r.body(): raise RuntimeError("下载结果为空")
        target=root/"douyin_video.mp4";target.write_bytes(r.body())
        return target,"抖音视频.mp4","video/mp4"
    finally:
        if context: context.close()
        if browser: browser.close()
        if pw: pw.stop()
