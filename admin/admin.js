(() => {
  const cfg = window.LEO_SUPABASE_CONFIG || {};
  const ready = window.supabase && cfg.url && cfg.publishableKey &&
    !cfg.url.includes("PASTE_") && !cfg.publishableKey.includes("PASTE_");
  const $ = id => document.getElementById(id);
  const show = (id, yes) => { $(id).hidden = !yes; };
  const ADMIN = "zhihaol912@gmail.com";
  if (!ready) { show("setup-warning", true); return; }

  const client = window.supabase.createClient(cfg.url, cfg.publishableKey);
  let pages = [];
  const setMessage = (id, msg) => { $(id).textContent = msg; };

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
      "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
    }[c]));
  }

  async function showDashboard(user) {
    if (!user || user.email?.toLowerCase() !== ADMIN) {
      await client.auth.signOut();
      show("dashboard", false); show("login-panel", true);
      setMessage("login-message", "此账号没有发布者权限。");
      return;
    }
    if (!user.email_confirmed_at) {
      await client.auth.signOut();
      show("login-panel", true);
      setMessage("login-message", "请先完成邮箱验证，再登录管理后台。");
      return;
    }
    show("login-panel", false); show("dashboard", true);
    $("signed-in-as").textContent = user.email;
    await loadPages();
    await loadWorks();
  }

  async function loadPages() {
    const { data, error } = await client.from("site_pages").select("*").order("slug");
    if (error) { setMessage("page-message", "读取失败：" + error.message); return; }
    pages = data || [];
    await selectPage($("page-select").value);
  }

  async function selectPage(slug) {
    let page = pages.find(p => p.slug === slug);
    if (!page) {
      const { data, error } = await client.from("site_pages").select("*").eq("slug", slug).maybeSingle();
      if (error) { setMessage("page-message", error.message); return; }
      page = data;
    }
    $("page-kicker").value = page?.kicker || "";
    $("page-title").value = page?.title || "";
    $("page-content").value = page?.content_text || "";
    setMessage("page-message", "");
  }

  $("page-select").addEventListener("change", e => selectPage(e.target.value));
  $("save-page").addEventListener("click", async () => {
    const button = $("save-page"); button.disabled = true;
    const slug = $("page-select").value;
    const record = {slug, kicker:$("page-kicker").value.trim(), title:$("page-title").value.trim(), content_text:$("page-content").value, updated_at:new Date().toISOString()};
    const { error } = await client.from("site_pages").upsert(record, {onConflict:"slug"});
    button.disabled = false;
    setMessage("page-message", error ? "保存失败：" + error.message : "保存成功。游客端刷新后即可看到更新。");
    if (!error) await loadPages();
  });

  async function loadWorks() {
    const { data, error } = await client.from("site_works").select("*").order("created_at", {ascending:false});
    if (error) { setMessage("work-message", "读取作品失败：" + error.message); return; }
    $("works-list").innerHTML = (data || []).map(work => `
      <article class="work-item">
        ${work.image_url ? `<img src="${escapeHtml(work.image_url)}" alt="">` : '<div class="placeholder"></div>'}
        <div class="meta"><strong>${escapeHtml(work.title)}</strong><p>${escapeHtml(work.description)}</p></div>
        <button type="button" data-delete="${work.id}">删除</button>
      </article>`).join("") || '<p class="muted">还没有作品。</p>';
  }

  $("work-form").addEventListener("submit", async e => {
    e.preventDefault();
    const button = e.submitter; button.disabled = true;
    try {
      const title = $("work-title").value.trim();
      const description = $("work-description").value.trim();
      const file = $("work-image").files[0];
      let image_url = "";
      if (file) {
        if (file.size > 10 * 1024 * 1024) throw new Error("图片不能超过 10 MB。");
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        const path = Date.now() + "-" + safeName;
        const { error: uploadError } = await client.storage.from("leo-media").upload(path, file, {upsert:false});
        if (uploadError) throw uploadError;
        const { data } = client.storage.from("leo-media").getPublicUrl(path);
        image_url = data.publicUrl;
      }
      const { error } = await client.from("site_works").insert({title, description, image_url});
      if (error) throw error;
      $("work-form").reset(); setMessage("work-message", "作品已添加。");
      await loadWorks();
    } catch (error) { setMessage("work-message", "添加失败：" + error.message); }
    finally { button.disabled = false; }
  });

  $("works-list").addEventListener("click", async e => {
    const id = e.target.dataset.delete;
    if (!id || !confirm("确定删除这件作品吗？")) return;
    const { error } = await client.from("site_works").delete().eq("id", id);
    setMessage("work-message", error ? "删除失败：" + error.message : "作品已删除。");
    if (!error) await loadWorks();
  });

  document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === tab));
    show("pages-panel", tab.dataset.tab === "pages");
    show("works-panel", tab.dataset.tab === "works");
  }));

  $("forgot-password").addEventListener("click", async () => {
    const email = $("email").value.trim();
    if (email.toLowerCase() !== ADMIN) { setMessage("login-message", "请输入管理员邮箱后再申请重置。"); return; }
    setMessage("login-message", "正在发送密码重置邮件……");
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: location.href.split("#")[0] });
    setMessage("login-message", error ? "发送失败：" + error.message : "如果该邮箱已注册，请检查收件箱和垃圾邮件文件夹。");
  });

  $("recovery-form").addEventListener("submit", async e => {
    e.preventDefault();
    const password = $("new-password").value;
    if (password !== $("confirm-password").value) { setMessage("recovery-message", "两次输入的密码不一致。"); return; }
    const { error } = await client.auth.updateUser({ password });
    if (error) { setMessage("recovery-message", "更新失败：" + error.message); return; }
    setMessage("recovery-message", "密码已更新，请返回登录页面使用新密码登录。");
    await client.auth.signOut();
    show("recovery-panel", false); show("login-panel", true);
  });

  $("login-form").addEventListener("submit", async e => {
    e.preventDefault();
    setMessage("login-message", "正在登录……");
    const { data, error } = await client.auth.signInWithPassword({
      email:$("email").value.trim(), password:$("password").value
    });
    if (error) { setMessage("login-message", "登录失败：" + error.message); return; }
    await showDashboard(data.user);
  });
  $("logout").addEventListener("click", async () => {
    await client.auth.signOut(); show("dashboard", false); show("login-panel", true);
    $("password").value = "";
  });

  client.auth.getSession().then(({data}) => {
    if (data.session) showDashboard(data.session.user);
    else show("login-panel", true);
  });
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      show("login-panel", false); show("dashboard", false); show("recovery-panel", true);
    } else if (session?.user) showDashboard(session.user);
  });
})();
