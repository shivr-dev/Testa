# testa 测试报告

| 检查 | 实际结果 |
| --- | --- |
| ESLint 与 TypeScript | 通过 |
| Vitest 和本地 PostgreSQL | 16 项通过。阅读快照防篡改、两项活动时序、区间上下界校验、数据库中点与宽度、缺失原因和 RLS 均有测试 |
| Chromium | 4 个场景通过，覆盖 7 种视口、两条真实演示视频、阅读、区间估时、TimeAnchor、断网及刷新恢复 |
| Firefox、WebKit | 各通过一次核心 Pilot 场景。短视频与阅读、区间估计、断网恢复、会话检查和 CSV 导出 |
| GitHub Pages | Actions 配置经 actionlint 校验。真实公开连接配置下的 `/testa/` 生产构建通过，页面和 PWA 显示 testa，演示入口隐藏，离线壳、404 与图标可用 |
| Supabase Testa | 7 项迁移成功。线上读回 `testa` Pilot 行，确认 3 个区间字段、3 张结果/材料相关表的 RLS 与私有视频桶。公开研究说明 RPC 成功响应，匿名直读阅读行为返回 HTTP 401 |
| Supabase Auth 状态 | 在线读取设置确认匿名注册为关闭。尚未进行真实云端匿名参与或录入研究数据 |

自动化浏览器场景使用本地 PostgreSQL 和 Supabase 接口测试替身。Supabase 云验证覆盖迁移、配置与拒绝未授权数据读取。iOS Safari、Android Chrome、微信内置浏览器、校园网络与实际云认证仍待现场确认。

工作流和页面由仓库所有者在 GitHub 发起。Vite 构建通过，主 JS 分包约 515 kB 原始大小、154 kB gzip。当前存在构建器的分包大小提示。
