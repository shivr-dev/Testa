# 实验运行器与活动接入

一个协议包含启用步骤、前置引用、素材和问卷快照、分组顺序、AB/BA 配对规则、最大会话时长与发布审批记录。草稿可编辑，批准后生成配置哈希，发布或归档改变招募入口，原有会话保留已解析步骤和协议版本。

运行器使用 `NOT_STARTED`、`INSTRUCTIONS`、`LOADING_RESOURCES`、`READY`、`RUNNING`、`PAUSED`、`INTERRUPTED`、`RECOVERING`、`AWAITING_SYNC` 等有限状态。数据库以当前阶段和会话归属作为最终写入边界。试次提交事务写入原始数据、派生结果和复核标记，再更新阶段；重复提交已提交的试次只返回当前会话。

## 新活动接入

1. 团队先确定活动、刺激版本、客观完成判定、最长暴露、安全停止和中断规则。
2. 在 `src/core/activity.ts` 按 `ActivityAdapter` 实现 `prepare → start → pause/resume → stop → dispose`。UI 安装在提供的容器中，统一通过 `emit` 与 `complete` 回调报告观察值。
3. 添加版本化 adapter ID，完成客户端注册和 SQL 发布许可。参照 `development-check` 的生命周期演练，写入客观完成字段并接通 `prediction_results.execution_trial_id` 和实际完成时间。
4. 测试重复回调、暂停、后台、离开、上限和配对时序。研究团队批准并完成现场 Pilot 后，再开放对应正式参数。

生产数据库须明确认可新活动，通用开发适配器仅在开发验证使用。当前不支持任意代码上传或运行外来脚本。可视协议编辑器用预定义类型和受限 JSON 参数。
