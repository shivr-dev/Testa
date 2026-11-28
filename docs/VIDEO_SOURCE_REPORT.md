# 视频来源与验证

## 包内素材

| 文件 | 原作者与许可 | 原始来源 | 包内规格 |
| --- | --- | --- | --- |
| `public/media/clouds.mp4` | L. Shyamal，CC0 1.0 | [Flight over clouds.webm](https://commons.wikimedia.org/wiki/File:Flight_over_clouds.webm) | 450 × 800，约 12.43 秒 |
| `public/media/water.mp4` | 17davidsons，CC0 1.0 | [Water surface.webm](https://commons.wikimedia.org/wiki/File:Water_surface.webm) | 360 × 640，约 21.56 秒 |

从作者上传的 Commons 原文件取得。为技术演示和团队自测转码成 H.264 MP4，降低分辨率，移除音轨与文件元数据，并开启快速起播。署名显示在视频界面。团队预试验使用固定提交中的两条 HTTPS 直链，并保留文件校验值。这两条实拍短片用于检查流程与记录，仍需另行开展正式研究所需的素材审核和匹配。

研究者可上传持有授权的 MP4/WebM 到私有 Storage，登记许可依据、署名、类别和播放验证后审核。在技术 Pilot 中也可添加合规 HTTPS 直链。正式环境要求来源可控、已审核且存储路径和 SHA-256 快照匹配。

## B 站、抖音和 TikTok

B 站提供官方站外播放器，文档列出视频标识、自动播放和静音等 iframe 参数。当前查到的文档未提供足以支撑本研究的逐段前台有效播放、缓冲和同一 active 片段验证接口。抖音国内端的同等接口和授权尚未核实。TikTok 的 Embed Player 文档提供部分跨窗口状态和错误消息，适用对象是 TikTok，不能据此推断国内抖音。当前仅可在后台登记官方嵌入来源，正式测量使用经过批准的 HTML5 可测素材。

- [哔哩哔哩外链播放器文档](https://player.bilibili.com/)
- [TikTok Embed Player 文档](https://developers.tiktok.com/docs/en/embed-player)
- [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)

用户提供的 [Douyin TikTok Download API](https://github.com/Evil0ctal/Douyin_TikTok_Download_API) 支持解析已知作品、列出作者的作品和下载媒体，需要单独运行后端。它的文档未列出可用于 Testa 的稳定推荐流接口。Testa 使用事先确定且保留授权依据的素材，浏览时预载前后片段并仅播放当前视频。

## 现场验证

对每条素材核对授权、年龄适配、完整播放、静音和声音操作、切换时释放旧媒体、跨平台解码、断网和缓冲。比较集合类别、已知总时长与参与者实际趣味性分布。等时长只能作为一项匹配依据。

## 配置作品导入

研究者工作台的「视频资源」可提交已获授权的抖音、TikTok 或 B 站完整作品链接。导入以 MP4 文件保存到私有素材库，沿用审核流程。请填写可用于推荐的具体类别，例如手工、动物或街景。分享短链接需要先打开并复制完整作品地址。

1. 按 [上游部署说明](https://github.com/Evil0ctal/Douyin_TikTok_Download_API/blob/main/documents/en/02-installation.md) 部署 v5，启用下载组件，并配置可以访问的 HTTPS 入口。
2. 给 Testa 单独创建一个上游 API 密钥，仅授予 `media:read` 和 `media:write`，并按实例容量配置频率限制和下载大小上限。
3. 在 Supabase Edge Functions Secrets 中设置 `DTK_BASE_URL`（HTTPS 站点根地址）和 `DTK_API_KEY`。这两个值由 `media-import` 在服务端读取。前端只发出作品链接并接收已授权任务的文件。

团队 Pilot 的「短视频体验」步骤可启用「按本轮观看行为调整视频顺序」。播放器使用已播放片段的前台有效观看比例、播完、快速划走和回看更新分数。预载的下一条保持固定，排序从后续视频生效。每轮包含探索片段，排序数据随该视频步骤结束而清除。
