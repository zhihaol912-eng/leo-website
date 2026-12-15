const pages={
about:{kicker:"01 / THE PERSON",title:"About me",art:"art-about",copy:"你好，我是李志豪。<br><br>这是我的个人空间，也是一个持续更新的自我记录。<br><br>我相信一个人不必被几行简介定义。这里会慢慢放进我的经历、兴趣、想法，以及那些值得留下的瞬间。"},
works:{kicker:"02 / CREATIVE OUTPUT",title:"Selected works",art:"art-works",copy:""},
thoughts:{kicker:"03 / INNER WORLD",title:"Thoughts",art:"art-thoughts",copy:"一些想法，一些问题，一些还没有答案的事情。<br><br>记录正在发生的思考，也记录那些慢慢改变我的观点。<br><br><span class='quiet'>A COLLECTION OF THOUGHTS</span>"},
contact:{kicker:"04 / SAY HELLO",title:"Connection",art:"art-contact",copy:"如果你想认识我、交流想法，或者有合作的可能，可以在这里留下联系信息。<br><br><span class='quiet'>zhihaol912@gmail.com</span>"}};
const home=document.querySelector("#home"),detail=document.querySelector("#detail");let portfolioWorks=[],portfolioAssets={},portfolioCopy={};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let activeWorkCategory=null;
function categoryLabel(value){const labels={PROJECT:"PROJECTS",DESIGN:"DESIGN",PHOTOGRAPHY:"PHOTOGRAPHY",EXPERIMENT:"EXPERIMENTS",WRITING:"WRITING",OTHER:"OTHER"};return labels[value]||String(value||"PROJECT").toUpperCase();}
function renderWorks(){
 const ordered=portfolioWorks.slice().sort((a,b)=>Number(!!b.featured)-Number(!!a.featured)||(a.sort_order||0)-(b.sort_order||0));
 if(!ordered.length){pages.works.copy='<div class="works-empty"><span class="eyebrow">THE ARCHIVE IS OPEN</span><p>第一件作品正在路上。</p></div>';return;}
 if(!activeWorkCategory){
  const groups=[...new Set(ordered.map(w=>w.category||"PROJECT"))];
  let html='<div class="works-intro"><div><span class="eyebrow">THE CREATIVE ARCHIVE</span><p>从一个方向进入，慢慢看见每件作品背后的想法。</p></div><span class="archive-count">'+String(ordered.length).padStart(2,"0")+' WORKS</span></div><div class="category-grid">';
  groups.forEach((cat,i)=>{const items=ordered.filter(w=>(w.category||"PROJECT")===cat),sample=items.find(w=>w.cover_image_url||w.image_url),cover=sample&&(sample.cover_image_url||sample.image_url);html+='<button class="category-card" type="button" data-category="'+esc(cat)+'"><span class="category-image">'+(cover?'<img src="'+esc(cover)+'" alt="" loading="lazy">':'<span class="work-placeholder"></span>')+'<i>ENTER ARCHIVE ↗</i></span><span class="category-meta"><span class="portfolio-index">'+String(i+1).padStart(2,"0")+' / '+String(items.length).padStart(2,"0")+' ITEMS</span><strong>'+esc(categoryLabel(cat))+'</strong><small>'+esc(items[0]?.description||"A selection of visual explorations")+'</small></span></button>';});
  pages.works.copy=html+'</div>';return;
 }
 const items=ordered.filter(w=>(w.category||"PROJECT")===activeWorkCategory);
 let html='<div class="works-intro category-heading"><div><button class="archive-back" type="button" data-category-back>← ALL CATEGORIES</button><span class="eyebrow">COLLECTION / '+esc(activeWorkCategory)+'</span><p>'+esc(categoryLabel(activeWorkCategory))+' — '+items.length+' selected works</p></div></div><div class="portfolio-grid">';
 items.forEach((w,i)=>{const cover=w.cover_image_url||w.image_url;html+='<button class="portfolio-card '+(i%3===1?'wide-card':'')+'" type="button" data-work="'+esc(w.id)+'"><span class="portfolio-image">'+(cover?'<img src="'+esc(cover)+'" alt="'+esc(w.title)+'" loading="lazy">':'<span class="work-placeholder"></span>')+'<i>VIEW PROJECT ↗</i></span><span class="portfolio-meta"><span class="portfolio-index">'+String(i+1).padStart(2,"0")+' / '+esc(w.category||"PROJECT")+'</span><strong>'+esc(w.title)+'</strong><small>'+esc(w.year||"")+(w.role_text?' · '+esc(w.role_text):"")+'</small></span></button>';});
 pages.works.copy=html+'</div>';
}

function showPage(id){const p=pages[id];if(!p)return;if(id==="works")activeWorkCategory=null;document.querySelector("#detail-back").hidden=true;home.classList.remove("active");detail.classList.add("active");document.querySelector("#detail-kicker").textContent=p.kicker;document.querySelector("#detail-title").textContent=p.title;document.querySelector("#detail-copy").innerHTML=p.copy;const art=document.querySelector("#detail-art");art.className="detail-art "+p.art;art.style.backgroundImage=portfolioAssets[id+"-detail"]?`url("${portfolioAssets[id+"-detail"]}")`:"";detail.dataset.current=id;window.scrollTo({top:0,behavior:"smooth"});}
function openWork(id){const w=portfolioWorks.find(x=>String(x.id)===String(id));if(!w)return;home.classList.remove("active");detail.classList.add("active");document.querySelector("#detail-back").hidden=false;document.querySelector("#detail-back").textContent="← "+categoryLabel(w.category||"PROJECT");document.querySelector("#detail-kicker").textContent=(w.category||"PROJECT")+(w.year?" / "+w.year:"");document.querySelector("#detail-title").textContent=w.title;const art=document.querySelector("#detail-art"),cover=w.cover_image_url||w.image_url;art.className="detail-art work-detail-cover";art.style.backgroundImage=cover?'url("'+cover.replace(/["\\]/g,"")+'")':"";
const gallery=Array.isArray(w.gallery_urls)?w.gallery_urls.map(item=>typeof item==="string"?{url:item,note:""}:{url:item?.url||item?.image_url||"",note:item?.note||item?.caption||""}).filter(item=>item.url):[];let html=(w.role_text?'<p class="work-role">'+esc(w.role_text)+'</p>':"")+'<div class="work-detail-text">'+esc(w.content_text||w.description||"").replace(/\n/g,"<br>")+'</div>';
if(gallery.length)html+='<div class="work-gallery">'+gallery.map((item,i)=>'<figure class="work-gallery-item"><img src="'+esc(item.url)+'" alt="'+esc(w.title)+' · '+(i+1)+'" loading="lazy">'+(item.note?'<figcaption>'+esc(item.note)+'</figcaption>':"")+'</figure>').join("")+'</div>';
if(w.project_url)html+='<a class="project-link" href="'+esc(w.project_url)+'" target="_blank" rel="noopener">EXPLORE PROJECT ↗</a>';
document.querySelector("#detail-copy").innerHTML=html;detail.dataset.current="work";detail.dataset.workId=String(id);window.scrollTo({top:0,behavior:"smooth"});}
function goHome(){activeWorkCategory=null;document.querySelector("#detail-back").hidden=true;detail.classList.remove("active");home.classList.add("active");window.scrollTo({top:0,behavior:"smooth"});}
document.querySelectorAll("[data-page]").forEach(t=>{t.addEventListener("click",()=>showPage(t.dataset.page));t.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();showPage(t.dataset.page);}});});
document.querySelector("#detail-copy").addEventListener("click",e=>{const back=e.target.closest("[data-category-back]");if(back){activeWorkCategory=null;renderWorks();document.querySelector("#detail-copy").innerHTML=pages.works.copy;return;}const category=e.target.closest("[data-category]");if(category){activeWorkCategory=category.dataset.category;renderWorks();document.querySelector("#detail-copy").innerHTML=pages.works.copy;return;}const c=e.target.closest("[data-work]");if(c)openWork(c.dataset.work);});
document.querySelector("#detail-back").addEventListener("click",()=>{const w=portfolioWorks.find(x=>String(x.id)===detail.dataset.workId);activeWorkCategory=w?(w.category||"PROJECT"):null;renderWorks();document.querySelector("#detail-copy").innerHTML=pages.works.copy;document.querySelector("#detail-kicker").textContent=pages.works.kicker;document.querySelector("#detail-title").textContent=pages.works.title;const art=document.querySelector("#detail-art");art.className="detail-art "+pages.works.art;art.style.backgroundImage=portfolioAssets["works-detail"]?'url("'+portfolioAssets["works-detail"]+'")':"";document.querySelector("#detail-back").hidden=true;detail.dataset.current="works";window.scrollTo({top:0,behavior:"smooth"});});
const brand=document.querySelector("#brand-back");brand.addEventListener("click",goHome);brand.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();goHome();}});
function nextPage(){const ids=Object.keys(pages),i=ids.indexOf(detail.dataset.current);showPage(ids[(i+1)%ids.length]);}
const next=document.querySelector("#next-page");next.addEventListener("click",nextPage);next.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();nextPage();}});
renderWorks();
(async function syncLeoContent(){
 const cfg=window.LEO_SUPABASE_CONFIG||{};
 if(!window.supabase||!cfg.url||!cfg.publishableKey)return;
 let client,refreshing=false,lastSnapshot="";

 const copyTargets={"home.title":".intro h1","home.eyebrow":".intro .eyebrow","home.subtitle":".intro .subtitle","home.hint":".intro .hint","home.about":".art-about span","home.works":".art-works span","home.thoughts":".art-thoughts span","home.contact":".art-contact span","home.footnote":"#home .footnote","header.left":".topbar span:first-child","header.right":".topbar span:last-child","detail.archive":".detail-top > .eyebrow","detail.end":".end .eyebrow","detail.next":"#next-page","footer.left":"footer span:first-child","footer.right":"footer span:last-child"};
 const applyCopy=values=>{
  portfolioCopy=values||{};
  Object.entries(copyTargets).forEach(([key,selector])=>{
   const el=document.querySelector(selector),value=portfolioCopy[key];
   if(!el)return;
   if(typeof value==="string"&&value.length)el.textContent=value;
   const raw=portfolioCopy["style."+key];
   let cfg={};try{cfg=JSON.parse(raw||"{}")||{};}catch(e){}
   el.classList.remove("copy-effect-blink","copy-effect-pulse","copy-effect-neon","copy-effect-rainbow","copy-effect-shake");
   el.style.color="";
   el.style.textShadow="";
   el.removeAttribute("data-copy-prefix");
   el.removeAttribute("data-copy-speed");
   if(/^#[0-9a-f]{6}$/i.test(cfg.color||""))el.style.color=cfg.color;
   if(["blink","pulse","neon","rainbow","shake"].includes(cfg.effect))el.classList.add("copy-effect-"+cfg.effect);
   if(cfg.effect==="neon")el.style.textShadow="0 0 7px currentColor,0 0 18px currentColor";
   if(typeof cfg.prefix==="string"&&cfg.prefix.trim())el.setAttribute("data-copy-prefix",cfg.prefix.slice(0,8));
   if(["slow","normal","fast"].includes(cfg.speed))el.setAttribute("data-copy-speed",cfg.speed);
  });
 };

 const applyAssets=assets=>{
  portfolioAssets={};
  (assets||[]).forEach(a=>{if(a.image_url)portfolioAssets[a.asset_key]=a.image_url;});
  const hero=document.querySelector(".hero-photo");
  if(hero&&portfolioAssets.hero)hero.style.backgroundImage=`url("${portfolioAssets.hero}")`;
  const tileMap={"about-card":".art-about","works-card":".art-works","thoughts-card":".art-thoughts","contact-card":".art-contact"};
  Object.entries(tileMap).forEach(([key,selector])=>{const el=document.querySelector(selector);if(el&&portfolioAssets[key])el.style.backgroundImage=`url("${portfolioAssets[key]}")`;});
  const current=detail.dataset.current;
  if(current&&current!=="work"){
   const art=document.querySelector("#detail-art"),url=portfolioAssets[current+"-detail"];
   if(art)art.style.backgroundImage=url?`url("${url}")`:"";
  }
 };
 const refreshContent=async()=>{
  if(refreshing||document.visibilityState==="hidden")return;
  refreshing=true;
  try{
   const [pageRes,assetRes,workRes,copyRes]=await Promise.all([
    client.from("site_pages").select("slug,kicker,title,content_text"),
    client.from("site_assets").select("asset_key,image_url"),
    client.from("site_works").select("id,title,description,image_url,category,cover_image_url,gallery_urls,project_url,year,sort_order,featured,role_text,content_text").order("featured",{ascending:false}).order("sort_order").order("created_at",{ascending:false}),
    client.from("site_copy").select("copy_key,copy_value")
   ]);
   if(pageRes.error||assetRes.error||workRes.error||copyRes.error){console.warn("LEO content refresh incomplete",pageRes.error||assetRes.error||workRes.error||copyRes.error);return;}
   const nextPages=pageRes.data||[],nextAssets=assetRes.data||[],nextWorks=workRes.data||[],nextCopy=Object.fromEntries((copyRes.data||[]).map(x=>[x.copy_key,x.copy_value]));
   const snapshot=JSON.stringify({pages:nextPages,assets:nextAssets,works:nextWorks,copy:nextCopy});
   if(snapshot===lastSnapshot)return;
   lastSnapshot=snapshot;
   applyCopy(nextCopy);
   nextPages.forEach(r=>{
    if(!pages[r.slug])return;
    pages[r.slug].kicker=r.kicker||pages[r.slug].kicker;
    pages[r.slug].title=r.title||pages[r.slug].title;
    if(r.slug!=="works")pages[r.slug].copy=esc(r.content_text||"").replace(/\n/g,"<br>");
   });
   applyAssets(nextAssets);
   portfolioWorks=nextWorks;
   renderWorks();
   const current=detail.dataset.current;
   if(current==="work"){
    const currentWork=portfolioWorks.find(w=>String(w.id)===detail.dataset.workId);
    if(currentWork)openWork(currentWork.id);else goHome();
   }else if(current&&pages[current]){
    document.querySelector("#detail-kicker").textContent=pages[current].kicker;
    document.querySelector("#detail-title").textContent=pages[current].title;
    document.querySelector("#detail-copy").innerHTML=pages[current].copy;
   }
  }catch(e){console.warn("LEO cloud content unavailable",e);}
  finally{refreshing=false;}
 };
 try{
  client=window.supabase.createClient(cfg.url,cfg.publishableKey);
  await refreshContent();
  // Realtime gives near-instant updates; polling is the safety net for sleeping or disconnected browsers.
  client.channel("leo-public-content-live")
   .on("postgres_changes",{event:"*",schema:"public",table:"site_works"},refreshContent)
   .on("postgres_changes",{event:"*",schema:"public",table:"site_assets"},refreshContent)
   .on("postgres_changes",{event:"*",schema:"public",table:"site_pages"},refreshContent)
   .on("postgres_changes",{event:"*",schema:"public",table:"site_copy"},refreshContent)
   .subscribe((status,error)=>{if(status!=="SUBSCRIBED")console.warn("LEO realtime status",status,error||"");});
  window.setInterval(refreshContent,45000);
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")refreshContent();});
  window.addEventListener("focus",refreshContent);
 }catch(e){console.warn("LEO cloud content unavailable",e);renderWorks();}
})();