# testa

CTB Junior 青少年时间直觉、时间规划和自主时间掌控研究平台。前端使用 React、TypeScript、Vite，研究数据由 Supabase Auth、PostgreSQL 和私有 Storage 承载。

## 运行

需要 Node.js 24 LTS 或兼容版本。

```bash
npm ci
npm run dev
```

打开 [http://localhost:5173/](http://localhost:5173/)。通过「浏览本机技术演示」即可播放两段真实视频并完成缩时流程。研究者入口为 [http://localhost:5173/#/admin](http://localhost:5173/#/admin)。研究功能需要单独配置数据库。

```bash
npm run lint
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

## GitHub Pages

将源码包解压到仓库根目录，确保提交隐藏目录 `.github`。在 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。推送 `main` 或手动运行 **Build and deploy testa**。生产构建已预置 Testa 的 Supabase URL 与 Publishable Key，仓库变量可覆盖这组配置。完整步骤见 [部署说明](docs/DEPLOYMENT.md)。

## 当前数据与研究状态

- 默认本机演示内置两条技术测试短片和一篇原创短文。短视频与阅读都完成后才出现两组区间估时。
- 数据库迁移不会创建研究参与者或研究结果。预试验与正式项目使用不同研究，开发和演示数据留在浏览器。
- 研究团队待确认三组条件、正式阅读与视频材料、实验参数和审批。研究决策和能力边界见 [最终交付报告](docs/DELIVERY_REPORT.md)。
- 研究者操作见 [中文手册](docs/RESEARCHER_GUIDE.md)，数据格式见 [数据字典](docs/DATA_DICTIONARY.md)。

## 文档

| 文档 | 内容 |
| --- | --- |
| [架构](docs/ARCHITECTURE.md) | 模块、数据流和状态 |
| [研究协议](docs/RESEARCH_PROTOCOL.md) | 已明确的实验与测量规则 |
| [实验运行器](docs/EXPERIMENT_ENGINE.md) | 协议锁定、恢复、适配器 |
| [计时方法](docs/TIMING_METHOD.md) | 时间口径，刷新和视频计时 |
| [视频来源](docs/VIDEO_SOURCE_REPORT.md) | 技术素材、平台能力与审核 |
| [权限与安全](docs/SECURITY.md) | 身份、RLS、导出与上线边界 |
| [测试报告](docs/TEST_REPORT.md) | 实际验证及未验证项 |
| [开发决策](docs/DECISION_LOG.md) | 影响使用的实现选择 |
| [待决事项](docs/RESEARCH_DECISIONS_PENDING.md) | 研究团队需批准的变量 |

- [区间估时](docs/INTERVAL_ESTIMATION.md)
- [阅读材料配置](docs/READING_MATERIAL_GUIDE.md)
