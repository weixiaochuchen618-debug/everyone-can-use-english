# Kokoro 本地 TTS 集成实现说明（2026-12-22）

- **版本**：`0.7.9-engclaw-vocab.20261222`
- **实现提交**：功能提交 `c9ac603135774bd5d498a6a37611ec58ce298fd5`（分支
  `feat/kokoro-local-tts`，由 `enjoy-engclaw-vocab` 快进）；发布文档提交见 `BASELINE.json`。
- **范围**：音频页“文字转语音”生成并入库 + 全局 TTS 引擎（Kokoro 本地）；模型随安装包
  离线内置。

## 1. 架构

```
渲染进程 (TTS 设置 / 对话 TTS / 音频页对话框 / useSpeech)
   │  preload __ENJOY_APP__.kokoro.*（invokeKokoro 解包 {ok,data|error}）
   ▼
主进程 KokoroManager (enjoy/src/main/kokoro/manager.ts)
   │  utilityProcess.fork(resources/kokoro-worker/worker.cjs)
   │  ENJOY_KOKORO_ROOT / ENJOY_KOKORO_ORT_DIR
   ▼
Kokoro Worker (kokoro-worker/worker.cjs，esbuild 打包)
   │  @uzen/kokoro-js (KokoroTTS) + transformers-shim.ts + onnxruntime-node 1.20.1
   ▼
models/onnx-community/Kokoro-82M-v1.1-zh-ONNX/
   onnx/model_quantized.onnx + tokenizer*.json + voices/*.bin (103)
   ▼
缓存 WAV (24kHz mono 16-bit) + segments 时间戳
   ▼
音频资源入库（压缩 MP3 + Transcription timeline）/ Speech 记录
```

## 2. 关键设计

### 2.1 轻量运行时

- 上游 `@uzen/kokoro-js` 的依赖声明指向 `@huggingface/transformers`，会带来 transformers.js
  （其依赖 `onnxruntime-node 1.24`、`onnxruntime-web`、`sharp` 等约 480MB）。本项目只需要
  它的中文音素化、切句、voice 选择与 ONNX 推理调用，因此：
  - 在 esbuild 构建时把 `@huggingface/transformers` 别名到
    `kokoro-worker/src/transformers-shim.ts`，实现其用到的 `env`、`Tensor`、`RawAudio`、
    `StyleTextToSpeech2Model.from_pretrained`、`AutoTokenizer.from_pretrained` 最小子集；
  - shim 直接调用 `onnxruntime-node`（通过 `src/ort-loader.ts` 优先解析
    `ENJOY_KOKORO_ORT_DIR` 或宿主 `resources/node_modules/onnxruntime-node`，开发/打包均使用
    1.20.1），限制 `intraOpNumThreads=4`、`interOpNumThreads=1`；
  - tokenizer 按 Kokoro `tokenizer.json` 的 normalizer 正则与字符词表实现，首尾补 `$`（id 0），
    截断到 `model_max_length-2=510` 个内容 token，与 `kokoro-js` 的 style 索引
    `256*min(len-2, 509)` 对齐。
- 构建依赖放在同级的 `kokoro-worker-deps/`（`esbuild`、`@uzen/kokoro-js`、`phonemizer`、
  `pinyin-pro`），使 `extraResource: "../kokoro-worker"` 只复制运行时；`worker.cjs` 约 3.6MB。

### 2.2 文本切块与时间戳

- `@uzen` 的 `TextSplitterStream` 只在句末标点后跟空白时切分，中文无空格会整段分词并在
  510 token 截断导致丢内容。worker 改用自己的 `splitTextForTts`：按 `。！？!?；;…\n`
  先切句，再对超长句按中文 ≤100 字符、其他 ≤300 字符（优先在 `，、：,: 空格` 处断）切块，
  逐块调用 `tts.generate(piece, { voice, speed })` 并顺序写入 WAV，块间写 150ms 静音。
- 每块记录 `{ text, startTime, endTime }`（秒，来自实际写入样本数），随 `result` 返回。
- 生成音频入库时用压缩后 mp3 的 duration 等比例缩放时间戳，再在
  `audio-tts-dialog.tsx` 的 `buildTimeline` 中构造 echogarden 风格
  `{ type:"sentence", text, startTime, endTime, timeline:[{type:"word",...}] }`：词由
  `Intl.Segmenter(granularity:"word")` 切分，按字符数在句子时长内分配起止时间；写入
  Transcription 的 `result={transcript, originalText, timeline}`、`engine="kokoro"`、
  `state="finished"`，因此音频详情页不需要手动转写/对齐即可播放与逐句/逐词交互。

### 2.3 主进程与 IPC

- `KokoroManager`：
  - `workerRoot()`：打包后 `process.resourcesPath/kokoro-worker`；开发时依次尝试
    `ENJOY_KOKORO_ROOT`、`app.getAppPath()/../kokoro-worker` 等；缺失时报错
    `WORKER_NOT_FOUND` 并提示重新构建/确认安装完整。
  - 惰性启动、60s ready 超时；worker 异常退出/超时自动清理 jobs 与临时文件并发送状态。
  - 任务串行（worker 内部 promise 队列），每任务超时预算 `min(45min, 2min + text.length*500ms)`；
    单次文本上限 5000 字符；speed 夹在 0.5–2.0。
  - IPC 通道（返回统一 `{ok:true,data}` / `{ok:false,error:{code,message}}`）：
    `kokoro-get-status`、`kokoro-synthesize`（返回 `audio: Uint8Array` 与元数据）、
    `kokoro-synthesize-to-file`（输出到 `<cache>/kokoro/kokoro-<ts>-<rand>-<voice>.wav` 并返回
    `filePath/segments`）；另广播 `kokoro-progress`（`chunks/pieces`）与 `kokoro-state`。
  - 分别在 `src/main/window.ts` 注册、`src/main.ts` 的 `before-quit` 中 `shutdown()`。
- 临时文件位于 `settings.cachePath()/kokoro`（应用退出时清理缓存目录）；buffer 型任务读完
  立即删除临时 WAV。

### 2.4 全局 TTS 接入

- `src/shared/kokoro.ts`：引擎/模型常量与 103 个音色（`value/label/language/gender`）、
  `KOKORO_LANGUAGES=["zh-CN","en-US","en-GB"]`、按语言默认音色（`zf_001`/`af_maple`/`bf_vale`）、
  `resolveKokoroVoice` 等。
- `TTS_PROVIDERS.kokoro`：`name="Kokoro (本地)"`、`models=["kokoro/v1.1-zh"]`、
  `voices=KOKORO_VOICES`、`languages=KOKORO_LANGUAGES`、`configurable=["model","language","voice"]`。
  AI 设置上下文的远程 `tts_providers_v2` 合并使用 `Object.assign`，不会删除本地 kokoro 项。
- `use-speech.tsx`：当 `engine==="kokoro" || model.startsWith("kokoro")` 时调用
  `EnjoyApp.kokoro.synthesize`，以 `type:"audio/wav"`、`configuration={engine:"kokoro", model,
  voice(result.voice)}` 创建 Speech（主进程 `speeches-handler` 以 md5.wav 存库，
  `Speech.src`/player 对扩展名无硬编码限制）。
- `Speech.generate()`（主进程，`Message.createSpeech` 使用）：同样分支合成 WAV、按
  `.wav` 写库并创建 Speech。
- `TtsSettings`/`TTSForm` 与 `ConversationFormTTS`：语言选项按 provider.languages 过滤（只列
  中文/英语变体）；模型/语言/音色归一化放到 `useEffect([engine, language])` 中执行，避免 Radix
  Select 在切换引擎时先把旧值回调为 `""` 导致校验失败；`SelectValue` 显式渲染当前模型与音色
  标签，修复程序化赋值后显示占位符的问题。
- `conversation-form/index.tsx` 的 zod schema 与 `normalizeTtsConfig`、`conversations.tsx` 的
  `defaultTtsConfig`/`normalizeTts` 允许 `kokoro` 并补齐默认值（model/语言/音色）。

### 2.5 音频页 UI

- `audio-tts-dialog.tsx`：对话框含文本（实时显示 `x/5000` 与超限提示）、语言/音色联动
  （文本输入时若未手动选过音色则按是否含 CJK 自动切换；手动选择后不再自动改）、语速数字框
  （失焦夹取到 0.5–2.0）；合成期间禁用输入与关闭按钮，订阅 `kokoro.onProgress` 显示
  “第 N 段（共约 M 段）”。
- 成功后 `audios.create(result.filePath, { name: 首行前 24 字符, originalText, compressing: true })`
  → `transcriptions.findOrCreate({targetType:"Audio", targetId})` → `transcriptions.update(...)`
  （见 2.2）→ toast → 关闭对话框并 `navigate("/audios/:id")`；失败 toast 显示错误并保留输入。

## 3. 改动文件

- 新增：`kokoro-worker/`（`src/worker.ts`、`src/transformers-shim.ts`、`src/ort-loader.ts`、
  `build-worker.mjs`、`package.json`、`README.md`、`.gitignore`）、`kokoro-worker-deps/`
  （`package.json`、`.gitignore`，lock 被根 `.gitignore` 忽略）、
  `enjoy/src/main/kokoro/manager.ts`、`enjoy/src/shared/kokoro.ts`、
  `enjoy/src/renderer/components/audios/audio-tts-dialog.tsx`、
  `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`、`tests/e2e-play-mode-recording.mjs`（从基线快照恢复）、
  `docs/engclaw-vocab/release-notes-20261222.md`、本文件。
- 修改：`enjoy/forge.config.js`、`enjoy/src/main.ts`、`enjoy/src/main/window.ts`、
  `enjoy/src/main/db/models/speech.ts`、`enjoy/src/preload.ts`、`enjoy/src/types/enjoy-app.d.ts`、
  `enjoy/src/renderer/hooks/use-speech.tsx`、
  `enjoy/src/renderer/components/audios/{audios-component.tsx,index.ts}`、
  `enjoy/src/renderer/components/conversations/tts-providers.tsx`、
  `enjoy/src/renderer/components/conversations/conversation-form/{index.tsx,conversation-form-tts.tsx}`、
  `enjoy/src/renderer/components/misc/tts-form.tsx`、
  `enjoy/src/renderer/components/preferences/tts-settings.tsx`、
  `enjoy/src/renderer/pages/conversations.tsx`、`enjoy/src/i18n/{en,zh-CN}.json`、
  `docs/engclaw-vocab/README.md`。

## 4. 测试与验证

- 类型检查（`enjoy` 下 `../node_modules/.bin/tsc --noEmit -p tsconfig.json`）：13 处既有基线
  错误，无新增（仍为 chat-messages-handler 2、recordings-handler 1、conversation 4、
  bandu-login-form 1、gpt-form 2、post-audio 1、story-content 1、use-transcribe 1）。
- 生词卡单元测试：`node tests/vocabulary/build-unit.mjs && node --test
  tests/vocabulary/unit.test.mjs` → 7/7。
- worker 自测（Node，不经 Electron）：
  `ENJOY_KOKORO_ROOT=... node kokoro-worker/worker.cjs "你好，欢迎使用..." zf_001 1 out.wav`
  → 返回 `ok:true, samplingRate:24000, durationMs, chunks, segments`。
- 打包版 / 安装版 E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`（隔离
  `SETTINGS_PATH/LIBRARY_PATH`，不触碰 `Documents\EnjoyLibrary` 与 `AppData\Roaming\Enjoy`）：
  见根目录 `ACCEPTANCE.md` 的最终结果；脚本覆盖 25 个断言（IPC 中英合成、对话框、入库、
  timeline、详情页免转写、TTS 设置切换与持久化）。

## 5. 已知限制与许可

- 中文 G2P 为社区 JS 移植，多音字/长尾数字与专有名词可能需要人工改写；仅内置 3 个英文音色。
- 速度依赖 CPU（本机约 1× 实时），长文本耗时线性增长；worker 加载约 1.4–2.7s。
- 模型权重/音色、worker.cjs、ffmpeg/ffprobe 二进制不进 Git；安装包未签名，未做干净虚拟机
  断网安装/卸载测试。
- Kokoro-82M v1.1-zh：Apache-2.0（hexgrad）；`@uzen/kokoro-js`：Apache-2.0；`pinyin-pro`：
  MIT；`phonemizer` 包：Apache-2.0（内含 eSpeak NG 数据，eSpeak NG 为 GPLv3）。
