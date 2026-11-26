# TimeGap 最终交付报告

## 开通与访问

仓库内容可从源代码 ZIP 直接解压后推送。首次本地运行使用 `npm ci` 和 `npm run dev`，入口为 [http://localhost:5173/](http://localhost:5173/)，后台为 [http://localhost:5173/#/admin](http://localhost:5173/#/admin)。没有云端配置时可以完整试用本机演示。

GitHub Pages 工作流位于 `.github/workflows/pages.yml`。在仓库 Pages 来源选择 **GitHub Actions**，配置公开数据库变量后推送 `main` 或手动运行该工作流。已按仓库子路径验证生产构建。此交付未推送仓库、运行线上工作流或配置 Supabase 云项目。

## 各模块状态

| 模块 | 状态 | 已交付与边界 |
| --- | --- | --- |
| 前端、GitHub Pages 制品、PWA | Implemented and Verified | 参与、帮助、恢复、研究者入口、仓库子路径、manifest、图标、离线应用壳、404。线上 Actions 执行与真实设备安装留给部署后验证。 |
| 匿名招募、同意、恢复 | Implemented and Verified | 一次性资格码、匿名身份、同浏览器恢复、负责团队的资格核查、退出与撤回申请。撤回后的数据处置按获批政策执行。 |
| 计时与媒体 | Implemented and Verified | 单调时钟、不同计时口径、视频逐条切换、有效播放、缓冲与异常事件、前后台切换、中断标记。已验证两段真实技术素材。 |
| 双活动与任务预测 | Partially Implemented | 双活动顺序、估时门槛、预测输入和开发适配器契约已实现。正式活动和客观完成规则待定，实际完成数据的生产接入留待研究任务确定。 |
| 自主停止、TimeAnchor | Implemented and Verified | 两种条件、自然断点和一次提醒、停止原因、响应记录与安全上限。正式窗口、可比时间口径及素材平衡由研究团队批准。 |
| 随机分组与协议锁定 | Implemented and Verified | 三组均衡随机和独立 AB/BA 字段，事务、同一版本幂等加入、发布验证和已有会话版本锁定。多连接云端负载需在授权环境验收。 |
| 研究者工作台、问卷与素材 | Partially Implemented | 真实数据概览、问卷编辑与分支、协议列表与拖动、集合定义、素材预览与审核、会话和时间线。项目与角色由授权 SQL 初始化。媒体批量复核、全面版本差异、跨会话流程和故障模拟面板未交付。 |
| 数据与质量 | Implemented and Verified | PostgreSQL 迁移、RLS、幂等事务、事件同步、标记与人工复核。客户端测量可受浏览器状态影响，需结合真实现场验证。 |
| 分析与导出 | Partially Implemented | 版本和组别筛选、样本与缺失、描述性统计、配对散点、探索性 Pearson、CSV 与带快照的 ZIP、SVG。完整指标分布与置信区间未覆盖，暂未提供 XLSX。 |
| Supabase 云环境 | Blocked by External Dependency | 迁移经本地 PostgreSQL 验证；云端项目、账号、授权素材和实际 Storage 网络测试需研究团队配置。 |
| 正式活动与三组条件 | Awaiting Research Decision | 配置框架留给团队确定，未制作正式小游戏。 |
| 真实 B 站与抖音可测播放器 | Not Implemented | 已调查官方能力和授权边界。后台可登记来源，当前研究播放器仅使用原生 HTML5。 |

## 数据与计时

正式素材数为 **0**。包中 **2 条**短片来自 Wikimedia Commons，均有 CC0 许可来源记录，仅用于技术演示。见 [视频来源](VIDEO_SOURCE_REPORT.md)。数据库迁移未加入研究数据。核心计时通过 `performance.now()` 的时间差计算。实验结果保留毫秒、具体测量口径、事件及未知间隔；由数据库生成主要公式结果。

## 正式启动前

完成审批与监护资格确认，锁定正式组别、材料和计时规则，在目标网络和真机上执行 Pilot，确认数据保留和撤回政策。游戏、互动任务、目标参数和现场部署情况见 [待确认事项](RESEARCH_DECISIONS_PENDING.md)。

接入正式活动时，新增已批准的 Activity Adapter 和对应版本，完成客观完成、超时、中断、事件记录与数据库发布许可后再发布。接入步骤见 [实验运行器](EXPERIMENT_ENGINE.md)。已执行测试、设备覆盖和剩余风险见 [测试报告](TEST_REPORT.md)。
