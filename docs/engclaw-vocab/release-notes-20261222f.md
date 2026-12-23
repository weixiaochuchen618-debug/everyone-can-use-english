# Enjoy 0.7.9 Engclaw Local + 生词卡 · 千问3 逐句时间轴（多句合成 + 本地对齐，20261222f 更新说明）

- **版本号**：`0.7.9-engclaw-vocab.20261222f`
- **基础版本**：`0.7.9-engclaw-vocab.20261222e`（`engclaw-vocab-tts-import-baseline-2026-12-22e`，保持冻结）
- **基线 ID**：`engclaw-vocab-tts-align-baseline-2026-12-22f`
- **GitHub 标签**：`v0.7.9-engclaw-vocab-20261222f`
- **Release**：https://github.com/weixiaochuchen618-debug/everyone-can-use-english/releases/tag/v0.7.9-engclaw-vocab-20261222f

本版本解决“千问3 生成的音频训练段落过长”与“逐句合成听感割裂”的矛盾：**音频仍按旧版把多句合并成块
合成（保留自然上下文语气），时间轴则通过对齐把生成音频拆成逐句**。其余功能（文本文件导入、可选千问3、
Kokoro 双模型/语速、文档 TTS 设置/刷新修复、Engclaw 本地评估、生词卡、播放模式）与 20261222e 一致。

## 1. 改动说明

- **千问3 合成恢复旧版多句合并切块**（`qwen3-worker/qwen3_worker.py`）：
  - 按句末标点切出句子片段后，按字符预算贪心合并成块（中文字符占比 >20% 时上限 60 字，否则 200 字符），
    每块调用一次 `generate_custom_voice`，块间 150ms 静音；块内含 2～4 句，保留句间语调/停顿的上下文连贯性；
  - 新增 `split_sentences()`（兼容句点后无空格的 `time.To`、`hobby.It's`，保留小数点 `3.14`、缩写 `Mr.`/`e.g.`/`U.S.`、
    右引号等），并把逐句列表通过 `sentences` 字段随 worker 结果返回；`segments` 仍为块级时间戳（对齐兜底）。
- **主进程对齐拆句**（`enjoy/src/main/qwen3/manager.ts`）：
  - 合成完成后调用应用已集成的 echogarden `align()`（`engine: "dtw"`，本地 eSpeak 参考，无模型下载、离线），
    输入为生成的 WAV 与 `sentences.join(" ")`（句间补空格确保 `time.To` 等被正确分词），语言按 `zh`/`en`/`ja`/`ko`；
  - 从 `alignment.timeline` 取 sentence 级起止时间（文本沿用原句），作为对话框写入 Transcription 的 `segments`，
    音频详情页的字幕/训练段落即为逐句；返回 `sentenceAligned: true`；
  - 兜底：对齐超时（`min(120s, max(30s, 2×音频时长))`）、异常、句数不符、时间非法/重叠时自动回退块级时间轴；
    单句单块跳过对齐；对齐不改动合成音频本身；
  - `enjoy/src/types/enjoy-app.d.ts` 增加可选 `sentenceAligned`。
- **Kokoro 保持原样**：本次未改动 Kokoro worker 与行为（其 `worker.cjs` 哈希仍为 `47da6b0c…`）。
- **验证/文档**：`qwen3-worker/README.md` 更新协议说明；`enjoy/tests/qwen3/e2e-qwen3-tts.mjs` 新增 2 项检查。

## 2. 隔离验证与试听依据（位于 `D:/enjoy-dev/sentence-split-compare/`）

- 旧版 2 块英文音频（28.39s，Ryan）对齐 1.0–3.0s 恢复 6 句，第 4/5 句边界 16.270/17.570 与真实块边界一致；
  旧版 1 块中文音频（5.68s，Vivian）对齐 1.1s 恢复 3 句；全程离线、无新模型下载。
- 用户 A/B 试听（`old_2chunks_qwen3_ryan.wav` vs `new_6sentences_qwen3_ryan.wav`）结论：逐句 6 次独立合成
  句间语气割裂，旧版多句合并合成更好；因此采用“旧合成 + 对齐拆句”。

## 3. 验证

- TypeScript：与基线一致 13 处既有无关错误，无新增。
- 千问3 E2E（`enjoy/tests/qwen3/e2e-qwen3-tts.mjs`）：**33/33 通过**（打包版与安装版），新增 2 项：
  - 缺空格标点 4 句文本（`First sentence. It is the second one!Third sentence? Yes, done.`）→ `segments` 为 4 句逐句文本；
  - 同一请求 `chunks === 1` 且 `sentenceAligned === true`（短段仍按旧逻辑合并为 1 块合成，仅时间轴被拆成逐句）。
- Kokoro + 文本导入回归 E2E（`enjoy/tests/kokoro/e2e-kokoro-tts.mjs`）：**62/62 通过**（打包版与安装版，行为未变）。
- 旧基线 `enjoy`、`enjoy-20261222`、`enjoy-20261222b`、`enjoy-20261222c`、`enjoy-20261222d`、
  `enjoy-20261222e` 校验均保持 7/7 OK。

## 4. 已知限制

- 逐句时间轴依赖 echogarden 对齐（~1–3s/30s 音频，长文本近似线性；超时或句数不符会回退为块级时间轴）。
- 极长文本的 DTW 对齐耗时/内存随音频时长增长；异常数字/符号/中英混排句可能有小幅时间偏差。
- 已生成的旧音频不会自动重算时间轴，需要重新合成一次。
- 千问3 运行时与模型（约 7.43GB）仍不随安装包分发；英文仅 Ryan/Aiden 两个预设音色。
- 安装包未签名；未在干净 Windows 虚拟机执行断网安装/卸载测试。
