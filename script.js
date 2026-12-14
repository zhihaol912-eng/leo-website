const pages={
about:{kicker:"01 / THE PERSON",title:"About me",art:"art-about",copy:"你好，我是李志豪。<br><br>这是我的个人空间，也是一个持续更新的自我记录。<br><br>我相信一个人不必被几行简介定义。这里会慢慢放进我的经历、兴趣、想法，以及那些值得留下的瞬间。"},
works:{kicker:"02 / CREATIVE OUTPUT",title:"Selected works",art:"art-works",copy:""},
thoughts:{kicker:"03 / INNER WORLD",title:"Thoughts",art:"art-thoughts",copy:"一些想法，一些问题，一些还没有答案的事情。<br><br>记录正在发生的思考，也记录那些慢慢改变我的观点。<br><br><span class='quiet'>A COLLECTION OF THOUGHTS</span>"},
contact:{kicker:"04 / SAY HELLO",title:"Connection",art:"art-contact",copy:"如果你想认识我、交流想法，或者有合作的可能，可以在这里留下联系信息。<br><br><span class='quiet'>zhihaol912@gmail.com</span>"}};
const home=document.querySelector("#home"),detail=document.querySelector("#detail");let portfolioWorks=[],portfolioAssets={};
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function renderWorks(){
const featured=portfolioWorks.filter(w=>w.featured),ordered=featured.concat(portfolioWorks.filter(w=>!w.featured));
if(!ordered.length){pages.works.copy='<div class="works-empty"><span class="eyebrow">THE ARCHIVE IS OPEN</span><p>第一件作品正在路上。</p></div>';return;}
let html='<div class="works-intro"><span class="eyebrow">A CURATED COLLECTION</span><p>每一件作品，都是一段独立的探索。</p></div><div class="portfolio-grid">';
ordered.forEach((w,i)=>{const cover=w.cover_image_url||w.image_url;html+='<button class="portfolio-card '+(i%3===1?'wide-card':'')+'" type="button" data-work="'+esc(w.id)+'"><span class="portfolio-image">'+(cover?'<img src="'+esc(cover)+'" alt="'+esc(w.title)+'" loading="lazy">':'<span class="work-placeholder"></span>')+'<i>VIEW PROJECT ↗</i></span><span class="portfolio-meta"><span class="portfolio-index">'+String(i+1).padStart(2,"0")+' / '+esc(w.category||"PROJECT")+'</span><strong>'+esc(w.title)+'</strong><small>'+esc(w.year||"")+(w.role_text?' · '+esc(w.role_text):"")+'</small></span></button>';});
pages.works.copy=html+'</div>';
}
function showPage(id){const p=pages[id];if(!p)return;home.classList.remove("active");detail.classList.add("active");document.querySelector("#detail-kicker").textContent=p.kicker;document.querySelector("#detail-title").textContent=p.title;document.querySelector("#detail-copy").innerHTML=p.copy;const art=document.querySelector("#detail-art");art.className="detail-art "+p.art;art.style.backgroundImage=portfolioAssets[id+"-detail"]?`url("${portfolioAssets[id+"-detail"]}")`:"";detail.dataset.current=id;window.scrollTo({top:0,behavior:"smooth"});}
function openWork(id){const w=portfolioWorks.find(x=>String(x.id)===String(id));if(!w)return;home.classList.remove("active");detail.classList.add("active");document.querySelector("#detail-kicker").textContent=(w.category||"PROJECT")+(w.year?" / "+w.year:"");document.querySelector("#detail-title").textContent=w.title;const art=document.querySelector("#detail-art"),cover=w.cover_image_url||w.image_url;art.className="detail-art work-detail-cover";art.style.backgroundImage=cover?'url("'+cover.replace(/["\\]/g,"")+'")':"";
const gallery=Array.isArray(w.gallery_urls)?w.gallery_urls:[];let html=(w.role_text?'<p class="work-role">'+esc(w.role_text)+'</p>':"")+'<div class="work-detail-text">'+esc(w.content_text||w.description||"").replace(/\n/g,"<br>")+'</div>';
if(gallery.length)html+='<div class="work-gallery">'+gallery.map(url=>'<img src="'+esc(url)+'" alt="'+esc(w.title)+'" loading="lazy">').join("")+'</div>';
if(w.project_url)html+='<a class="project-link" href="'+esc(w.project_url)+'" target="_blank" rel="noopener">EXPLORE PROJECT ↗</a>';
document.querySelector("#detail-copy").innerHTML=html;detail.dataset.current="work";detail.dataset.workId=String(id);window.scrollTo({top:0,behavior:"smooth"});}
function goHome(){detail.classList.remove("active");home.classList.add("active");window.scrollTo({top:0,behavior:"smooth"});}
document.querySelectorAll("[data-page]").forEach(t=>{t.addEventListener("click",()=>showPage(t.dataset.page));t.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();showPage(t.dataset.page);}});});
document.querySelector("#detail-copy").addEventListener("click",e=>{const c=e.target.closest("[data-work]");if(c)openWork(c.dataset.work);});
const brand=document.querySelector("#brand-back");brand.addEventListener("click",goHome);brand.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();goHome();}});
function nextPage(){const ids=Object.keys(pages),i=ids.indexOf(detail.dataset.current);showPage(ids[(i+1)%ids.length]);}
const next=document.querySelector("#next-page");next.addEventListener("click",nextPage);next.addEventListener("keydown",e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();nextPage();}});
renderWorks();
(async function syncLeoContent(){const cfg=window.LEO_SUPABASE_CONFIG||{};if(!window.supabase||!cfg.url||!cfg.publishableKey)return;try{const client=window.supabase.createClient(cfg.url,cfg.publishableKey);
const {data:remotePages,error:pageError}=await client.from("site_pages").select("slug,kicker,title,content_text");if(!pageError&&remotePages)remotePages.forEach(r=>{if(!pages[r.slug])return;pages[r.slug].kicker=r.kicker||pages[r.slug].kicker;pages[r.slug].title=r.title||pages[r.slug].title;if(r.slug!=="works")pages[r.slug].copy=esc(r.content_text||"").replace(/\n/g,"<br>");});
const {data:assets}=await client.from("site_assets").select("asset_key,image_url");if(assets){portfolioAssets={};assets.forEach(a=>{if(a.image_url)portfolioAssets[a.asset_key]=a.image_url;});const hero=document.querySelector(".hero-photo");if(hero&&portfolioAssets.hero)hero.style.backgroundImage=`url("${portfolioAssets.hero}")`;const tileMap={"about-card":".art-about","works-card":".art-works","thoughts-card":".art-thoughts","contact-card":".art-contact"};Object.entries(tileMap).forEach(([key,selector])=>{const el=document.querySelector(selector);if(el&&portfolioAssets[key])el.style.backgroundImage=`url("${portfolioAssets[key]}")`;});}
const {data:works,error}=await client.from("site_works").select("id,title,description,image_url,category,cover_image_url,gallery_urls,project_url,year,sort_order,featured,role_text,content_text").order("featured",{ascending:false}).order("sort_order").order("created_at",{ascending:false});if(!error&&works)portfolioWorks=works;renderWorks();
}catch(e){console.warn("LEO cloud content unavailable",e);renderWorks();}})();
