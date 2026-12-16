# 生词卡功能调研、对抗式审查与解决方案

- **撰写时间**：2026-12-16
- **基线**：`engclaw-baseline-2026-12-16`（Enjoy 0.7.9 + Engclaw 本地评估）
- **阶段**：只做调研、源码核查与方案设计，**本次不修改程序代码**；录音评估代码冻结在当前基线，生词卡作为下一阶段开发。

---

## 一、结论摘要

建议在现有 Enjoy 0.7.9 界面内新增一套**本地优先、纯离线可用、与云端生词隔离**的生词卡系统：

1. **存储**：新增到每用户 `enjoy_database.sqlite` 的 SQLite 表 `vocabulary_cards` 与 `vocabulary_review_logs`；不使用 `localStorage`，不调用 `webApi` 读写生词，不设置 sync 字段。
2. **入口**：
   - `/vocabulary` 页面彻底替代当前空白页：默认展示本地生词卡的「待复习 / 全部生词」视图，提供「添加生词」；
   - 查词弹窗 `LookupWidget` 增加「加入生词本 / 添加语境 / 已在生词本」按钮；`Sentence`（音频字幕、笔记等）点击单词已经能打开它，沿用现有查词链路；
   - 音频/视频右侧「翻译」标签（`MediaCaptionTranslation.SelectedWords`）选中字幕单词后，同样提供同一三态加入按钮（2026-12-16 补充，避免只在悬浮查词弹窗有入口）；
   - 手动添加时先用内置 `cam_dict.refined.sqlite`，再合并已安装的本地词典（如 `ldoce5` 朗文 5++，含中文释义；或 `ccalecd` 等中英词典）离线补全：**多个音标变体、全部词性、完整英文释义、按词性分组的中文释义、带中文翻译的例句，以及词组搭配、派生词与近义词**；用户已填内容不覆盖，所有字段可修改。AI 释义仅在用户已触发 AI 查词并已有结果时带入，**加入生词本这个动作绝不自动联网**。
3. **复习**：两种模式共用同一套卡片和 SRS 状态——**认词翻卡**（原生风格翻卡；三档评分 **忘记 / 模糊 / 记得**，快捷键 `1 / 2 / 3`，`Space` 翻面）与**拼写检测**（看中文/英文释义和遮词例句，输入拼写后由主进程精确比对：正确自动记为「记得」、错误自动记为「忘记」，`Enter` 检查）；两种模式均可用 `U` 撤销上一评分。SM-2 简化版调度：忘记后 10 分钟重学，新词记得首轮 3 天，后续按难度系数与间隔计算，上限 365 天。
4. **隔离**：本地生词卡是独立 `VocabularyCard` 领域模型与数据表，不写回官方云端 `meanings`，也不把云端生词混进本地 SRS 队列。如后续需要官方云端旧生词，可加**显式导入**按钮（默认不做，列为可选阶段）。
5. **验证**：以断网/禁用 `WEB_API_URL` 的 E2E 为主线；迁移、唯一约束、重复词/语境、三档评分、撤销、离线释义补全、重启持久化必须全部通过后再打包新基线。

---

## 二、调研事实（基于当前基线源码与实机核查）

### 2.1 官方 0.7.9 生词本现状

| 项目 | 源码位置 | 现有行为 | 对本方案的结论 |
|---|---|---|---|
| 生词本页面 | `enjoy/src/renderer/pages/vocabulary.tsx` | 只调用 `webApi.mineMeanings({ page, items: 10 })`；`meanings.length === 0` 时渲染空 `<div>`；没有添加入口、评分、删除、搜索 | 页面必须重写，默认不再等待云端接口 |
| 翻卡组件 | `meaning-memorizing-card.tsx` | `FrontSide` 显示单词 + 例句；`BackSide` 显示音标/词性/翻译/释义/语境；`Space` 或按钮翻面；**无评分与下次复习时间** | 可复用视觉样式与布局，不改其云端 `MeaningType` 契约；新建本地包装组件与适配层 |
| 查词弹窗 | `widgets/lookup/lookup-widget.tsx` | 调词时打开，展示词典选择、单词发音练习、`AiLookupResult` / `CamdictLookupResult` / `DictLookupResult`；**没有收藏/加入生词本按钮** | 在弹窗头部增加统一「加入生词本」按钮，独立于当前选中词典 |
| 查词链路 | `widgets/vocabulary.tsx`、`Sentence`、`media-transcription.tsx` | `Sentence` 把英文词包成 `Vocabulary`；点击调用 `EnjoyApp.lookup` 打开 `LookupWidget`，传入 word/context；音频字幕、笔记、文章都复用该链路 | 复用现成入口即可覆盖最常见的「看到生词→查词→收藏」路径；MVP 无需逐个改字幕组件 |
| AI 查词 | `hooks/use-ai-command.tsx` | `lookupWord` 先 `webApi.lookup`（POST `/api/lookups`），无结果时再调 GPT，并 `updateLookup`、写缓存；依赖网络与配置 | **不能作为保存生词的必要步骤**，否则离线保存失败；只复用已加载的结果 |
| 本地词典 | `main/camdict.ts`、`lib/dictionaries/cam_dict.refined.sqlite` | 内置 70,253 条；`word`、`pos_items`（`type` / `pronunciations[].pronunciation` / `definitions[].definition` / 例句）；通过 `EnjoyApp.camdict.lookup(word)` 可直接离线调用 | **可离线预填音标、词性、英文释义**；词典英文释义为主、没有中文翻译；词典音频 URL 是 Cambridge 在线地址，不能用于离线播放 |
| 路由与离线 | `router.tsx`、`protected-page.tsx` | `/vocabulary` 在 `ProtectedPage` 内，但只检查 `initialized`，不是云登录 token；本地 DB 按 `library/userId` 打开 | 已登录用户断网时本地页面可工作；当前生词页空白是云端请求失败的后果，不是路由拦截 |
| 存储与迁移 | `main/db/index.ts`、`migrations/` | 每用户独立 SQLite；`db.connect` 在待执行迁移前 `db.backup({force:true})`；Umzug 执行 `SequelizeMeta`；已有 `engclaw_assessments` 迁移样例 | 新表走标准迁移即可自动进入用户库备份；需实测在现有用户库上迁移 |
| 现有设置 | `UserSettingKeyEnum`、`vocabularyConfig` | 仅有 `lookupOnMouseOver`；没有生词本 SRS 配置 | MVP 无需新增设置项；若后续做每日新词上限，再使用 `user_settings` 的独立 key |
| 快捷键 | `hotkeys-settings-provider.tsx`、`meaning-memorizing-card.tsx`、`pages/vocabulary.tsx` | 默认键位：`Space` 播放/翻卡、`R` 录音、`P/N` 上一段/下一段、`A` 发音评估、`C` 对比；数字键未占用 | 复习页用 `Space` 翻面、`1/2/3` 评分、`U` 撤销；避免与现有 `A/P/N/R/C` 冲突，输入框/弹窗聚焦时必须禁用 |
| 拼写检测 | —（0.7.9 无对应功能） | 没有背单词/默写/拼写测试模块，也没有本地拼写题库 | 作为新复习模式在 `/vocabulary` 内实现，不依赖旧代码 |

**基线实测**（隔离测试库 + `WEB_API_URL=http://127.0.0.1:9` 断网）：
- `GET /api/mine/meanings` 失败；`/vocabulary` 只有侧边栏，正文空白，无添加/空状态提示；`pageerror` 出现 Axios 连接失败。
- `EnjoyApp.camdict.lookup("independent")` 离线成功返回：词性 `adjective/noun`、音标 `ˌɪn.dɪˈpen.dənt`、英文释义 `not influenced or controlled in any way...`。
- 结论：离线生词本的可行性成立，但**必须新建本地读写路径**，不能绕过 `webApi.mineMeanings` 空状态。

### 2.2 已参考的两个实现及得失

**A. 之前 SunnyBridge fork 的本地生字卡**（`sunnybridge-enjoy/enjoy/src/renderer/lib/local-vocab-cards.ts`、`vocab-srs.ts`、`pages/vocabulary.tsx`）

可借鉴：
- 手动添加字段（word / translation / definition / pronunciation / pos / contexts）；
- 同词合并语境、四档评分、SM-2 风格 `ease`、难词搁置、每日新词上限等产品想法。

不能直接照搬的问题（已审查）：
- 卡片存 `localStorage`，绑定 Chromium 用户目录而不是 `EnjoyLibrary` 用户库：换库、清理 renderer 缓存、备份/恢复资料库时卡片可能丢失或与库不一致；
- 游客桶/登录桶合并靠前端字符串 key 与事件，缺少事务与唯一约束，异常退出/并发写入可能互相覆盖；
- 它是在另一个产品中实现的，与当前官方 0.7.9 的 `MeaningType`、设置、数据库迁移和打包链路没有复用关系。

**B. 新版 Enjoy Player 0.12.0**（本机 `D:/English1000/09_学习工具/EnjoyLab/engine/enjoy_player-0.12.0/lib/features/vocabulary`）

可借鉴：
- 独立 Vocabulary 模型，按 `(normalizedWord, language, targetLanguage)` 唯一；
- 分表存 context，按来源与媒体定位去重；添加词/添加上下文区分「新词 / 已有词新语境 / 已存在」；
- 每次评分写 **review audit log**，支持 `undoLatestReview` 回滚上一次评分；
- 查词侧 `AddToVocabularyControl` 的三态图标交互；
- 三档评分（`dontKnow / know / knowWell`），首次新词 `nextReviewAt = now + 24h`，间隔上限 365 天，复习按 UTC 零点计算；
- 有可选云同步机制（`enqueueSync`）。

**本方案不采用的部分**：
- 不引入 Flutter/Drift，不复制其云同步队列；我们的基线没有对应服务端契约，且用户目标是本地可用、离线可用；
- 不照搬其 `(language, targetLanguage)` 多语言对（用户当前只有英语学习），MVP 简化为 `language`；
- 不照搬「首次新词 +24 小时才到期」：用户手动加词后通常希望马上能复习，我们的新词 `dueAt = now`，评分后进入间隔安排；
- 不把 `syncStatus` 等字段带入本地表。

### 2.3 工程约束

- Electron 34 + React 18 + Sequelize 6 + SQLite（每用户一个 `enjoy_database.sqlite`），主进程 IPC + preload `contextBridge` 窄接口；
- 现有生词卡页面是纯 renderer + 云端 API，无本地 Meaning 表；
- 内置模型/词典已随安装包分发；新增功能不能增加原生依赖、不能改变 Engclaw worker 与模型资源；
- 中英双语 i18n（`enjoy/src/i18n/zh-CN.json`、`en.json`）；
- 用户的核心偏好（此前已明确）：离线可用、不要额外复杂说明、不要破坏原版 0.7.9 界面与 Azure 默认链路。

---

## 三、需求范围

### MVP 必须
- 本地保存与读取生词卡；不依赖网络与服务端；
- 手动添加单词：英文单词/短语、中文释义、英文释义、音标、词性、例句（可选填）；
- 查词弹窗加入生词本：保存当前单词与当前查词语境；
- 同词重复添加不产生重复卡片；新语境可追加；同语境去重；
- 认词翻卡复习：正面看词 + 例句（高亮目标词，若有中文翻译一并显示），背面看音标/词性/中文释义/英文释义/例句/词组搭配/派生/近义；**卡片内例句与英文释义的每个英文单词可点击查词，并在查词弹窗中直接加入生词本**（不打断复习、不触发评分；拼写检测模式不提供点击查词避免泄露答案）；
- 拼写检测复习：正面显示中文/英文释义与遮词例句（不显示单词、音标），输入拼写后 `Enter`/「检查」提交；正确自动记为「记得」，错误自动记为「忘记」并显示正确拼写与差异；与认词翻卡共用同一张卡和 SRS 状态；
- 三档评分与下次复习调度；支持撤销上一次评分（两种模式均适用）；
- 生词列表：搜索、状态/到期提示、编辑、删除（带确认）、统计；
- 空状态、无到期卡、加载、保存失败、IPC 错误均有明确反馈；
- 双语文案；快捷键可预期且不误触输入框。

### MVP 不做
- 不做云同步、云导入导出、Anki CSV 导入导出（后续独立评估）；
- 不做复习日志统计图表、难词自动搁置、每日新词上限、FSRS 参数训练；
- 不做词形还原、拼写纠错/模糊匹配、多义词分卡（拼写检测只做规范化后的精确比对；同词先合一张卡 + 多语境；音标/释义可手动修正）；
- 不做听写、听音辨词、选择题等其它题型（拼写检测是看文字提示输入拼写）；
- 不做生词卡内嵌音频录制（发音评估仍走 Engclaw/Azure 的录音详情；后续如需要可复用现有发音评估）；
- 不修改官方云端 `mineMeanings` / `updateLookup` / `PronunciationAssessment` 数据。

---

## 四、解决方案

### 4.1 架构总览

```
┌────────────────────────────── Renderer ──────────────────────────────┐
│ /vocabulary 页面                                                      │
│  ├─ 待复习视图：VocabularyReviewCard（认词翻卡）                       │
│  ├─                VocabularySpellingCard（拼写检测：输入→检查→反馈）  │
│  ├─ 全部生词视图：搜索/状态/编辑/删除                                │
│  ├─ VocabularyAddDialog：输入 + camdict 离线预填                      │
│  └─ 快捷键：认词 Space 翻面 / 1 2 3 评分 / U 撤销；                    │
│              拼写 Enter 检查或下一张 / U 撤销（输入框聚焦时全部禁用）   │
│                                                                       │
│ LookupWidget（查词弹窗，来自字幕/Sentence 点击）                       │
│  ├─ AddVocabularyButton：三态（未加入 / 添加语境 / 已在生词本）       │
│  ├─ 语境来自当前 selected.context；词条字段优先用已加载 AI 释义，      │
│  │  否则用 EnjoyApp.camdict.lookup 本地预填；不触发网络请求            │
│  └─ AiLookupResult / CamdictLookupResult（现有查询能力保持不变）      │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ contextBridge: window.__ENJOY_APP__.vocabularyCards.*
┌───────────────────────────────▼──────────────────────────────────────┐
│ Main process                                                          │
│  vocabulary-cards-handler.ts（参数校验、事务、速率限制/防重）            │
│  vocabulary/srs.ts（纯函数：下一状态计算，可单测）                     │
│  Sequelize models: VocabularyCard / VocabularyReviewLog               │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ 每用户 SQLite
                     enjoy_database.sqlite
                     ├─ vocabulary_cards        （当前卡片+SRS状态）
                     └─ vocabulary_review_logs  （评分审计/撤销）
```

### 4.2 数据模型

#### `vocabulary_cards`（一张卡一条；同语言同规范化词唯一）

| 字段 | 类型 | 约束/说明 |
|---|---|---|
| `id` | UUID | PK |
| `word` | TEXT | 展示用原文，保留大小写/连字符/撇号；trim 后 1–80 字符 |
| `normalized_word` | TEXT | 去首尾空白、折叠内部空白、统一弯撇号后小写；唯一索引 `(language, normalized_word)` |
| `language` | TEXT | 默认 `en`（由 `learningLanguage` 规范到基础语言码） |
| `phonetic` | TEXT | 用户可编辑；camdict 预填值 |
| `pos` | TEXT | 词性，可空 |
| `translation` | TEXT | 中文释义，可空；已安装中文/双语本地词典时按词性分组自动预填（如 `n. …\nv. …`） |
| `details` | JSON | 词组搭配 / 派生 / 近义数组；可空（旧行为空数组） |
| `definition` | TEXT | 英文释义/用户编辑内容，可空 |
| `contexts` | JSON | 数组：`{id, text, translation?, source?, sourceId?, sourceType?, createdAt}`；最多 20 条；按 `text` 规范化去重 |
| `status` | TEXT | `new` / `learning` / `review`，默认 `new`；MVP 不做 suspend |
| `ease` | REAL | 初始 `2.5`，范围 `[1.3, 2.8]` |
| `interval_days` | REAL | 当前复习间隔（天）；新词/重学阶段为 0；上限 365 |
| `due_at` | BIGINT | 下次到期时间（UTC epoch ms）；新词为创建时间；学习阶段 +10 分钟 |
| `reps` | INTEGER | 总评分次数（每次评分 +1） |
| `lapses` | INTEGER | 忘记次数（每次「忘记」+1） |
| `last_grade` | TEXT | `again` / `hard` / `good`，可空 |
| `last_reviewed_at` | BIGINT | UTC epoch ms，可空 |
| `created_at` / `updated_at` | DATE | Sequelize timestamps |

索引：`UNIQUE(language, normalized_word)`、`INDEX(status, due_at)`、`INDEX(due_at)`。

#### `vocabulary_review_logs`（评分审计与撤销）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | UUID | PK |
| `card_id` | UUID | 逻辑关联 `vocabulary_cards.id`；删卡时在同一事务删除日志（不用外键也能工作，显式清理） |
| `grade` | TEXT | `again` / `hard` / `good`；拼写模式由判定自动映射：拼对 `good`、拼错 `again` |
| `mode` | TEXT | `recognize`（认词翻卡）/ `spelling`（拼写检测）；默认 `recognize` |
| `correct` | INTEGER | 可空；仅 `spelling` 使用：`1` 拼对 / `0` 拼错；`recognize` 为 NULL |
| `reviewed_at` | BIGINT | UTC epoch ms |
| `previous_state` | JSON | `{status,ease,intervalDays,dueAt,reps,lapses,lastGrade,lastReviewedAt}`（撤销时恢复） |
| `next_state` | JSON | 评分后的快照，便于调试/后续统计 |
| `created_at` | DATE | 创建时间 |

索引：`INDEX(card_id, reviewed_at)`。新表不写 `synced_at` / `uploaded_at` / `sync_status`，主进程处理器不调用 `webApi` 或任何同步逻辑。**不保存用户输入的原始拼写文本**，只记录 `mode`、`correct`、`grade` 和状态快照。

#### 迁移

- 新增迁移 `enjoy/src/main/db/migrations/1733000000000-create-vocabulary-cards.js`，`up` 创建两表与索引，`down` 先删日志表再删卡片表。
- `db.connect` 在 pending migration 前已自动执行数据库备份；测试需在**真实用户库副本**上验证备份文件生成、迁移成功、`engclaw_assessments` 等旧表行数不变。
- 不在迁移中做数据搬迁（官方 0.7.9 无本地 meaning 表，云端数据不自动拉取）。

### 4.3 规范化、校验与去重规则

- **规范化**：`word` trim + 合并连续空白；`normalized_word = NFC(normalizedWord)`，统一 `’`→`'`，转小写。中文/未来语言同样允许，不限制必须为英文单词；MVP 输入上限 80 字符。
- **拼写比对**：`normalizeSpelling(input)` 与卡片 `normalized_word` 使用同一规则（trim、折叠内部空白、弯撇号统一、NFC、小写）；完全相等才算拼对，多词短语按完整字符串比对。不做词形还原、编辑距离放行或自动纠错；空/纯空白输入不判分、不写日志并返回 `EMPTY_ANSWER`；输入超过 80 字符返回 `INVALID_ANSWER` 且不写日志。
- **长度与容量限制**（主进程与 UI 双重校验，主进程为准）：
  - `word` 1–80；`phonetic` ≤ 120；`pos` ≤ 60；`translation` ≤ 1000；`definition` ≤ 4000；单个 `context.text` ≤ 2000；`context.translation` ≤ 1000；`contexts` ≤ 20。
  - 超长返回明确错误码（`INVALID_WORD` / `FIELD_TOO_LONG` / `CONTEXT_LIMIT`），不静默截断。
- **重复词**：
  - 新词：`status=new`、`dueAt=now`、`lapses=0`、`reps=0`，上下文含来源语境（若有）。
  - 已存在同 `(language, normalized_word)`：不新建；若传入语境不在已有语境中且未到上限则追加，返回 `{created:false, contextAdded:true, card}`；同语境（规范化空白后完全相同）不重复添加，返回 `{created:false, contextAdded:false, card}`；
  - 对已存在卡，自动补全只能填**空字段**（例如用户原先只存了词+例句，后来 AI 查词得到中文释义），不覆盖已有非空字段；用户显式编辑 `update` 时才允许覆盖。
- **编辑**：可以改 word（重新规范化并检查唯一冲突，冲突返回 `WORD_EXISTS` 并保留原名）、释义、音标、词性；上下文可添加/删除；`update` 不改 SRS 字段。
- **删除**：必须二次确认；同一事务删除卡片与其 review logs；删除后不可通过撤销恢复（如担心误删，可后续版本做软删除，本期不做）。
- **时间**：所有调度用 UTC epoch ms 存储和比较；UI 按本地时区显示「今天 / 明天 / x 天后 / 已到期 x 天」。不依赖 UTC 零点，避免跨时区“到期日”歧义。
- **语言**：MVP 用 `learningLanguage` 的基础语言码（如 `en-US` → `en`）作为 `language`；不同语言同拼写分别建卡。

### 4.4 IPC / preload API

只暴露所需的窄接口，统一走现有 IPC 模式（主进程 `ipcMain.handle`，preload `invoke`，类型加入 `enjoy-app.d.ts` 与 `camdict.d.ts` 同级类型声明）：

```ts
window.__ENJOY_APP__.vocabularyCards = {
  list: (params?: { query?: string; status?: "new"|"learning"|"review"|"all"; limit?: number; offset?: number })
    => Promise<{ cards: VocabularyCardType[]; total: number }>;
  findDue: (params?: { limit?: number; mode?: "recognize"|"spelling" })
    => Promise<{ cards: VocabularyCardType[]; dueCount: number; nextDueAt?: number | null }>;
  get: (id: string) => Promise<VocabularyCardType | null>;
  create: (input: VocabularyCardCreateInput) => Promise<{ card: VocabularyCardType; created: boolean; contextAdded: boolean }>;
  update: (id: string, patch: VocabularyCardPatch) => Promise<VocabularyCardType>;
  addContext: (id: string, context: VocabularyContextInput) => Promise<{ card: VocabularyCardType; contextAdded: boolean }>;
  removeContext: (id: string, contextId: string) => Promise<VocabularyCardType>;
  remove: (id: string) => Promise<boolean>;
  rate: (id: string, grade: "again"|"hard"|"good") => Promise<{ card: VocabularyCardType; canUndo: boolean }>;
  submitSpelling: (id: string, answer: string)
    => Promise<{ card: VocabularyCardType; correct: boolean; canUndo: boolean }>;
  undoLastReview: (id: string) => Promise<{ card: VocabularyCardType; undoneMode: "recognize"|"spelling" } | null>;
  stats: () => Promise<{ total: number; due: number; new: number; learning: number; review: number }>;
};
```

- 新增只读 `vocabularyCards.lookupLocal(word)` IPC：主进程合并内置 `camdict` 与本地已安装 preset 词典（优先 `ccalecd`/`ldoce5`）返回 `{phonetic,pos,translation,definition,examples,example,exampleTranslation,phrases,derivatives,synonyms,sources}`；手动添加/查词加卡时调用，字段为空时写入（含按词性分组的中文释义、例句及翻译、词组搭配、派生、近义）；AI 已加载结果优先，AI 缺失字段再由本地补齐；不联网。
- `LookupWidget` 的加词按钮状态查询：`vocabularyCards.list({ query: word })` 或新增轻量 `resolveByWord(word, language)`；推荐直接 `findByWord` 接口以减少全表搜索：
  ```ts
  findByWord: (params: { word: string; language?: string }) => Promise<VocabularyCardType | null>;
  ```
- `findDue` 在 `mode: "spelling"` 时只返回到期且**可拼写**的卡片：由纯函数 `buildSpellingPrompt(card)` 生成并遮罩后，中文释义、英文释义、例句至少还有一项非空文本；否则不进入拼写队列，`dueCount` 按当前模式计算，列表/编辑弹窗提示补全；切回 `recognize` 仍按正常到期队列复习。顶栏「待复习」数取当前模式 `findDue.dueCount`，其余状态分类保持 `stats` 的全量统计。
- `rate` 仅用于认词翻卡，写日志 `mode: "recognize"`、`correct: null`。
- `submitSpelling` 为主进程权威判定：校验卡片存在 → `normalizeSpelling(answer)` 校验（空/超长拒绝且不写日志）→ 与 `normalized_word` 精确比较 → 同一事务内按 `correct ? "good" : "again"` 调 SRS、写卡并写日志（`mode: "spelling"`、`correct: 0/1`）；UI 提交期间禁用输入框与按钮，判分后输入框只读。
- `undoLastReview` 不分模式：取该卡最新日志恢复 `previous_state` 并删除该日志，返回 `undoneMode` 供 UI 恢复对应界面（认词回正面，拼写回输入态并清空答案）。
- 所有写操作在依赖注入 `now` 的纯 SRS 函数执行前加锁/事务；`rate`/`submitSpelling` 返回后 UI 立即更新并显示撤销按钮。
- 错误统一 `{ code, message }` 结构（沿用 Engclaw handler 的错误返回模式），renderer 映射成 i18n toast；拼写相关错误码包括 `EMPTY_ANSWER`、`INVALID_ANSWER`。

### 4.5 SRS 调度（三档）

纯函数 `scheduleNextReview(current, grade, now)` 放在 `enjoy/src/main/vocabulary/srs.ts`，返回下一状态；所有调用用 `Date.now()`，测试可注入 `now`。

常量：`INITIAL_EASE=2.5`、`MIN_EASE=1.3`、`MAX_EASE=2.8`、`RELEARN_MS=10*60*1000`、`MAX_INTERVAL_DAYS=365`。

| 当前状态 | 评分 | 新状态 | 下次到期 | `interval_days` | `ease` | `lapses` |
|---|---|---|---|---|---|---|
| `new` / `learning` | **忘记 again** | `learning` | now + 10 分钟 | 0 | `max(1.3, EF-0.2)` | +1 |
| `new` / `learning` | **模糊 hard** | `review` | now + 1 天 | 1 | `max(1.3, EF-0.15)` | 不变 |
| `new` / `learning` | **记得 good** | `review` | now + 3 天 | 3 | 不变 | 不变 |
| `review` | **忘记 again** | `learning` | now + 10 分钟 | 0 | `max(1.3, EF-0.2)` | +1 |
| `review` | **模糊 hard** | `review` | now + `max(1, round(I*1.2))` 天 | 同左 | `max(1.3, EF-0.15)` | 不变 |
| `review` | **记得 good** | `review` | now + `min(365, max(1, round(I*EF)))` 天 | 同左 | 不变 | 不变 |

- 每次评分 `reps += 1`、`lastGrade = grade`、`lastReviewedAt = now`。
- **拼写检测的评分映射**：`submitSpelling` 不使用 `hard`：拼对 → `good`（新词/学习卡 +3 天，复习卡 `min(365, max(1, round(I×EF)))`），拼错 → `again`（+10 分钟，`ease = max(1.3, EF-0.2)`、`lapses+1`）；与认词翻卡共用同一状态机和日志表，两种模式可交替使用而不打乱调度，`hard` 只在认词翻卡中可选。
- 复习卡 `I` 为当前 `interval_days`，新卡/学习卡 `I` 不参与计算（固定 1 天 / 3 天）。
- `again` 后 10 分钟到期的学习卡由 `findDue` 重新纳入队列；如果当前队列无其他到期卡，UI 显示「本轮完成，下一张将在 10 分钟后到期」而不是错误地显示「全部背完」。
- 到期队列排序：`due_at ASC, created_at ASC`；`findDue` 返回全部 `status IN (new, learning, review) AND due_at <= now` 的卡片（MVP 不设每日新词上限，用户手动加多少都可立即安排；如未来做批量导入云端生词，需先决定上限）。
- **撤销**：`rate` 在同一事务写入 `previous_state`；`undoLastReview` 取该卡最新一条日志，恢复 `previous_state` 并删除该日志；没有日志时返回 `null`，UI 不显示撤销按钮。
- 示例（初始 EF 2.5，now = T）：
  1. 新词 `good` → 3 天到期，EF 2.5；到期后 `good` → `round(3×2.5)=8` 天；
  2. 该卡 `hard` → `round(8×1.2)=10` 天，EF 2.35；
  3. 该卡 `again` → 10 分钟到期，EF 2.15，lapses=1；`undo`: 恢复 10 天/EF 2.35/状态 review；
  4. 新词 `again` → 10 分钟/EF 2.3/learning；`good` → 3 天/review；
  5. 间隔 `I=300` 时 `good` → `min(365, round(300×2.5))` = 365 天封顶。

### 4.6 界面与交互

**A. `/vocabulary` 页面（替换当前空白页）**

- 顶栏：标题「生词本 / Vocabulary」、统计（新词 / 学习中 / 待复习 / 全部）、主按钮「开始复习（N）」与「添加生词」。
- **复习模式切换**：顶栏分段切换「认词翻卡 / 拼写检测」，选择保存在 `user_settings`（新增独立 key `vocabularyReviewMode`，默认 `recognize`，不写入卡片表）；切换后按当前模式刷新到期队列、进度与统计；MVP 不做每卡独立模式。
- 默认视图：
  - 有待复习卡 → 直接进入/显示当前模式的复习卡视图（保持官方居中卡片布局：左右切换或队列进度 `待复习 x / y`）。
  - 无卡 → 空状态插画/说明 +「添加生词」「去查词」提示，不再是空白。
  - 有卡但当前无到期 → 显示「今天已复习完」/ 下一张到期时间 +「全部生词」入口。
- **翻卡（认词模式）**：
  - 正面：大号单词 + 当前例句（`Mark.js` 高亮目标词，沿用官方 `MeaningMemorizingCard` 样式）；例句中的英文单词可点击查词并加入生词本；点击「翻面」或按 `Space` 翻到背面。
  - 背面：单词、音标、词性、按词性分组的中文释义、英文释义、全部语境（原文 + 可选中文翻译）、词组搭配、派生与近义；英文释义与例句中的英文单词可点击查词并加入生词本；再按 `Space` 翻回。
  - 评分按钮置于卡片下方：`忘记 / 模糊 / 记得`（红 / 黄 / 绿语义，与既有按钮风格一致），旁带快捷键提示 `1 / 2 / 3`；评分中禁用按钮防双击；评分后自动下一张。
  - 撤销：最近一次评分后显示「撤销 (U)」；调用 `undoLastReview` 恢复上一张卡到评分前状态，供误点/误触使用。
  - 若队列为空但 `findDue` 还有未来卡：显示下一次到期时间与本轮小结，不误报「全部完成」。
  - 如果当前复习卡被外部删除（理论上只有本页操作），刷新队列并提示。
- **拼写检测视图（spelling 模式）**：
  - 正面/提示区：显示中文释义（若有，最大号提示）、英文释义（若有）、可用例句（目标词/短语按词边界、大小写不敏感替换为 `____`；没有可用例句则不显示）；**不显示单词与音标**，避免直接抄答案；遮罩后为空的字段省略。
  - 输入区：单词/短语输入框自动聚焦，设置 `autoCapitalize="off"`、`autoCorrect="off"`、`spellCheck={false}`、`maxLength=80`；`Enter` 或「检查」按钮提交；输入法组合期（`isComposing` / keyCode 229）忽略 `Enter`；空/纯空白输入仅提示不判分、不写日志。
  - 判分反馈：正确 → 绿色「拼写正确」并显示单词与音标，自动记为 `good`；错误 → 红色「拼写错误」，显示用户答案与正确拼写的逐字符差异（漏字/多字/错位）及正确单词、音标，自动记为 `again`（10 分钟后再到期）；结果区输入框只读、禁用重复提交。
  - 下一步：判分后显示「下一张」按钮，`Enter` 进入下一张；`U` 或「撤销」恢复该次评分前状态并回到输入态（清空上次输入）。遮罩后没有任何非空提示（中文释义、英文释义、例句都无可用文字）的卡不进入拼写队列（`findDue` 过滤），在全部生词视图提示「补全释义或例句后可拼写检测」。
  - 明确不做：拼写纠错建议、自动修正、形近词/选择题、听写与听音辨词；多词短语按规范化后的完整字符串比对。
- **全部生词视图**：
  - 搜索框（按 word / translation / definition，主进程 `LIKE` 参数化查询）、状态筛选；
  - 列表行：单词 + 中文释义摘要 + 语境数 + 状态/下次到期；操作：编辑、删除（二次确认）；
  - 分页/滚动加载（默认 limit 50，避免一次渲染全部）。
- **添加/编辑弹窗**：
  - 字段：单词*、音标、词性、中文释义（按词性分组多行）、英文释义、词组搭配、派生、近义（Textarea 每行一条）、例句/语境与例句翻译；保存时作为一个 context 并携带 `translation`。
  - 输入单词失焦或停顿 300ms 调用 `vocabularyCards.lookupLocal`：为空字段填入所有音标变体（最多 2 个）、全部词性、完整英文释义、按词性分组的去重中文义项（来自已安装 LDOCE5++ 等本地词典）、评分最高的带翻译例句（填入「例句/语境」与「例句翻译」）、词组搭配、派生词（附中文释义）与近义词（SYN + thesaurus 交叉引用）；不覆盖用户已填内容；换词时自动补全且用户未改动的字段会先清空再按新词补全；显示「已从本地词典补全（仍可修改）」轻提示，不阻塞保存。
  - 保存成功 toast：`已添加` / `已存在，已添加新语境` / `已存在，已在该语境中`。
  - 删除、超长、重复、IPC 失败均有清楚错误，不关闭弹窗丢数据。
- **查词弹窗加入生词本**：
  - 头部增加书签按钮（`BookmarkPlus`/`BookmarkCheck`），状态查询 `findByWord` + 当前 `selected.context`：
    - 未收录：点击添加（词 + 当前语境；有已加载的 AI 释义则带入词性/音标/释义/翻译，否则用 camdict 离线补全）；
    - 已收录且当前语境不存在：按钮显示「添加语境」，点击追加；
    - 已收录且当前语境已存在：显示「已在生词本」，点击不删除（防误删），可提示「到生词本管理」；删除只从生词本列表执行。
  - 若 `selected.context` 为空（用户只选了单词但没例句）：仍允许添加到卡片（无 context），按钮文案「加入生词本」。
  - 查词行为本身不变；`AiLookupResult` 需要增加 `onResult` 回调或在 `LookupWidget` 持有最新 lookup 快照，以便加入时复用已加载的释义（可选方案：把 `AddVocabularyButton` 放进 `AiLookupResult` 下方；更推荐统一放头部 + 回调快照）。
- **快捷键与焦点**：
  - 认词翻卡视图：`Space` 翻面，`1/2/3` 评分，`U` 撤销；拼写检测视图：输入阶段 `Space`/`U`/`1/2/3` 作为普通字符输入、不触发任何快捷键，仅 `Enter` 提交；判分后（输入框只读/失焦）`Enter` 下一张、`U` 撤销。两组快捷键均仅当未聚焦在输入框/弹窗/按钮时生效；翻面/评分/判分后 `blur` 当前元素，避免焦点留在按钮上导致下一次按键误触发点击。
  - 与官方现有热键配置隔离：不改变 `A/P/N/R/C/Space` 的默认配置；数字键未占用；若用户自定义热键把 `1/2/3` 分配给其他功能，复习页以自身显式数字键为准并在 UI 上标明，不与全局 hotkeys provider 混淆。
  - 对话框内 `Enter` 提交、`Esc` 关闭；输入法组合输入期间 (`isComposing`) 不触发提交/快捷键（复用项目已有做法）。
- **i18n**：所有新增文案在 `zh-CN.json` 与 `en.json` 同步增加；不把中文硬编码进组件；不添加冗长的免责声明段落。

### 4.7 离线、隐私与数据安全

- 本地卡表的 handler 不引入任何 `webApi` / `sync` / 上传调用；在断网测试中断言新接口与页面操作不发起 `/api/*` 请求。
- 添加/编辑/评分/搜索只走本地 SQLite。
- `camdict.lookup` 是本地文件读取，可在断网时预填；不保存 Cambridge 在线音频 URL（没有离线播放价值）。
- 同词同语言唯一约束 + 事务，保证快速双击/重复提交不产生重复卡或重复评分。
- 拼写检测的判定与调度全部在主进程完成，渲染层只做展示；不保存原始拼写输入，只记录 `mode`/`correct` 与状态快照，日志仍留在本地用户库。
- 迁移前自动备份走现有 `db.backup({ force: true })`；迁移只在两表创建，不改旧表；`down` 可逆。
- 生词卡随用户 `enjoy_database.sqlite` 位于 `Documents/EnjoyLibrary/<userId>/`，随资料库备份/迁移；不写入 Chromium 的 localStorage，不依赖 profile。
- 渲染层展示一律使用 React 文本节点，不用 `dangerouslySetInnerHTML` 渲染用户输入；`Mark.js` 仅做文本高亮；所有 IPC 参数在主进程再次校验。
- 多用户切换：每个用户独立 DB，不跨用户共享卡片；不引入游客桶合并逻辑（桌面 0.7.9 的 `ProtectedPage` 在 `initialized` 后加载本地库；若需要未登录离线使用，另立需求）。

### 4.8 代码改动地图（预计）

| 层 | 新增/修改文件 | 内容 |
|---|---|---|
| DB | `enjoy/src/main/db/migrations/1733000000000-create-vocabulary-cards.js`（新增） | `vocabulary_cards`、`vocabulary_review_logs` 及索引 |
| DB | `enjoy/src/main/db/models/vocabulary-card.ts`、`vocabulary-review-log.ts`（新增），`models/index.ts`（修改） | Sequelize 模型、序列化/查询方法 |
| 主进程 | `enjoy/src/main/vocabulary/srs.ts`（新增） | 纯函数调度、卡片/拼写规范化与精确比对、遮词提示生成、校验 |
| 主进程 | `enjoy/src/main/db/handlers/vocabulary-cards-handler.ts`（新增），`handlers/index.ts`、`db/index.ts`（修改） | IPC CRUD/搜索/到期/评分/拼写判定/撤销；事务 |
| Preload/类型 | `enjoy/src/preload.ts`、`enjoy/src/types/enjoy-app.d.ts`、新增 `enjoy/src/types/vocabulary-card.d.ts` | 暴露 `vocabularyCards` API 与类型 |
| 页面 | `enjoy/src/renderer/pages/vocabulary.tsx`（重写） | 待复习/全部/空状态/添加弹窗/快捷键 |
| 组件 | 新增 `components/vocabulary/`（或 `meanings/vocabulary-*`）：`vocabulary-review-card.tsx`、`vocabulary-spelling-card.tsx`、`vocabulary-add-dialog.tsx`、`vocabulary-card-list.tsx`、`add-to-vocabulary-button.tsx` | 复用原生卡片视觉与按钮风格；拼写输入/反馈/差异展示 |
| 查词 | `widgets/lookup/lookup-widget.tsx`（修改）；`ai-lookup-result.tsx`（可选回调） | 加入生词本/添加语境/已在生词本状态；本地 camdict 预填 |
| 文案 | `enjoy/src/i18n/zh-CN.json`、`enjoy/src/i18n/en.json` | 新增键 |
| 测试 | `tests/`（新增单元/E2E 脚本） | SRS、IPC/DB、离线 UI、回归 |

不触碰 `engclaw-worker`、模型、`forge.config.js` 的 extraResources、Engclaw 数据表与本地评估逻辑；不新增 npm 依赖（现有 UI 组件、lucide 图标、Sequelize、camdict 足够）。

---

## 五、对抗式审查（先攻击自己的方案）

| # | 攻击/反例 | 结果与修正 |
|---|---|---|
| 1 | **直接复用官方 `MeaningType` 并 monkey-patch `webApi.mineMeanings` 返回本地卡** | ❌ 服务端 `mineMeanings` 分页语义、`isSynced` 等会与本地数据纠缠；离线仍会走 `webApi`；改用独立表与独立 IPC，云端生词只作为可选只读/导入来源。 |
| 2 | **像 SunnyBridge 那样存 localStorage** | ❌ 不随 `EnjoyLibrary` 备份/迁移，清 Chromium 缓存可能丢失；多用户 key 合并易冲突；改为每用户 SQLite 表。 |
| 3 | **把本地卡塞进 `engclaw_assessments` 或复用发音评估表** | ❌ 语义完全无关，且 Engclaw 表已有自己的迁移/清理；独立两表，命名清晰。 |
| 4 | **加词时自动调 `webApi.lookup` 或 GPT 补全释义** | ❌ 断网失败、产生不必要的词句上传并可能覆盖用户编辑；离线只调本地 camdict；已有 AI 结果才复用，不自动发起网络请求。 |
| 5 | **把本地卡与官方云端 `mineMeanings` 自动合并成同一套 SRS 队列** | ❌ 云端 meaning 没有 SRS 状态，写回会污染云端/无法撤销；本地 SRS 只针对本地表；云端旧词如需迁移，提供显式导入（去重、参考文本/翻译映射、不自动覆盖已有词）。MVP 不自动合并。 |
| 6 | **新词加完立刻到期，但 `MeaningMemorizingCard` 原有分页逻辑按 index 累积数组** | ❌ 评分后队列会变化（10 分钟后重学的卡、撤销恢复），必须使用 `findDue` 重新查队列与稳定 cardId，而非渲染层维护旧数组下标；改为按 id 更新/重取队列。 |
| 7 | **忘记后直接 `interval=1 天` 或 `due=+24h`** | ⚠️ 学习当天无法及时巩固；改为 +10 分钟 learning 阶段，`good/hard` 后进入 1/3 天，且 `due_at` 用 epoch ms 但 UI 展示本地时间。 |
| 8 | **把 `due_at` 存成日期字符串/本地时区** | ❌ SQLite 字符串比较、跨时区/DST 容易出现提前/延后到期；统一 BIGINT UTC epoch ms，显示时再转本地时间。 |
| 9 | **唯一约束只按 `word`** | ❌ `Independent`/`independent` 重复、不同语言冲突、连字符/弯撇号导致重复；改为 `(language, normalized_word)`，同时保留原展示文本。 |
| 10 | **删除书签按钮直接把「已在生词本」做成再点一次删除** | ❌ 用户点原始发音/查词时手滑会误删卡片与 SRS 历史；查词弹窗只做「加入/添加上下文/已加入（禁用或提示）」，删除只在生词本列表经二次确认执行；撤销只针对评分。 |
| 11 | **操作按钮后保留焦点，Space/数字快捷键导致误评分** | ❌ 点击评分按钮后焦点仍在按钮，下一次 `Space` 可能触发按钮而不是翻面；评分/翻面后 `blur`，快捷键在输入框/弹窗聚焦时禁用，并检查 IME composing。 |
| 12 | **高频重复点击/网络重试导致同词多卡或重复评分** | ❌ 无唯一约束时 SQLite 可能插入两行；`create` 事务 + 唯一索引幂等处理；`rate` 事务内读取-计算-写入，UI 提交时禁用按钮；日志保留可追溯。 |
| 13 | **`interval` 增长溢出/浮点误差/极端 ease** | ⚠️ `Math.round` 后至少 1 天、上限 365；ease clamp `[1.3, 2.8]`；纯函数单元测试覆盖边界（I=1, I=365, EF=1.3/2.8, 连续 again/hard/good）。 |
| 14 | **删除卡片后留下孤儿 review log 或撤销删除卡** | ⚠️ 删除时同事务清理 logs；撤销接口卡片不存在时清理该日志并返回 null；建索引避免日志膨胀。 |
| 15 | **把 Cambridge 音频 URL 存进卡片当离线发音** | ❌ 只是在线 URL；MVP 不承诺卡片发音播放，仅存音标文本；如需发音，走现有发音评估/录音链路（后续独立需求）。 |
| 16 | **手动添加时只允许单个英文单词，或强制音标/释义必填** | ❌ 离线词典查不到专名/短语；应允许词或短语（≤80 字符），字段除 word 外均可空，保存绝不因联网/词典缺失失败。 |
| 17 | **新增 IPC 不校验参数/长度，渲染进程被注入或产生超大行** | ❌ 主进程做类型、长度、数组数量校验，错误码明确；页面只渲染文本，不注入 HTML。 |
| 18 | **在现有数据库上直接操作，不验证迁移/备份/历史数据** | ❌ 迁移前自动备份、在真实用户库副本上验证 `SequelizeMeta`/旧表行数/失败回退；保留 `down`。 |
| 19 | **复用 `Dictionary` 语料/引入外部 Anki 导入库带来额外体积/许可证** | ❌ MVP 不新增依赖、不打包外部词库；只用已随包的 camdict 读取字段，不复制词库内容。 |
| 20 | **只测在线或只测英文界面** | ❌ E2E 必须用 `WEB_API_URL` 死端口 + 中/英文界面；断言 `/api` 无新请求、空状态/无到期/保存失败/重启持久化/键盘输入法场景。 |
| 21 | **把拼写检测另建一套卡片表或独立 SRS 状态** | ❌ 会让两种模式互相看不到到期状态、同一词重复建卡；复用同一 `vocabulary_cards` 与 `vocabulary_review_logs`，日志仅增加 `mode`/`correct`，两模式交替不分裂调度。 |
| 22 | **在渲染层比对拼写并自行评级** | ❌ 校验分散、易被绕过且与撤销不一致；由主进程 `submitSpelling` 统一做规范化、精确比对、映射 `good/again` 并在同一事务写卡+日志；空/超长输入拒绝且不写日志。 |
| 23 | **拼写正面直接显示音标或含目标词的例句导致抄答案** | ❌ 正面隐藏单词和音标；英文释义与例句中的目标词/短语按词边界、大小写不敏感遮罩；提示全空的卡不进入拼写队列（`findDue` 过滤），避免占着到期队列却无法测。 |
| 24 | **拼写自动判分把「模糊」丢掉、误拼手误被冤** | ⚠️ 拼写正误是客观二值，映射为拼对 `good` / 拼错 `again`；「模糊」保留在认词模式。误触/手误通过日志快照 `undoLastReview` 恢复而非伪造判定；日志带 `mode` 供后续按模式统计校准。 |
| 25 | **自动大写、自动纠错、输入法组合键干扰拼写结果** | ❌ 关闭 `autoCapitalize`/`autoCorrect`/`spellCheck`；比较前统一大小写、弯撇号与空白；`isComposing` 期间 `Enter` 不提交；空输入不判分、不消耗卡片。 |
| 26 | **拼写与认词共用撤销时界面状态错乱** | ⚠️ 撤销一律取该卡最新日志快照并删除日志，不区分模式；`undoneMode` 告诉 UI 如何恢复：认词回到正面，拼写回到输入态并清空上次输入。 |
| 27 | **把用户拼错的原始答案写进日志或上传** | ❌ 不保存原始拼写文本，只写 `mode`、`correct`、`grade` 与状态快照；全程本地，不调用 `webApi`/同步。 |

**对抗式审查后的结论**：方案保留 SQLite 本地表 + 独立 SRS + 本地词典预填 + 查词弹窗三态加入 + **认词翻卡与拼写检测两种模式共用同一卡片和调度**；去掉 localStorage、自动合并云端、自动 AI 补全、弹窗直接删除；评分撤销用日志表实现（比仅内存撤销更可靠，也符合新版 Player 的成熟做法）。

---

## 六、实施阶段与端到端验收标准

### Gate V0：前置验证（不改主业务）
- 在 `<fixture-root>` 的两位用户库副本（user-a、user-b）上跑迁移：确认自动备份生成、旧表（`engclaw_assessments`、`recordings`、`transcriptions` 等）行数与哈希不变、`down` 可清理两新表。
- 打包运行态验证 `camdict.lookup` 离线返回字段与耗时；验证 `LookupWidget` 在无网络情况下可打开本地词典结果。
- **通过条件**：0 数据损失、0 新网络依赖、迁移可重入（重复启动不重复建表）。

### Gate V1：存储/调度/API
- 纯函数 SRS 单测：三档 × 三种初始状态、边界 ease/interval、10 分钟重学、365 天封顶、撤销快照；覆盖率 100% 分支。
- 拼写纯函数单测：大小写、前后/内部多余空白、弯/直撇号、NFC、单字与多词短语；拼对 → `good`、拼错 → `again` 映射；空/超长/超 80 字符拒绝；`buildSpellingPrompt` 遮词按词边界且大小写不敏感，遮罩后至少一项非空才判为可拼写。
- Handler 集成测试（临时/副本 SQLite）：
  - 新增、重复同词返回 existed、重复语境不追加、不同语境追加、20 条上限、超长字段拒绝、非法 grade 拒绝；
  - `rate` 事务原子更新 card + log（`mode=recognize`, `correct=null`）；快速两次评分日志 2 条且状态递进正确；`undoLastReview` 恢复精确快照并删最新 log；无日志返回 null；
  - `submitSpelling` 拼对/拼错都原子写卡 + 日志（`mode=spelling`, `correct=1/0`），未到期卡/不存在卡拒绝；空答案 `EMPTY_ANSWER`、超长 `INVALID_ANSWER` 均不写日志；连续提交只产生一条有效结果（UI 禁重 + 事务校验）；
  - `findDue({mode:"spelling"})` 只返回有提示的卡，`recognize` 仍返回全部到期卡；两模式交替后 `undoLastReview` 能恢复上一状态并返回正确 `undoneMode`；
  - `remove` 级联删除日志；`list` 搜索/分页/状态筛选排序正确；`findDue` 只返回 `due_at <= now` 并按 `due_at, created_at` 排序；
  - `stats` 与列表/状态统计一致；当前模式待复习数与 `findDue({mode}).dueCount` 一致。
- **通过条件**：全部单测/集成测试通过；无未处理 Promise rejection。

### Gate V2：界面与离线 E2E
在断网（`WEB_API_URL=http://127.0.0.1:9`、`WS_URL` 死端口）隔离库上：
1. 打开 `/vocabulary`：空库显示空状态与「添加生词」，不显示空白页、不因云接口失败崩溃。
2. 手动添加 `independent`（先观察离线预填中文/英文释义、音标、词性与例句，再覆盖为自定义值）：本地词典合并预填成功；保存成功；重启应用后仍在。
3. 重复添加同词不同语境 → 只有一张卡、两个语境；同语境重复 → 不变。
4. 查词弹窗：点击字幕/笔记单词打开（本地 Camdict 默认词典）；添加按钮从未加入 → 添加语境 → 已在生词本三态正确；无网络也能保存。
5. 认词翻卡：正面词+高亮例句，点击/Space 翻背面；分别点 `1/2/3`，到期时间/状态正确，`U` 撤销恢复上一状态；用 `Enter`/中文输入法输入例句时不误触快捷键。
6. 拼写检测：切到「拼写检测」模式，正面只显示释义/遮词例句，**不出现单词与音标**、遮罩字段无目标词泄露；输入错误拼写（含大小写/多余空格/弯撇号变体分别验证）→ 显示错误与逐字符差异/正确答案，自动记为 `again`（10 分钟重学），日志 `mode=spelling, correct=0`；`U` 恢复上一状态并回到可重输态；输入正确 → 自动 `good`（新词 3 天），日志 `correct=1`；空输入不判分；输入框内 `Space` 输入空格、`U`/数字键输入字符、不触发任何快捷键；`Enter` 提交，判分后再按 `Enter` 下一张。
7. 拼写队列与提示字段：仅填单词+中文释义的卡可测（显示中文释义）；仅英文释义或例句的卡可测且英文释义/例句中目标词被遮罩；遮罩后没有任何提示的卡（如释义只重复了单词本身）不出现在拼写队列并提示补全，切回认词模式仍可正常复习；短语卡输入完整短语并正确规范化后通过。
8. 列表：搜索、按状态筛选、编辑字段、删除（确认后卡片消失、日志清理）；无到期卡时显示本轮完成与下一到期时间。
9. 整个流程中前端不向 `/api/*` 发新增请求；`localStorage` 不写入生词卡数据；评分日志不含用户原始拼写文本。
- **通过条件**：以上步骤全通过，并输出截图/断言日志。

### Gate V3：回归、打包与新基线
- 回归：Engclaw 本地评估的按 `A` 自动分析、原生风格结果、原始发音即时播放、切换词区间全部保持；认词与拼写两种复习模式及切换保持；默认 Azure 未被改动；官方 0.7.9 目录与资料库备份未被修改；安装包大小不新增原生依赖/model。
- 打包：重建 renderer/main 与 worker（worker 无需重新构建），重新生成安装包；校验 `app.asar` 含新的词汇表迁移/模型/IPC；在侧并安装目录安装后重复 Gate V2 关键路径。
- **通过后**：更新版本/基线文档、发布包 SHA256，固定为下一个基线（如 `engclaw-baseline-<date>`）。
- 验收签署项：Gate V0/V1/V2/V3 全部通过；未通过项必须写入发布说明的已知限制，不得默认为已完成。

---

## 七、开工前需要确认的 3 个选择（已给推荐）

1. **评分档数与拼写判分**：推荐按你最早说的 **三档「忘记 / 模糊 / 记得」**（快捷键 1/2/3）；若要再加「简单」做成四档，需要额外设计 Easy 的间隔加速。当前方案按三档落地。**拼写检测已按你的要求列入 MVP**：采用主进程精确比对，拼对 → 自动「记得」、拼错 → 自动「忘记」；认词翻卡保留 `模糊`。若想让拼写在检测后仍可自选「模糊/记得」，实现前告知即可替换该映射。
2. **已有云端生词**：推荐 **本地生词本独立**，不自动调 `mineMeanings`；在你确认后可选加「导入云端生词」显式动作（读取旧云端 meanings → 复制到本地卡，不写回云端），不并入 MVP 默认流程。
3. **每日新词上限与复习体验**：推荐 MVP **不设上限**（你手动添加即可立即复习；批量导入云端生词时再确认上限），到期队列只含 `due_at <= now` 的新词/学习词/复习词；如希望每天只安排固定新词数，在 Gate V0 前告知默认值。

**下一步**：拼写检测已列入 MVP 并写入上述方案（本次仅更新方案文档，未修改程序代码，录音评估基线保持 `engclaw-baseline-2026-12-16`）。详细技术实现方案与端到端验收标准见 `docs/vocabulary-cards-tech-spec.md`。你确认其余选择后，我按 Gate V0 → V1 → V2 → V3 顺序开始实现。
