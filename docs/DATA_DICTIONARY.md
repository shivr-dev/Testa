# 数据字典

数据库迁移定义列类型、约束、外键和生成列。ZIP 中的 `data_dictionary.csv` 按导出字段列出单位、公式、范围和版本。关系表通过下方键关联。所有原始时长为毫秒，时间点以 UTC 时间戳保存。空值表示未知、未测量、未答或不适用，结合状态与原因解释。

| 表 | 主键或关联 | 常用字段与含义 |
| --- | --- | --- |
| studies | `id` | `slug` 研究代码，`environment` 为 Pilot 或 Formal |
| protocols | `id`、`study_id` | `version` 研究内递增版本，`definition` 审核快照，`configuration_hash` 为 SHA-256 |
| participants | `id`、`study_id` | `participant_code` 研究内显示编号，`grade_band` 可为空或不愿回答，凭证字段不导出 |
| consents | `participant_id` | `consent_version`、`guardian_permission_status`、同意和撤回时间及申请处理 |
| assignments | `participant_id`、`protocol_id` | `main_group`、`activity_order`、`intervention_order`、`playlist_order` 和算法版本独立记录 |
| sessions | `id`、`participant_id`、`protocol_id` | 开始和结束时间、当前阶段序号、截止时间、应用版本、状态 |
| trials | `id`、`session_id` | 步骤与次序、活动类型、完成原因、质量、参考时长和配置快照 |
| timing_segments | `id`、`trial_id` | 单调时间起点终点、连续与前台时长、运行、暂停、缓冲、干预、未知间隔 |
| events | `id`、`session_id`、`trial_id` | 客户端时间、接收时间、试次序号、经过时长、事件类型和版本 |
| calibration_results | `trial_id` | 目标与自主停止时长。误差 = 实际 − 目标。相对误差 = 误差 / 目标。绝对相对误差取绝对值 |
| estimation_results | `trial_id`、`exposure_trial_id` | 估计时长、实际参考时长、估时比、带方向误差及相对值。趣味／投入／主观流逝感各 1–5 |
| prediction_results | `trial_id`、`execution_trial_id` | 预计时长、已完成任务的实际完成时长，偏差 = 实际完成 − 预计。未完成保留空值 |
| intervention_results | `trial_id` | 普通或干预、计划与实际、超时量、结束原因、提示触发及选择 |
| media_items | `id`、`study_id` | 文件版本、来源、文件大小与媒体信息、许可、SHA-256 和适龄／播放审核 |
| playlists | `id`、`study_id` | 版本、重复规则和顺序规则 |
| playlist_items | `playlist_id`、`position` | 连接素材版本和集合位置 |
| video_playbacks | `id`、`trial_id`、`media_id` | 每次访问的影片、位置、入离场时点、有效播放与缓冲等，保留重访 |
| survey_versions | `id`、`study_id` | 锁定版本。题目定义、option ID、分支配置保存于 `questions` |
| survey_responses | `trial_id`、`question_id` | 稳定选项 ID、数值或文本、作答时点，以及跳过理由 |
| quality_flags | `id`、`trial_id` | 规则、证据、严重度、审核结论和时间 |
| researcher_roles | `study_id`、`user_id` | 管理员、研究者、审核者权限 |
| audit_logs / exports | `id`、`study_id` | 重要操作、导出条件、发生时间，原始数据导出不包含身份密钥 |

停止偏差为实际参考时长减计划。超时量是该偏差与零的较大者。只有主动或提示后选择停止且绝对偏差在协议容许值内才记录为按计划停止。分母为零时比率保留为空。`analysis_wide.csv` 按人和具体阶段展开，缺失保持空白，`analysis_long.csv` 保留试次级键。

## 阅读与区间估时

| 表或文件 | 内容 |
| --- | --- |
| `reading_articles` | 材料系列、不可覆盖的版本、标题、正文、语言、来源、授权、统计长度规则、内容哈希及审核状态 |
| `reading_results` | 试次下各文章版本、展示顺序、最大滚动深度、是否抵达篇尾及节流后的滚动次数 |
| `estimation_results` | 最短和最长原始估时、算术中点、宽度、输入单位与原始输入、问答顺序、参考实际时长口径及缺失原因 |
| `retrospective_pairs.csv` | 使用同一估时试次与会话中的阅读和视频记录配对。差值统一为短视频减阅读 |

历史单值记录保留 `legacy_point_v1`，新配对估时使用 `interval_v1`。缺失或实际时长为零时比例留空。滚动和前台暴露衡量的是交互观察值。
