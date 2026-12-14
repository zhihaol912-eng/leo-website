# LEO 个人网站

LEO 的个人展示网站，首页主视觉文件为仓库根目录的 `leo-hero.png`。该图片保持不变。

## 网站入口

- 游客网站：`/`
- 发布者后台：`/admin/`

## Supabase 首次配置

1. 打开 Supabase 项目，进入 **SQL Editor**。
2. 打开本仓库的 `supabase-schema.sql`，复制全部 SQL 并执行一次。
3. 在 Supabase 项目设置中找到 **Project URL** 和 **Publishable key**（旧项目也可能显示 anon key）。
4. 将这两项填入根目录的 `supabase-config.js`。
5. 在 Supabase Authentication 的 Users 页面确认管理员用户为 `zhihaol912@gmail.com`，并完成邮箱验证。
6. 在 Authentication > URL Configuration 中，将当前网站地址设为 Site URL：`https://zhihaol912-eng.github.io/leo-website`。
7. 打开 `https://zhihaol912-eng.github.io/leo-website/admin/` 登录管理后台。

## 后台功能

- 页面文案：编辑 About、Works、Thoughts、Connection 四个页面。
- 作品管理：添加作品、描述和封面图片；支持删除。
- 图片存储：上传至 Supabase Storage 的 `leo-media` bucket。
- 游客网站：读取 Supabase 中的最新页面文案和作品；Supabase 尚未配置时显示现有本地内容。

## 安全说明

- `supabase-config.js` 只允许填写 Project URL 和 Publishable/anon key。
- **绝对不要**将 `service_role` 或 secret key 放进网页代码或提交到 GitHub。
- 数据库和 Storage 的写入权限由 `supabase-schema.sql` 中的 RLS policy 限制为管理员邮箱 `zhihaol912@gmail.com`。
- 当前后台不开放公开注册；管理员账号应在 Supabase Dashboard 中管理。

## 文件说明

- `index.html`：游客首页
- `script.js`：游客页面交互及云端内容读取
- `style.css`：游客端样式
- `admin/`：发布者后台
- `supabase-config.js`：Supabase 公共连接配置
- `supabase-schema.sql`：数据库、权限和图片存储初始化 SQL
