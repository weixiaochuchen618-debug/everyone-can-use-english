# Enjoy 0.7.9 Engclaw Local + 生词卡 · 文字转语音支持文本文件导入（20261222e 更新说明）

- **版本号**：`0.7.9-engclaw-vocab.20261222e`
- **基础版本**：`0.7.9-engclaw-vocab.20261222d`（`engclaw-vocab-qwen3-baseline-2026-12-22d`，保持冻结）
- **基线 ID**：`engclaw-vocab-tts-import-baseline-2026-12-22e`
- **GitHub 标签**：`v0.7.9-engclaw-vocab-20261222e`
- **Release**：https://github.com/weixiaochuchen618-debug/everyone-can-use-english/releases/tag/v0.7.9-engclaw-vocab-20261222e

本版本为音频页“文字转语音（本地）”对话框的**文本内容框**增加了**文本文件导入**能力：
既可以直接复制/粘贴文字，也可以把文本文件直接拖进文本框，或点击“选择文件…”按钮选择。
其余功能（可选千问3-TTS 0.6B 引擎、Kokoro 双模型与语速、文档 TTS 设置/刷新修复、
Engclaw 本地评估、生词卡、播放模式）与 20261222d 保持一致。

## 1. 新增能力与使用方式

- **拖拽导入**：把 `.txt`、`.md`、`.srt` 等纯文本文件拖到“文本内容”框上时，输入框显示
  虚线高亮蒙层与“松开以导入文本文件 / Drop to import the text file”提示；松开后内容填入文本框。
  拖拽高亮使用进入/离开计数，鼠标划过子元素不会闪烁；生成中禁止拖入。
- **点击选择文件**：文本框下方新增提示行与“选择文件…”按钮，打开系统文件选择框（支持多选）。
- **防误伤**：对话框与整个窗口在打开期间拦截文件拖放，拖到框外松手不会让 Electron 跳转到该文件，
  也不会清空或覆盖已有文本。
- **支持格式**：纯文本类文件——`.txt`、`.text`、`.md`、`.markdown`、`.log`、`.csv`、`.tsv`、
  `.srt`、`.vtt`、`.json`，或 MIME 为 `text/*` / `application/json`。`.docx` / `.pdf` / 图片等
  不支持文件会提示“不支持的文件类型”，不静默失败。
- **编码识别**：默认 UTF-8（去掉 BOM）；识别到大量替换符时自动回退 GBK（中文 Windows 常见）
  或 Big5；也支持 UTF-16 LE/BE（按 BOM）。换行统一为 `\n`，去掉首尾空白。
- **大小与长度**：单个文件上限 2 MB；读取后按原样填入，**不静默截断**——超过当前引擎上限
  （Kokoro 5000 字 / 千问3 2000 字）时沿用原有红字超限提示并禁用生成，同时弹出提示说明字数与上限。
- **多文件**：一次拖入或选择多个文件时按顺序以空行拼接；空文件、不支持、超大或读取失败会逐个报错
  且保留文本框原有内容。
- **联动**：导入成功后与手动输入一致——自动识别文本语言（中文 / English (US)，千问3 另含日文/韩文）
  并切换对应模型与默认音色；音频名称仍取内容首行；底部字数统计实时更新。
- 界面文案同时补充中英文（`kokoroTts.dropHint` / `chooseFile` / `dropActive` / `imported` /
  `importedMultiple` / `importTooLong` / `importUnsupported` / `importTooLarge` / `importEmpty` /
  `importFailed`）。

## 2. 改动文件

- `enjoy/src/renderer/components/audios/audio-tts-dialog.tsx`：dropzone 容器、拖拽高亮蒙层、
  隐藏 `<input type="file" multiple>` 与“选择文件…”按钮、整窗拖放拦截、`readTextFile`
  （格式白名单/大小限制/编码识别/规范化）及 `importTextFiles` 提示逻辑。
- `enjoy/src/i18n/zh-CN.json`、`enjoy/src/i18n/en.json`：新增 10 个 `kokoroTts.*` 文案键。
- `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`：新增“2c) 文本文件导入”用例段（12 项检查）。

## 3. 验证

- TypeScript：与基线一致 13 处既有无关错误，无新增。
- Kokoro 回归 + 导入 E2E（`enjoy/tests/kokoro/e2e-kokoro-tts.mjs`）：**62/62 通过**（打包版与安装版），
  新增 12 项覆盖：提示行与“选择文件…”按钮可见；拖入时高亮蒙层出现、放下后消失；UTF-8 `.txt`
  拖入后填入文本并自动切到 English (US)；GBK 编码 `.txt` 正确解码为中文并自动切到中文；
  `.png` 被拒绝且保留原文本并弹错误 toast；5100 字超长文件原样填入、显示上限提示且禁用生成；
  隐藏文件输入框导入 `.md` 后恢复可生成。
- 千问3 E2E 回归（`enjoy/tests/qwen3/e2e-qwen3-tts.mjs`）：**31/31 通过**（打包版与安装版）。
- 旧基线 `enjoy`、`enjoy-20261222`、`enjoy-20261222b`、`enjoy-20261222c`、`enjoy-20261222d`
  校验均保持 7/7 OK。

## 4. 构建与升级

- 安装包沿用 AppId `{B7F4D2C1-9A3E-4D56-8C21-2F7A6E9D1B02}` 与默认安装目录
  `%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab` 覆盖升级；保留资料库、生词卡、Engclaw/Azure
  历史数据、已有文档与千问3 运行时目录。
- 未改动主进程、preload、IPC 与模型/运行时，安装包体积基本不变。
- 安装包未签名；安装器静默参数 `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /LOG=...`。
