# 局域网试玩协议 v1

桌面端在用户选择的私有 IPv4 地址开启临时 HTTP 服务。浏览器和独立接收器使用同一接口。一次会话支持一台接收器，只在编辑器主动发送时生成新版本。播放与输入完全在接收器运行，状态消息只报告接收阶段和播放状态。

## 配对与会话

请求和响应使用 UTF-8 JSON，二进制资源除外。扫码地址的片段部分为配对密钥，手工连接使用六位数字字符串。每个 POST 请求体最多 1024 字节。

1. `POST /v1/pair` 提交 `{"key":"六位码或扫码密钥","label":"设备名称"}`，返回 `{"version":1,"token":"会话令牌"}`。配对成功后，后续请求均带 `Authorization: Bearer 会话令牌`。
2. 定期 `GET /v1/status` 获得 `version`、`offer` 和 `phase`。浏览器前台间隔约 1.5 秒。无任务时 `offer` 为 null。设备超过 9 秒无有效请求会被显示为离线，令牌仍可重连。发现新的 `offer.id` 再提示接受。
3. `POST /v1/{id}/accept` 提交 `{}`，返回当前任务及 `files` 数组。每个元素含 `name`、`hash`（SHA-256 十六进制）、`size`（字节）。接受后通过 `GET /v1/{id}/{hash}` 获取二进制。可按内容缓存、重试或取消。新版本使旧版本的下载和状态请求失效。
4. `POST /v1/{id}/state` 提交 `{"phase":"receiving","progress":50}`。初始状态为 `pending`。客户端可报告 `declined`、`receiving`、`ready`、`playing`、`paused`、`finished`、`failed`，进度为 0 至 100。拒绝任务后丢弃其内容。
5. `POST /v1/leave` 提交 `{}`，释放接收器和本次任务。编辑器停止配对时关闭服务。401 表示重新配对，403 表示未获许可，409 表示设备已占用或请求的版本已过期。HTTP 不提供传输加密，请在可信局域网使用，不转发端口。

## 片段格式

任务字段包括 `version`、`id`、`name`、`level`、`count`、`size`、`start`、`end`、`frames`、`sampleRate`、`format`。起止时间为原音乐秒数，判定区间左闭右开。按 `start + 本地秒数 - META.offset / 1000` 计算谱面秒数，再按 BPMList 和各线 bpmfactor 换算拍数。

- `chart.json` 包含 `chart`、`chartName` 和 `settings`。保留原始时间基准、跨界事件和前置状态。范围外可见音符只绘制。曲线按原始区间求值。
- `audio/{起始帧编号}` 为 `s16le-stereo`，44100 Hz、交错双声道、16 位有符号小端 PCM。帧编号相对片段开头，通常每块 4 秒，末块可以缩短。无音乐时 `frames` 为 0。
- `assets/{资源名}` 采用谱面资源相对路径，仅作内存键。接收器应限制文件、内存和解码开销。当前总量限制为 96 MiB，最多 2048 个文件。
