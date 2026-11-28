# 部署指南

## GitHub Pages

1. 新建或选用 GitHub 仓库，将压缩包内容放到仓库根目录，使 `package.json`、`supabase/` 和 `.github/workflows/pages.yml` 同级。默认分支使用 `main`。
2. 在 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。
3. 生产构建已经绑定 Testa。切换到其他 Supabase 项目时，在 **Settings → Secrets and variables → Actions → Variables** 设置下列仓库变量，再运行工作流。

| 变量 | 值 |
| --- | --- |
| `VITE_SUPABASE_URL` | 项目公开 HTTPS API URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | 项目 Publishable Key，或兼容的 legacy anon key |

两个变量都留空时，GitHub Actions 使用 `.env.production` 中的 Testa 公开配置。只填一项或使用私密服务密钥会使构建失败。构建时 `VITE_APP_VERSION` 取 Git 提交哈希。

4. 将代码推送到 `main`，或进入 **Actions → Build and deploy TimeGap → Run workflow**。工作流执行依赖安装、代码检查、自动化测试和生产构建。部署任务发布唯一的 `dist/` 制品。
5. 打开 Pages 给出的 HTTPS URL。项目站例如 `https://OWNER.github.io/TimeGap/`，研究者入口在该 URL 后加 `#/admin`。若以自定义域名发布，以 Pages 提供的实际域名为准。

工作流从 `configure-pages` 读取项目路径，Vite 路由使用 hash。PWA 文件和媒体路径均按仓库子目录生成。Actions 只需在部署任务拥有 `pages: write` 和 `id-token: write`。

- [GitHub Pages 自定义工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
- [Vite 静态部署](https://vite.dev/guide/static-deploy)

## 已初始化的 Testa 云项目

Testa 项目已应用全部迁移，已创建一个名为 `testa`、研究代码为 `testa` 的 Pilot 记录。数据库已创建私有视频桶、阅读材料和行为结果表，以及区间估时字段。云端目前没有研究者 Auth 用户、已发布协议、参与者或正式素材。

1. 在 Testa 的 **Authentication → Sign In / Providers** 启用 **Allow anonymous sign-ins**。参与端会创建匿名 Auth 会话，再经一次性资格邀请码和已批准协议校验才能加入。
2. 在 **Authentication → Users** 创建自己的研究者邮箱账号。用下面 SQL 的授权语句绑定该邮箱，研究代码填 `testa`。Testa 已有研究记录，可以跳过新建项目的 INSERT。
3. 上传并批准研究所用的阅读与视频材料，通过研究者工作台建 Pilot 草稿并依审批流程发布。生成的分享链接使用 `#/join?study=testa`。
4. 本地若要连 Testa，把 `.env.production` 复制为 `.env.local`。只运行不联网的演示时可直接使用 `npm run dev`。连接后生产参与入口隐藏技术演示。

[Supabase 匿名登录设置](https://supabase.com/docs/guides/auth/auth-anonymous)

## 为其他 Supabase 项目初始化

1. 在已授权的 Supabase 项目中启用匿名登录。为研究团队通过 Auth 后台创建邮箱账号，按项目需求关闭公众邮箱注册。Supabase Auth 的匿名会话属于 `authenticated`，RLS 与 RPC 另外检查 `is_anonymous`。
2. 从仓库根目录依次执行以下命令。使用团队自己的项目标识和 CLI 授权，检查目标确为研究项目。

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

也可从 SQL Editor 按文件名顺序运行 `supabase/migrations/` 下全部迁移。最后一份迁移创建私有 `timegap-media` 桶与访问策略。使用 CLI 本地测试时，安装 Docker 后运行 `supabase start`、`supabase db reset`。全部真实设备使用 HTTPS 部署地址验证。

3. 建立 Pilot 项目并授权。下方 SQL 在 Supabase SQL Editor 中运行一次，将邮箱换为已存在的研究者邮箱。正式研究使用不同的 slug 和 `formal` 环境。

```sql
begin;
insert into public.studies(slug,name,environment)
values ('timegap-pilot','TimeGap 技术预试验','pilot');

insert into public.researcher_roles(study_id,user_id,role)
select s.id, u.id, 'administrator'
from public.studies s cross join auth.users u
where s.slug='timegap-pilot' and u.email='REPLACE_WITH_RESEARCHER_EMAIL';
commit;
```

4. 本地开发时复制 `.env.example` 为 `.env.local`，填入同样两项公开配置。可在 GitHub 变量配置完成后重新执行 Actions。
5. 用研究者账户登录，上传并审核授权视频、创建素材集合，完成 Pilot 协议说明与审批，再批准和发布。试验完成后核对 Session Inspector 与导出的观测数据。
6. 拿到批准文件、目标设备实测结果和正式配置后，在独立 Formal 项目设置协议。正式项目会验证三组、协议定义、审批和素材版本。互动活动尚未接入时，其相关定稿协议应保持草稿。
7. 招募页中生成研究入口链接、二维码和一次性资格码。只把资格码私下交给已确认资格的参与者。发布前请确认 Auth 限流和实际校园网络表现。

- [Supabase 匿名登录](https://supabase.com/docs/guides/auth/auth-anonymous)
- [Supabase Storage 访问控制](https://supabase.com/docs/guides/storage/security/access-control)
