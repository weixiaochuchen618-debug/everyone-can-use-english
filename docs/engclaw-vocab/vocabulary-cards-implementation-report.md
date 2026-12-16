# 生词卡模块实施报告（2026-12-16）

- **发布状态**：**已验收并正式发布**（2026-12-16）；版本 `0.7.9-engclaw-vocab.20261216`；基线 `engclaw-vocab-baseline-2026-12-16`（冻结）
- **验收确认**：用户于 2026-12-16 18:57（GMT+8）确认已完成验收；详见 `docs/vocabulary-cards-acceptance.md`
- **实施依据**：`docs/vocabulary-cards-plan.md`、`docs/vocabulary-cards-tech-spec.md`
- **冻结基线（保持不动）**：`releases/engclaw-baseline-2026-12-16/`
- **新产物目录**：`releases/engclaw-vocab-baseline-2026-12-16/`

## 1. 已落地范围

在 `enjoy-0.7.9-engclaw/enjoy` 内完成：

| 模块 | 文件 |
|---|---|
| 共享纯函数 | `src/shared/vocabulary/{errors,normalize,prompt,srs,diff,index}.ts`：规范化、遮词与拼写提示、SM-2 简化调度、逐字符差异、错误类型 |
| 数据层 | `src/main/db/models/vocabulary-card.ts`、`vocabulary-review-log.ts`；迁移 `1733000000000-create-vocabulary-cards.js`、`1733000000001-add-vocabulary-card-details.js`（`details` JSON） |
| 服务/校验 | `src/main/vocabulary/{validate,service}.ts`：CRUD、语境去重、findDue、rate、submitSpelling、undoLastReview、stats；`attempt_id` 幂等 |
| 本地词典增强 | `src/main/vocabulary/enrich.ts`：合并内置 `camdict` 与已安装 preset 词典（LDOCE5++ 等），返回多音标/全词性/按词性分组的中文释义/完整英文释义/带中文翻译的例句/词组搭配/派生/近义；`vocabularyCards.lookupLocal(word)` IPC |
| IPC | `src/main/db/handlers/vocabulary-cards-handler.ts`：统一 `{ok,data|error}` 响应、写操作串行队列、14 个通道注册/注销 |
| Preload/类型 | `src/preload.ts`、`src/types/enjoy-app.d.ts`、`src/types/vocabulary-card.d.ts`、`src/types/enums.ts`（`vocabulary_review_mode`） |
| 页面/组件 | 重写 `src/renderer/pages/vocabulary.tsx`；新增 `hooks/use-vocabulary-cards.ts`、`lib/vocabulary.ts` 与 `components/vocabulary/*`（认词翻卡、可点击查词文本 `lookup-text.tsx`、拼写检测、添加/编辑弹窗、列表、查词三态按钮） |
| 查词集成 | `lookup-widget.tsx` 与媒体右侧翻译面板 `media-caption-translation.tsx`（音频/视频）均加入 `AddToVocabularyButton` 与 AI 结果快照；`ai-lookup-result.tsx` 增加可选 `onResult` |
| 文案 | `src/i18n/zh-CN.json`、`en.json` 新增 `vocab.*` |
| DB 注册 | `models/index.ts`、`handlers/index.ts`、`main/db/index.ts` |
| 自动化测试 | `tests/vocabulary/{build-unit.mjs,unit.test.mjs,migration-gate.mjs,api-test.mjs,e2e-vocabulary.mjs,e2e-media-panel.mjs,e2e-review-lookup.mjs,engclaw-regression.mjs}` + `.report/` |

### 功能行为

- `/vocabulary` 默认显示「认词翻卡」，可切换「拼写检测」；空状态、不可拼写提示、完成态与下一次到期时间均实现。
- 手动添加/编辑：输入单词 300ms 防抖调用本地 `vocabularyCards.lookupLocal(word)`，合并内置 `camdict` 与已安装 preset 词典（本机为 `ldoce5` 朗文 5++，含中文）自动补全：最多 2 个音标变体（` / ` 连接）、全部词性、**按词性分组的中文释义**（Textarea，形如 `n. 年龄；…\nv. （使）变老；…`）、完整英文释义、评分选出的**例句及其中文翻译**（分别填入「例句/语境」与「例句翻译」）、**词组搭配**（如 `middle age 中年`）、**派生词（附中文释义）**（如 `ageless 永不显老的；永不过时的`）、**近义词**（`SYN` + thesaurus 交叉引用，如 `era / period / time / epoch / mature`）；不覆盖已有非空内容；换词时清除未被用户改过且仍等于自动值的字段，避免残留；无中文词典时中文留空，不联网、不伪造。
- 查词弹窗与媒体右侧「翻译」标签（音频/视频字幕选中单词/短语后）都提供三态：加入生词本、添加语境、已在生词本；点击「已在生词本」不删除；AI 结果优先，缺失字段再调用 `lookupLocal` 本地补齐（含中文释义）；不主动联网。
- 认词翻卡：正面单词 + `Mark.js` 高亮例句（若有中文翻译一并显示），背面音标/词性/中文释义/英文释义/全部语境（含翻译）/词组搭配/派生/近义；**例句与英文释义按 Unicode 分词渲染为 `[data-lookup-word]` 可点击 span，点击任意英文单词调用 `EnjoyApp.lookup` 打开查词弹窗（内含三态加入按钮），语境自动取例句/释义；点击不触发翻面或评分**；三档评分自动写入日志并重取队列；`U` 撤销恢复精确快照。拼写检测卡片不启用该交互，避免泄露被遮罩答案。
- 拼写检测：正面显示遮词后的中文释义/英文释义/例句（不显示单词和音标）；`Enter`/检查提交；规范化后精确比对，拼对自动 `good`（新词 3 天），拼错自动 `again`（10 分钟）；显示逐字符差异；不保存原始错误输入；日志 `mode`/`correct`。
- 快捷键：认词 `Space` 翻面、背面 `1/2/3` 评分、`U` 撤销；拼写输入框内不触发任何快捷键；结果态 `Enter` 下一张、`U` 撤销；弹窗/输入框焦点保护；IME composing 不提交。
- 模式选择持久化到 `user_settings.vocabulary_review_mode`；拼写模式下 `findDue` 过滤不可拼写卡，`stats.due` 仍统计全部到期卡。
- 每用户 SQLite 存储，不写 `localStorage`，不调用 `webApi`/同步。

## 2. 实施中发现并修正的问题

1. **跨 `contextBridge` 丢失错误码**：Electron 只保留 `Error.message`，导致渲染层拿不到 `err.code`。已改为 preload 把错误编码为 `CODE::message`，渲染层 `vocabularyErrorCode/vocabularyErrorText` 优先读 `err.code` 并回退解析消息前缀；API 测试同步识别。
2. **SQLite 并发写冲突**：快速并发 `create` / 同 `attemptId` 并发 `rate`、`submitSpelling` 曾返回 `DB_ERROR`。主进程 handler 增加 `serializeWrite` 进程内写队列，串行执行所有写操作；并发测试现在全部通过（第二次请求命中唯一索引/幂等日志返回一致结果）。
3. **错误码边界一致**：`submitSpelling` 非字符串输入返回 `INVALID_INPUT`，长度 >80 返回 `INVALID_ANSWER`，空/纯空白返回 `EMPTY_ANSWER`；已同步文档。
4. **音频/视频右侧字幕查词无生词本入口（用户反馈）**：`MediaCaptionTranslation.SelectedWords` 此前只渲染词典结果。已在其 `DictSelect` 同列下方加入同一 `AddToVocabularyButton`，传入选中的单词/短语、`caption.text` 作为语境、`transcription.targetId/targetType` 作为来源；`AiLookupResult.onResult` 快照按当前所选词匹配。新增 `tests/vocabulary/e2e-media-panel.mjs` 验证选词 → 加入 → 不误删 → 换词刷新，打包版与安装版均 6/6 通过。
5. **拼写结果态即时按 Enter 偶发无响应**：结果出现后统计刷新仍占着 `submitting` 锁，Enter 被忽略。已改为结果态写入后立即释放提交锁、统计刷新转后台，并保留服务端 `attemptId` 幂等；E2E 复跑通过。
6. **中文释义未自动补全、预填不完整（用户反馈）**：根因是此前只调用内置 Cambridge `camdict`（纯英文词典），所以 `translation` 被刻意留空且只取第一组音标/词性/首条释义。现已新增 `src/main/vocabulary/enrich.ts` + `lookupLocal` IPC：主进程用 cheerio 解析本地已安装 preset 词典 SQLite（LDOCE5++ 的 `.DEF .cn_txt` 中文义项、`.EXAMPLE .english` 例句；优先 `ccalecd`→`ldoce5`），与 `camdict` 的多音标/全词性/全部英文释义/例句合并；中文字段按义项切分去重（最多 12 段/1000 字），英文例句综合评分选出完整句；添加弹窗自动填入中文 Textarea 和例句，查词弹窗/媒体面板也补齐中文；`autoFilledRef` 防止换词后残留旧自动值。新增 API `lookupLocal` 6 项断言与 E2E 预填断言（`independent` 中文含「私营的；独立的…」、音标/词性/英文释义/例句齐备；`town` 中文含「镇，城镇，市镇…」）；无中英词典时中文仍留空且不联网。
7. **预填内容不够完整：缺少按词性分组的中文释义、例句翻译、词组搭配、派生与近义（用户反馈）**：进一步扩展本地词典解析（`enrich.ts`）与数据结构：
   - 中文释义按词条 POS 提取 `.Sense > .DEF .cn_txt` 并切分去重，输出 `n. …\nv. …` 多行分组；
   - 例句从 `.EXAMPLE .english` 提取全文与 `.cn_txt` 翻译，综合词长/标点/含目标词/有翻译等评分选出最佳例句，新增 `exampleTranslation` 并随新语境写入 `contexts[].translation`；
   - 词组搭配从 `.Section .Collocate` 与 `.ColloExa` 提取并过滤必须包含目标词、带中文释义；
   - 派生词由词缀/词干规则生成候选并在本地词典中校验词条存在（如 age → aging/aged/ageless/ageism/ageist/ageing），附中文释义且避免错误借用词根释义；
   - 近义合并 `.SYN` 与 `.Thesref → bword://` 目标词条的 `.ThesBox .Exponent .EXP`（如 age → era/mature/period/time/epoch）；
   - 新增 `vocabulary_cards.details` JSON 列（`phrases/derivatives/synonyms`，幂等迁移 + 回滚），创建/更新/重复词补空类别/校验均支持；添加弹窗新增对应可编辑字段，翻卡背面展示三段内容；
   - 打包版与安装版验证：API 118/118（新增 19 项：age/curious 结构化提取、details 校验/持久化/合并/去重/清空）、E2E 75/75（预填与保存 details/context translation、翻卡展示、编辑保留）、迁移 90/90（details 列 up/down/幂等）。

8. **复习卡片内例句/英文释义无法点击查词并加入生词本（用户要求）**：此前卡片仅作静态展示，`Mark.js` 只高亮目标词，英文释义与例句中的其他生词无法点击。已新增 `components/vocabulary/lookup-text.tsx`（`LookupText`）：按 Unicode 字母分词为带 `data-lookup-word` 的 span（保留缩写/连字符/撇号），在容器上用 `Mark.js` 维持目标词高亮，事件委托处理点击并调用 `EnjoyApp.lookup(word, context, {x,y})` 打开全局查词弹窗；正面例句、背面例句与英文释义全部接入。点击查词不会触发翻面/评分，原卡 `reps/logs` 不变；查词弹窗内「加入生词本」写入本地新卡并自动带上原例句/释义作为语境及本地词典内容。拼写检测卡片不接入（避免通过弹窗看到遮罩答案）。新增 `tests/vocabulary/e2e-review-lookup.mjs` 11 项断言（打包版与安装版均 11/11 通过）。

## 3. 验收结果

| 门槛 | 命令/范围 | 结果 |
|---|---|---|
| 纯函数单测 | `node tests/vocabulary/build-unit.mjs && node --test tests/vocabulary/unit.test.mjs` | **7/7 通过**（规范化、遮词/提示、9 种 SRS 状态转移与边界、差异、错误类型） |
| Gate V0 迁移 | `node tests/vocabulary/migration-gate.mjs`（`user-a`、`user-b` 两份真实库副本） | **90/90 通过**：备份/建表/列/索引/旧表内容哈希不变/唯一约束/多条 NULL attempt 允许/`details` 列 up/down/幂等/`down`/重新 `up` |
| Gate V1 API/事务/幂等 | `tests/vocabulary/api-test.mjs`（打包版与安装版各一次） | **118/118 通过**：参数校验、去重、20 条语境上限、搜索字面量 `%`、分页、findDue 过滤、幂等重放、并发、撤销顺序、级联删除、stats、`lookupLocal` 结构化提取（POS 分组中文释义、例句+翻译、词组搭配、派生、近义）、`details` 校验/持久化/补空/去重/清空、`context.translation` |
| Gate V2 E2E（断网隔离库） | `tests/vocabulary/e2e-vocabulary.mjs`（打包版与安装版各一次） | **75/75 通过**：空状态、离线预填（含词性分组释义/例句翻译/词组搭配/派生）、认词三档+撤销、翻卡详情展示、焦点保护、拼写遮罩/错误/正确/撤销/IME、不可拼写队列、查词三态、编辑保留 details、搜索筛选、删除级联、重启持久化、模式持久化、无 `/api` 新增请求、localStorage 无词卡 |
| Gate V2 媒体面板 E2E | `tests/vocabulary/e2e-media-panel.mjs`（打包版与安装版各一次） | **6/6 通过**：音频右侧字幕选词后出现加入按钮、加入写入本地卡（含选中词/字幕语境/来源/词性分组中文释义/词组搭配/派生/近义）、点击已加入不删除、换词刷新状态、无词卡相关 `pageerror` |
| Gate V2 复习卡查词 E2E | `tests/vocabulary/e2e-review-lookup.mjs`（打包版与安装版各一次） | **11/11 通过**：正面例句点击 `children` → 查词弹窗 → 加入生词本（语境为原例句）→ 不误评分；背面英文释义点击 `shelter` → 加入生词本（语境为释义）；两张新卡含本地中文释义/音标；原卡未评分/未改数据；无 `/api` 新增请求与页面错误 |
| Engclaw 回归 | `tests/vocabulary/engclaw-regression.mjs`（安装版） | **7/7 通过**：默认 Azure/local 关闭、本地 worker ready（6.4s）、分析得分 81.89、本地结果独立持久化、Azure 表 1→1 未改、停用后 worker stopped |
| 构建 | `electron-forge package` 输出 `<build-output>/Enjoy-win32-x64` | 成功 |
| 安装包 | Inno Setup 6.4.3 | 成功：`Enjoy-0.7.9-EngclawLocal-Vocab-Setup-20261216.exe`（约 1.2 GB） |
| 安装验证 | 静默安装参数 `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOICONS` | 退出码 0；安装至 `%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab`；`app.asar` 与构建输出哈希一致；安装版 E2E 75/75、API 118/118、媒体面板 6/6、复习卡查词 11/11、Engclaw 回归 7/7 |
| 基线保护 | 校验旧目录哈希 | 旧 Engclaw 基线安装 `%LOCALAPPDATA%\Programs\EnjoyEngclawLocal\resources\app.asar` 仍为 `31c8025f...`；`worker.cjs` 未变；官方 0.7.9 未改动 |

### 产物哈希

- 安装包：`ffc8f8a76a8d3046be5648f2e6eb53b62114483d3a8816be1767508a02c405b8`
- 新 `app.asar`：`534d0ed306c835aa32acc3bbce34b1092ca82df9281b073dfeba777bbbcc8b77`
- `worker.cjs`（与基线一致）：`bf438e3a4e50f68fad780eeabe82cf378b63ac43bc72015ea0ae6289f95926de`
- `manifest.json`（与基线一致）：`d12df979378ebaf989df242a63a4409f75f942f59b6d678a069729b0c26f2496`
- 当前本机已安装目录：`%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab`（侧并安装，未覆盖旧 Engclaw 基线或官方 0.7.9）

## 4. 已知限制 / 未覆盖项

- 安装包未签名；未在干净 Windows 虚拟机做断网安装/卸载测试（沿用基线限制）。
- 本地词典增强目前读取内置 `camdict` + 已安装 preset 词典 SQLite（`ldoce5`/`ccalecd` 等），未解析用户导入的 MDict（`.mdx/.mdd`）格式；若未安装任何含中文的本地词典，中文释义保持为空（不联网、不伪造）。结构化高级内容（词性分组中文释义、词组搭配、派生、近义）主要针对本机 `ldoce5`（LDOCE5++）的 HTML 结构；其他词典布局回退为扁平中文义项，可能没有这些高级字段。派生词由规则生成候选并校验词典存在，个别词典映射到词根的副词（如 independently）只显示单词不显示借用释义。
- 查词弹窗及媒体右侧翻译面板的 AI 离线失败分支未单独写 UI 用例；实现了「仅复用已加载 AI 快照 + camdict 本地补全」，离线 Cambridge 查词加入、媒体面板加入和本地 API 已通过 E2E/API 测试。
- 列表超过 50 条的 UI「加载更多」按钮未用 60 条数据做 UI E2E；后端分页/offset 已通过 API 测试。
- IME 场景用合成 `compositionstart/keydown(isComposing)/compositionend` 事件验证，不等同真实中文输入法全流程。
- Engclaw 准确性 Gate 2 等基线原有未通过项仍未改变；生词卡不涉及模型改动。

## 5. 复现命令

```bash
cd enjoy-0.7.9-engclaw/enjoy
node tests/vocabulary/build-unit.mjs && node --test tests/vocabulary/unit.test.mjs
node tests/vocabulary/migration-gate.mjs
VOCAB_E2E_EXE=<build-output>/Enjoy-win32-x64/enjoy.exe node tests/vocabulary/api-test.mjs
VOCAB_E2E_EXE=<build-output>/Enjoy-win32-x64/enjoy.exe node tests/vocabulary/e2e-vocabulary.mjs
VOCAB_E2E_EXE=<build-output>/Enjoy-win32-x64/enjoy.exe node tests/vocabulary/e2e-media-panel.mjs
VOCAB_E2E_EXE=<build-output>/Enjoy-win32-x64/enjoy.exe node tests/vocabulary/e2e-review-lookup.mjs
VOCAB_E2E_EXE=<user-home>/AppData/Local/Programs/EnjoyEngclawLocalVocab/enjoy.exe node tests/vocabulary/engclaw-regression.mjs
```

测试只使用隔离夹具副本（`<fixture-root>` 复制到 `<test-root>/*`），不触碰真实用户资料库。
