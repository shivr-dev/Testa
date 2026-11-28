# testa 更新交付报告

## 开通与访问

仓库内容可从源代码 ZIP 直接解压后推送。首次本地运行使用 `npm ci` 和 `npm run dev`，入口为 [http://localhost:5173/](http://localhost:5173/)，后台为 [http://localhost:5173/#/admin](http://localhost:5173/#/admin)。没有云端配置时可以完整试用本机演示。

GitHub Pages 工作流位于 `.github/workflows/pages.yml`。在仓库 Pages 来源选择 **GitHub Actions**，使用包内的 Testa 公开配置推送 `main` 或手动运行该工作流。已按仓库子路径验证生产构建。Supabase Testa 已初始化。GitHub Actions 由仓库所有者触发。

## 各模块状态

| 模块 | 状态 | 已交付与边界 |
| --- | --- | --- |
| 前端、GitHub Pages 制品、PWA | Implemented and Verified | 参与、帮助、恢复、研究者入口、仓库子路径、manifest、图标、离线应用壳、404。线上 Actions 执行与真实设备安装留给部署后验证。 |
| 匿名招募、同意、恢复 | Implemented and Verified | 一次性资格码、匿名身份、同浏览器恢复、负责团队的资格核查、退出与撤回申请。撤回后的数据处置按获批政策执行。 |
| 计时与媒体 | Implemented and Verified | 单调时钟、不同计时口径、视频逐条切换、有效播放、缓冲与异常事件、前后台切换、中断标记。已验证两段真实技术素材。 |
| 短视频与阅读区间估时 | Implemented and Verified | 真实连续排版阅读器、阅读材料版本、两项活动门槛、中性过渡、最短和最长估时、原始输入和算术中点、同会话配对与 CSV。正式刺激和参数由团队审批。 |
| 任务预测 | Partially Implemented | 已提供预测输入和适配器契约。正式任务与客观完成规则待研究团队确定。 |
| 自主停止、TimeAnchor | Implemented and Verified | 两种条件、自然断点和一次提醒、停止原因、响应记录与安全上限。正式窗口、可比时间口径及素材平衡由研究团队批准。 |
| 随机分组与协议锁定 | Implemented and Verified | 三组均衡随机和独立 AB/BA 字段，事务、同一版本幂等加入、发布验证和已有会话版本锁定。多连接云端负载需在授权环境验收。 |
| 研究者工作台、问卷与素材 | Partially Implemented | 真实数据概览、问卷编辑与分支、协议列表与拖动、集合定义、素材预览与审核、会话和时间线。项目与角色由授权 SQL 初始化。媒体批量复核、全面版本差异、跨会话流程和故障模拟面板未交付。 |
| 数据与质量 | Implemented and Verified | PostgreSQL 迁移、RLS、幂等事务、事件同步、标记与人工复核。客户端测量可受浏览器状态影响，需结合真实现场验证。 |
| 分析与导出 | Partially Implemented | 版本和组别筛选、样本与缺失、描述性统计、配对散点、探索性 Pearson、CSV 与带快照的 ZIP、SVG。完整指标分布与置信区间未覆盖，暂未提供 XLSX。 |
| Supabase Testa 云环境 | Partially Implemented | 已应用 7 项迁移并写入 testa Pilot，验证区间字段、RLS 启用和私有桶。匿名登录目前关闭；云端研究者账号、发布协议与实际参与者写入待配置。 |
| 正式刺激版本与三组条件 | Awaiting Research Decision | 活动 B 已采用阅读。正式阅读与视频材料、时长参数及分组由团队确定。 |
| 真实 B 站与抖音可测播放器 | Not Implemented | 已调查官方能力和授权边界。后台可登记来源，当前研究播放器仅使用原生 HTML5。 |

## 数据与计时

正式素材数为 **0**，测试用阅读短文与视频只随本机演示交付。包中 **2 条**短片来自 Wikimedia Commons，均有 CC0 许可来源记录，仅用于技术演示。见 [视频来源](VIDEO_SOURCE_REPORT.md)。数据库迁移未加入研究数据。核心计时通过 `performance.now()` 的时间差计算。实验结果保留毫秒、具体测量口径、事件及未知间隔；由数据库生成主要公式结果。

## 正式启动前

完成审批与监护资格确认，锁定正式组别、材料和计时规则，在目标网络和真机上执行 Pilot，确认数据保留和撤回政策。游戏、互动任务、目标参数和现场部署情况见 [待确认事项](RESEARCH_DECISIONS_PENDING.md)。

接入正式活动时，新增已批准的 Activity Adapter 和对应版本，完成客观完成、超时、中断、事件记录与数据库发布许可后再发布。接入步骤见 [实验运行器](EXPERIMENT_ENGINE.md)。已执行测试、设备覆盖和剩余风险见 [测试报告](TEST_REPORT.md)。

## 此次更新的范围

- 参与页面、浏览器标题、PWA 名称和工作台统一显示 `testa`。连接云配置的生产页面隐藏演示入口。
- 阅读材料库目前支持逐篇录入、TXT 导入、排版预览、审批和新版本。Markdown 清洗及批量导入尚未覆盖。
- 云端安全检查提示了研究 RPC 使用 `SECURITY DEFINER`，以及私有资格表无直读策略。研究者 RPC 校验项目角色，参与者 RPC 校验会话归属，项目读权限保持 RLS；参考测试报告的实际检查边界。
