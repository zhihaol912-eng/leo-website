const pages = {
  about: {
    kicker: "01 / THE PERSON", title: "About me", art: "art-about",
    copy: "你好，我是李志豪。<br><br>这是我的个人空间，也是一个持续更新的自我记录。<br><br>我相信一个人不必被几行简介定义。这里会慢慢放进我的经历、兴趣、想法，以及那些值得留下的瞬间。"
  },
  works: {
    kicker: "02 / CREATIVE OUTPUT", title: "Selected works", art: "art-works",
    copy: "作品集的入口。<br><br>这里将持续收录我的项目、设计、摄影、网页实验与其他创作。每一件作品都可以拥有独立的介绍与记录。<br><br><span class='quiet'>SELECTED WORKS · COMING INTO FOCUS</span>"
  },
  thoughts: {
    kicker: "03 / INNER WORLD", title: "Thoughts", art: "art-thoughts",
    copy: "一些想法，一些问题，一些还没有答案的事情。<br><br>记录正在发生的思考，也记录那些慢慢改变我的观点。<br><br><span class='quiet'>A COLLECTION OF THOUGHTS</span>"
  },
  contact: {
    kicker: "04 / SAY HELLO", title: "Connection", art: "art-contact",
    copy: "如果你想认识我、交流想法，或者有合作的可能，可以在这里留下联系信息。<br><br><span class='quiet'>zhihaol912@gmail.com。</span>"
  }
};
const home = document.querySelector("#home");
const detail = document.querySelector("#detail");
function showPage(id) {
  const page = pages[id];
  if (!page) return;
  home.classList.remove("active");
  detail.classList.add("active");
  document.querySelector("#detail-kicker").textContent = page.kicker;
  document.querySelector("#detail-title").textContent = page.title;
  document.querySelector("#detail-copy").innerHTML = page.copy;
  document.querySelector("#detail-art").className = `detail-art ${page.art}`;
  detail.dataset.current = id;
  window.scrollTo({top: 0, behavior: "smooth"});
}
function goHome() {
  detail.classList.remove("active");
  home.classList.add("active");
  window.scrollTo({top: 0, behavior: "smooth"});
}
document.querySelectorAll("[data-page]").forEach(tile => {
  tile.addEventListener("click", () => showPage(tile.dataset.page));
  tile.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault(); showPage(tile.dataset.page);
    }
  });
});
const brand = document.querySelector("#brand-back");
brand.addEventListener("click", goHome);
brand.addEventListener("keydown", event => {
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); goHome(); }
});
function nextPage() {
  const ids = Object.keys(pages);
  const index = ids.indexOf(detail.dataset.current);
  showPage(ids[(index + 1) % ids.length]);
}
const next = document.querySelector("#next-page");
next.addEventListener("click", nextPage);
next.addEventListener("keydown", event => {
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); nextPage(); }
});

(async function syncLeoContent() {
  const cfg = window.LEO_SUPABASE_CONFIG || {};
  if (!window.supabase || !cfg.url || !cfg.publishableKey || cfg.url.includes("PASTE_") || cfg.publishableKey.includes("PASTE_")) return;
  try {
    const client = window.supabase.createClient(cfg.url, cfg.publishableKey);
    const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    const {data: remotePages, error: pageError} = await client.from("site_pages").select("slug,kicker,title,content_text");
    if (!pageError && remotePages) remotePages.forEach(row => {
      if (!pages[row.slug]) return;
      pages[row.slug].kicker = row.kicker || pages[row.slug].kicker;
      pages[row.slug].title = row.title || pages[row.slug].title;
      pages[row.slug].copy = escape(row.content_text || "").replace(/\n/g,"<br>");
    });
    const {data: works, error: worksError} = await client.from("site_works").select("title,description,image_url").order("created_at",{ascending:false});
    if (!worksError && works && works.length) {
      const cards = works.map(work => '<article class="public-work">' +
        (work.image_url ? '<img src="' + escape(work.image_url) + '" alt="">' : '') +
        '<div><strong>' + escape(work.title) + '</strong><p>' + escape(work.description) + '</p></div></article>').join("");
      pages.works.copy += '<div class="public-works-list">' + cards + '</div>';
    }
  } catch (error) { console.warn("LEO cloud content unavailable; using local content.", error); }
})();
