# Enjoy 0.7.9 Engclaw Local + 生词卡 · Kokoro v1.0 英语音色与语速（20261222b 更新说明）

- **版本号**：`0.7.9-engclaw-vocab.20261222b`
- **基础版本**：`0.7.9-engclaw-vocab.20261222`（`engclaw-vocab-kokoro-baseline-2026-12-22`，保持冻结）
- **基线 ID**：`engclaw-vocab-kokoro-v10-baseline-2026-12-22b`
- **GitHub 标签**：`v0.7.9-engclaw-vocab-20261222b`
- **Release**：https://github.com/weixiaochuchen618-debug/everyone-can-use-english/releases/tag/v0.7.9-engclaw-vocab-20261222b

本版本在 20261222 正式版基础上补齐英文音色、语速设置与旧配置迁移，保留全部既有功能（Engclaw
本地发音评估、生词卡、播放模式跟读、Kokoro 本地 TTS、无社区导航、AI 渠道/推理强度/上下文窗口）。

## 1. Kokoro 双本地模型（中文 v1.1-zh + 英文 v1.0）

- **中文**：`kokoro/v1.1-zh`（`onnx-community/Kokoro-82M-v1.1-zh-ONNX`，q8），界面提供 100 个
  中文音色（`zf_*` / `zm_*`），默认 `zf_001`。
- **英文**：新增 **Kokoro-82M v1.0**（`onnx-community/Kokoro-82M-v1.0-ONNX`，q8，
  `model_quantized.onnx` 92,361,116 字节），提供 **20 个美式英语音色**（11 女 + 9 男）：
  `af_heart`、`af_alloy`、`af_aoede`、`af_bella`、`af_jessica`、`af_kore`、`af_nicole`、
  `af_nova`、`af_river`、`af_sarah`、`af_sky`、`am_adam`、`am_echo`、`am_eric`、`am_fenrir`、
  `am_liam`、`am_michael`、`am_onyx`、`am_puck`、`am_santa`；默认 `af_heart`。音色文件约 11MB。
- 路由：`shared/kokoro.ts` 中语言决定模型（`zh-CN → kokoro/v1.1-zh`，`en-US → kokoro/v1.0`）；
  TTS 设置的模型下拉为 `kokoro/v1.1-zh (中文)` 与 `kokoro/v1.0 (English US)`，切换模型会联动
  切换语言与默认音色，切换语言也会联动切换模型。`en-GB` 及 v1.1-zh 自带的 3 个英语旧音色
  （`af_maple`、`af_sol`、`bf_vale`）不再出现在选择列表。
- Worker：`kokoro-worker/src/worker.ts` 支持 `model` 参数（默认按文本中英自动选择）；
  因 `@uzen/kokoro-js` 的音色目录是模块级全局变量，同一时间只保留一个激活模型，切换模型时
  自动重新加载（约 1–2 秒）。同时覆盖该库硬编码的 v1.1 音色表与校验，使 v1.0 的 20 个音色可用。
- 合成结果/合成到文件新增 `model` 字段，经 IPC、`useSpeech`、`Speech.generate`、音频页对话框透传。

## 2. TTS 语速设置（0.5×–2.0×，默认 1.0×）

- **TTS 设置**与**会话 TTS / 文档配置**新增“语速（倍速）”输入，范围 0.5×–2.0×，步进 0.05，
  保存到 `tts_config.speed`；未设置时自动填充 1.0。
- 音频页“文字转语音”对话框原有语速保留，继续传入 worker；所有路径均按 `speed` 控制语速
  （模型/worker 支持 0.5–2.0，超出范围会被收敛到边界）。

## 3. 音色按语言筛选与旧配置自动迁移

- 音色下拉保持“只列出当前语言/模型可用音色”，不做全量混排：`English (US)` 列出 v1.0 的 20 个
  美式英语音色，`普通话` 列出 v1.1-zh 的 100 个中文音色。
- 应用加载 `tts_config` 时自动迁移旧配置：`engine="kokoro"` 且语言为英语的旧记录（例如
  `model="kokoro/v1.1-zh"`、`language="en-US"`、`voice="af_maple"`）会归一化为
  `model="kokoro/v1.0"`、`voice="af_heart"`、`speed=1`，并写回存储。
- 会话/文档中尚未重新保存的旧配置仍可调用 v1.1-zh 磁盘上保留的旧英语音色；重新保存后会使用
  新的 v1.0 音色。

## 4. 构建与资源

- `kokoro-worker/models/` 同时内置 v1.1-zh（约 173MB）与 v1.0（约 99MB）两套模型/音色，仍由
  `.gitignore` 排除、不进 Git，通过 `enjoy/forge.config.js` 的 `extraResource` 随安装包打包；
  安装包/安装目录约比上一版增加 103MB。
- 构建依赖仍在 `kokoro-worker-deps/`；worker 构建：`cd kokoro-worker && node build-worker.mjs`
  （输出 `worker.cjs` 约 3.6MB）。
- 模型来源：`hexgrad/Kokoro-82M-v1.1-zh`、`hexgrad/Kokoro-82M` 的 ONNX 转换
  （`onnx-community/Kokoro-82M-v1.1-zh-ONNX`、`onnx-community/Kokoro-82M-v1.0-ONNX`），
  均为 Apache-2.0；`phonemizer` 内含 eSpeak NG（GPLv3）数据，对外分发需留意合规。

## 5. 验证

- TypeScript：与基线一致 13 处既有无关错误，无新增。
- Worker 实测：`kokoro/v1.1-zh` 中文（`zf_001`）、`kokoro/v1.0` 英文（`af_heart`/`af_bella`，
  含 1.5× 语速）正常；模型/音色错配返回 `VOICE_NOT_FOUND`。
- 打包版 E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`：**41/41 通过**，覆盖中文/英文 IPC 模型与
  音色、速度 2× 时长约减半、音频页生成入库与时间轴、English (US) 20 个音色、普通话 100 个
  音色、模型↔语言↔音色联动、语速 1.4 持久化、旧配置自动迁移。
- 安装版 E2E：**41/41 通过**（见 `ACCEPTANCE.md`）。
- 旧基线 `enjoy`（20261220）、`enjoy-20261222` 保持冻结、校验 7/7 OK；新基线校验 7/7 OK。

## 6. 升级说明

- 使用与上一版相同的 AppId（`{B7F4D2C1-9A3E-4D56-8C21-2F7A6E9D1B02}`）与默认安装目录
  `%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab` 覆盖升级，不覆盖资料库、生词卡、Engclaw /
  Azure 历史数据。
- 安装包未签名；首次运行英文朗读/生成会自动使用 v1.0 模型（首次切换模型约需 1–2 秒加载）。
