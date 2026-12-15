let pageContentData={};
function pageSectionsHtml(slug){
 const p=pageContentData[slug]||{},base=String(p.content_text||"").trim(),extras=Array.isArray(p.content_sections)?p.content_sections:[];
 let html=base?esc(base).replace(/\n/g,"<br>"):"";
 extras.forEach(section=>{
  const heading=String(section?.heading||"").trim(),body=String(section?.text||"").trim();
  if(!heading&&!body)return;
  html+='<section class="page-copy-section">'+(heading?"<h3>"+esc(heading)+"</h3>":"")+(body?"<p>"+esc(body).replace(/\n/g,"<br>")+"</p>":"")+"</section>";
 });
 return html;
}
const pages={
about:{kicker:"01 / THE PERSON",title:"About me",art:"art-about",copy:"你好，我是李志豪。<br><br>这是我的个人空间，也是一个持续更新的自我记录。<br><br>我相信一个人不必被几行简介定义。这里会慢慢放进我的经历、兴趣、想法，以及那些值得留下的瞬间。"},
works:{kicker:"02 / CREATIVE OUTPUT",title:"Selected works",art:"art-works",copy:""},
thoughts:{kicker:"03 / INNER WORLD",title:"Thoughts",art:"art-thoughts",copy:"一些想法，一些问题，一些还没有答案的事情。<br><br>记录正在发生的思考，也记录那些慢慢改变我的观点。<br><br><span class='quiet'>A COLLECTION OF THOUGHTS</span>"},
contact:{kicker:"04 / SAY HELLO",title:"Connection",art:"art-contact",copy:"如果你想认识我、交流想法，或者有合作的可能，可以在这里留下联系信息。<br><br><span class='quiet'>zhihaol912@gmail.com</span>"}};
const home=document.querySelector("#home"),detail=document.querySelector("#detail");let portfolioWorks=[],portfolioAssets={},portfolioCopy={};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let activeWorkCategory=null,activeThoughtId=null;
function categoryLabel(value){const labels={PROJECT:"PROJECTS",DESIGN:"DESIGN",PHOTOGRAPHY:"PHOTOGRAPHY",EXPERIMENT:"EXPERIMENTS",WRITING:"WRITING",OTHER:"OTHER"};return labels[value]||String(value||"PROJECT").toUpperCase();}
function renderWorks(){
 const ordered=portfolioWorks.slice().sort((a,b)=>Number(!!b.featured)-Number(!!a.featured)||(a.sort_order||0)-(b.sort_order||0));
 if(!ordered.length){pages.works.copy=pageSectionsHtml("works")+'<div class="works-empty"><span class="eyebrow">THE ARCHIVE IS OPEN</span><p>第一件作品正在路上。</p></div>';return;}
 if(!activeWorkCategory){
  const groups=[...new Set(ordered.map(w=>w.category||"PROJECT"))];
  let html='<div class="works-intro"><div><span class="eyebrow">THE CREATIVE ARCHIVE</span><p>从一个方向进入，慢慢看见每件作品背后的想法。</p></div><span class="archive-count">'+String(ordered.length).padStart(2,"0")+' WORKS</span></div><div class="category-grid">';
  groups.forEach((cat,i)=>{const items=ordered.filter(w=>(w.category||"PROJECT")===cat),sample=items.find(w=>w.cover_image_url||w.image_url),cover=sample&&(sample.cover_image_url||sample.image_url);html+='<button class="category-card" type="button" data-category="'+esc(cat)+'"><span class="category-image">'+(cover?'<img src="'+esc(cover)+'" alt="" loading="lazy">':'<span class="work-placeholder"></span>')+'<i>ENTER ARCHIVE ↗</i></span><span class="category-meta"><span class="portfolio-index">'+String(i+1).padStart(2,"0")+' / '+String(items.length).padStart(2,"0")+' ITEMS</span><strong>'+esc(categoryLabel(cat))+'</strong><small>'+esc(items[0]?.description||"A selection of visual explorations")+'</small></span></button>';});
  pages.works.copy=pageSectionsHtml("works")+html+'</div>';return;
 }
 const items=ordered.filter(w=>(w.category||"PROJECT")===activeWorkCategory);
 let html='<div class="works-intro category-heading"><div><button class="archive-back" type="button" data-category-back>← ALL CATEGORIES</button><span class="eyebrow">COLLECTION / '+esc(activeWorkCategory)+'</span><p>'+esc(categoryLabel(activeWorkCategory))+' — '+items.length+' selected works</p></div></div><div class="portfolio-grid">';
 items.forEach((w,i)=>{const cover=w.cover_image_url||w.image_url;html+='<button class="portfolio-card '+(i%3===1?'wide-card':'')+'" type="button" data-work="'+esc(w.id)+'"><span class="portfolio-image">'+(cover?'<img src="'+esc(cover)+'" alt="'+esc(w.title)+'" loading="lazy">':'<span class="work-placeholder"></span>')+'<i>VIEW PROJECT ↗</i></span><span class="portfolio-meta"><span class="portfolio-index">'+String(i+1).padStart(2,"0")+' / '+esc(w.category||"PROJECT")+'</span><strong>'+esc(w.title)+'</strong><small>'+esc(w.year||"")+(w.role_text?' · '+esc(w.role_text):"")+'</small></span></button>';});
 pages.works.copy=pageSectionsHtml("works")+html+'</div>';
}


function getThoughtArticles(){const raw=pageContentData.thoughts?.content_sections;return Array.isArray(raw)?raw.filter(x=>x&&x.title):[];}
function renderThoughts(){
 const articles=getThoughtArticles().slice().sort((a,b)=>String(b.published_at||"").localeCompare(String(a.published_at||"")));
 if(!articles.length){pages.thoughts.copy=pageSectionsHtml("thoughts")+'<div class="works-empty"><span class="eyebrow">THE JOURNAL IS OPEN</span><p>第一篇想法正在酝酿。</p></div>';return;}
 let html='<div class="thoughts-intro"><span class="eyebrow">NOTES FROM THE INNER WORLD</span><p>记录值得留下的念头、观察与思考。</p><span class="archive-count">'+String(articles.length).padStart(2,"0")+' ARTICLES</span></div><div class="thoughts-list">';
 articles.forEach((a,i)=>{html+='<button type="button" class="thought-card" data-thought-article="'+esc(a.id)+'">'+(a.cover_url?'<span class="thought-card-image"><img src="'+esc(a.cover_url)+'" alt="" loading="lazy"></span>':'<span class="thought-card-image thought-card-placeholder"></span>')+'<span class="thought-card-copy"><small>'+esc(a.published_at||"")+' · ARTICLE '+String(i+1).padStart(2,"0")+'</small><strong>'+esc(a.title)+'</strong>'+(a.summary?'<span>'+esc(a.summary)+'</span>':"")+'<i>READ ARTICLE ↗</i></span></button>';});
 pages.thoughts.copy=pageSectionsHtml("thoughts")+html+'</div>';
}
function openThought(id){
 const a=getThoughtArticles().find(x=>String(x.id)===String(id));if(!a)return;
 activeThoughtId=String(id);home.classList.remove("active");detail.classList.add("active");
 const back=document.querySelector("#detail-back");back.hidden=false;back.textContent="← ALL THOUGHTS";
 document.querySelector("#detail-kicker").textContent=(a.published_at||"THOUGHTS")+" / JOURNAL";
 document.querySelector("#detail-title").textContent=a.title;
 const art=document.querySelector("#detail-art");art.className="detail-art thought-detail-cover";art.style.backgroundImage=a.cover_url?'url("'+a.cover_url+'")':"";
 let html=a.summary?'<p class="thought-summary">'+esc(a.summary)+'</p>':"";
 (a.blocks||[]).forEach(b=>{if(b.type==="image"&&b.url){html+='<figure class="thought-article-image"><img src="'+esc(b.url)+'" alt="" loading="lazy">'+(b.caption?'<figcaption>'+esc(b.caption)+'</figcaption>':"")+'</figure>';}else if(b.text){html+='<p class="thought-article-paragraph">'+esc(b.text).replace(/\n/g,"<br>")+'</p>';}});
 document.querySelector("#detail-copy").innerHTML=html;detail.dataset.current="thought-article";detail.dataset.thoughtId=String(id);window.scrollTo({top:0,behavior:"smooth"});
}

function showPage(id){const p=pages[id];if(!p)return;if(id==="works")activeWorkCategory=null;if(id==="thoughts")renderThoughts();document.querySelector("#detail-back").hidden=true;home.classList.remove("active");detail.classList.add("active");document.querySelector("#detail-kicker").textContent=p.kicker;document.querySelector("#detail-title").textContent=p.title;document.querySelector("#detail-copy").innerHTML=p.copy;const art=document.querySelector("#detail-art");art.className="detail-art "+p.art;art.style.backgroundImage=portfolioAssets[id+"-detail"]?`url("${portfolioAssets[id+"-detail"]}")`:"";detail.dataset.current=id;window.scrollTo({top:0,behavior:"smooth"});}
function openWork(id){const w=portfolioWorks.find(x=>String(x.id)===String(id));if(!w)return;home.classList.remove("active");detail.classList.add("active");document.querySelector("#detail-back").hidden=false;document.querySelector("#detail-back").textContent="← "+categoryLabel(w.category||"PROJECT");document.querySelector("#detail-kicker").textContent=(w.category||"PROJECT")+(w.year?" / "+w.year:"");document.querySelector("#detail-title").textContent=w.title;const art=document.querySelector("#detail-art"),cover=w.cover_image_url||w.image_url;art.className="detail-art work-detail-cover";art.style.backgroundImage=cover?'url("'+cover.replace(/["\\]/g,"")+'")':"";
const gallery=Array.isArray(w.gallery_urls)?w.gallery_urls.map(item=>typeof item==="string"?{url:item,note:"",type:"image"}:{...item,url:item?.url||item?.image_url||"",note:item?.note||item?.caption||"",type:item?.type||(/\.(mp4|webm|mov)(\?|$)/i.test(item?.url||"")?"video":"image")}).filter(item=>item.url):[];let html=(w.role_text?'<p class="work-role">'+esc(w.role_text)+'</p>':"")+'<div class="work-detail-text">'+esc(w.content_text||w.description||"").replace(/\n/g,"<br>")+'</div>';
if(gallery.length)html+='<div class="work-gallery">'+gallery.map((item,i)=>'<figure class="work-gallery-item">'+(item.type==="video"?'<video src="'+esc(item.url)+'" '+(item.posterUrl?'poster="'+esc(item.posterUrl)+'"':"")+' controls playsinline preload="metadata"></video>':'<img src="'+esc(item.url)+'" alt="'+esc(w.title)+' · '+(i+1)+'" loading="lazy">')+(item.note?'<figcaption>'+esc(item.note)+'</figcaption>':"")+'</figure>').join("")+'</div>';
if(w.project_url)html+='<a class="project-link" href="'+esc(w.project_url)+'" target="_blank" rel="noopener">EXPLORE PROJECT ↗</a>';
document.querySelector("#detail-copy").innerHTML=html;detail.dataset.current="work";detail.dataset.workId=String(id);window.scrollTo({top:0,behavior:"smooth"});}
function goHome(){activeWorkCategory=null;document.querySelector("#detail-back").hidden=true;detail.classList.remove("active");home.classList.add("active");window.scrollTo({top:0,behavior:"smooth"});}
document.querySelectorAll("[data-page]").forEach(t=>{t.addEventListener("click",()=>showPage(t.dataset.page));t.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();showPage(t.dataset.page);}});});
document.querySelector("#detail-copy").addEventListener("click",e=>{const back=e.target.closest("[data-category-back]");if(back){activeWorkCategory=null;renderWorks();document.querySelector("#detail-copy").innerHTML=pages.works.copy;return;}const category=e.target.closest("[data-category]");if(category){activeWorkCategory=category.dataset.category;renderWorks();document.querySelector("#detail-copy").innerHTML=pages.works.copy;return;}const c=e.target.closest("[data-work]");if(c){openWork(c.dataset.work);return;}const thought=e.target.closest("[data-thought-article]");if(thought)openThought(thought.dataset.thoughtArticle);});
document.querySelector("#detail-back").addEventListener("click",()=>{if(detail.dataset.current==="thought-article"){renderThoughts();document.querySelector("#detail-copy").innerHTML=pages.thoughts.copy;document.querySelector("#detail-kicker").textContent=pages.thoughts.kicker;document.querySelector("#detail-title").textContent=pages.thoughts.title;const art=document.querySelector("#detail-art");art.className="detail-art "+pages.thoughts.art;art.style.backgroundImage=portfolioAssets["thoughts-detail"]?'url("'+portfolioAssets["thoughts-detail"]+'")':"";document.querySelector("#detail-back").hidden=true;detail.dataset.current="thoughts";activeThoughtId=null;window.scrollTo({top:0,behavior:"smooth"});return;}const w=portfolioWorks.find(x=>String(x.id)===detail.dataset.workId);activeWorkCategory=w?(w.category||"PROJECT"):null;renderWorks();document.querySelector("#detail-copy").innerHTML=pages.works.copy;document.querySelector("#detail-kicker").textContent=pages.works.kicker;document.querySelector("#detail-title").textContent=pages.works.title;const art=document.querySelector("#detail-art");art.className="detail-art "+pages.works.art;art.style.backgroundImage=portfolioAssets["works-detail"]?'url("'+portfolioAssets["works-detail"]+'")':"";document.querySelector("#detail-back").hidden=true;detail.dataset.current="works";window.scrollTo({top:0,behavior:"smooth"});});
const brand=document.querySelector("#brand-back");brand.addEventListener("click",goHome);brand.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();goHome();}});
function nextPage(){const ids=Object.keys(pages),i=ids.indexOf(detail.dataset.current);showPage(ids[(i+1)%ids.length]);}
const next=document.querySelector("#next-page");next.addEventListener("click",nextPage);next.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();nextPage();}});
renderWorks();

// Subtle meteor trails: visible over the page background, always behind readable content.
(function(){
 if(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
 const canvas=document.createElement("canvas");canvas.id="leo-meteor-layer";canvas.setAttribute("aria-hidden","true");
 Object.assign(canvas.style,{position:"fixed",inset:"0",width:"100%",height:"100%",zIndex:"2",pointerEvents:"none",opacity:"1"});
 document.body.prepend(canvas);
 const ctx=canvas.getContext("2d",{alpha:true});if(!ctx)return;
 let w=0,h=0,dpr=1,speed="normal",meteors=[],nextAt=0,showerUntil=0,showerNext=0,last=0;
 const speedMap={slow:.72,normal:1,fast:1.38};
 const rand=(a,b)=>a+Math.random()*(b-a);
 function resize(){dpr=Math.min(devicePixelRatio||1,1.5);w=innerWidth;h=innerHeight;canvas.width=w*dpr;canvas.height=h*dpr;ctx.setTransform(dpr,0,0,dpr,0,0);}
 function spawn(shower=false){
  const edge=Math.random()<.72?rand(-w*.05,w*.95):(Math.random()<.5?-12:w+12);
  const x=edge,y=Math.random()<.78?rand(-h*.08,h*.42):rand(0,h*.72);
  const angle=rand(.38,.78),length=shower?rand(34,66):rand(26,52),base=speedMap[speed];
  meteors.push({x,y,vx:Math.cos(angle)*rand(5.2,7.8)*base,vy:Math.sin(angle)*rand(5.2,7.8)*base,life:0,max:rand(38,66),len:length,alpha:rand(.28,.52),width:rand(.55,.95)});
 }
 function configure(c={}){speed=["slow","normal","fast"].includes(c.meteorSpeed)?c.meteorSpeed:"normal";}
 window.LEO_METEOR_RENDERER={configure};
 addEventListener("resize",resize,{passive:true});
 function frame(t){
  const dt=Math.min(2,(t-(last||t))/16.67);last=t;ctx.clearRect(0,0,w,h);
  if(t>=nextAt){spawn(false);nextAt=t+rand(5200,12500)/speedMap[speed];}
  if(t>=showerNext&&Math.random()<.000018){showerUntil=t+rand(850,1450);showerNext=t+rand(90000,180000);}
  if(t<showerUntil&&Math.random()<.095)spawn(true);
  for(let i=meteors.length-1;i>=0;i--){
   const m=meteors[i];m.x+=m.vx*dt;m.y+=m.vy*dt;m.life+=dt;
   const fade=Math.min(1,m.life/8,(m.max-m.life)/13);if(fade<=0||m.x>w+100||m.y>h+100){meteors.splice(i,1);continue;}
   const mag=Math.hypot(m.vx,m.vy),tx=m.x-m.vx/mag*m.len,ty=m.y-m.vy/mag*m.len;
   const g=ctx.createLinearGradient(m.x,m.y,tx,ty);g.addColorStop(0,"rgba(245,248,255,"+(m.alpha*fade)+")");g.addColorStop(.28,"rgba(205,220,245,"+(m.alpha*.42*fade)+")");g.addColorStop(1,"rgba(180,200,235,0)");
   ctx.beginPath();ctx.moveTo(m.x,m.y);ctx.lineTo(tx,ty);ctx.strokeStyle=g;ctx.lineWidth=m.width;ctx.lineCap="round";ctx.stroke();
   ctx.beginPath();ctx.arc(m.x,m.y,1.05,0,Math.PI*2);ctx.fillStyle="rgba(255,255,255,"+(m.alpha*.75*fade)+")";ctx.fill();
  }
  requestAnimationFrame(frame);
 }
 resize();requestAnimationFrame(frame);
})();

(async function syncLeoContent(){
 const cfg=window.LEO_SUPABASE_CONFIG||{};
 if(!window.supabase||!cfg.url||!cfg.publishableKey)return;
 let client,refreshing=false,lastSnapshot="";

 const copyTargets={"home.title":".intro h1","home.eyebrow":".intro .eyebrow","home.subtitle":".intro .subtitle","home.hint":".intro .hint","home.about":".art-about span","home.works":".art-works span","home.thoughts":".art-thoughts span","home.contact":".art-contact span","home.footnote":"#home .footnote","header.left":".topbar span:first-child","header.right":".topbar span:last-child","detail.archive":".detail-top > .eyebrow","detail.end":".end .eyebrow","detail.next":"#next-page","footer.left":"footer span:first-child","footer.right":"footer span:last-child"};
 const applyCopy=values=>{
  portfolioCopy=values||{};
  Object.entries(copyTargets).forEach(([key,selector])=>{
   const el=document.querySelector(selector),value=portfolioCopy[key];if(!el)return;
   let cfg={};try{cfg=JSON.parse(portfolioCopy["style."+key]||"{}")||{};}catch(e){}
   if(!el.dataset.copyOriginalText)el.dataset.copyOriginalText=el.textContent||"";
   const text=typeof value==="string"&&value.length?value:el.dataset.copyOriginalText;
   const symbol=(v,side)=>{if(!v)return null;const n=document.createElement("span");n.className="copy-symbol"+(cfg.symbolBlink?" copy-effect-blink":"");n.dataset.copySide=side;n.textContent=v;if(Number(cfg.symbolSize)>=8&&Number(cfg.symbolSize)<=120)n.style.fontSize=Number(cfg.symbolSize)+"px";if(["slow","normal","fast"].includes(cfg.speed))n.dataset.copySpeed=cfg.speed;return n;};
   const t=document.createElement("span");t.className="copy-text";t.textContent=text;if(cfg.textBlink||cfg.effect==="blink")t.classList.add("copy-effect-blink");if(["pulse","neon","rainbow","shake"].includes(cfg.effect))t.classList.add("copy-effect-"+cfg.effect);if(/^#[0-9a-f]{6}$/i.test(cfg.color||""))t.style.color=cfg.color;if(cfg.effect==="neon")t.style.textShadow="0 0 7px currentColor,0 0 18px currentColor";if(Number(cfg.fontSize)>=8&&Number(cfg.fontSize)<=120)t.style.fontSize=Number(cfg.fontSize)+"px";if(["slow","normal","fast"].includes(cfg.speed))t.dataset.copySpeed=cfg.speed;
   el.replaceChildren(...[symbol(cfg.prefix,"prefix"),t,symbol(cfg.suffix,"suffix")].filter(Boolean));
  });
  let globalCfg={};try{globalCfg=JSON.parse(portfolioCopy["style.__global"]||"{}")||{};}catch(e){}
  if(window.LEO_METEOR_RENDERER)window.LEO_METEOR_RENDERER.configure(globalCfg);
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
    client.from("site_pages").select("slug,kicker,title,content_text,content_sections"),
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
    pageContentData[r.slug]=r;
    pages[r.slug].kicker=r.kicker||pages[r.slug].kicker;
    pages[r.slug].title=r.title||pages[r.slug].title;
    if(r.slug==="thoughts")renderThoughts();else if(r.slug!=="works")pages[r.slug].copy=pageSectionsHtml(r.slug);
   });
   applyAssets(nextAssets);
   portfolioWorks=nextWorks;
   renderWorks();renderThoughts();
   const current=detail.dataset.current;
   if(current==="thought-article"){openThought(detail.dataset.thoughtId);}
   else if(current==="work"){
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