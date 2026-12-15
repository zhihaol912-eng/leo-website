/* LEO image history — supports legacy string URLs and annotated gallery objects. */
(()=>{
 const cfg=window.LEO_SUPABASE_CONFIG||{};
 if(!window.supabase||!cfg.url||!cfg.publishableKey)return;
 const db=window.supabase.createClient(cfg.url,cfg.publishableKey),$=id=>document.getElementById(id);
 let busy=false;
 const imageUrl=item=>typeof item==="string"?item:(item?.url||item?.image_url||"");
 async function record(scope,ref,url){
  if(!url)return;
  const {error}=await db.from("site_image_versions").insert({scope,reference_id:String(ref),image_url:String(url)});
  if(error)console.warn("LEO image history record failed",error);
 }
 function addControls(){
  document.querySelectorAll(".asset-item").forEach(card=>{
   const key=card.querySelector("[data-asset-save]")?.dataset.assetSave,controls=card.querySelector(".asset-controls");
   if(key&&controls&&!controls.querySelector("[data-revision-open]")){
    const b=document.createElement("button");b.type="button";b.className="secondary";b.dataset.revisionOpen="asset";b.dataset.revisionRef=key;b.textContent="历史版本 / 修改记录";controls.appendChild(b);
   }
  });
  document.querySelectorAll(".work-item").forEach(card=>{
   const id=card.querySelector("[data-edit]")?.dataset.edit;
   if(!id||card.querySelector("[data-revision-open]"))return;
   const b=document.createElement("button");b.type="button";b.className="secondary";b.dataset.revisionOpen="work-cover";b.dataset.revisionRef=id;b.textContent="封面版本";card.appendChild(b);
   db.from("site_works").select("gallery_urls").eq("id",id).maybeSingle().then(({data,error})=>{
    if(error){console.warn("LEO gallery history controls unavailable",error);return;}
    (data?.gallery_urls||[]).forEach((item,i)=>{
     if(card.querySelector('[data-gallery-revision="'+i+'"]'))return;
     const g=document.createElement("button");g.type="button";g.className="secondary";g.dataset.revisionOpen="work-gallery";g.dataset.revisionRef=id+":"+i;g.dataset.galleryRevision=i;g.textContent="图集 "+(i+1)+" 版本";card.appendChild(g);
    });
   });
  });
 }
 const observer=new MutationObserver(addControls);observer.observe(document.body,{childList:true,subtree:true});addControls();
 function historyBox(scope){
  let el=$("image-history-list");
  if(!el){el=document.createElement("div");el.id="image-history-list";el.className="image-history-list";}
  const parent=scope==="asset"?$("assets-panel"):$("works-panel");
  if(parent&&el.parentElement!==parent)parent.appendChild(el);
  return el;
 }
 async function openHistory(scope,ref){
  const box=historyBox(scope);if(!box)return;
  box.innerHTML="<p>正在读取历史版本……</p>";
  const {data,error}=await db.from("site_image_versions").select("*").eq("scope",scope).eq("reference_id",String(ref)).order("created_at",{ascending:false});
  if(error){box.textContent="读取失败："+error.message;return;}
  box.innerHTML="<h3>图片历史版本</h3>"+(data||[]).map((v,i)=>'<article class="image-version"><img src="'+String(v.image_url||"").replace(/&/g,"&amp;").replace(/"/g,"&quot;")+'" alt=""><div><strong>版本 '+(data.length-i)+'</strong><small>'+new Date(v.created_at).toLocaleString()+'</small></div><button type="button" data-revision-restore="'+v.id+'" data-revision-scope="'+scope+'" data-revision-ref="'+String(ref).replace(/"/g,"&quot;")+'">恢复此版本</button></article>').join("")||"<p>还没有历史版本。后续每次替换都会留下记录。</p>";
  box.scrollIntoView({behavior:"smooth",block:"nearest"});
 }
 document.addEventListener("click",async e=>{
  const open=e.target.closest("[data-revision-open]");
  if(open){openHistory(open.dataset.revisionOpen,open.dataset.revisionRef);return;}
  const restore=e.target.closest("[data-revision-restore]");if(!restore)return;
  const {data,error}=await db.from("site_image_versions").select("*").eq("id",restore.dataset.revisionRestore).single();
  if(error||!data)return alert("读取版本失败："+(error?.message||""));
  const scope=restore.dataset.revisionScope,ref=restore.dataset.revisionRef;
  try{
   if(scope==="asset"){
    const old=await db.from("site_assets").select("image_url,label").eq("asset_key",ref).maybeSingle();
    if(old.error)throw old.error;
    if(old.data?.image_url)await record("asset",ref,old.data.image_url);
    const r=await db.from("site_assets").upsert({asset_key:ref,label:old.data?.label||ref,image_url:data.image_url,updated_at:new Date().toISOString()},{onConflict:"asset_key"});
    if(r.error)throw r.error;
   }else if(scope==="work-cover"){
    const old=await db.from("site_works").select("cover_image_url,image_url").eq("id",ref).single();
    if(old.error)throw old.error;
    const current=old.data.cover_image_url||old.data.image_url;if(current)await record("work-cover",ref,current);
    const r=await db.from("site_works").update({cover_image_url:data.image_url,image_url:data.image_url}).eq("id",ref);
    if(r.error)throw r.error;
   }else if(scope==="work-gallery"){
    const [workId,indexText]=String(ref).split(":"),idx=Number(indexText);
    if(!Number.isInteger(idx)||idx<0)throw new Error("图片位置无效");
    const old=await db.from("site_works").select("gallery_urls").eq("id",workId).single();
    if(old.error)throw old.error;
    const gallery=Array.isArray(old.data?.gallery_urls)?old.data.gallery_urls:[];
    if(!gallery[idx])throw new Error("这张照片已从作品中移除，无法直接恢复到原位置");
    const current=imageUrl(gallery[idx]);if(current)await record("work-gallery",ref,current);
    gallery[idx]=typeof gallery[idx]==="string"?data.image_url:{...gallery[idx],url:data.image_url};
    const r=await db.from("site_works").update({gallery_urls:gallery}).eq("id",workId);
    if(r.error)throw r.error;
   }
   alert("已恢复该版本，照片备注会保留。");location.reload();
  }catch(err){alert("恢复失败："+err.message);}
 });
 // Record before/after image URLs after a successful work save. This detects per-photo
 // replacements even though the individual file inputs are cleared after selection.
 document.addEventListener("submit",e=>{
  if(e.target.id!=="work-form"||busy)return;
  busy=true;
  const id=$("work-id")?.value||"";
  (async()=>{
   const oldResult=id?await db.from("site_works").select("cover_image_url,image_url,gallery_urls").eq("id",id).maybeSingle():{data:null,error:null};
   if(oldResult.error)console.warn("LEO image history pre-save read failed",oldResult.error);
   const old=oldResult.data;
   const finish=async()=>{
    const status=$("work-message")?.textContent||"";
    if(status.includes("作品已保存")){
     try{
      let row=null;
      if(id){const r=await db.from("site_works").select("id,cover_image_url,image_url,gallery_urls").eq("id",id).maybeSingle();if(r.error)throw r.error;row=r.data;}
      else{const r=await db.from("site_works").select("id,cover_image_url,image_url,gallery_urls").order("created_at",{ascending:false}).limit(1);if(r.error)throw r.error;row=r.data?.[0]||null;}
      if(row){
       const key=String(row.id),beforeCover=old?.cover_image_url||old?.image_url||"",afterCover=row.cover_image_url||row.image_url||"";
       if(beforeCover!==afterCover){if(beforeCover)await record("work-cover",key,beforeCover);if(afterCover)await record("work-cover",key,afterCover);}
       const before=old?.gallery_urls||[],after=row.gallery_urls||[];
       for(let i=0;i<Math.max(before.length,after.length);i++){
        const beforeUrl=imageUrl(before[i]),afterUrl=imageUrl(after[i]);
        if(beforeUrl!==afterUrl){const ref=key+":"+i;if(beforeUrl)await record("work-gallery",ref,beforeUrl);if(afterUrl)await record("work-gallery",ref,afterUrl);}
       }
      }
     }catch(err){console.warn("LEO image history sync failed",err);}
     busy=false;return;
    }
    if(status.includes("保存失败")){busy=false;return;}
    setTimeout(finish,700);
   };
   setTimeout(finish,700);
  })().catch(err=>{console.warn("LEO image history setup failed",err);busy=false;});
 },true);
 // Keep a history trail for visual asset changes.
 document.addEventListener("click",e=>{
  const btn=e.target.closest("[data-asset-save]");if(!btn)return;
  const card=btn.closest(".asset-item"),key=btn.dataset.assetSave,old=card?.querySelector("img.asset-preview")?.src||"";
  const check=async()=>{
   const status=$("assets-message")?.textContent||"";
   if(status.includes("已更新")){
    const now=await db.from("site_assets").select("image_url").eq("asset_key",key).maybeSingle();
    if(old)await record("asset",key,old);if(now.data?.image_url)await record("asset",key,now.data.image_url);
   }else if(status.includes("上传失败")||status.includes("读取视觉素材失败"))return;
   else setTimeout(check,700);
  };
  setTimeout(check,700);
 });
})();
