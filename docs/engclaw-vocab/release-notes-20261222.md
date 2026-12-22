# Enjoy 0.7.9 Engclaw Local + 生词卡 · Kokoro 本地 TTS（20261222 更新说明）

- **版本号**：`0.7.9-engclaw-vocab.20261222`
- **基础版本**：`0.7.9-engclaw-vocab.20261220`（`engclaw-vocab-baseline-2026-12-20`，保持冻结）
- **基线 ID**：`engclaw-vocab-kokoro-baseline-2026-12-22`
- **GitHub 标签**：`v0.7.9-engclaw-vocab-20261222`（发布提交见 `BASELINE.json`）
- **Release**：https://github.com/weixiaochuchen618-debug/everyone-can-use-english/releases/tag/v0.7.9-engclaw-vocab-20261222

本版本在 20261220 正式版基础上新增**随安装包离线内置的 Kokoro 本地文字转语音**，覆盖音频页
生成与全局 TTS 引擎，不依赖 API Key 或网络。

## 1. 本地 Kokoro TTS 引擎

- 模型：**Kokoro-82M v1.1-zh** ONNX（Apache-2.0），q8 量化 `model_quantized.onnx`
  （127,356,597 字节）；共 **103 个音色**（100 个普通话 `zf_*` / `zm_*` 与 3 个英语
  `af_maple`、`af_sol`、`bf_vale`），音色文件共约 52MB。
- 运行时：`kokoro-worker/` 作为 Electron `extraResource` 随安装包分发（约 177MB），
  由主进程 `src/main/kokoro/manager.ts` 通过 `utilityProcess.fork` 惰性启动；推理直接使用
  项目已有 `onnxruntime-node 1.20.1`（通过小型兼容层 `src/transformers-shim.ts` 调用
  ONNX 会话与 Kokoro 字符级 tokenizer，不引入 transformers.js / sharp 等重依赖）。
- 音素化：中文走 `@uzen/kokoro-js` 的 misaki v1.1-zh 规则移植（`pinyin-pro`），英文走
  `phonemizer`；支持中文、英文及中英混合文本。
- 输出：24 kHz 单声道 16-bit PCM WAV；按句切块（含中文 ≤100 字、其余 ≤300 字）以避开
  模型 510 phoneme token 上限，块间 150ms 停顿；本机约 1× 实时（如 7.0s 生成 6.7s 中文音频）。
- `tts.synthesize` 返回 `{ samplingRate, durationMs, sizeBytes, chunks, voice, characters, segments }`，
  其中 `segments` 为每块的 `{ text, startTime, endTime }`，供生成音频时写入时间轴。

## 2. 音频页“文字转语音”直接入库

- 音频页工具栏新增“文字转语音”按钮与对话框：输入/粘贴文本（上限 5000 字符，按句自动切块）、
  选择语言与音色（中文/英文文本自动切默认音色，用户选择后保持）、语速 0.5×–2.0×，合成时显示
  第 N 段/共约 M 段进度。
- 生成后直接保存为音频资源：写入缓存 WAV → `audios.create(..., { name: 首行文本, compressing: true })`
  生成库内 MP3 → 按压缩后 MP3 与源 WAV 的时长比例缩放 segments 后写入 Transcription：`engine="kokoro"`、
  `state="finished"`、`result={ transcript, originalText, timeline }`；timeline 为句子 + 词级
  时间轴（词级按字符占比在每句时段内分配），音频详情页打开即就绪，不再出现 “Preparing audio”
  手动转写步骤。
- 完成后自动跳转新音频详情页并 toast 提示。

## 3. 全局 TTS 引擎接入

- `TTS_PROVIDERS` 新增 `kokoro`：显示名 `Kokoro (本地)`，模型 `kokoro/v1.1-zh`，语言
  `zh-CN` / `en-US` / `en-GB`，音色列表为 103 个 Kokoro 音色。
- TTS 设置（`TtsSettings`/`TTSForm`）与对话 TTS 表单（`ConversationFormTTS`）支持选择该引擎；
  切换引擎/语言时在 `useEffect` 中自动补齐有效的模型、语言、音色（规避 Radix Select 在新选项
  未注册时把值清空的问题），并显式渲染 `SelectValue` 标签。
- `useSpeech().tts()` 与主进程 `Speech.generate()` 增加 Kokoro 分支：经 IPC 合成 WAV 后写入
  Speech 记录（`extname=".wav"`，`configuration={engine:"kokoro", model, voice}`）；文档朗读、
  对话/聊天朗读等既有入口可直接使用本地引擎，未配置/旧配置仍保持原 EnjoyAI/OpenAI/Azure 行为。

## 4. 构建与资源

- 运行时目录 `kokoro-worker/`：提交 `src/`、`build-worker.mjs`、`README.md`、`package.json`；
  `models/`、`worker.cjs` 由 `.gitignore` 排除、不进 Git。构建工具在 `kokoro-worker-deps/`
  （`node_modules` 不进 Git），构建命令：`cd kokoro-worker-deps && npm install --ignore-scripts`，
  然后 `cd ../kokoro-worker && node build-worker.mjs`（输出 `worker.cjs` 约 3.6MB）。
- `enjoy/forge.config.js` 的 `extraResource` 新增 `../kokoro-worker`，打包时只复制运行时
  （models + worker.cjs + 源码/许可说明）。
- 模型来源：`hexgrad/Kokoro-82M-v1.1-zh` / ONNX 转换 `onnx-community/Kokoro-82M-v1.1-zh-ONNX`
  （经 `hf-mirror.com` 下载），模型卡标注 Apache-2.0；`phonemizer` 包为 Apache-2.0，内含
  eSpeak NG（GPLv3）数据，对外分发时需注意合规。

## 5. 验证

- TypeScript 检查：与基线一致，仍为 13 处既有错误，无新增。
- 打包版 E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`：25/25 通过（隔离目录）。
- 安装版 E2E：见 `ACCEPTANCE.md`（安装后复测同一脚本）。
- 测试覆盖：IPC 中/英合成返回 RIFF/WAV、24 kHz、时长/大小一致；音频页对话框自动语言/音色、
  生成后资源入库、压缩文件存在、originalText 与句子/词级 timeline 写入、自动跳转且无需手动
  转写、TTS 设置切换 Kokoro 后模型/音色自动带出并持久化 `tts_config`。

## 6. 已知限制

- 本地 Engclaw 评估仍仅支持英语、最长 5 分钟（Azure 仍为默认）；Kokoro TTS 与 Engclaw 相互独立。
- Kokoro 中文音素化为社区 JS 移植（官方 `misaki` v1.1 的近似实现），长尾多音字/专有名词可能
  需要手动改写或换音色；英文仅内置 3 个音色。
- 合成速度取决于 CPU（本机约 1× 实时）；长文本（最多 5000 字）耗时随文本线性增加，界面显示
  分段进度，超时保护 2 分钟 + 0.5 秒/字符（上限 45 分钟）。
- 安装包未签名；未在干净 Windows 虚拟机做断网安装/卸载测试；应用内模型/音色文件不随 Git
  分发，其他机器重新构建时需按 `kokoro-worker/README.md` 重新放置 `models/`。
- 构建机注意：`node_modules/ffmpeg-static/ffmpeg.exe` 与 `@andrkrn/ffprobe-static/ffprobe.exe`
  应为约 81MB；若 `yarn install` 下载不完整（如 2MB/16MB）会导致音频压缩/入库失败，需要重新
  获取或从安装版复制。
