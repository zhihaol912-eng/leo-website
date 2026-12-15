/* Client-side image optimizer: runs before Supabase Storage upload. */
const LEO_UPLOAD_LIMIT=9.5*1024*1024;
function leoFormatBytes(n){return n>=1024*1024?(n/1024/1024).toFixed(2)+" MB":(n/1024).toFixed(0)+" KB";}
function leoLoadImage(file){return new Promise((resolve,reject)=>{const url=URL.createObjectURL(file),img=new Image();img.onload=()=>{URL.revokeObjectURL(url);resolve(img);};img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("无法读取图片文件"));};img.src=url;});}
async function leoCompressImage(file){
 if(!file||!file.type.startsWith("image/"))return file;
 if(file.size<=LEO_UPLOAD_LIMIT)return file;
 if(file.type==="image/gif"||file.type==="image/svg+xml")throw new Error("GIF/SVG 暂不自动压缩，请先转换为 JPG 或 WebP。");
 const img=await leoLoadImage(file);let width=img.naturalWidth,height=img.naturalHeight;
 const transparent=file.type==="image/png"&&await (async()=>{try{const c=document.createElement("canvas");c.width=Math.min(width,32);c.height=Math.min(height,32);const x=c.getContext("2d");x.drawImage(img,0,0,c.width,c.height);const d=x.getImageData(0,0,c.width,c.height).data;for(let i=3;i<d.length;i+=4)if(d[i]<255)return true;}catch(e){}return false;})();
 const mime=transparent?"image/png":"image/jpeg",ext=transparent?".png":".jpg";
 const canvas=document.createElement("canvas");let quality=.88,scale=1,blob=null;
 for(let attempt=0;attempt<24;attempt++){
  canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
  const ctx=canvas.getContext("2d",{alpha:transparent});if(!transparent){ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);}ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";ctx.drawImage(img,0,0,canvas.width,canvas.height);
  blob=await new Promise(resolve=>canvas.toBlob(resolve,mime,transparent?undefined:quality));
  if(blob&&blob.size<=LEO_UPLOAD_LIMIT)break;
  if(!transparent&&quality>.5){quality-=.1;}else{scale*=.82;quality=.82;}
 }
 if(!blob||blob.size>LEO_UPLOAD_LIMIT)throw new Error("图片尺寸过大，自动压缩后仍超过 10MB。请缩小原图后重试。");
 const stem=file.name.replace(/\.[^.]+$/,"");const out=new File([blob],stem+"-compressed"+ext,{type:mime,lastModified:Date.now()});
 console.info("[LEO image optimizer]",leoFormatBytes(file.size),"→",leoFormatBytes(out.size),canvas.width+"×"+canvas.height);
 return out;
}


async function leoCompressVideo(file){
 if(!file||!file.type.startsWith("video/"))return file;
 if(file.size<=LEO_UPLOAD_LIMIT)return file;
 if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)throw new Error("当前浏览器不支持视频压缩。请使用最新版 Chrome/Edge，或先将视频压缩到 9.5 MB 以内。");
 const url=URL.createObjectURL(file),video=document.createElement("video");
 video.preload="auto";video.playsInline=true;video.muted=false;video.src=url;
 try{
  await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error("无法读取视频文件"));});
  if(!Number.isFinite(video.duration)||video.duration<=0)throw new Error("无法识别视频时长。");
  const scale=Math.min(1,1280/Math.max(video.videoWidth,video.videoHeight));
  const canvas=document.createElement("canvas");canvas.width=Math.max(2,Math.round(video.videoWidth*scale/2)*2);canvas.height=Math.max(2,Math.round(video.videoHeight*scale/2)*2);
  const ctx=canvas.getContext("2d",{alpha:false}),stream=canvas.captureStream(24);
  let capture=null,audioContext=null;
  try{const AudioCtx=window.AudioContext||window.webkitAudioContext;if(AudioCtx){audioContext=new AudioCtx();const source=audioContext.createMediaElementSource(video),destination=audioContext.createMediaStreamDestination();source.connect(destination);await audioContext.resume();destination.stream.getAudioTracks().forEach(track=>stream.addTrack(track));}}
  catch(audioError){console.warn("[LEO video optimizer] Audio transcoding unavailable",audioError);capture=video.captureStream?video.captureStream():video.mozCaptureStream?video.mozCaptureStream():null;if(capture)capture.getAudioTracks().forEach(track=>stream.addTrack(track));}
  const mime=["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find(x=>MediaRecorder.isTypeSupported(x));
  if(!mime)throw new Error("当前浏览器没有可用的视频编码器，请使用最新版 Chrome/Edge。");
  const target=Math.max(180000,Math.min(1500000,Math.floor((LEO_UPLOAD_LIMIT*8*.84/video.duration)-64000)));
  const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:target,audioBitsPerSecond:64000}),chunks=[];
  recorder.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data);};
  const stopped=new Promise((resolve,reject)=>{recorder.onerror=()=>reject(new Error("视频压缩失败，请换一个视频重试。"));recorder.onstop=resolve;});
  let raf=0;
  const draw=()=>{if(video.ended||video.paused)return;ctx.drawImage(video,0,0,canvas.width,canvas.height);raf=requestAnimationFrame(draw);};
  recorder.start(1000);
  await video.play();
  const finish=new Promise(resolve=>{video.onended=resolve;});
  draw();
  await finish;
  cancelAnimationFrame(raf);
  if(recorder.state!=="inactive")recorder.stop();
  await stopped;
  stream.getTracks().forEach(t=>t.stop());if(capture)capture.getTracks().forEach(t=>t.stop());if(audioContext)await audioContext.close();
  const blob=new Blob(chunks,{type:mime});
  if(blob.size>LEO_UPLOAD_LIMIT)throw new Error("视频已自动压缩，但仍超过 9.5 MB。请缩短视频时长或降低原视频分辨率后重试。");
  const out=new File([blob],file.name.replace(/\.[^.]+$/,"")+".webm",{type:"video/webm",lastModified:Date.now()});
  console.info("[LEO video optimizer]",leoFormatBytes(file.size),"→",leoFormatBytes(out.size),canvas.width+"×"+canvas.height);
  return out;
 }finally{URL.revokeObjectURL(url);video.pause();video.src="";}
}
async function leoCreateVideoPoster(file){
 const url=URL.createObjectURL(file),video=document.createElement("video");
 video.preload="metadata";video.muted=true;video.playsInline=true;video.src=url;
 try{
  await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error("无法读取视频封面"));});
  const seek=Math.min(1,Math.max(0,video.duration*.08));
  if(seek>0)await new Promise(resolve=>{video.onseeked=resolve;video.currentTime=seek;});
  const canvas=document.createElement("canvas"),scale=Math.min(1,1200/video.videoWidth);
  canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
  canvas.getContext("2d").drawImage(video,0,0,canvas.width,canvas.height);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",.82));
  return blob?new File([blob],file.name.replace(/\.[^.]+$/,"")+"-poster.jpg",{type:"image/jpeg"}):null;
 }finally{URL.revokeObjectURL(url);video.pause();video.src="";}
}

(() => {
const cfg=window.LEO_SUPABASE_CONFIG||{},ready=window.supabase&&cfg.url&&cfg.publishableKey,$=id=>document.getElementById(id),show=(id,yes)=>$(id).hidden=!yes,ADMIN="zhihaol912@gmail.com";
if(!ready){show("setup-warning",true);return;}const client=window.supabase.createClient(cfg.url,cfg.publishableKey);let pages=[],works=[],galleryDrafts=[];const msg=(id,s)=>$(id).textContent=s,esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function showDashboard(user){if(!user||user.email?.toLowerCase()!==ADMIN||!user.email_confirmed_at){await client.auth.signOut();show("dashboard",false);show("login-panel",true);msg("login-message","此账号没有发布者权限或邮箱尚未验证。");return;}show("login-panel",false);show("dashboard",true);$("signed-in-as").textContent=user.email;await loadPages();await loadCopy();await loadWorks();await loadAssets();}
async function loadPages(){const {data,error}=await client.from("site_pages").select("*").order("slug");if(error){msg("page-message","读取失败："+error.message);return;}pages=data||[];selectPage($("page-select").value);}
let pageExtraDrafts=[];
function renderPageExtraEditors(){
 const root=$("page-extra-sections");if(!root)return;
 root.innerHTML=pageExtraDrafts.map((item,i)=>'<article class="page-extra-editor"><div class="page-extra-head"><strong>附加正文 '+String(i+1).padStart(2,"0")+'</strong><button type="button" class="danger" data-page-section-remove="'+i+'">删除此段</button></div><label>段落小标题（可留空）<input type="text" maxlength="120" data-page-section-heading="'+i+'" value="'+esc(item.heading||"")+'" placeholder="例如：What I Believe"></label><label>正文内容<textarea rows="5" data-page-section-text="'+i+'" placeholder="输入这一段页面正文……">'+esc(item.text||"")+'</textarea></label></article>').join("");
}
function selectPage(slug){
 const p=pages.find(x=>x.slug===slug);
 $("page-kicker").value=p?.kicker||"";$("page-title").value=p?.title||"";$("page-content").value=p?.content_text||"";
 pageExtraDrafts=Array.isArray(p?.content_sections)?p.content_sections.map(x=>({heading:x?.heading||"",text:x?.text||""})):[];
 renderPageExtraEditors();msg("page-message","");
}
$("add-page-section").addEventListener("click",()=>{pageExtraDrafts.push({heading:"",text:""});renderPageExtraEditors();$("page-extra-sections").lastElementChild?.scrollIntoView({behavior:"smooth",block:"nearest"});});
$("page-extra-sections").addEventListener("input",e=>{
 const i=Number(e.target.dataset.pageSectionHeading??e.target.dataset.pageSectionText);
 if(!Number.isInteger(i)||!pageExtraDrafts[i])return;
 if(e.target.hasAttribute("data-page-section-heading"))pageExtraDrafts[i].heading=e.target.value;
 if(e.target.hasAttribute("data-page-section-text"))pageExtraDrafts[i].text=e.target.value;
});
$("page-extra-sections").addEventListener("click",e=>{
 const i=Number(e.target.dataset.pageSectionRemove);if(!Number.isInteger(i)||!pageExtraDrafts[i])return;
 pageExtraDrafts.splice(i,1);renderPageExtraEditors();
});
$("page-select").addEventListener("change",e=>selectPage(e.target.value));
$("save-page").addEventListener("click",async()=>{const b=$("save-page");b.disabled=true;const slug=$("page-select").value;const {error}=await client.from("site_pages").upsert({slug,kicker:$("page-kicker").value.trim(),title:$("page-title").value.trim(),content_text:$("page-content").value,content_sections:pageExtraDrafts.map(x=>({heading:(x.heading||"").trim(),text:x.text||""})).filter(x=>x.heading||x.text.trim()),updated_at:new Date().toISOString()},{onConflict:"slug"});b.disabled=false;msg("page-message",error?"保存失败："+error.message:"保存成功。");if(!error)await loadPages();});
async function loadWorks(){const {data,error}=await client.from("site_works").select("*").order("featured",{ascending:false}).order("sort_order").order("created_at",{ascending:false});if(error){msg("work-message","读取失败："+error.message);return;}works=data||[];$("works-list").innerHTML=works.map(w=>'<article class="work-item">'+((w.cover_image_url||w.image_url)?'<img src="'+esc(w.cover_image_url||w.image_url)+'" alt="">':'<div class="placeholder"></div>')+'<div class="meta"><strong>'+esc(w.title)+'</strong><p>'+esc(w.category)+' · '+esc(w.year)+(w.featured?' · FEATURED':'')+'</p></div><button type="button" class="secondary" data-edit="'+w.id+'">编辑</button><button type="button" class="danger" data-delete="'+w.id+'">删除</button></article>').join("")||'<p class="muted">还没有作品档案，创建第一件作品吧。</p>';}


let thoughtArticles=[],thoughtBlocks=[],thoughtCoverFile=null,thoughtCoverPreview="";
function renderThoughtBlocks(){
 const root=$("thought-blocks");if(!root)return;
 root.innerHTML=thoughtBlocks.map((b,i)=>'<article class="thought-block-editor"><div class="thought-block-head"><strong>'+String(i+1).padStart(2,"0")+' · '+(b.type==="image"?"图片":"文字")+'</strong><div><button type="button" class="secondary" data-thought-up="'+i+'">↑</button> <button type="button" class="secondary" data-thought-down="'+i+'">↓</button> <button type="button" class="danger" data-thought-remove="'+i+'">删除</button></div></div>'+(b.type==="image"?'<div class="thought-block-image">'+(b.previewUrl||b.url?'<img src="'+esc(b.previewUrl||b.url)+'" alt="">':'<span class="muted">尚未选择图片</span>')+'</div><label>图片说明（可留空）<input type="text" data-thought-caption="'+i+'" value="'+esc(b.caption||"")+'"></label><label>选择 / 替换图片<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-thought-file="'+i+'"></label>':'<label>正文段落<textarea rows="5" data-thought-text="'+i+'" placeholder="写下这一段内容……">'+esc(b.text||"")+'</textarea></label>')+'</article>').join("")||'<p class="muted">正文还没有内容。使用上方按钮添加文字或图片。</p>';
}
async function loadThoughts(){
 const {data,error}=await client.from("site_pages").select("slug,kicker,title,content_text,content_sections").eq("slug","thoughts").maybeSingle();
 if(error){msg("thought-message","读取文章失败："+error.message);return;}
 thoughtArticles=Array.isArray(data?.content_sections)?data.content_sections.filter(x=>x&&x.title):[];
 renderThoughtList();
}
function renderThoughtList(){
 $("thoughts-list").innerHTML=thoughtArticles.slice().sort((a,b)=>String(b.published_at||"").localeCompare(String(a.published_at||""))).map(a=>'<article class="work-item">'+(a.cover_url?'<img src="'+esc(a.cover_url)+'" alt="">':'<div class="placeholder"></div>')+'<div class="meta"><strong>'+esc(a.title)+'</strong><p>'+esc(a.published_at||"未设置日期")+' · '+(a.blocks||[]).length+' 个正文块</p></div><button type="button" class="secondary" data-thought-edit="'+esc(a.id)+'">编辑</button><button type="button" class="danger" data-thought-delete="'+esc(a.id)+'">删除</button></article>').join("")||'<p class="muted">专栏还没有文章，写下第一篇吧。</p>';
}
function resetThoughtForm(){
 $("thought-form").reset();$("thought-id").value="";$("thought-form").hidden=true;
 thoughtBlocks.forEach(b=>{if(b.previewUrl?.startsWith("blob:"))URL.revokeObjectURL(b.previewUrl);});
 if(thoughtCoverPreview?.startsWith("blob:"))URL.revokeObjectURL(thoughtCoverPreview);
 thoughtBlocks=[];thoughtCoverFile=null;thoughtCoverPreview="";$("thought-cover-preview").innerHTML="";renderThoughtBlocks();msg("thought-message","");
}
$("new-thought").addEventListener("click",()=>{resetThoughtForm();$("thought-date").value=new Date().toISOString().slice(0,10);$("thought-form").hidden=false;$("thought-form").scrollIntoView({behavior:"smooth",block:"start"});});
$("cancel-thought").addEventListener("click",resetThoughtForm);
$("thought-add-text").addEventListener("click",()=>{thoughtBlocks.push({type:"text",text:""});renderThoughtBlocks();});
$("thought-add-image").addEventListener("change",e=>{const f=e.target.files?.[0];if(!f)return;thoughtBlocks.push({type:"image",file:f,previewUrl:URL.createObjectURL(f),caption:""});renderThoughtBlocks();e.target.value="";});
$("thought-cover").addEventListener("change",e=>{const f=e.target.files?.[0];if(!f)return;if(thoughtCoverPreview.startsWith("blob:"))URL.revokeObjectURL(thoughtCoverPreview);thoughtCoverFile=f;thoughtCoverPreview=URL.createObjectURL(f);$("thought-cover-preview").innerHTML='<img src="'+thoughtCoverPreview+'" alt="标题图片预览">';});
$("thought-blocks").addEventListener("input",e=>{
 let i=Number(e.target.dataset.thoughtText??e.target.dataset.thoughtCaption);if(!Number.isInteger(i)||!thoughtBlocks[i])return;
 if(e.target.hasAttribute("data-thought-text"))thoughtBlocks[i].text=e.target.value;
 if(e.target.hasAttribute("data-thought-caption"))thoughtBlocks[i].caption=e.target.value;
});
$("thought-blocks").addEventListener("change",e=>{
 const i=Number(e.target.dataset.thoughtFile),f=e.target.files?.[0];if(!Number.isInteger(i)||!thoughtBlocks[i]||!f)return;
 const b=thoughtBlocks[i];if(b.previewUrl?.startsWith("blob:"))URL.revokeObjectURL(b.previewUrl);b.file=f;b.url="";b.previewUrl=URL.createObjectURL(f);renderThoughtBlocks();
});
$("thought-blocks").addEventListener("click",e=>{
 const up=e.target.dataset.thoughtUp,down=e.target.dataset.thoughtDown,remove=e.target.dataset.thoughtRemove;
 if(up!==undefined){const i=Number(up);if(i>0){[thoughtBlocks[i-1],thoughtBlocks[i]]=[thoughtBlocks[i],thoughtBlocks[i-1]];renderThoughtBlocks();}}
 if(down!==undefined){const i=Number(down);if(i<thoughtBlocks.length-1){[thoughtBlocks[i+1],thoughtBlocks[i]]=[thoughtBlocks[i],thoughtBlocks[i+1]];renderThoughtBlocks();}}
 if(remove!==undefined){const i=Number(remove),b=thoughtBlocks[i];if(b?.previewUrl?.startsWith("blob:"))URL.revokeObjectURL(b.previewUrl);thoughtBlocks.splice(i,1);renderThoughtBlocks();}
});
$("thoughts-list").addEventListener("click",async e=>{
 const edit=e.target.dataset.thoughtEdit,del=e.target.dataset.thoughtDelete;
 if(edit){const a=thoughtArticles.find(x=>String(x.id)===String(edit));if(!a)return;
  resetThoughtForm();$("thought-id").value=a.id;$("thought-title").value=a.title||"";$("thought-date").value=a.published_at||"";$("thought-summary").value=a.summary||"";
  $("thought-cover-preview").innerHTML=a.cover_url?'<img src="'+esc(a.cover_url)+'" alt="标题图片">':"";thoughtCoverPreview=a.cover_url||"";thoughtBlocks=(a.blocks||[]).map(b=>({...b}));renderThoughtBlocks();$("thought-form").hidden=false;$("thought-form").scrollIntoView({behavior:"smooth",block:"start"});
 }
 if(del&&confirm("确定删除这篇文章吗？")){thoughtArticles=thoughtArticles.filter(x=>String(x.id)!==String(del));await saveThoughtCollection();}
});
async function saveThoughtCollection(){
 const {data:page}=await client.from("site_pages").select("slug,kicker,title,content_text").eq("slug","thoughts").maybeSingle();
 const record={slug:"thoughts",kicker:page?.kicker||"03 / INNER WORLD",title:page?.title||"Thoughts",content_text:page?.content_text||"一些想法，一些问题，一些还没有答案的事情。",content_sections:thoughtArticles,updated_at:new Date().toISOString()};
 const {error}=await client.from("site_pages").upsert(record,{onConflict:"slug"});
 if(error)throw error;renderThoughtList();
}
$("thought-form").addEventListener("submit",async e=>{
 e.preventDefault();const b=e.submitter||$("thought-form").querySelector('[type="submit"]');b.disabled=true;
 try{
  const id=$("thought-id").value,old=thoughtArticles.find(x=>String(x.id)===id);
  let cover=old?.cover_url||"";if(thoughtCoverFile){msg("thought-message","正在压缩并上传标题图片……");cover=await upload(thoughtCoverFile);}
  const blocks=[];
  for(let i=0;i<thoughtBlocks.length;i++){const item=thoughtBlocks[i];if(item.type==="text"){if(item.text?.trim())blocks.push({type:"text",text:item.text});}else{let url=item.url||"";if(item.file){msg("thought-message","正在上传正文图片 "+(i+1)+"/"+thoughtBlocks.length+"……");url=await upload(item.file);}if(url)blocks.push({type:"image",url,caption:(item.caption||"").trim()});}}
  const article={id:id||("thought-"+Date.now()+"-"+Math.random().toString(36).slice(2,7)),title:$("thought-title").value.trim(),summary:$("thought-summary").value.trim(),published_at:$("thought-date").value||new Date().toISOString().slice(0,10),cover_url:cover,blocks};
  thoughtArticles=thoughtArticles.filter(x=>String(x.id)!==String(article.id));thoughtArticles.push(article);
  await saveThoughtCollection();resetThoughtForm();msg("thought-message","文章已保存，游客端专栏会自动同步。");
 }catch(err){msg("thought-message","保存失败："+err.message);}
 finally{b.disabled=false;}
});

const ASSET_SLOTS=[
["hero","主页主视觉","首页顶部大幅主图"],
["about-card","About 入口图","首页 About me 卡片"],
["works-card","Works 入口图","首页 Selected works 卡片"],
["thoughts-card","Thoughts 入口图","首页 Thoughts 卡片"],
["contact-card","Connection 入口图","首页 Connection 卡片"],
["about-detail","About 详情封面","进入 About 页面后的横幅"],
["works-detail","Works 详情封面","进入 Works 页面后的横幅"],
["thoughts-detail","Thoughts 详情封面","进入 Thoughts 页面后的横幅"],
["contact-detail","Connection 详情封面","进入 Connection 页面后的横幅"]
];
let cropState=null,croppedAssets={};
const cropModal=$("crop-modal"),cropImage=$("crop-image"),cropStage=$("crop-stage");
function cropAspect(key){if(key==="hero")return 16/9;if(key.endsWith("-detail"))return 16/7;return 4/3;}
function updateCropPreview(){if(!cropState)return;const z=Number($("crop-zoom").value),x=Number($("crop-x").value),y=Number($("crop-y").value);$("crop-zoom-value").textContent=z.toFixed(2)+"×";cropImage.style.objectPosition=x+"% "+y+"%";cropImage.style.transform="scale("+z+")";}
function openCrop(key,file){const url=URL.createObjectURL(file);cropState={key,file,url,aspect:cropAspect(key)};cropImage.onload=()=>{cropStage.style.aspectRatio=String(cropState.aspect);$("crop-zoom").value="1";$("crop-x").value="50";$("crop-y").value="50";updateCropPreview();cropModal.hidden=false;};cropImage.src=url;}
function closeCrop(){cropModal.hidden=true;if(cropState){URL.revokeObjectURL(cropState.url);cropState=null;}}
$("assets-list").addEventListener("change",e=>{const input=e.target.closest("[data-asset-file]");if(input?.files?.[0])openCrop(input.dataset.assetFile,input.files[0]);});
["crop-zoom","crop-x","crop-y"].forEach(id=>$(id).addEventListener("input",updateCropPreview));
$("crop-reset").addEventListener("click",()=>{$("crop-zoom").value="1";$("crop-x").value="50";$("crop-y").value="50";updateCropPreview();});
$("crop-close").addEventListener("click",closeCrop);
$("crop-apply").addEventListener("click",async()=>{if(!cropState)return;const {key,file,aspect}=cropState,img=cropImage;const zoom=Number($("crop-zoom").value),px=Number($("crop-x").value)/100,py=Number($("crop-y").value)/100;const iw=img.naturalWidth,ih=img.naturalHeight,sourceAspect=iw/ih;let cw,ch;if(sourceAspect>aspect){ch=ih/zoom;cw=ch*aspect;}else{cw=iw/zoom;ch=cw/aspect;}const sx=(iw-cw)*px,sy=(ih-ch)*py;const canvas=document.createElement("canvas");canvas.width=Math.round(1600);canvas.height=Math.round(1600/aspect);const ctx=canvas.getContext("2d");const png=file.type==="image/png";const mime=png?"image/png":"image/jpeg";ctx.drawImage(img,sx,sy,cw,ch,0,0,canvas.width,canvas.height);const blob=await new Promise(resolve=>canvas.toBlob(resolve,mime,.9));if(!blob){msg("assets-message","图片构图处理失败，请重试。");return;}const out=new File([blob],file.name.replace(/\.[^.]+$/,"")+"-framed."+(png?"png":"jpg"),{type:mime,lastModified:Date.now()});croppedAssets[key]=out;const input=$("assets-list").querySelector('[data-asset-file="'+key+'"]');input.dataset.cropReady="true";closeCrop();msg("assets-message","构图已确认。点击「上传并应用」即可发布裁切后的版本。");});
async function loadAssets(){
 msg("assets-message","正在读取视觉素材……");
 const {data,error}=await client.from("site_assets").select("*");
 if(error){msg("assets-message","读取视觉素材失败："+error.message);$("assets-list").innerHTML="";return;}
 const current=data||[];
 $("assets-list").innerHTML=ASSET_SLOTS.map(([key,label,desc])=>{
  const a=current.find(x=>x.asset_key===key),preview=a?.image_url?'<img class="asset-preview" src="'+esc(a.image_url)+'" alt="">':'<div class="asset-preview asset-empty">使用网站默认视觉</div>';
  return '<article class="asset-item"><div class="asset-info"><strong>'+label+'</strong><small>'+desc+'</small>'+preview+'</div><div class="asset-controls"><input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-asset-file="'+key+'"><button type="button" data-asset-save="'+key+'">上传并应用</button><button type="button" class="secondary" data-asset-reset="'+key+'">恢复默认视觉</button></div></article>';
 }).join("");
 msg("assets-message","视觉管理已就绪。选择图片后点击「上传并应用」。");
}
$("assets-list").addEventListener("click",async e=>{
 const resetKey=e.target.dataset.assetReset;if(resetKey){const {error}=await client.from("site_assets").delete().eq("asset_key",resetKey);if(error){msg("assets-message","恢复失败："+error.message);return;}msg("assets-message","已恢复网站默认视觉。");await loadAssets();return;}const key=e.target.dataset.assetSave;if(!key)return;
 const input=$("assets-list").querySelector('[data-asset-file="'+key+'"]'),file=input?.files?.[0];
 if(!file){msg("assets-message","请先选择一张图片。");return;}
 const button=e.target;button.disabled=true;msg("assets-message","正在上传图片……");
 try{
  const image_url=await upload(croppedAssets[key]||file);
  const label=ASSET_SLOTS.find(x=>x[0]===key)?.[1]||key;
  const {error}=await client.from("site_assets").upsert({asset_key:key,label,image_url,updated_at:new Date().toISOString()},{onConflict:"asset_key"});
  if(error)throw error;
  msg("assets-message",label+"已更新。游客端刷新后即可看到。");
  await loadAssets();
 }catch(error){msg("assets-message","上传失败："+error.message);}
 finally{button.disabled=false;}
});


const COPY_FIELDS=[["home.title","首页主视觉名称","LEO"],["home.eyebrow","首页主标题上方英文","A WORLD THROUGH MY EYES"],["home.subtitle","首页姓名下方副标题","李志豪 · PERSONAL ARCHIVE"],["home.hint","首页探索提示","EXPLORE THE FRAGMENTS"],["home.about","首页 About 入口文字","01 — ABOUT ME"],["home.works","首页 Works 入口文字","02 — SELECTED WORKS"],["home.thoughts","首页 Thoughts 入口文字","03 — THOUGHTS"],["home.contact","首页 Connection 入口文字","04 — CONNECTION"],["home.footnote","首页底部提示","NO BUTTONS. JUST DISCOVERY."],["header.left","顶部左侧文字","PERSONAL DIGITAL SPACE"],["header.right","顶部右侧文字","EST. 2026"],["detail.archive","详情页顶部标识","PERSONAL ARCHIVE"],["detail.end","详情页章节结束提示","END OF THIS CHAPTER"],["detail.next","详情页下一章节文字","继续探索另一段故事 ↗"],["footer.left","网站页脚左侧文字","LEO · 李志豪"],["footer.right","网站页脚右侧文字","MADE OF MOMENTS"]];
function copyStyleKey(key){return "style."+key;}
function parseCopyStyle(value){try{return JSON.parse(value||"{}")||{};}catch(e){return {};}}
async function loadCopy(){
 const {data,error}=await client.from("site_copy").select("copy_key,copy_value");
 if(error){msg("copy-message","读取失败："+error.message);return;}
 const values=new Map((data||[]).map(x=>[x.copy_key,x.copy_value]));
 const globalStyle=parseCopyStyle(values.get("style.__global"));
 $("meteor-speed").value=["slow","normal","fast"].includes(globalStyle.meteorSpeed)?globalStyle.meteorSpeed:"normal";
 
 $("copy-fields").innerHTML=COPY_FIELDS.map(([key,label,def])=>{
  const id=key.replace(/[^a-z0-9]/gi,"-"),style=parseCopyStyle(values.get(copyStyleKey(key)));
  return '<article class="copy-editor-item"><label for="copy-'+id+'">'+esc(label)+'</label><textarea rows="2" id="copy-'+id+'" data-copy-key="'+key+'">'+esc(values.has(key)?values.get(key):def)+'</textarea><div class="copy-style-grid"><label>文字颜色<input type="color" value="'+(/^#[0-9a-f]{6}$/i.test(style.color||"")?style.color:"#f5f5f5")+'" data-style-color="'+key+'"><span class="copy-color-toggle"><input type="checkbox" '+(/^#[0-9a-f]{6}$/i.test(style.color||"")?"checked":"")+'" data-style-color-enabled="'+key+'">启用自定义颜色</span></label><label>文字特效<select data-style-effect="'+key+'"><option value="none">关闭特效</option><option value="pulse" '+(style.effect==="pulse"?"selected":"")+'>呼吸缩放</option><option value="neon" '+(style.effect==="neon"?"selected":"")+'>霓虹发光</option><option value="rainbow" '+(style.effect==="rainbow"?"selected":"")+'>彩虹渐变</option><option value="shake" '+(style.effect==="shake"?"selected":"")+'>轻微抖动</option></select></label><label>文字字号（px）<input type="number" min="8" max="120" value="'+(Number(style.fontSize)||"")+'" placeholder="留空为默认" data-style-font-size="'+key+'"></label><label>符号字号（px）<input type="number" min="8" max="120" value="'+(Number(style.symbolSize)||"")+'" placeholder="跟随文字" data-style-symbol-size="'+key+'"></label><label>文字闪烁<input type="checkbox" '+(style.textBlink||style.effect==="blink"?"checked":"")+' data-style-text-blink="'+key+'"></label><label>前置符号（可多个）<input maxlength="24" value="'+esc(style.prefix||"")+'" placeholder="例如 ✦✦" data-style-prefix="'+key+'"></label><label>后置符号（可多个）<input maxlength="24" value="'+esc(style.suffix||"")+'" placeholder="例如 ★★" data-style-suffix="'+key+'"></label><label>符号闪烁<input type="checkbox" '+(style.symbolBlink?"checked":"")+' data-style-symbol-blink="'+key+'"></label><label>动画速度<select data-style-speed="'+key+'"><option value="slow" '+(style.speed==="slow"?"selected":"")+'>慢</option><option value="normal" '+(!style.speed||style.speed==="normal"?"selected":"")+'>中</option><option value="fast" '+(style.speed==="fast"?"selected":"")+'>快</option></select></label></div></article>';
 }).join("");
 msg("copy-message","已读取 "+COPY_FIELDS.length+" 项文字及独立效果设置。");
}
$("save-copy").addEventListener("click",async()=>{
 const b=$("save-copy");b.disabled=true;msg("copy-message","正在保存……");
 const rows=Array.from($("copy-fields").querySelectorAll("[data-copy-key]")).map(el=>({copy_key:el.dataset.copyKey,copy_value:el.value,label:COPY_FIELDS.find(x=>x[0]===el.dataset.copyKey)?.[1]||el.dataset.copyKey,updated_at:new Date().toISOString()}));
 $("copy-fields").querySelectorAll("[data-style-effect]").forEach(el=>{
  const key=el.dataset.styleEffect,read=sel=>$("copy-fields").querySelector(sel+'="'+key+'"]')?.value||"",checked=sel=>!!$("copy-fields").querySelector(sel+'="'+key+'"]')?.checked;
  const n=v=>{const x=Number(v);return x>=8&&x<=120?x:null;};
  const config={color:checked("[data-style-color-enabled")?read("[data-style-color"):"",effect:el.value,speed:read("[data-style-speed"),fontSize:n(read("[data-style-font-size")),symbolSize:n(read("[data-style-symbol-size")),textBlink:checked("[data-style-text-blink"),prefix:read("[data-style-prefix").slice(0,24),suffix:read("[data-style-suffix").slice(0,24),symbolBlink:checked("[data-style-symbol-blink")};
  rows.push({copy_key:copyStyleKey(key),copy_value:JSON.stringify(config),label:"文字效果 · "+(COPY_FIELDS.find(x=>x[0]===key)?.[1]||key),updated_at:new Date().toISOString()});
 });
 rows.push({copy_key:"style.__global",copy_value:JSON.stringify({meteorSpeed:$("meteor-speed").value}),label:"全站流星效果",updated_at:new Date().toISOString()});
 const {error}=await client.from("site_copy").upsert(rows,{onConflict:"copy_key"});
 b.disabled=false;msg("copy-message",error?"保存失败："+error.message:"文字、字号、符号与流星效果设置已保存，游客端会自动同步。");
});

function normalizeGallery(items){return (Array.isArray(items)?items:[]).map(item=>{const x=typeof item==="string"?{url:item,note:"",type:"image"}:{...item,url:item?.url||item?.image_url||"",note:item?.note||item?.caption||"",type:item?.type||(/\.(mp4|webm|mov)(\?|$)/i.test(item?.url||"")?"video":"image")};return x;}).filter(x=>x.url);}
const photoPreview=$("photo-preview-modal");
function openPhotoPreview(src){if(!src)return;$("photo-preview-image").src=src;photoPreview.hidden=false;}
function closePhotoPreview(){photoPreview.hidden=true;$("photo-preview-image").src="";}
$("photo-preview-close").addEventListener("click",closePhotoPreview);
photoPreview.addEventListener("click",e=>{if(e.target===photoPreview)closePhotoPreview();});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!photoPreview.hidden)closePhotoPreview();});
function renderGalleryEditor(){
 const root=$("gallery-editor");if(!root)return;
 root.innerHTML=galleryDrafts.map((item,i)=>'<article class="gallery-edit-item"><div class="gallery-edit-preview">'+(item.type==="video"?'<video src="'+esc(item.previewUrl||item.url)+'" '+(item.posterUrl?'poster="'+esc(item.posterUrl)+'"':"")+' controls playsinline preload="metadata"></video>':'<img src="'+esc(item.previewUrl||item.url)+'" data-gallery-preview="'+i+'" alt="详情图片 '+(i+1)+'">')+'</div><div class="gallery-edit-fields"><strong>'+(item.type==="video"?"视频":"图片")+' '+String(i+1).padStart(2,"0")+'</strong><label>说明 / 备注<textarea rows="2" data-gallery-note="'+i+'" placeholder="写下这张图片或视频的说明……">'+esc(item.note||"")+'</textarea></label><label>替换媒体<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime" data-gallery-replace="'+i+'"></label><button class="secondary" type="button" data-gallery-remove="'+i+'">移除这项媒体</button></div></article>').join("")||'<p class="muted">还没有详情媒体。可添加图片或视频。</p>';
}
$("work-gallery").addEventListener("change",e=>{
 const files=Array.from(e.target.files||[]);
 files.forEach(file=>galleryDrafts.push({url:"",note:"",file,type:file.type.startsWith("video/")?"video":"image",previewUrl:URL.createObjectURL(file)}));
 renderGalleryEditor();e.target.value="";
});
$("gallery-editor").addEventListener("input",e=>{
 const i=Number(e.target.dataset.galleryNote);if(Number.isInteger(i)&&galleryDrafts[i])galleryDrafts[i].note=e.target.value;
});
$("gallery-editor").addEventListener("change",e=>{
 const i=Number(e.target.dataset.galleryReplace),file=e.target.files?.[0];if(!Number.isInteger(i)||!galleryDrafts[i]||!file)return;
 const item=galleryDrafts[i];if(item.previewUrl?.startsWith("blob:"))URL.revokeObjectURL(item.previewUrl);
 item.file=file;item.type=file.type.startsWith("video/")?"video":"image";item.previewUrl=URL.createObjectURL(file);renderGalleryEditor();
});
$("gallery-editor").addEventListener("click",e=>{
 const preview=e.target.closest("[data-gallery-preview]");if(preview){const item=galleryDrafts[Number(preview.dataset.galleryPreview)];openPhotoPreview(item?.previewUrl||item?.url);return;}
 const i=Number(e.target.dataset.galleryRemove);if(!Number.isInteger(i)||!galleryDrafts[i])return;
 if(galleryDrafts[i].previewUrl?.startsWith("blob:"))URL.revokeObjectURL(galleryDrafts[i].previewUrl);
 galleryDrafts.splice(i,1);renderGalleryEditor();
});
function resetForm(){$("work-form").reset();$("work-id").value="";$("work-form").hidden=true;galleryDrafts.forEach(x=>{if(x.previewUrl?.startsWith("blob:"))URL.revokeObjectURL(x.previewUrl);});galleryDrafts=[];renderGalleryEditor();msg("work-message","");}
$("new-work").addEventListener("click",()=>{
 const dirty=$("work-id").value||$("work-title").value.trim()||$("work-description").value.trim()||$("work-content").value.trim()||$("work-cover").files.length||galleryDrafts.length;
 if(!$("work-form").hidden&&dirty&&!confirm("当前作品尚未保存。放弃当前编辑并新建作品吗？"))return;
 resetForm();$("work-form").hidden=false;$("work-form").scrollIntoView({behavior:"smooth",block:"start"});
});$("cancel-work").addEventListener("click",resetForm);
$("works-list").addEventListener("click",async e=>{const edit=e.target.dataset.edit,del=e.target.dataset.delete;if(edit){const w=works.find(x=>String(x.id)===edit);if(!w)return;$("work-id").value=w.id;$("work-title").value=w.title||"";$("work-category").value=w.category||"PROJECT";$("work-year").value=w.year||"";$("work-role").value=w.role_text||"";$("work-description").value=w.description||"";$("work-content").value=w.content_text||"";galleryDrafts=normalizeGallery(w.gallery_urls).map(x=>({...x}));renderGalleryEditor();$("work-url").value=w.project_url||"";$("work-featured").checked=!!w.featured;$("work-order").value=w.sort_order||0;$("work-form").hidden=false;$("work-form").scrollIntoView({behavior:"smooth",block:"start"});}if(del&&confirm("确定删除这件作品吗？")){const {error}=await client.from("site_works").delete().eq("id",del);msg("work-message",error?"删除失败："+error.message:"作品已删除。");if(!error)await loadWorks();}});
async function upload(originalFile,onProgress){
 if(!originalFile)return null;
 const originalSize=originalFile.size;
 const file=originalFile.type.startsWith("video/")?await leoCompressVideo(originalFile):await leoCompressImage(originalFile);
 if(originalSize>file.size&&onProgress)onProgress("已压缩 "+leoFormatBytes(originalSize)+" → "+leoFormatBytes(file.size));
 if(file.size>LEO_UPLOAD_LIMIT)throw new Error("压缩后仍超过 9.5 MB");
 const path=Date.now()+"-"+Math.random().toString(36).slice(2,8)+"-"+file.name.replace(/[^a-zA-Z0-9._-]/g,"-");
 const {error}=await client.storage.from("leo-media").upload(path,file,{upsert:false,contentType:file.type});
 if(error)throw error;
 return client.storage.from("leo-media").getPublicUrl(path).data.publicUrl;
}
$("work-form").addEventListener("submit",async e=>{
 e.preventDefault();const b=e.submitter||$("work-form").querySelector('[type="submit"]');if(b)b.disabled=true;
 try{
  const id=$("work-id").value,old=works.find(w=>String(w.id)===id),coverFile=$("work-cover").files[0];
  let cover=old?.cover_image_url||old?.image_url||"";
  if(coverFile){msg("work-message","正在处理封面图片……");cover=await upload(coverFile,s=>msg("work-message","封面："+s));}
  const gallery=[];
  for(let i=0;i<galleryDrafts.length;i++){
   const item=galleryDrafts[i];let url=item.url;
   if(item.file){msg("work-message","正在处理详情"+(item.type==="video"?"视频 ":"图片 ")+(i+1)+"/"+galleryDrafts.length+"……");url=await upload(item.file,s=>msg("work-message","详情媒体 "+(i+1)+"/"+galleryDrafts.length+"："+s));}
   if(url){let posterUrl=item.posterUrl||"";if(item.type==="video"&&item.file){const poster=await leoCreateVideoPoster(item.file);if(poster)posterUrl=await upload(poster);}gallery.push({url,type:item.type||"image",mimeType:item.file?.type||item.mimeType||"",posterUrl,note:(item.note||"").trim()});}
  }
  const record={title:$("work-title").value.trim(),category:$("work-category").value,year:$("work-year").value.trim(),role_text:$("work-role").value.trim(),description:$("work-description").value.trim(),content_text:$("work-content").value.trim(),project_url:$("work-url").value.trim(),featured:$("work-featured").checked,sort_order:Number($("work-order").value)||0,cover_image_url:cover,image_url:cover,gallery_urls:gallery};
  msg("work-message","正在保存作品资料……");
  const result=id?await client.from("site_works").update(record).eq("id",id):await client.from("site_works").insert(record);
  if(result.error)throw result.error;
  resetForm();await loadWorks();msg("work-message","作品已保存，详情图片及各自备注已更新。");
 }catch(error){msg("work-message","保存失败："+error.message);}
 finally{if(b)b.disabled=false;}
});
document.querySelectorAll(".tab").forEach(t=>t.addEventListener("click",()=>{document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x===t));show("copy-panel",t.dataset.tab==="copy");show("pages-panel",t.dataset.tab==="pages");show("works-panel",t.dataset.tab==="works");show("thoughts-panel",t.dataset.tab==="thoughts");show("assets-panel",t.dataset.tab==="assets");if(t.dataset.tab==="thoughts")loadThoughts();if(t.dataset.tab==="assets")loadAssets();if(t.dataset.tab==="copy")loadCopy();}));
$("forgot-password").addEventListener("click",async()=>{const email=$("email").value.trim();if(email.toLowerCase()!==ADMIN){msg("login-message","请输入管理员邮箱后再申请重置。");return;}msg("login-message","正在发送密码重置邮件……");const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:location.href.split("#")[0]});msg("login-message",error?"发送失败："+error.message:"如果该邮箱已注册，请检查收件箱和垃圾邮件文件夹。");});
$("recovery-form").addEventListener("submit",async e=>{e.preventDefault();const p=$("new-password").value;if(p!==$("confirm-password").value){msg("recovery-message","两次输入的密码不一致。");return;}const {error}=await client.auth.updateUser({password:p});if(error){msg("recovery-message","更新失败："+error.message);return;}msg("recovery-message","密码已更新，请返回登录页面。");await client.auth.signOut();show("recovery-panel",false);show("login-panel",true);});
$("login-form").addEventListener("submit",async e=>{e.preventDefault();msg("login-message","正在登录……");const {data,error}=await client.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});if(error){msg("login-message","登录失败："+error.message);return;}await showDashboard(data.user);});
$("logout").addEventListener("click",async()=>{await client.auth.signOut();show("dashboard",false);show("login-panel",true);$("password").value="";});
client.auth.getSession().then(({data})=>{if(data.session)showDashboard(data.session.user);else show("login-panel",true);});client.auth.onAuthStateChange((event,session)=>{if(event==="PASSWORD_RECOVERY"){show("login-panel",false);show("dashboard",false);show("recovery-panel",true);}else if(session?.user)showDashboard(session.user);});
})();