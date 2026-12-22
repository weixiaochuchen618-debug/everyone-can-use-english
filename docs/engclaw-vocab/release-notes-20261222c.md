# Enjoy 0.7.9 Engclaw Local + 生词卡 · 文档 TTS 设置与刷新语音修复（20261222c 更新说明）

- **版本号**：`0.7.9-engclaw-vocab.20261222c`
- **基础版本**：`0.7.9-engclaw-vocab.20261222b`（`engclaw-vocab-kokoro-v10-baseline-2026-12-22b`，保持冻结）
- **基线 ID**：`engclaw-vocab-kokoro-v10-baseline-2026-12-22c`
- **GitHub 标签**：`v0.7.9-engclaw-vocab-20261222c`
- **Release**：https://github.com/weixiaochuchen618-debug/everyone-can-use-english/releases/tag/v0.7.9-engclaw-vocab-20261222c

本版本修复文档页设置面板“看不到保存按钮”和“刷新语音不按新设定重新生成”两个问题，其余功能
（Kokoro 双模型、20 个美式英语音色、语速 0.5×–2.0×、Engclaw 本地评估、生词卡、播放模式）与
20261222b 保持一致。

## 1. 文档设置面板保存按钮不可见

- 原因：`DocumentConfigButton` 的 `PopoverContent` 默认固定宽度且无最大高度/滚动，加入语速等字段后
  表单超过窗口高度，底部“保存”按钮被裁切到窗口外，用户看起来就像没有保存按钮。
- 修复：
  - `document-config-button.tsx`：弹层样式改为 `w-80 max-h-[calc(100vh-6rem)] overflow-y-auto`，
    内容在窗口内滚动，不再超出可视区域。
  - `document-config-form.tsx`：表单底部操作栏设为 sticky（`sticky bottom-0 bg-popover border-t`），
    “保存”按钮始终可见；同时把文档已有 TTS 配置与全局 `ttsConfig` 合并生成初始值（不修改传入的
    `config` 对象），兼容没有 `tts` 字段的旧文档。

## 2. 刷新语音未按新配置重新生成

- 原因：`DocumentPlayer.refreshSpeech` 删除旧 Speech 后继续使用页面闭包中的
  `document.config.tts`，没有重新读取刚保存的配置；且 `createSpeech` 未等待异步合成完成。
- 修复（`document-player.tsx`）：
  - 点击“刷新语音”时先通过 `EnjoyApp.documents.findOne({ id })` 读取数据库中**最新持久化**的文档配置；
  - 删除当前 Speech 记录后，使用最新 `engine/model/voice/speed` 配置调用 `tts()` 重新合成，并
    `await` 合成流程；
  - 旧语音被新语音替换；新配置的模型/音色/语速立即生效。
- 说明：普通点击段落仍优先复用已缓存语音；修改文档设置后，点击右侧刷新按钮即可按新参数重新生成。

## 3. 验证

- TypeScript：与基线一致 13 处既有无关错误，无新增。
- E2E（`enjoy/tests/kokoro/e2e-kokoro-tts.mjs`）新增文档用例：**50/50 通过**（打包版与安装版），覆盖：
  - 文档设置弹层内“保存”按钮位于窗口可视范围内（`saveBox` 在 viewport 内）；
  - 将文档语音设为 `kokoro/v1.0` + `English (US) · Bella`（`af_bella`）+ 语速 `1.5` 并保存，数据库中
    `documents.config.tts` 持久化为 `{engine:"kokoro",model:"kokoro/v1.0",language:"en-US",voice:"af_bella",speed:1.5}`；
  - 点击刷新后旧 Speech 删除、新 Speech 使用 `af_bella` 且 `md5` 改变；
  - 1.5× 语速生成的新 WAV 时长明显短于原先 1.0× `af_heart` 的音频。

## 4. 构建与升级

- 安装包沿用 AppId `{B7F4D2C1-9A3E-4D56-8C21-2F7A6E9D1B02}` 与默认安装目录
  `%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab` 覆盖升级；保留资料库、生词卡、Engclaw/Azure
  历史数据与已有文档。
- 仍内置 Kokoro v1.1-zh（中文 100 音色）与 v1.0（20 个美式英语音色）两套本地模型（`models/`
  不进 Git，由 `extraResource` 打包）；安装包未签名。
