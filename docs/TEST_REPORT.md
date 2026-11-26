# TimeGap 测试报告

| 检查 | 执行方式 | 结果 |
| --- | --- | --- |
| 类型检查和 lint | `npm run typecheck`、`npm run lint` | 通过 |
| Vitest | `npm test` | 15 个测试通过，包含科学公式、计时状态、自然断点、协议限制、CSV 转义、数据库权限与幂等事务 |
| PostgreSQL 迁移集成 | Vitest 运行 PGlite 中的真实 SQL 迁移 | 通过。测试并发发起的请求、组别均衡、版本快照、旧协议恢复、重复事件和数据隔离 |
| 参与到导出 | Playwright 与本地测试专用 Supabase 接口替身 | 匿名资格、真实媒体播放、断网恢复、估时与问卷、数据库提交、研究者会话查询与 CSV 通过 |
| PWA 生产路径 | `PAGES_BASE=/TimeGap/ npm run build` 后运行 `node tests/static-smoke.mjs` | 域名根路径和仓库子路径均通过。检查了离线应用壳、图标、manifest、404 和视频缓存边界 |
| GitHub Actions 配置 | `actionlint .github/workflows/pages.yml` | 通过 |
| 构建密钥保护 | 使用模拟私密 key 值构建 | 按预期停止构建，输出未回显该值 |
| 依赖安全扫描 | `npm audit --audit-level=moderate` | 未报告漏洞 |
| 依赖可重现安装 | `npm ci` | 使用锁定文件安装 |

测试环境使用本地 PostgreSQL WASM 与测试专用 Auth／Storage HTTP 合约替身。涉及已获授权云项目时需另测真实 JWT、对象存储权限、跨域、文件解码和签发链接。数据库并发测试发起了交叠请求；当前未做独立数据库连接池负载验收。测试夹具不被发布进应用或数据库。

Chromium、Firefox 和 WebKit 各通过 4 个浏览器流程。检查覆盖 320、375、390、430、768、1280 和 1440 像素视口、真实媒体、自然断点、断网续传与刷新恢复。WebKit 使用 Linux WPE 测试运行时。iOS Safari、Android Chrome、微信内置浏览器和校园网络尚未真机验证。另见 [交付状态](DELIVERY_REPORT.md)。

已通过包元数据核对直接依赖许可证。运行依赖采用 MIT 或 ISC，测试开发依赖包含 Apache-2.0。具体版本固定在 `package-lock.json`。
