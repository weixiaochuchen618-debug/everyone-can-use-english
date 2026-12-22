# Enjoy 0.7.9 Engclaw Local + 生词卡 · 可选千问3-TTS 0.6B 本地引擎（20261222d 更新说明）

- **版本号**：`0.7.9-engclaw-vocab.20261222d`
- **基础版本**：`0.7.9-engclaw-vocab.20261222c`（`engclaw-vocab-kokoro-v10-baseline-2026-12-22c`，保持冻结）
- **基线 ID**：`engclaw-vocab-qwen3-baseline-2026-12-22d`
- **GitHub 标签**：`v0.7.9-engclaw-vocab-20261222d`
- **Release**：https://github.com/weixiaochuchen618-debug/everyone-can-use-english/releases/tag/v0.7.9-engclaw-vocab-20261222d

本版本在音频页“文字转语音”中新增**可选的本地千问3-TTS（Qwen3-TTS 0.6B CustomVoice）引擎**，与现有
Kokoro 并存。千问3 只在生成时临时启动、用完立即退出并释放显存/内存；不常驻后台、不占用空闲资源。
其余功能（Kokoro 双模型与语速、文档 TTS 设置/刷新修复、Engclaw 本地评估、生词卡、播放模式）与
20261222c 保持一致。

## 1. 新增能力与使用方式

- 音频页“文字转语音”对话框顶部新增 **本地引擎** 下拉：
  - `Kokoro（快速 · 轻量）`：默认引擎，行为与之前完全一致（中文 100 音色 / 英文 20 音色、0.5×–2.0× 语速）；
  - `千问3-TTS 0.6B（高质量 · 较慢）`：显示本地引擎就绪状态，提供 9 个预设音色（按语言筛选）：
    - 中文（普通话）：Vivian、Serena（女声），Uncle_Fu（男声）、Dylan（北京口音男声）、Eric（四川口音男声）；
    - 英文（US）：Ryan、Aiden；
    - 日文：Ono_Anna；韩文：Sohee。
- 千问3 不支持语速调节（对话框隐藏语速输入并提示）；文本上限 2000 字符，超过会提示。
- 点击“生成并保存到音频库”后显示加载/分段进度（“正在加载千问3本地模型…” / “第 x 段 / 共 y 段”），
  生成期间可点击“取消合成”终止进程；生成完成后自动压缩为 mp3 写入音频资源，并写入
  `engine="qwen3"`、`model="qwen3/0.6b-customvoice"`、`state="finished"` 的 Transcription 与句子/词级时间轴。
- 对话框会记住上次选择的本地引擎（`localStorage["enjoy.tts.localEngine"]`）；下次打开默认仍为上次引擎。
- 千问3 仅接入音频页“文字转语音”入库；文档/聊天/全局 TTS 引擎仍保持 Kokoro/EnjoyAI/OpenAI/Azure，未改动。

## 2. “用完即关”的进程模型

- 无后台常驻服务、无空闲 worker：`qwen3-get-status` 仅做文件系统检查，不加载模型、不占 GPU。
- 每次生成由主进程 `qwen3Manager` 启动一个一次性 Python 子进程
  （`qwen3-worker/qwen3_worker.py`）：
  1. 加载 `Qwen3-TTS-12Hz-0.6B-CustomVoice`（CUDA 时 `bfloat16`；无 GPU 回退 CPU `float32`）；
  2. 按句末标点切块（中文 ≤60 字、拉丁 ≤200 字），逐块 `generate_custom_voice`，
     块间插入 150ms 静音，输出 24 kHz 单声道 PCM16 WAV 与每段起止时间；
  3. 写出 WAV 与结果 JSON 后进程立即退出，CUDA 显存与内存完全释放。
- 取消、超时（按文本长度计算，10 分钟～60 分钟上限）或退出应用时都会结束子进程并清理临时文本/未完成 WAV。
- 每次使用需重新加载模型（本机冷加载约 3–20 秒）；本机（RTX 2070 SUPER 8GB，Turing 无原生 BF16）
  实测合成耗时约为音频时长的 4.3 倍，适合每天一次/少量生成，不适合实时连播。

## 3. 运行环境与模型（不随安装包分发）

- 安装包**不包含**千问3 运行时与模型，主安装包体积基本不变（仅新增 8KB 的 `qwen3_worker.py` 与声明文件）。
- 本机已准备于：`C:\Users\Administrator\AppData\Roaming\Enjoy\qwen3-tts`
  - `venv\`（Python 3.11 + torch 2.7.1+cu126 + torchaudio 2.7.1+cu126 + transformers 4.57.3 + accelerate 1.12.0 + qwen-tts 0.1.1 + soundfile 等，约 5.1GB）；
  - `models\Qwen3-TTS-12Hz-0.6B-CustomVoice\`（官方 Qwen3-TTS 0.6B CustomVoice，Apache-2.0，约 2.33GB：
    `model.safetensors` 1.73GB + `speech_tokenizer/model.safetensors` 0.65GB）。
- 可通过环境变量 `ENJOY_QWEN3_ROOT` 覆盖运行时目录（E2E 使用），默认读取
  `%APPDATA%\Enjoy\qwen3-tts`；若缺失，对话框会显示“千问3本地引擎尚未安装或组件缺失”并禁用生成，Kokoro 不受影响。
- 模型许可 Apache-2.0；参考 `qwen3-worker/README.md` 可了解协议与手工准备步骤。

## 4. 验证

- TypeScript：与基线一致 13 处既有无关错误，无新增。
- 千问3 专项 E2E（`enjoy/tests/qwen3/e2e-qwen3-tts.mjs`）：**31/31 通过**（打包版与安装版），覆盖：
  - IPC 状态：`available/ready`，路径解析到运行时目录，进程/模型/worker 脚本存在；
  - IPC 合成：中文“你好，欢迎使用本地语音合成。”通过 Vivian 生成 RIFF WAV，24 kHz、时长约 2.9–3.5 秒、
    `engine=qwen3`、`model=qwen3/0.6b-customvoice`、`language=Chinese`，返回 segments 时间轴；
    请求完成后状态回到 `ready`（一次性子进程已退出，无 busy/常驻）；
  - 非法音色/语言回退：`NotARealVoice` + `en-GB` 安全回退为 `Vivian` / `zh-CN`；
  - 音频页对话框：默认引擎仍为 Kokoro；切换千问3 后标题/描述更新、状态栏显示就绪、语言默认中文、
    音色默认 Vivian、语速输入隐藏、中文仅列出 5 个音色；切换为 Serena 生成后音频资源入库、压缩文件存在，
    Transcription 为 `engine=qwen3`、`model=qwen3/0.6b-customvoice`、`state=finished`，含原文与句子/词级时间轴；
  - 取消流程：生成长文本时点击取消，子进程退出、状态回到 `ready`、不新增音频资源、不残留未完成 WAV 缓存。
- Kokoro 回归 E2E（`enjoy/tests/kokoro/e2e-kokoro-tts.mjs`）：**50/50 通过**（含双语模型、语速、文档设置与刷新语音）。
- 旧基线 `enjoy`、`enjoy-20261222`、`enjoy-20261222b`、`enjoy-20261222c` 校验均保持 7/7 OK。

## 5. 构建与升级

- 安装包沿用 AppId `{B7F4D2C1-9A3E-4D56-8C21-2F7A6E9D1B02}` 与默认安装目录
  `%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab` 覆盖升级；保留资料库、生词卡、Engclaw/Azure
  历史数据与已有文档。
- `enjoy/forge.config.js` 的 `extraResource` 增加 `../qwen3-worker`（仅脚本与 README，不含运行时/模型）。
- 安装包未签名；安装器静默参数 `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=...`。
