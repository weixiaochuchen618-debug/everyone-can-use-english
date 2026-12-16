# 生词卡模块详细技术实现方案与端到端验收标准

- **依据需求**：`docs/vocabulary-cards-plan.md`（2026-12-16，拼写检测已列入 MVP）
- **开发基线**：`engclaw-baseline-2026-12-16`（Enjoy 0.7.9 + Engclaw 本地评估）
- **工程目录**：`enjoy-0.7.9-engclaw/enjoy/`
- **文档状态**：技术实现设计与验收规范；本次不改业务代码
- **已确认默认行为**：拼写检测采用「拼对 → 自动记得 `good`，拼错 → 自动忘记 `again`」；认词翻卡为三档 `again/hard/good`；不做云端生词自动混入；MVP 不设每日新词上限；不新增依赖、模型或 worker 代码。

---

## 一、总体设计

### 1.1 分层与调用链

```
Renderer（React 18）
  pages/vocabulary.tsx
  hooks/use-vocabulary-cards.ts
  components/vocabulary/*
  components/widgets/lookup/*（查词弹窗加入生词本）
        │  window.__ENJOY_APP__.vocabularyCards.*
        ▼
Preload（src/preload.ts）
  invoke → 解包统一响应 { ok, data | error }，错误附带 code
        ▼
Main IPC Handler
  src/main/db/handlers/vocabulary-cards-handler.ts
  - 参数类型/长度白名单校验（不信任 renderer）
  - 统一错误映射，不泄露堆栈/SQL
  - register/unregister 生命周期
        ▼
VocabularyService（src/main/vocabulary/service.ts）
  - Sequelize 事务、幂等、唯一冲突重试
  - 注入 clock（默认 Date.now）与模型，便于测试
        ▼
共享纯领域函数（src/shared/vocabulary/*.ts）
  normalize / prompt / srs / diff —— 主进程与渲染层共用同一实现
        ▼
每用户 SQLite：enjoy_database.sqlite
  vocabulary_cards / vocabulary_review_logs
```

**关键设计决定**：

1. 纯函数放在 `enjoy/src/shared/vocabulary/`，主进程与渲染层通过现有 `@/shared/vocabulary/...` 引用（`tsconfig.json`、`vite.main.config.ts`、`vite.renderer.config.ts` 的 `@` 已指向 `src`，无需新增别名）。主进程与渲染层使用**同一份**规范化、遮词与差异算法，避免前后端行为漂移。
2. 生词卡与复习日志只写每用户 SQLite，不写 `localStorage`，不调用任何 `webApi`、同步队列或上传逻辑。
3. 拼写判定、评分映射与 SRS 更新全部在主进程事务内完成，渲染层只负责展示与收集输入。
4. 评分接口带可选幂等键 `attemptId`（UUID，≤64 字符），由渲染层每次提交生成；日志表 `attempt_id` + 唯一索引 `(card_id, attempt_id)` 使重复提交/双击只生效一次。这是相对规划文档的补强。

### 1.2 相对需求规划文档的细化清单

| 项 | 规划文档 | 本技术方案细化 |
|---|---|---|
| 纯函数位置 | `main/vocabulary/srs.ts` | 移至 `src/shared/vocabulary/`，主进程与渲染层共用 |
| 日志表字段 | `mode`、`correct` | 增加 `attempt_id TEXT NULL` 幂等键与唯一索引 `(card_id, attempt_id)` |
| 评分 IPC | `rate(id, grade)`、`submitSpelling(id, answer)` | 增加可选第三参 `attemptId?: string`；返回 `canUndo` 恒为 true |
| 撤销返回 | `{card} \| null` | `{card, undoneMode} \| null`；卡片不存在返回 `CARD_NOT_FOUND` |
| 模式设置 key | `vocabularyReviewMode` | `UserSettingKeyEnum.VOCABULARY_REVIEW_MODE = "vocabulary_review_mode"` |
| 拼写提示 | 中文释义、英文释义、遮词例句 | 对三项都做目标词遮罩；例句最多取前 3 条有可用文字的语境；遮罩后无可用字符的字段丢弃 |
| `create` 返回 | `{card, created, contextAdded}` | 新卡且带语境时 `created=true, contextAdded=true`；新卡无语境为 `false, false` |
| 幂等与乱序 | UI 禁用防重 + 事务 | 再加服务端 `attemptId` 幂等、唯一约束冲突重试、SQLite `rowid` 取最新日志 |

---

## 二、代码改动清单

### 2.1 新增文件

| 文件 | 职责 |
|---|---|
| `enjoy/src/shared/vocabulary/types.ts` | 纯函数使用的内部状态/选项类型（可选；公开类型放在全局 `d.ts`） |
| `enjoy/src/shared/vocabulary/normalize.ts` | `normalizeWord`、`normalizeSpelling`、`normalizeContextText`、`toBaseLanguage`、字段长度校验辅助 |
| `enjoy/src/shared/vocabulary/prompt.ts` | `maskTargetWord`、`buildSpellingPrompt`、`isSpellable`、`hasUsableText` |
| `enjoy/src/shared/vocabulary/srs.ts` | 常量、`clampEase`、`scheduleNextReview`、`spellingGrade` |
| `enjoy/src/shared/vocabulary/diff.ts` | `diffSpelling(input, expected)`，输出逐字符差异段 |
| `enjoy/src/shared/vocabulary/index.ts` | 统一导出 |
| `enjoy/src/shared/vocabulary/errors.ts` | `VocabularyError`、错误码常量、`isVocabularyError`（主进程与渲染层共用；纯函数抛出带 code 的此错误） |
| `enjoy/src/main/vocabulary/validate.ts` | 输入对象结构、字段类型/长度、枚举、limit/offset、attemptId 校验 |
| `enjoy/src/main/vocabulary/service.ts` | `VocabularyService`：CRUD、到期查询、评分、拼写提交、撤销、统计；事务与重试 |
| `enjoy/src/main/db/models/vocabulary-card.ts` | `VocabularyCard` Sequelize 模型 |
| `enjoy/src/main/db/models/vocabulary-review-log.ts` | `VocabularyReviewLog` Sequelize 模型 |
| `enjoy/src/main/db/migrations/1733000000000-create-vocabulary-cards.js` | 建两表与索引的 Umzug 迁移 |
| `enjoy/src/main/db/handlers/vocabulary-cards-handler.ts` | IPC 注册/注销、统一响应封装 |
| `enjoy/src/types/vocabulary-card.d.ts` | 全局类型 `VocabularyCardType`、输入、查询、API 接口等 |
| `enjoy/src/renderer/hooks/use-vocabulary-cards.ts` | 页面状态机、请求去竞态、评分/拼写/撤销/模式切换 |
| `enjoy/src/renderer/lib/vocabulary.ts` | `formatDueAt`、`camdictToHint`、`lookupWordLocal`、`fillEmptyFields`、状态/模式标签、`createAttemptId` |
| `enjoy/src/renderer/components/vocabulary/vocabulary-review-card.tsx` | 认词翻卡（正面/背面/进度/按钮） |
| `enjoy/src/renderer/components/vocabulary/lookup-text.tsx` | 可点击查词文本：分词为 `[data-lookup-word]` span、保留 Mark.js 高亮、点击调用 `EnjoyApp.lookup(word, context, {x,y})` |
| `enjoy/src/renderer/components/vocabulary/vocabulary-spelling-card.tsx` | 拼写检测输入/判定反馈/差异展示/下一张 |
| `enjoy/src/renderer/components/vocabulary/vocabulary-add-dialog.tsx` | 添加/编辑弹窗、camdict 预填、语境列表增删 |
| `enjoy/src/renderer/components/vocabulary/vocabulary-card-list.tsx` | 搜索/筛选/分页/行操作/删除确认触发 |
| `enjoy/src/renderer/components/vocabulary/add-to-vocabulary-button.tsx` | 查词弹窗三态按钮（未加入/添加语境/已在生词本） |
| `enjoy/src/renderer/components/vocabulary/index.ts` | 导出新组件 |
| `enjoy/tests/vocabulary/*` | 单元、迁移、API、E2E、回归脚本与夹具说明（见第十章） |

### 2.2 修改文件

| 文件 | 修改内容 |
|---|---|
| `enjoy/src/types/enums.ts` | 增加 `UserSettingKeyEnum.VOCABULARY_REVIEW_MODE = "vocabulary_review_mode"` |
| `enjoy/src/types/enjoy-app.d.ts` | 增加 `vocabularyCards: VocabularyCardsApi` |
| `enjoy/src/preload.ts` | 暴露 `vocabularyCards` 全部方法与统一解包 |
| `enjoy/src/main/db/models/index.ts` | 导出两个新模型 |
| `enjoy/src/main/db/handlers/index.ts` | 导出 `vocabularyCardsHandler` |
| `enjoy/src/main/db/index.ts` | 注册模型到 Sequelize；把 handler 加入 `handlers` 数组 |
| `enjoy/src/renderer/pages/vocabulary.tsx` | 重写页面；不再调用 `webApi.mineMeanings`、不再使用 `MeaningMemorizingCard` 的云端 `MeaningType` |
| `enjoy/src/renderer/components/widgets/lookup/lookup-widget.tsx` | 头部加入 `AddToVocabularyButton`，维护 AI 已加载结果快照 |
| `enjoy/src/renderer/components/widgets/lookup/ai-lookup-result.tsx` | 增加可选 `onResult?: (lookup: LookupType \| null) => void`，每次结果更新时回调；不改变既有查询逻辑 |
| `enjoy/src/i18n/zh-CN.json`、`enjoy/src/i18n/en.json` | 新增 `vocab.*` 双语文案 |
| `enjoy/src/renderer/components/widgets/lookup/index.tsx` 或组件导出入口（按现有结构） | 仅在需要时导出新组件；页面组件直接引用不强制 |

**不修改**：`engclaw-worker/`、模型文件、`forge.config.js` 的 `extraResources`、`package.json` 依赖、官方 `%LOCALAPPDATA%/enjoy` 安装目录、云端 API 契约、`pronunciation_assessments` 相关代码。

---

## 三、数据层设计

### 3.1 表结构

#### `vocabulary_cards`

```sql
CREATE TABLE vocabulary_cards (
  id              UUID PRIMARY KEY NOT NULL,
  word            TEXT NOT NULL,              -- 展示词，trim(); 1–80 字符
  normalized_word TEXT NOT NULL,              -- NFC + 小写 + 弯撇号归一 + 折叠空白
  language        TEXT NOT NULL DEFAULT 'en',
  phonetic        TEXT,                       -- ≤120
  pos             TEXT,                       -- ≤60
  translation     TEXT,                       -- 中文释义，≤1000
  definition      TEXT,                       -- 英文释义，≤4000
  contexts        JSON NOT NULL DEFAULT '[]', -- 至多 20 条；每项见下
  details         JSON,                        -- { phrases[], derivatives[], synonyms[] }，旧行为 NULL
  status          TEXT NOT NULL DEFAULT 'new',-- new | learning | review
  ease            REAL NOT NULL DEFAULT 2.5,  -- [1.3, 2.8]
  interval_days   REAL NOT NULL DEFAULT 0,    -- 0 或 1..365
  due_at          BIGINT NOT NULL,            -- UTC epoch ms
  reps            INTEGER NOT NULL DEFAULT 0,
  lapses          INTEGER NOT NULL DEFAULT 0,
  last_grade      TEXT,                       -- again | hard | good | NULL
  last_reviewed_at BIGINT,                    -- UTC epoch ms | NULL
  created_at      DATE NOT NULL,
  updated_at      DATE NOT NULL
);
CREATE UNIQUE INDEX vocabulary_cards_language_normalized_word_unique
  ON vocabulary_cards (language, normalized_word);
CREATE INDEX vocabulary_cards_status_due_at ON vocabulary_cards (status, due_at);
CREATE INDEX vocabulary_cards_due_at ON vocabulary_cards (due_at);
```

`contexts` 元素结构（JSON 数组）：

```ts
type VocabularyContextType = {
  id: string;                 // 渲染层/主进程生成的 UUID
  text: string;               // 1–2000，保存 trim 后原文
  translation?: string | null;// ≤1000，可空
  sourceType?: string | null; // ≤64，可空（来自查词语境）
  sourceId?: string | null;   // ≤128，可空
  createdAt: number;          // epoch ms
};
```

规范：
- `word` 展示文本：`String(raw).trim().replace(/\s+/g, " ")`，保留大小写、连字符、撇号；1–80 字符（JS `.length`）。
- `normalized_word`：`word.normalize("NFC").replace(/[\u2018\u2019]/g, "'").toLowerCase()`（此时已折叠空白）。
- 语境去重：`normalizeContextText = text.normalize("NFC").replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ").trim()`；同规范化文本视为同一语境。
- `language`：取 `learningLanguage` 的基础语言码（`en-US`、`en_US` → `en`；小写，`/^[a-z]{2,8}$/`），缺失默认 `en`；主进程校验格式，不信任渲染层。
- 空字符串的可空字段统一存 `NULL`；序列化输出为 `null`。
- `details`：`{ phrases: string[]; derivatives: string[]; synonyms: string[] }`，每类 ≤20 条、每条 ≤300 字符，trim + NFC + 大小写不敏感去重；旧库由迁移 `1733000000001-add-vocabulary-card-details.js` 追加可空列，旧行读出为空数组；`create` 重复词只填充空的类别，`update` 整体替换；验证失败返回 `INVALID_INPUT` / `FIELD_TOO_LONG`。

#### `vocabulary_review_logs`

```sql
CREATE TABLE vocabulary_review_logs (
  id              UUID PRIMARY KEY NOT NULL,
  card_id         UUID NOT NULL,
  grade           TEXT NOT NULL,       -- again | hard | good
  mode            TEXT NOT NULL DEFAULT 'recognize', -- recognize | spelling
  correct         INTEGER,             -- spelling: 1/0；recognize: NULL
  attempt_id      TEXT,                -- 幂等键；可空（≤64）
  reviewed_at     BIGINT NOT NULL,
  previous_state  JSON NOT NULL,
  next_state      JSON NOT NULL,
  created_at      DATE NOT NULL
);
CREATE INDEX vocabulary_review_logs_card_id_reviewed_at
  ON vocabulary_review_logs (card_id, reviewed_at);
CREATE UNIQUE INDEX vocabulary_review_logs_card_id_attempt_id_unique
  ON vocabulary_review_logs (card_id, attempt_id);
```

- 不建外键；`remove(card)` 在同一事务内先 `destroy` 该卡日志再删卡；`submitSpelling`/`rate` 与日志写入同事务。
- SQLite 唯一索引对 `NULL` 视为互不相同，允许同一卡多条 `attempt_id IS NULL` 的历史日志；非空 `attempt_id` 重复会冲突。
- `previous_state` / `next_state` 只包含 SRS 字段：`{status,ease,intervalDays,dueAt,reps,lapses,lastGrade,lastReviewedAt}`。
- **不保存**用户拼写原始输入文本；`correct` 仅保存 0/1。
- 最新日志查询：`ORDER BY reviewed_at DESC, rowid DESC LIMIT 1`（`rowid` 为 SQLite 隐式插入顺序，解决同毫秒并列；实现用 Sequelize `literal("rowid")`）。

### 3.2 Sequelize 模型要点

`VocabularyCard`：

```ts
@Table({ modelName: "VocabularyCard", tableName: "vocabulary_cards", underscored: true, timestamps: true })
export class VocabularyCard extends Model<VocabularyCard> { ... }
```

- `id`：`@IsUUID("all") @Default(DataType.UUIDV4) @Column({primaryKey:true, type: DataType.UUID})`。
- `contexts`：`DataType.JSON`，`allowNull: false, defaultValue: []`；更新时必须赋新数组（`[...contexts,...]` 或过滤生成新数组），不得原地 `push`。
- `dueAt` / `lastReviewedAt` 用 `DataType.BIGINT`；读取后统一 `Number(...)` 输出为 JS number。
- 输出序列化 helper `serializeCard(card)`：`contexts` 非数组时回退 `[]`；数字字段转 `Number`；时间戳转 ISO 字符串 `createdAt/updatedAt`。
- 模型不加任何 `afterCreate/afterUpdate` 自动同步或上传逻辑。

`VocabularyReviewLog`：

```ts
@Table({ modelName: "VocabularyReviewLog", tableName: "vocabulary_review_logs", underscored: true, timestamps: true, updatedAt: false })
```

- `correct` 使用 `DataType.INTEGER`，可空；写入 `1/0/null`。
- `attemptId` 可空 `DataType.STRING(64)`。
- 注册：`models/index.ts` 导出；`main/db/index.ts` 的 `models: [...]` 加入两个模型；`handlers` 数组加入 `vocabularyCardsHandler`。

### 3.3 迁移 `1733000000000-create-vocabulary-cards.js`

- 文件格式沿用 `1732000000000-create-engclaw-assessments.js`（ESM `async function up({context: queryInterface})` / `down`）。
- `up`：先 `createTable("vocabulary_cards", {...})` 与三个索引；再 `createTable("vocabulary_review_logs", {...})` 与两个索引。所有 `created_at/updated_at` 明确 `allowNull:false, defaultValue: DataTypes.NOW`。
- `down`：先 `dropTable("vocabulary_review_logs")` 再 `dropTable("vocabulary_cards")`。
- 迁移不做数据搬迁，不读云端。
- 修复/验证：迁移文件在 `db.connect()` 的 pending 检查中触发，自动先 `db.backup({force:true})`；`sequelize.sync()` 不会改动已存在表结构；`db.disconnect()` 时 handler `unregister()` 必须移除所有新 channel，避免重连重复注册。

---

## 四、共享纯函数设计

### 4.1 规范化与校验（`normalize.ts`）

```ts
export const WORD_MAX = 80;
export const PHONETIC_MAX = 120;
export const POS_MAX = 60;
export const TRANSLATION_MAX = 1000;
export const DEFINITION_MAX = 4000;
export const CONTEXT_TEXT_MAX = 2000;
export const CONTEXT_TRANSLATION_MAX = 1000;
export const CONTEXTS_MAX = 20;

export function normalizeContextText(text: string): string;
export function normalizeWord(raw: unknown): { word: string; normalizedWord: string };
  // - 非字符串 / trim 后为空 → VocabularyError INVALID_WORD
  // - 长度 > 80 → FIELD_TOO_LONG（field=word）
  // - word = trim + 折叠内部空白；normalizedWord = NFC + 弯撇号→' + lower
export function normalizeSpelling(input: unknown): string;
  // - 非字符串 → INVALID_INPUT（handler 层先做类型校验）
  // - NFC + 弯撇号→' + trim + 折叠空白 + lower；空输入返回 ""
export function toBaseLanguage(lang?: string | null): string;
```

规则边界（必须写进单测）：
- 大小写不敏感：`Independent` 与 `independent` 视为同一词/同一拼写。
- 弯撇号/直撇号：`don’t` 与 `don't` 等价。
- 前后空白、内部连续空白等价；`look   forward to` 与 `look forward to` 等价。
- 不做词形还原、不做拼写纠错、不做编辑距离放行；多一个标点（如结尾 `.`）即判错。
- Unicode 仅做 NFC；不做全角/半角转换。

### 4.2 遮词与拼写提示（`prompt.ts`）

```ts
export type SpellingPrompt = {
  translation: string; // 已遮罩；无可用文字为 ""
  definition: string;  // 已遮罩；无可用文字为 ""
  examples: string[];  // 已遮罩；最多 3 条；无可用文字的不收录
};

export function hasUsableText(s: string): boolean;
  // 去掉连续下划线占位、空白、Unicode 标点/符号后仍有字符
export function maskTargetWord(text: string, normalizedWord: string): string;
export function buildSpellingPrompt(card: Pick<VocabularyCardType, "normalizedWord"|"translation"|"definition"|"contexts">): SpellingPrompt;
export function isSpellable(prompt: SpellingPrompt): boolean;
```

遮罩算法：
1. 用 `normalizedWord`（已折叠空白、小写）构造正则；逐字符转义正则元字符；空白 → `\s+`；撇号 → `['’]`；加 lookaround 词边界 `(?<![\p{L}\p{N}]) ... (?![\p{L}\p{N}])`，flags `giu`。
2. 将命中片段替换为 `____`；例：`independent` 命中 `Independent`，不命中 `independently`（后接字母不满足右边界）。
3. 目标词为短语（含空格）时整体匹配，内部空白可变长度；`look forward to` 可遮罩 `Look   forward  to`。
4. `translation`、`definition`、每条 `context.text` 均执行遮罩；字段遮罩后 `hasUsableText` 为 false 则丢弃（如释义只有 `____`）。
5. `examples` 只取前 3 条可用语境；不展示 `context.translation`；不返回 `word`、`phonetic`。
6. `isSpellable = translation || definition || examples.length > 0`。

### 4.3 SRS 状态机（`srs.ts`）

```ts
export const INITIAL_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 2.8;
export const RELEARN_MS = 10 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_INTERVAL_DAYS = 365;

export type VocabularySrsState = {
  status: VocabularyCardStatus;
  ease: number;
  intervalDays: number;
  dueAt: number;
  reps: number;
  lapses: number;
  lastGrade: VocabularyGrade | null;
  lastReviewedAt: number | null;
};

export function scheduleNextReview(current: VocabularySrsState, grade: VocabularyGrade, now: number): VocabularySrsState {
  if (!Number.isInteger(now) || now < 0) throw new VocabularyError("INVALID_INPUT");
  if (!["again", "hard", "good"].includes(grade)) throw new VocabularyError("INVALID_GRADE");
  if (!["new", "learning", "review"].includes(current.status)) throw new VocabularyError("INVALID_INPUT");
  const ef = clampEase(Number.isFinite(current.ease) ? current.ease : INITIAL_EASE);
  const fresh = current.status === "new" || current.status === "learning";
  let status: VocabularyCardStatus;
  let intervalDays: number;
  let dueAt: number;
  let ease = ef;
  let lapses = current.lapses;

  if (grade === "again") {
    status = "learning";
    intervalDays = 0;
    ease = Math.max(MIN_EASE, ef - 0.2);
    lapses += 1;
    dueAt = now + RELEARN_MS;
  } else if (grade === "hard") {
    status = "review";
    intervalDays = fresh ? 1 : Math.max(1, Math.round(current.intervalDays * 1.2));
    intervalDays = Math.min(MAX_INTERVAL_DAYS, intervalDays);
    ease = Math.max(MIN_EASE, ef - 0.15);
    dueAt = now + intervalDays * DAY_MS;
  } else {
    status = "review";
    intervalDays = fresh ? 3 : Math.min(MAX_INTERVAL_DAYS, Math.max(1, Math.round(current.intervalDays * ef)));
    dueAt = now + intervalDays * DAY_MS;
  }
  return { status, ease: clampEase(ease), intervalDays, dueAt, reps: current.reps + 1, lapses, lastGrade: grade, lastReviewedAt: now };
}
```

- 拼写映射：`spellingGrade(correct) = correct ? "good" : "again"`；`hard` 只由认词翻卡传入。
- 所有 `dueAt` 为 UTC epoch ms 整数；按 `days × 86400000` 计算，**不按本地日历/UTC 零点**。UI 显示时再用本地时区格式化。
- `ease` 每次结果后 clamp 到 `[1.3, 2.8]`；`reps` 每次评分 `+1`；仅 `again` 使 `lapses+1`。
- 新词/学习卡：`again` → 学习态 +10 分钟；`hard` → 复习态 1 天；`good` → 复习态 3 天。
- 复习卡：`again` → 学习态 +10 分钟（`intervalDays=0`）；`hard` → `max(1, round(I×1.2))` 天；`good` → `min(365, max(1, round(I×EF)))` 天。
- 新词 `dueAt = createdAt`；修改词/字段/语境不影响 SRS 字段。

### 4.4 拼写差异（`diff.ts`）

```ts
export type SpellingDiffOp = {
  type: "equal" | "missing" | "extra" | "wrong";
  expected?: string;
  actual?: string;
};
export function diffSpelling(input: string, expected: string): SpellingDiffOp[];
```

- 对 `normalizeSpelling(input)` 与 `expected.normalized` 做 Levenshtein/编辑脚本 DP（长度 ≤80，O(nm) 可接受），输出顺序覆盖整个 expected/actual；等价前缀压缩合并。
- 典型：`independant` vs `independent` → equal `independ` + wrong `e→a` + equal `nt`（或等价的 missing/extra 组合，测试用固定 tie-break：优先 equal → wrong → missing → extra 的顺序固定并在单测固化）。
- 只用于错误反馈展示；不参与判分。

---

## 五、主进程服务与 IPC 协议

### 5.1 统一响应与错误码

Handler 不直接抛业务错误给 Electron（Electron 会丢失自定义字段），而是统一返回：

```ts
type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
```

`preload.ts` 解包；失败时抛出带 `code` 的 `Error`。注意 Electron `contextBridge` 跨隔离世界只保留 `Error.message`，因此 preload 把错误信息编码为 `"<CODE>::<message>"`，渲染层 `vocabularyErrorCode/vocabularyErrorText` 优先读取 `err.code`、回退解析消息前缀，保证 toast/表单错误能按 code 映射 i18n：

```ts
const invokeVocabulary = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res?.ok) {
    const code = res?.error?.code || "UNKNOWN";
    const err = new Error(`${code}::${res?.error?.message || "Vocabulary request failed"}`) as Error & { code?: string };
    err.code = code;
    throw err;
  }
  return res.data as T;
};
```

| 错误码 | 触发条件 |
|---|---|
| `INVALID_WORD` | word 非字符串、trim 后为空 |
| `FIELD_TOO_LONG` | word >80、phonetic >120、pos >60、translation >1000、definition >4000、context.text >2000、context.translation >1000 |
| `INVALID_INPUT` | 参数不是期望对象/数组、类型错误、status/limit/offset/mode 非法、patch 含非白名单字段或未知字段、数组元素结构非法 |
| `INVALID_GRADE` | grade 不在 `again|hard|good` |
| `INVALID_ANSWER` | 拼写 answer 长度 >80（非字符串为 `INVALID_INPUT`） |
| `EMPTY_ANSWER` | answer 规范化后为空（空串/纯空白） |
| `CONTEXT_LIMIT` | 新增语境时已有 20 条 |
| `WORD_EXISTS` | `update` 改 word 后与同语言其他卡冲突 |
| `CARD_NOT_FOUND` | rate/submitSpelling/undo/update/addContext/removeContext 指定的卡片不存在 |
| `CONTEXT_NOT_FOUND` | `removeContext` 的 contextId 不在卡片中 |
| `DB_NOT_READY` | `db.connection` 为空时调用 |
| `DB_ERROR` | 未预期数据库错误；日志记录原始错误，响应只返回通用信息，不泄露 SQL/堆栈 |

### 5.2 IPC 通道与 Preload API

| 通道（`ipcMain.handle`） | Preload 方法 | 返回（解包后） |
|---|---|---|
| `vocabulary-cards-list` | `list(params?)` | `{cards, total}` |
| `vocabulary-cards-find-due` | `findDue(params?)` | `{cards, dueCount, nextDueAt}` |
| `vocabulary-cards-find-by-word` | `findByWord({word, language?})` | `VocabularyCardType \| null` |
| `vocabulary-cards-get` | `get(id)` | `VocabularyCardType \| null` |
| `vocabulary-cards-create` | `create(input)` | `{card, created, contextAdded}` |
| `vocabulary-cards-update` | `update(id, patch)` | `VocabularyCardType` |
| `vocabulary-cards-add-context` | `addContext(id, context)` | `{card, contextAdded}` |
| `vocabulary-cards-remove-context` | `removeContext(id, contextId)` | `VocabularyCardType` |
| `vocabulary-cards-remove` | `remove(id)` | `boolean` |
| `vocabulary-cards-rate` | `rate(id, grade, attemptId?)` | `{card, canUndo}` |
| `vocabulary-cards-submit-spelling` | `submitSpelling(id, answer, attemptId?)` | `{card, correct, canUndo}` |
| `vocabulary-cards-undo-last-review` | `undoLastReview(id)` | `{card, undoneMode} \| null` |
| `vocabulary-cards-stats` | `stats()` | `{total, due, new, learning, review}` |

```ts
// src/preload.ts（新增对象，放在 userSettings/camdict 同级）
vocabularyCards: {
  list: (params?) => invokeVocabulary("vocabulary-cards-list", params),
  findDue: (params?) => invokeVocabulary("vocabulary-cards-find-due", params),
  findByWord: (params) => invokeVocabulary("vocabulary-cards-find-by-word", params),
  get: (id) => invokeVocabulary("vocabulary-cards-get", id),
  create: (input) => invokeVocabulary("vocabulary-cards-create", input),
  update: (id, patch) => invokeVocabulary("vocabulary-cards-update", id, patch),
  addContext: (id, context) => invokeVocabulary("vocabulary-cards-add-context", id, context),
  removeContext: (id, contextId) => invokeVocabulary("vocabulary-cards-remove-context", id, contextId),
  remove: (id) => invokeVocabulary("vocabulary-cards-remove", id),
  rate: (id, grade, attemptId?) => invokeVocabulary("vocabulary-cards-rate", id, grade, attemptId),
  submitSpelling: (id, answer, attemptId?) => invokeVocabulary("vocabulary-cards-submit-spelling", id, answer, attemptId),
  undoLastReview: (id) => invokeVocabulary("vocabulary-cards-undo-last-review", id),
  stats: () => invokeVocabulary("vocabulary-cards-stats"),
}
```

`src/main/db/index.ts` 的 `handlers` 数组加入 `vocabularyCardsHandler`；`register()` 注册上表 13 个通道，`unregister()` 逐一 `ipcMain.removeHandler`；`register` 时若重复调用（重连）先不重复注册或依赖 remove 后重加，与现有 handler 模式一致。所有 handler 是实例方法（沿用 `EngclawAssessmentsHandler` 的类风格），调用 `vocabularyService`。

### 5.3 Service 方法契约

`VocabularyService` 构造函数接收 `{ clock?: () => number }`（默认 `Date.now`），从模型静态方法访问数据库；测试可用独立 SQLite 连接/临时库。

#### `create(input)`

- 校验：word 必须；`phonetic/pos/translation/definition` 可选字符串或 null；`contexts?` 数组 ≤20（每个对象校验 text 必填 1–2000、translation 可选 ≤1000、sourceType ≤64、sourceId ≤128；忽略未知字段或直接 `INVALID_INPUT`，实现采用**拒绝未知字段**）；`language?` 合法基础码，默认 `toBaseLanguage(input.language ?? "en")`。
- 规范化：生成 `normalizedWord`；过滤 context 空 text（报 `INVALID_WORD`/空文本按 `INVALID_INPUT`）；上下文按 `normalizeContextText` 去重（保留首次出现顺序，生成 UUID；保留输入已有 id？不可信，由主进程生成新 id）。
- 事务内先 `findOne({where:{language, normalizedWord}, transaction})`：
  - 不存在：创建卡片。`status="new"`, `dueAt=now`, `ease=2.5`, `intervalDays=0`, `reps=0`, `lapses=0`；contexts 为输入去重后的数组；`created=true`，`contextAdded = contexts.length > 0`。
  - 已存在：按顺序把输入中不在现有 `normalizeContextText` 集合的语境追加到现有数组；若现有已 20 条且还有新语境 → 抛 `CONTEXT_LIMIT`（不部分写入）；空字段（phonetic/pos/translation/definition 为 `null/""`）用本次输入的非空值补齐；**不覆盖已有非空字段**；不改 SRS 字段；返回 `{card, created:false, contextAdded}`（有追加为 true，否则 false）。
  - 同输入语境重复 → `contextAdded=false`，仍成功返回卡片。
- 并发：捕获 `UniqueConstraintError` 后在新事务中重跑一次合并逻辑；仍失败则抛 `DB_ERROR`。SQLite 单连接下 Promise 并发串行，测试覆盖。
- 输出前按 `serializeCard`。

#### `update(id, patch)`

- 仅允许 patch 键：`word`、`phonetic`、`pos`、`translation`、`definition`；出现其他键 → `INVALID_INPUT`（即使 SRS 字段）。
- 校验每个提供字段的类型/长度；空字符串→`NULL`（word 不可为空）。
- 事务：`findByPk` 不存在 → `CARD_NOT_FOUND`。若给 `word`：规范化新 word/normalizedWord；查同语言冲突（`id != 当前`）→ `WORD_EXISTS`；同时捕获唯一约束错误映射 `WORD_EXISTS`。更新白名单字段，不动 SRS。
- 返回更新后的卡片。

#### `addContext(id, input)` / `removeContext(id, contextId)`

- `addContext`：校验 input 同 create 单语境；事务内找卡（不存在 `CARD_NOT_FOUND`）；`sourceType/sourceId/translation` 可选；去重同上；达到 20 条且新增 → `CONTEXT_LIMIT`；追加新数组后 `card.update({contexts: next}, {transaction})`；返回 `{card, contextAdded}`。
- `removeContext`：检查 `contextId` 非空字符串；事务内找卡；过滤 context；`id` 不存在 → `CONTEXT_NOT_FOUND`（不静默成功）；`card.update({contexts: next})`；返回卡片。移除语境不改变 SRS。

#### `remove(id)`

- 事务：`VocabularyReviewLog.destroy({where:{cardId:id}, transaction})`，再 `VocabularyCard.destroy({where:{id}, transaction})`；返回 `deletedCount > 0`。卡片不存在返回 `false`（不报错）；删除后不可撤销。

#### `list(params)`

- 参数：`query?`（字符串 trim ≤80，否则 `INVALID_INPUT`/`FIELD_TOO_LONG`）、`status?`（`all|new|learning|review`，默认 `all`）、`limit?`（整数 1–200，默认 50；非整数/越界 `INVALID_INPUT`）、`offset?`（整数 ≥0，默认 0）。
- `where`：status 条件；query 非空时用 SQLite `instr(lower(ifnull(field,'')), :q) > 0`（OR 三个字段 `word/translation/definition`；`q = query.normalize("NFC").replace(/[\u2018\u2019]/g,"'").toLowerCase()`），天然避免 LIKE `%`/`_` 通配注入。
- 排序：`updated_at DESC, created_at DESC, id ASC`；`findAndCountAll({where, limit, offset, order})`；返回 `{cards: rows.map(serializeCard), total: count}`。

#### `findByWord({word, language?})`

- 规范化 query（不抛错：非字符串/空白返回 `null`）；`language = toBaseLanguage(language ?? "en")`；按唯一键 `findOne`；返回卡片或 `null`。

#### `findDue({limit?, mode?})`

- 参数：`limit` 默认 50，整数 1–100；`mode` 默认 `recognize`，只接受 `recognize|spelling`。
- 数据查询：取 `status IN ('new','learning','review')` 全部候选的必要字段（含 `dueAt`；MVP 本地库预期规模小，避免为了 JS 遮词判断引入复杂 SQL JSON 过滤；若未来大数据量再物化 `is_spellable` 列）。`now = clock()`。
- `recognize`：过滤 `dueAt <= now`，按 `dueAt ASC, createdAt ASC, id ASC` 排序；`dueCount = 过滤后总数`；`cards = 前 limit 条`；`nextDueAt = min(dueAt > now)` 或 `null`。
- `spelling`：对候选构造 `prompt = buildSpellingPrompt(card)`；`spellable = isSpellable(prompt)`；只保留可拼写卡；再按相同规则拆分到期/未来：
  - `due = spellable.filter(dueAt <= now)` 排序；`dueCount = due.length`；`cards = due.slice(0, limit)`；
  - `nextDueAt = min(spellable with dueAt > now)`，没有则 `null`。
- 注意：不可拼写的到期卡不进入 spelling 队列；`stats.due` 仍统计所有到期卡，UI 据此区分「没有到期卡」与「到期卡不可拼写」。

#### `rate(id, grade, attemptId?)`

- 校验：`grade` 合法、`attemptId` 若提供须为字符串 1–64 字符（无控制字符）。
- 事务：
  1. `card = findByPk(id, {transaction})`；不存在 `CARD_NOT_FOUND`。
  2. 若 `attemptId` 存在：查 `VocabularyReviewLog.findOne({where:{cardId:id, attemptId}, transaction})`；存在 → 直接返回 `{card, canUndo:true}`，**不写卡、不写新日志**（幂等重放）。
  3. `prev = srsSnapshot(card)`；`now = clock()`；`next = scheduleNextReview(prev, grade, now)`。
  4. `card.update(srsFields(next), {transaction})`；`VocabularyReviewLog.create({cardId, grade, mode:"recognize", correct:null, attemptId: attemptId ?? null, reviewedAt: now, previousState: prev, nextState: next}, {transaction})`。
  5. 返回 `{card: serializeCard(card), canUndo: true}`。
- 唯一冲突（并发同 attemptId）：捕获后另开事务查已存在的 `(cardId, attemptId)` 日志并返回当前卡；不重复更新。非唯一冲突按 `DB_ERROR`。
- **实际实现补充**：主进程 handler 对所有写操作（`create/update/addContext/removeContext/remove/rate/submitSpelling/undoLastReview`）使用进程内单飞队列串行执行（`serializeWrite`），避免 SQLite 并发写触发 `SQLITE_BUSY`/嵌套事务错误；读操作不排队，队列失败不阻塞后续写入。并发同 attemptId 第二次请求在队列中等待第一个提交后读到已有日志并返回幂等结果。

#### `submitSpelling(id, answer, attemptId?)`

- 校验：answer 必须字符串；`answer.length > 80` → `INVALID_ANSWER`（不写日志）；`normalizeSpelling(answer) === ""` → `EMPTY_ANSWER`（不写日志）；attemptId 同上。
- 事务：
  1. 查卡，不存在 `CARD_NOT_FOUND`。
  2. attemptId 幂等重放：如已有日志 → 返回 `{card, correct: existing.correct === 1, canUndo:true}`，不再更新。
  3. `correct = normalizeSpelling(answer) === card.normalizedWord`；`grade = correct ? "good" : "again"`；`now = clock()`；`prev = snapshot(card)`；`next = scheduleNextReview(prev, grade, now)`。
  4. 更新卡片 SRS 字段；写日志 `{cardId, grade, mode:"spelling", correct: correct ? 1 : 0, attemptId, reviewedAt: now, previousState: prev, nextState: next}`。
  5. 返回 `{card, correct, canUndo:true}`。
- 注意：`normalizeSpelling(answer)` 与 `card.normalizedWord` 来自同一规则；判分不读 `word` 原始大小写。入口校验 `answer.length` 用原始字符串长度（含首尾空白），80 上限与输入框 `maxLength` 一致；81 字符即 `INVALID_ANSWER`。

#### `undoLastReview(id)`

- 校验 id 字符串；事务内 `findByPk`，卡片不存在 `CARD_NOT_FOUND`。
- 取最新日志：`findOne({where:{cardId:id}, order:[["reviewedAt","DESC"],[literal("rowid"),"DESC"]], transaction})`；无日志返回 `null`。
- 用 `log.previousState` 恢复卡片 SRS 字段（不改 word/字段/contexts）；`log.destroy({transaction})`；返回 `{card: serializeCard(updatedCard), undoneMode: log.mode}`。
- 两次评分后撤销：只删最新一条并恢复其前状态；再撤销才回到更早状态。并发撤销由事务串行化；UI 单飞防误触。

#### `stats()`

- `total = count(all)`；`new/learning/review = count(status=...)`；`due = count(status IN ..., dueAt <= now)`（全量到期，不按 mode 过滤）。返回数字。

### 5.4 主进程输入校验（`validate.ts`）

- 每个 handler 进入 service 前/内做 `isPlainObject`、字段类型、白名单键、长度检查；不依赖渲染层 `maxLength` 或 UI 校验。
- `id`/`contextId`：非空字符串且长度 ≤64；非 UUID 也不直接拼接 SQL（全部通过 Sequelize 参数化）；查不到即 `CARD_NOT_FOUND`/`CONTEXT_NOT_FOUND`。
- `attemptId`：`typeof === "string" && length >=1 && length <=64 && !/[\u0000-\u001f\u007f]/.test(...)`；否则 `INVALID_INPUT`。
- `contexts` 输入不得含原型污染键（只按白名单字段读取，拒绝 `__proto__/constructor/prototype` 等未知键）。
- 所有数据库查询使用 Sequelize 参数化查询；`literal` 仅用于固定的 `rowid` 排序，不拼接用户输入。

---

## 六、渲染层实现

### 6.1 页面状态模型（`use-vocabulary-cards.ts`）

```ts
type ReviewMode = "recognize" | "spelling";
type PageView = "review" | "list";

// state
mode: ReviewMode;                   // 从 user_settings 读取，默认 recognize
view: PageView;                     // 默认 review
stats: {total,due,new,learning,review};
queue: VocabularyCardType[];        // 当前模式 findDue 返回（前 50 张）
dueCount: number;
nextDueAt: number | null;
currentCardId: string | null;
recognizeSide: "front" | "back";
spellingPhase: "input" | "result";
spellingResult: { correct: boolean; card: VocabularyCardType; answer: string } | null;
lastRating: { cardId: string; mode: ReviewMode } | null; // 最近一次成功评分，驱动撤销按钮
submitting: boolean;                // 单飞锁
loading: boolean;
error: string | null;
```

关键不变量：
- **以 cardId 定位当前卡，不以数组下标定位**；每次评分/撤销后重新调用 `findDue`（或使用最新返回值），按 `currentCardId` 优先选择；不在旧队列上做 index 累积。
- 请求序号 `requestSeqRef`：切换模式/视图/评分/撤销时自增，旧异步响应若序号过期则丢弃；`submittingRef` 防止重复提交。
- 评分成功后的流程：
  - 认词：`rate(id, grade, attemptId)` → 记录 `lastRating={cardId:id, mode:"recognize"}` → 刷新 `stats` 与 `findDue(mode)` → 当前卡变为下一张（队列首）；若队列空则显示完成态与 `nextDueAt`，但保留撤销按钮。
  - 拼写：`submitSpelling(id, answer, attemptId)` → 记录 `lastRating` → **停留在 result 态展示结果**（不立即前进、不把当前卡切走）；按「下一张」/`Enter` 时再刷新队列并切到下一张；开启下一张输入时清空 `answer` 并自动聚焦输入框。
  - 撤销：`undoLastReview(lastRating.cardId)`；成功后将 `mode` 设为 `undoneMode`（若不同则更新设置并刷新），清空 `lastRating`，把恢复的卡片放到当前卡并回到对应初始态（认词正面 / 拼写输入且清空 answer）；若解锁后该卡已不在 `findDue`（例如它原本不是到期卡，正常 UI 不会发生），仍用返回 `card` 强行展示，保证撤销可见。撤销后刷新 `stats`。
- 模式切换：写 `userSettings.set(VOCABULARY_REVIEW_MODE, mode)`；清空 `lastRating`、`currentCardId`、结果态；重新 `findDue({mode})` 与 `stats`。
- 模式初始化：挂载时 `userSettings.get(VOCABULARY_REVIEW_MODE)`；值不是 `recognize|spelling` 时回退 `recognize`（不把非法值渲染成错误）。
- 视图切换：`review ↔ list`；列表维护自己的搜索/筛选/分页状态，互不清空页面数据。切回 review 时重新 `findDue(mode)`。

### 6.2 主页面 `pages/vocabulary.tsx`

- 顶栏：
  - 标题「生词本 / Vocabulary」（`vocabulary-page`）；
  - 模式分段切换（`vocabulary-mode-recognize` / `vocabulary-mode-spelling`，`aria-pressed` 或 Tabs 语义）；
  - 统计：新词/学习中/待复习/全部（`data-testid="vocabulary-stat-*"`）；「待复习」显示当前模式 `dueCount`，其余来自 `stats`；
  - 主按钮 `开始复习 (N)`（`vocabulary-start-review`，切回 review）、`添加生词`（`vocabulary-add-button`）、列表切换（`vocabulary-view-list` / `vocabulary-view-review`）。
- Review 区域（`view==="review"`）：
  - `loading` 首屏：加载指示；`error`：错误提示 + 重试按钮，不白屏。
  - `stats.total === 0`：空状态（`vocabulary-review-empty`）+ 说明 + 添加/去查词提示 + 添加按钮。
  - `dueCount === 0 && stats.total > 0`：
    - 若 `mode==="spelling" && stats.due > 0`（存在到期卡，但都不属于可拼写队列）：显示「到期卡片暂无可拼写提示」+ 提示补全释义/例句 +「切换到认词翻卡」按钮（`vocabulary-spelling-unspellable`）；若 `nextDueAt` 存在同时展示下一到期时间。
    - 否则显示完成态（`vocabulary-review-done`）：标题「今天已复习完」（或「本轮完成」），下一到期时间（`vocabulary-next-due`，无则显示「没有更多到期卡片」）；若 `lastRating` 存在显示撤销按钮。
  - `dueCount > 0 && currentCard`：
    - 进度文本（`vocabulary-review-progress`）：当前模式 + `剩余 {dueCount} 张`；
    - `mode==="recognize"` → `VocabularyReviewCard`；`mode==="spelling"` → `VocabularySpellingCard`。
  - 撤销按钮（`vocabulary-undo-button`）：`lastRating` 存在且非 `submitting` 时显示；位于卡片操作区/顶栏固定位置；点击调用撤销。
- List 区域（`view==="list"`）：`VocabularyCardList` 使用 `list({query,status,limit:50,offset})`；搜索输入防抖 250ms；状态筛选 Tabs：全部/新词/学习中/复习；加载更多/分页追加；空搜索结果显示空提示；行内编辑/删除。
- 添加/编辑弹窗：由页面持有 `dialogState = null | {mode:"create"} | {mode:"edit"; card}`；`VocabularyAddDialog` 保存成功后调用 `onSaved(card)` 刷新 stats、findDue（若当前 view=review）、列表（若 view=list）。

### 6.3 认词翻卡 `vocabulary-review-card.tsx`

Props：`card`、`side`、`onFlip`、`onRate(grade)`、`disabled`。使用原生风格（居中卡片、`ScrollArea`、`Button`、`Mark.js` 高亮同现有 `MeaningMemorizingCard` 的样式类）。

- 正面（`vocabulary-review-front`）：大号 `card.word` + 语境列表（用 `LookupText` 渲染：按 Unicode 字母分词为 `data-lookup-word` span，保留 `Mark.js` 高亮目标词，不使用 `dangerouslySetInnerHTML`）；点击任意英文单词调用 `EnjoyApp.lookup(word, context.slice(0,2000), {x,y})` 打开全局查词弹窗（内含「加入生词本」三态按钮）；点击查词不触发翻面或评分；底部「翻面」按钮 `vocabulary-flip-button`（点击/`Space`）。
- 背面（`vocabulary-review-back`）：单词、词性、音标（若存在，显示 `/.../`）、中文释义、英文释义（`LookupText`，点击单词以释义为该词的 context 查词/加入）；全部语境原文（`LookupText`，`context` 为该例句）+ 可选 `context.translation`；词组搭配/派生/近义列表；底部评分按钮 `vocabulary-grade-again/hard/good`，文案忘记/模糊/记得；禁用态 `disabled || submitting`。
- 拼写检测卡片（`vocabulary-spelling-card.tsx`）**不启用**点击查词，避免用户从弹窗看到被遮罩的目标单词。
- 头部/卡内可显示 `contextCount`、到期状态（不必须）。
- 翻面切换时重置滚动位置（可选）。

### 6.4 拼写检测 `vocabulary-spelling-card.tsx`

Props：`card`、`phase`、`result`、`answer`、`onAnswerChange`、`onSubmit`、`onNext`、`onUndo`、`disabled`。组件内部用 `useMemo(() => buildSpellingPrompt(card), [card])` 生成提示。

- `phase === "input"`：
  - 提示区 `vocabulary-spelling-prompt`：`translation`（若有，大号，`vocabulary-spelling-translation`）、`definition`（`vocabulary-spelling-definition`）、`examples` 列表（`vocabulary-spelling-examples`，每条内联 `Mark` 或纯文本展示 `____`）。**不渲染 `card.word` 与 `card.phonetic`**（DOM 文本中也不得出现，测试会检查）。
  - 输入框 `vocabulary-spelling-input`：受控 `value=answer`；`autoFocus`（card 变化/撤销/进入 input 时 focus）；`autoCapitalize="off"` `autoCorrect="off"` `spellCheck={false}` `autoComplete="off"` `maxLength={80}`；`onKeyDown` 处理 `Enter`：
    - 若 `e.nativeEvent.isComposing || e.keyCode === 229` → return；
    - 阻止默认；`trim` 后为空时本地设置 `emptyError` 并不调用 API（真实服务端也校验）；否则 `onSubmit(answer)`。
    - `keydown` 内 `e.stopPropagation()` 防止页面级快捷键处理（输入阶段本来也会过滤）。
  - 「检查」按钮 `vocabulary-spelling-submit`：`disabled={disabled || answer.trim()===""}`；空提交时显示内联错误 `vocabulary-spelling-empty-error`（`role=alert`）且不写日志；输入法组合中点击提交按钮也需防误触（检查 `composingRef` 或 `isComposing`）。
  - `onCompositionStart/End` 维护 composing ref（可选；`e.nativeEvent.isComposing` 通常足够，双保险）。
- `phase === "result"`：
  - 输入框转为 `readOnly`、失焦（`inputRef.current?.blur()` 已在进入 result 时调用），不渲染「检查」可点状态；显示结果区 `vocabulary-spelling-result`：
    - 正确：`vocabulary-spelling-feedback[data-result="correct"]` 文本「拼写正确」；展示 `card.word` 与音标（`vocabulary-spelling-expected`）；绿色语义样式；
    - 错误：`[data-result="wrong"]` 文本「拼写错误」；展示用户输入原文（`answer.trim()`）与期望词 `card.word`；`vocabulary-spelling-diff` 用 `diffSpelling(answer, card.word)` 渲染逐字符差异（`missing/extra/wrong` 分别用不同样式和可读 label；纯文本渲染）；同时显示正确答案与音标。
    - 结果区高度可滚动，长释义场景下不溢出。
  - 「下一张」按钮 `vocabulary-spelling-next`；`Enter`（焦点不在输入框/非 composing）触发 `onNext`；`U` 或「撤销」按钮触发 `onUndo`（仅当 `lastRating` 属于本卡且非提交中）。
  - 结果区 `aria-live="polite"`。
- 结果态回到 input 态（撤销/切卡）：清空 `answer`、`spellingResult`、`emptyError`；下一次渲染聚焦输入框。

### 6.5 添加/编辑弹窗 `vocabulary-add-dialog.tsx`

- 使用现有 `Dialog` 组件；`vocabulary-add-dialog`；标题 新增生词/编辑生词；字段：
  - 单词 `vocabulary-field-word`（必填，maxLength 80；编辑时允许改名）；
  - 音标 `vocabulary-field-phonetic`（maxLength 120）；
  - 词性 `vocabulary-field-pos`（maxLength 60）；
  - 中文释义 `vocabulary-field-translation`（Textarea 2 行，maxLength 1000，按词性分行如 `n. …\nv. …`）；
  - 英文释义 `vocabulary-field-definition`（Textarea，maxLength 4000）；
  - 词组搭配 `vocabulary-field-phrases`、派生 `vocabulary-field-derivatives`、近义 `vocabulary-field-synonyms`（Textarea，每行一条，每条 ≤300、最多 20 条）；
  - 新增语境 `vocabulary-field-context`（Textarea，maxLength 2000；新增模式作为首个语境，编辑模式作为追加语境）与例句翻译 `vocabulary-field-context-translation`（Textarea，maxLength 1000）；
  - 编辑模式语境列表 `vocabulary-context-item[data-context-id]`，每项删除按钮 `vocabulary-context-remove`（调用 `removeContext`，成功后更新本地 card；不影响表单尚未保存的字段）。
- 本地词典预填（仅创建、或编辑时用户**修改了 word** 后触发；初始打开编辑弹窗不自动改字段）：
  - 输入 `word` 变化后 300ms 防抖；用递增 `lookupSeq` 丢弃过期结果；调用 `EnjoyApp.vocabularyCards.lookupLocal(word.trim())`（只读本地 IPC，不联网）；仅当当前 word 仍匹配时应用；
  - `lookupLocal`（`src/main/vocabulary/enrich.ts`）在主进程合并：内置 `camdict`（音标去重、全部词性、全部英文释义/例句）+ 本地已安装 preset 词典 SQLite（优先 `ccalecd`、`ldoce5`；用 cheerio 解析 LDOCE5++）：按词条 POS 提取 `.Sense > .DEF .cn_txt` 并切分去重为按词性分组的中文释义（形如 `n. …\nv. …`）；提取 `.EXAMPLE .english` 全文及其 `.cn_txt` 翻译并综合评分选出一条完整例句；提取 `.Section .Collocate` 与 `.ColloExa` 的词组搭配（要求包含目标词且带中文）；由词缀/词干规则生成候选并校验本地词典存在，返回派生词及中文释义；合并 `.SYN` 与 `.Thesref → bword://…` 目标词条的 `.ThesBox .Exponent .EXP` 得到近义；返回 `{word,phonetic,pos,translation,definition,examples,example,exampleTranslation,phrases,derivatives,synonyms,sources}`；查词结果 LRU 缓存；无中文词典时 `translation` 为 `null`；
  - 映射填入：`phonetic`（最多 2 个变体用 ` / ` 连接）、`pos`（去重类型 ` / `）、`translation`（按词性分组，Textarea 2 行展示）、`definition`（英文 `; ` 连接，camdict 缺失时用本地词典英文释义兜底）、`newContext` 与 `newContextTranslation`（创建模式或卡片无语境时填入评分最高的完整例句及其中文翻译）、`phrases/derivatives/synonyms`（每行一条）；仅填入当前仍为空的字段，不覆盖用户已输入内容；显示 `vocabulary-prefill-hint`「已从本地词典补全（仍可修改）」；查不到/异常静默不阻塞；不 toast 错误；
  - 换词时清理未被用户修改过的自动填充值（`autoFilledRef` 记录自动填入值，仅当当前值仍等于自动值才清空），防止残留上一个词的音标/释义/例句；用户手动改过的字段保留。
  - 查词弹窗/媒体面板的 `AddToVocabularyButton` 同样先使用已加载 AI 释义，缺失字段再调用 `lookupLocal` 补齐（含中文释义）；不覆盖 AI 已给内容。
- 保存：
  - 本地预检：word trim 非空，所有 `maxLength` 长度；不通过显示 `vocabulary-form-error` 并保持弹窗与输入不丢；
  - 创建：`create({word, phonetic, pos, translation, definition, details: {phrases, derivatives, synonyms}, language: toBaseLanguage(learningLanguage), contexts: contextTrim ? [{text, translation: contextTranslation || null, sourceType?, sourceId?}] : []})`；返回 toast：`created` → 已添加；`!created && contextAdded` → 已存在，已添加新语境；`!created && !contextAdded` → 已存在，已在该语境中（无语境时 → 已存在）。
  - 编辑：先 `update(id, {word,phonetic,pos,translation,definition,details})`；若 `newContext` 非空再 `addContext(id,{text:newContext, translation: newContextTranslation || null})`；全部成功关闭并 `onSaved`；任何一步失败显示错误（`WORD_EXISTS` 映射「单词已存在」并保留原名文本与弹窗；`FIELD_TOO_LONG` 等映射错误）不丢输入；
  - 提交中禁用保存/取消按钮防重；`Enter` 在输入框内不提交（按钮点击或显式快捷键；避免误提交）。
- 删除卡片在列表行点击删除后弹出确认 Dialog（`vocabulary-delete-confirm` / `vocabulary-delete-cancel`），确认后 `remove(id)`，从当前列表/队列移除并刷新 stats；失败保留卡片并 toast。

### 6.6 列表 `vocabulary-card-list.tsx`

- 顶部搜索 `vocabulary-search`（placeholder「搜索单词/释义」，防抖 250ms）；状态筛选 `vocabulary-status-filter` 按钮/Tabs `data-status=all|new|learning|review`；列表 `vocabulary-list`。
- 每行 `vocabulary-row` 带 `data-id`、`data-word`（normalized）：
  - 单词、中文释义摘要（CSS truncate）、语境数 `contextCount`、状态徽标（新词/学习中/复习）、下次到期格式化（`formatDueAt(dueAt, Date.now())`）；
  - 若拼写模式下不可拼写（`!isSpellable(buildSpellingPrompt(card))`）显示提示 `vocabulary-row-spellable-hint`「补全释义或例句后可拼写检测」；
  - 操作：编辑 `vocabulary-row-edit`、删除 `vocabulary-row-delete`；
  - 分页/加载更多：`limit=50`, `offset` 递增；`total > loaded.length` 显示 `vocabulary-load-more`；搜索/筛选变化重置 offset=0 并清旧列表。
- 空态：无生词显示引导；搜索无结果显示「无匹配结果」；错误显示可重试。

### 6.7 查词弹窗 / 媒体字幕翻译面板 `AddToVocabularyButton`

- 放在 `LookupWidget` 头部标题右侧（`DictSelect` 左侧或下方），传入 `word={selected.word}`、`context={selected.context ?? ""}`、`sourceType`、`sourceId`、`lookupHint`。
- **媒体右侧翻译面板（补充）**：`MediaCaptionTranslation` 的 `SelectedWords` 选中字幕单词/短语后，在 `DictSelect` 同列下方渲染同一 `AddToVocabularyButton`；传入 `word`（所选词拼接）、`context={caption.text}`、`sourceId={transcription.targetId}`、`sourceType={transcription.targetType}`，语言取 `toBaseLanguage(learningLanguage)`；`AiLookupResult` 的 `onResult` 快照按当前 `word` 匹配传给 `lookupHint`。该面板覆盖音频与视频共用右侧栏。
- 状态：`existingCard: VocabularyCardType | null | undefined`（undefined 加载中）、`busy`、`hint`。
  - 以 `word` 规范化后的 key 为依赖调用 `findByWord({word, language: toBaseLanguage(learningLanguage)})`（只读本地；空 word 不请求）；切换查词词条时取消/标记旧请求（requestId）。
  - 用 `normalizeContextText(context)` 与 `existingCard.contexts` 比较：
    - 未找到卡：按钮 `data-state="not-added"`，文案「加入生词本」；点击：
      1. 组合 hints：优先 `lookupHint`（仅当 `lookupHint.word` 与当前 selected.word 一致且字段非空）；空字段用 `await EnjoyApp.camdict.lookup(word)` 映射补齐（本地）；`translation` 只来自 AI hint，不自造；
      2. 调 `create({word, translation, phonetic, pos, definition, language: toBaseLanguage(learningLanguage), contexts: context.trim() ? [{text:context, sourceType, sourceId}] : []})`；
      3. 成功后 `setExistingCard(card)`，toast 按 created/contextAdded 文案；按钮变已加入状态。
    - 已找到卡且 context 非空且未收录该语境：`data-state="add-context"`，文案「添加语境」；点击 `addContext(existing.id, {text:context, sourceType, sourceId})` → 更新卡、toast、按钮变已加入。
    - 已找到卡且（context 为空或已收录）：`data-state="added"`，文案「已在生词本」，**点击不删除**；可给轻提示/禁用态；不在这里提供编辑/删除（删除只在生词本列表）。
- AI 提示来源：
  - `AiLookupResult` 增加可选 `onResult?: (lookup: LookupType | null) => void`；在设置 `result` 时同步回调（包括从缓存/API 成功、清空时 `null`）；`LookupWidget` 持有 `aiHint: {word: string; lookup: LookupType} | null`，`lookup.word === selected.word` 时才作为 `lookupHint`；切换词条/`DictSelect` 变化时清空不匹配提示。
  - `AddToVocabularyButton` 自身不调用 `webApi`、`useAiCommand`、不主动请求 AI；查词弹窗原有行为不变；AI 请求失败时按钮仍可通过 camdict 本地补全并保存。
- 按钮 `data-testid="lookup-add-vocabulary-button"`，带 `data-state`；加载/提交中禁用并显示 spinner。

### 6.8 键盘与焦点

- 页面级唯一 `keydown` 监听（`window` 或页面根，`useEffect` 绑定/清理），仅当 `view === "review"`、无弹窗打开（`addDialogOpen === false`，且 `document.querySelector('[role="dialog"]') === null`）、且事件目标不是输入类元素时响应：
  - 忽略：`e.defaultPrevented`、`e.repeat`、`e.isComposing || e.keyCode === 229`、`e.ctrlKey || e.metaKey || e.altKey`、内容可编辑元素、`input/textarea/select`。
  - 认词模式：
    - `Space`（`e.code === "Space"` 或 `e.key === " "`）：`preventDefault()`；若 `side==="front"` 翻到背面，若背面则翻回正面；`submitting` 时忽略。
    - `1/2/3`（`e.key`）：仅 `side==="back"` 且非 `submitting` 时 `preventDefault()` 并调用 `rate(again|hard|good)`；正面忽略（不评分）。
    - `U/u`：`lastRating` 存在且非 `submitting` 时 `preventDefault()` 并调用撤销。
  - 拼写模式：
    - 输入阶段：输入框聚焦时页面监听因 typing target 全部忽略；`Space/U/1/2/3` 为普通输入字符；`Enter` 由输入框自身处理提交。
    - 结果阶段：进入结果时 `inputRef.current?.blur()` 并把焦点移出输入框；页面监听处理 `Enter` → `onNext`（`preventDefault`），`U/u` → 撤销（若 `lastRating` 存在），`Space/1/2/3` 无操作；结果态「下一张」按钮若获焦，`blur` 后再处理，避免 Enter 双重触发。
  - 所有点击评分/翻面/提交/下一张按钮后，若按钮仍聚焦则 `blur()`；避免后续 `Space` 再次触发按钮点击。
- 输入法测试：`isComposing` 期间 `Enter` 在输入框 `onKeyDown` 与全局监听都不触发提交/下一张。
- 不使用 `useHotkeys` 注册 `Space/1/2/3/U`，避免与全局热键 provider 的 `Space`（PlayOrPause）等冲突；现有 `A/P/N/R/C` 默认配置不改。

### 6.9 模式设置与 i18n

- `UserSettingKeyEnum.VOCABULARY_REVIEW_MODE = "vocabulary_review_mode"`；读取使用 `EnjoyApp.userSettings.get(...)`；写入 `set(...)`；值仅 `recognize` / `spelling`；不存在或非法按 `recognize`。
- `formatDueAt(ms, now)`（`renderer/lib/vocabulary.ts`）：
  - `ms <= now` → `现在到期`；`< 1 小时` → `{n} 分钟后`；`< 24 小时` → `{n} 小时后`；`< 30 天` → `{n} 天后`；否则本地日期 `new Date(ms).toLocaleDateString()`；用 `Intl.RelativeTimeFormat` 或 i18n 模板（中英同步）。不修改存储值。
- 文案：所有新增文案加入 `enjoy/src/i18n/zh-CN.json` 与 `enjoy/src/i18n/en.json`，键前缀 `vocab.`（如 `vocab.title`、`vocab.modes.recognize`、`vocab.modes.spelling`、`vocab.actions.add`、`vocab.actions.startReview`、`vocab.actions.undo`、`vocab.grades.again/hard/good`、`vocab.spelling.correct/wrong/check/next/placeholder/emptyAnswer`、`vocab.list.*`、`vocab.dialog.*`、`vocab.lookup.add/addContext/added`、`vocab.errors.<CODE>`）；禁止在组件硬编码中文；新增单测/脚本检查两个 JSON 中 `vocab.*` 键集合一致。

---

## 七、离线、安全、并发与边界

| 主题 | 实现要求 | 验证方式 |
|---|---|---|
| 离线 | 生词页所有读写全走本地 IPC/SQLite；查词加入按钮只调本地 camdict；AI 结果仅复用已加载快照，不主动请求 | 死端口 E2E；请求计数 |
| localStorage | 不存词卡/复习状态/设置（模式存 `user_settings`）；不在 `localStorage` 写词卡数据 | E2E 对比 localStorage 无新增词卡相关键/值 |
| XSS/注入 | 全部用户文本用 React 文本节点；不用 `dangerouslySetInnerHTML`；`Mark.js` 仅处理文本高亮；SQL 全部参数化；查询用 `instr` 非 LIKE 拼接 | 代码审查 + 输入 `<img onerror>` 等纯文本断言 |
| 长度/类型 | UI `maxLength` + 主进程二次校验；数组最多 20；长字段拒绝不截断 | API 边界用例（80/81、20/21 等） |
| 并发/幂等 | 列表/统计用请求序号；提交用 `submittingRef` 单飞；服务端唯一索引 + `attemptId` 幂等 + 唯一冲突重试；`rate`/`submitSpelling` 事务原子更新卡+日志；删除同事务清日志 | 并发 Promise 测试、双击 UI 测试、日志数断言 |
| 时间 | 所有计算用 UTC epoch ms（`Date.now()`）；不依赖本地零点/DST；`dueAt` 整数 | 边界单测、DB 时间窗口断言、时区说明 |
| 数据损坏 | `contexts` 非数组回退 `[]`；未知 `language` 规范化失败返回 `INVALID_INPUT`；迁移失败由现有 `db.connect` 关闭连接并抛错（备份已生成） | 迁移 Gate、API 非法输入用例 |
| 焦点/输入法 | 输入类元素过滤 + composing 检查 + 按钮后 `blur` + 输入阶段快捷键禁用 | UI 键盘/IME 用例 |
| 多用户 | 每用户独立 DB；不跨库/不共享缓存；`ProtectedPage` 初始化后才加载 | 迁移 Gate 两用户副本；DB 路径隔离 |

---

## 八、构建、打包与部署影响

- 仅修改 main/preload/renderer/shared 与 i18n；worker、模型、`forge.config.js` 的 `extraResources` 不变。
- 构建沿用基线流程：
  1. 清 `.vite`，用现有 Forge Vite 插件重新打包 main/preload/renderer（`ENJOY_FORGE_OUT_DIR` 指向短 ASCII 路径，例如 `<build-output>`，避免中文路径/旧输出锁）；
  2. 不重建 `engclaw-worker` 与模型；打包后校验 `resources/engclaw-worker/worker.cjs` 哈希与基线一致；
  3. 复制/更新 Inno Setup 脚本（新输出目录、版本标识），生成新安装包；测试安装用 `/DIR=C:/e079-vocab-installed` 隔离目录，不覆盖冻结基线或官方 0.7.9；正式安装包保持按用户、侧并安装；
  4. 校验 `app.asar` 内含新迁移、模型、handler、shared 模块和新页面代码；记录 SHA256、安装包大小（预期增量仅代码/资源，不增加模型/原生依赖）。
- 新基线产物目录建议：`releases/engclaw-vocab-baseline-<date>/`，包含安装包、源码快照、`BASELINE.json`、`SHA256SUMS.txt`、`RELEASE_NOTES.md`、本文档与测试报告；旧的 `engclaw-baseline-2026-12-16` 保持只读不动。

---

## 九、测试与端到端验收总则

### 9.1 环境与夹具

- 测试根目录：`<test-root>/`（ASCII、短路径）；**不得**使用真实用户的 `Documents/EnjoyLibrary` 或 `engclaw-baseline-2026-12-16` 目录。
- 初始夹具：
  - 从现有隔离测试夹具 `<fixture-root>` 复制 `userData` 与 `EnjoyLibrary` 到 `<test-root>/template/`（复制而非链接真实数据；仅测试账号副本）；
  - 每个测试组使用新的 `userData` 与 Chromium `--user-data-dir`；DB 文件位于 `.../EnjoyLibrary/EnjoyLibrary/<userId>/enjoy_database.sqlite`。
- 启动环境变量（与基线 E2E 一致）：

```
SETTINGS_PATH=<test-root>/<run>/userData
LIBRARY_PATH=<test-root>/<run>/EnjoyLibrary/EnjoyLibrary
WEB_API_URL=http://127.0.0.1:9
WS_URL=ws://127.0.0.1:9
--user-data-dir=<test-root>/<run>/chromium
```

- 启动方式：`playwright-core` `_electron.launch({executablePath, args, env, timeout: 60000})`；等待离开 `#/landing` 且 `window.__ENJOY_APP__` 可用；再 `page.evaluate(() => window.location.hash = "#/vocabulary")`（或点击侧边栏「生词本」）。
- 数据库断言：测试进程用 `node_modules/sqlite3` 只读打开上述 DB（写操作如模拟时间到期用 `PRAGMA busy_timeout=5000` 且仅在应用空闲/路由外时执行）；每次关键动作后查询 `vocabulary_cards`、`vocabulary_review_logs` 验证。
- 时间断言：动作前后记录 `t0=Date.now()`、`t1=Date.now()`；`due_at` 必须落在 `[t0 + delta - 5000, t1 + delta + 5000]`（10 分钟 = `600000`，天数 = `n*86400000`），允许 5 秒操作耗时误差。
- 网络监控：`page.on("request", ...)` 记录 `/api/` 与 ws 请求；导航到 `/vocabulary` 并完成首屏后开始计数；每个用例记录操作前/后计数差。默认词典固定为 Cambridge（或在打开查词前通过 DictSelect 选到 Cambridge），避免既有 AI 查词逻辑造成无关请求；另设 AI 离线兜底用例验证加入动作不依赖网络。
- 控制台/异常：监听 `pageerror`；用例期间不得有未捕获异常；新功能触发的 `console.error` 视为失败（应用启动时既有的离线网络失败日志不在本判定内，按时间/来源过滤）。
- 测试辅助：`freshRun()` 复制模板；`dbAll(sql)` 查询；`dbRow(word)` 取卡；`logs(cardId)` 取日志；`waitToast(text)`；`expectNear(actual, basePlusDelta, 5000)`；`api()` 为 `window.__ENJOY_APP__.vocabularyCards` 的封装。

### 9.2 DOM / 测试 ID 契约

实现必须提供以下稳定属性（`data-testid`，必要时附 `data-*` 状态），E2E 依赖它们而不是文案或 CSS 类：

| 区域 | 测试标识 |
|---|---|
| 页面/模式 | `vocabulary-page`、`vocabulary-mode-recognize`、`vocabulary-mode-spelling`、`vocabulary-start-review`、`vocabulary-view-list`、`vocabulary-view-review`、`vocabulary-add-button` |
| 统计/进度 | `vocabulary-stat-total/new/learning/review/due`、`vocabulary-review-progress` |
| 认词卡 | `vocabulary-review-card`、`vocabulary-review-front`、`vocabulary-review-back`、`vocabulary-flip-button`、`vocabulary-grade-again/hard/good`、`vocabulary-undo-button` |
| 空/完成态 | `vocabulary-review-empty`、`vocabulary-review-done`、`vocabulary-next-due`、`vocabulary-spelling-unspellable` |
| 拼写卡 | `vocabulary-spelling-card`、`vocabulary-spelling-prompt`、`vocabulary-spelling-translation/-definition/-examples`、`vocabulary-spelling-input`、`vocabulary-spelling-submit`、`vocabulary-spelling-empty-error`、`vocabulary-spelling-result`、`vocabulary-spelling-feedback[data-result]`、`vocabulary-spelling-expected`、`vocabulary-spelling-diff`、`vocabulary-spelling-next` |
| 添加/编辑 | `vocabulary-add-dialog`、`vocabulary-field-word/-phonetic/-pos/-translation/-definition/-context`、`vocabulary-prefill-hint`、`vocabulary-save-button`、`vocabulary-cancel-button`、`vocabulary-form-error`、`vocabulary-context-item[data-context-id]`、`vocabulary-context-remove` |
| 列表 | `vocabulary-list`、`vocabulary-search`、`vocabulary-status-filter[data-status]`、`vocabulary-row[data-id][data-word]`、`vocabulary-row-translation/-status/-context-count/-spellable-hint`、`vocabulary-row-edit/-delete`、`vocabulary-delete-confirm/-cancel`、`vocabulary-load-more` |
| 查词弹窗 | `lookup-add-vocabulary-button[data-state="not-added\|add-context\|added"]` |

---

## 十、Gate V0：迁移与基线前置验收（先于业务开发）

| ID | 操作 | 通过条件 |
|---|---|---|
| V0-01 | 在 `<test-root>/template` 的两份真实用户库副本（`user-a`、`user-b`）上记录 `sqlite_master` 表/索引列表、各旧表行数（`recordings`、`transcriptions`、`segments`、`pronunciation_assessments`、`engclaw_assessments`、`user_settings` 等）与数据哈希 | 基线记录保存到 `tests/vocabulary/report/v0-before.json` |
| V0-02 | 用测试配置离线启动打包应用连接副本；等待 DB 初始化完成 | `userData/backup/enjoy_database.sqlite.<timestamp>` 新备份生成；`SequelizeMeta` 含 `1733000000000-create-vocabulary-cards.js`；两新表存在且列/索引与 3.1 一致 |
| V0-03 | 对比 V0-01 的旧表行数与哈希 | 所有旧表行数/内容哈希完全一致；0 行丢失 |
| V0-04 | 关闭后再次启动同副本；检查迁移与数据 | 不重复建表、不重复迁移、旧表不变、无报错；空库上重启后两新表仍为空 |
| V0-05 | 在副本上执行迁移 `down` 后再 `up`（测试脚本直接用 Sequelize queryInterface 执行迁移文件） | `down` 只删除两新表与索引，旧表不变；`up` 重新建表成功；数据可正常写入读取 |
| V0-06 | 约束校验：直接 SQL 插入同 `(language, normalized_word)` / 同 `(card_id, attempt_id)` 非空 / 多条 `(card_id, NULL)` 日志 | 前三者违反唯一约束失败；多条 NULL `attempt_id` 允许 |
| V0-07 | 离线调用 `window.__ENJOY_APP__.camdict.lookup("independent")` 与打开默认 Cambridge 查词弹窗 | 返回音标/词性/英文释义；弹窗不依赖外网；耗时正常无异常；此步为后续拼写预填与查词按钮基线 |

**Gate V0 通过条件**：V0-01…V0-07 全部通过；任一旧表数据变化或备份缺失即阻断后续开发。

---

## 十一、Gate V1：纯函数与 API/事务验收

### 11.1 纯函数单测（固定夹具，不依赖 Electron）

执行方式建议：`tests/vocabulary/build-tests.mjs` 用现有 `esbuild` 将 `src/shared/vocabulary/index.ts` 打成 CJS，`node --test tests/vocabulary/unit.test.mjs`。

| 用例组 | 必测断言 |
|---|---|
| 规范化 | `normalizeWord("  Look   Forward\tTO ")` → 展示 `Look Forward TO`（内部空白折叠）、normalized `look forward to`；`Independent`→`independent`；`don’t`→`don't`；NFC 组合字符归一；中文词支持；空/非字符串 → `INVALID_WORD`；80 字符合法、81 → `FIELD_TOO_LONG`；`toBaseLanguage("en-US")="en"`、`"zh_CN"="zh"`、非法 → 错误 |
| 拼写比对 | `normalizeSpelling("  Independent  ") === "independent"`；`Look   forward  to` 与 `look forward to` 相等；`don’t` 与 `don't` 相等；`independent.` 不相等；`independant` 不相等；80 字符输入合法 |
| SRS 全表 | 对 `new/learning/review × again/hard/good` 9 种组合逐一断言 `status/intervalDays/ease/dueAt/reps/lapses/lastGrade/lastReviewedAt`：new/learning 三档 → learning 10min/EF-0.2/lapses+1、review 1d/EF-0.15、review 3d/EF 不变；review 三档 → learning 10min/EF-0.2/lapses+1、`max(1,round(I*1.2))`/EF-0.15、`min(365,max(1,round(I*EF)))`/EF 不变；`I=300,EF=2.5,good → 365`；`EF` 连续 again 最终 clamp 1.3；`EF` 不超过 2.8；`reps` 每次 +1；`I=1, hard=1`；`I=365, good=365`；非法 grade/状态/now → 错误；`dueAt` 为整数 |
| 遮词/提示 | `independent` 在 `Independent` 遮罩、`independently` 不遮；`look forward to` 遮罩多空格/大小写变体；`buildSpellingPrompt` 不含 `word/phonetic` 字段；`translation` 若包含目标词也遮罩；`definition` 仅 `"independent"` → 遮罩后无可用文字被丢弃；仅中文释义可拼写；仅英文释义可拼写；仅例句可拼写；最多 3 条例句；空提示 `isSpellable=false`；纯标点/纯下划线文本视为不可用；`<img onerror=...>` 作为普通文本保留不执行 |
| 差异 | `diffSpelling("independant","independent")` 覆盖两输入且输出确定；缺失/多余/替换/相等四类；空输入对 expected 输出全 missing；transposition 产生确定的编辑脚本；长度 80 内不抛错、无指数退化 |

### 11.2 API / Handler / 事务集成（在隔离用户库上通过 preload 调用）

测试建议放在 Electron 测试页 `page.evaluate` 中调用 `window.__ENJOY_APP__.vocabularyCards.*`，并用 sqlite3 读取 DB；或抽出无 Electron 依赖的 service 在 Node 中跑（二选一，但下列断言必须全部覆盖）：

| 用例组 | 必测断言 |
|---|---|
| `create` | 新词带语境 → `{created:true, contextAdded:true}`，DB 行字段：`status=new,ease=2.5,interval_days=0,reps=0,lapses=0,due_at≈now,language` 正确、context id 为 UUID、createdAt 数值；新词无语境 → `contextAdded:false`；同词不同大小写/弯撇号/空白 → 同一 `(language, normalized_word)` 唯一行，重复同语境 `created:false,contextAdded:false`，新语境追加 `true` 且原卡 SRS 字段不变；空字段被输入补齐、已有非空字段不被覆盖；同一用户不同 language 同词分卡；同语言同词并发 `Promise.all` → 仅 1 行；超过 20 语境 → `CONTEXT_LIMIT`；超长字段 → `FIELD_TOO_LONG` 且不建行；缺 word/非法 contexts/未知字段 → `INVALID_WORD`/`INVALID_INPUT` |
| `addContext/removeContext` | 追加/去重/上限语义同 create；`removeContext` 删除指定 id 后其余保留、`contexts` 长度-1，未知 id → `CONTEXT_NOT_FOUND`，卡不存在 → `CARD_NOT_FOUND`；增删语境不改 SRS 字段与 `reps` |
| `update` | 改各字段生效；空字符串清空为 null（word 除外）；改 word 重算 `normalized_word`；改为已有词 → `WORD_EXISTS` 且原 word/字段保持；patch 传 `status/ease/dueAt/reps` → `INVALID_INPUT` 且不生效；卡不存在 → `CARD_NOT_FOUND`；长字段拒绝不部分更新 |
| `get/findByWord/list` | `findByWord` 大小写/空白/弯撇号命中，未知/空返回 null；`list` 默认 limit 50、按 `updated_at` 倒序；`status` 筛选正确；`query` 匹配 word/translation/definition（大小写不敏感，`instr` 下 `%`/`_` 作为普通字符，不变成通配符）；`limit/offset/total` 分页无重复无遗漏；非法分页/状态 → `INVALID_INPUT` |
| `findDue` | 空库 `{cards:[],dueCount:0,nextDueAt:null}`；混合 new/learning/review 与未来/到期卡：只返回 `due_at <= now`，顺序 `dueAt ASC, createdAt ASC`；`limit` 截断但 `dueCount` 为总数；`nextDueAt` 为最近未来到期；`mode:spelling` 排除 `isSpellable=false` 的卡（含 only-word 卡、仅重复单词的 definition 卡、空白字段卡），`dueCount/nextDueAt` 按可拼写集合计算；`recognize` 包含全部到期卡；非法 mode/limit → 错误 |
| `rate` | 非法 grade → `INVALID_GRADE`；不存在 → `CARD_NOT_FOUND`；成功返回 card 与 `canUndo:true`，DB 状态与 SRS 表一致，日志 1 条 `{mode:"recognize",correct:null,grade,attempt_id}`，`previous_state/next_state` 字段完整；同 `attemptId` 连续/并发两次 → 仅 1 条日志、`reps` 只 +1、状态只推进一次，返回 `canUndo:true`；不同 `attemptId` 两次 → 2 条日志且状态连续推进；无 attemptId 两次 → 2 条日志（兼容 API 调用） |
| `submitSpelling` | 不存在卡 → `CARD_NOT_FOUND`；空串/纯空白 → `EMPTY_ANSWER`；81 字符 → `INVALID_ANSWER`；非字符串 → `INVALID_INPUT`；以上均不写日志、不改卡；拼对（含大小写/空白/弯撇号变体）→ `correct:true`、日志 `mode:"spelling",correct:1,grade:"good"`、新词 `review/3 天`；拼错 → `correct:false`、日志 `correct:0,grade:"again"`、`learning/+10 分钟/ease-0.2/lapses+1`；日志中不存在原始错误拼写字符串；同 attemptId 并发双击 → 仅 1 条日志且两次返回 `correct` 一致；attemptId 缺失/超 64 字符 → 不写日志 |
| `undoLastReview` | 无日志 → `null`；一次评分后撤销 → 卡片全部 SRS 字段精确等于 `previous_state`，日志删除，返回 `undoneMode`；连续两次评分（间隔同毫秒内快速调用也要验证）→ 第一次撤销去掉第二条日志并恢复第一条之后状态，第二次撤销去掉第一条并恢复最初状态；认词与拼写混合评分后撤销 `undoneMode` 正确；不存在卡 → `CARD_NOT_FOUND`；撤销后 `rate/submitSpelling` 可重新评分并生成新日志 |
| `remove` | 删除卡同时 logs 清零（同事务），返回 true；再次调用返回 false；不影响其他卡与其日志；数据库事务内异常（可用测试模拟非法状态）时不留下半删除状态 |
| `stats` | 与列表/DB 行数一致：`total/new/learning/review/due` 正确；`due` 为全量到期数（不随 spelling 过滤变化）；评分/撤销/删除后数值同步变化 |
| 错误与健壮性 | 对每个 API 传 `null/undefined/数字/数组/对象` 等非法参数：返回 `ok:false` 的 `{code,message}`，无未处理 Promise rejection，主进程不崩溃，后续合法调用仍成功；错误响应不含 SQL/堆栈路径；确认所有新通道在 `db.disconnect`/重连后不重复注册（调用不报 `Attempted to register a second handler`） |

**Gate V1 通过条件**：单测与集成用例全部通过；覆盖率目标：`shared/vocabulary` 语句/分支 100%（未覆盖分支需书面说明）；并发/幂等/撤销/迁移相关用例必须实测通过。

---

## 十二、Gate V2：端到端 UI 验收（断网隔离库）

> 所有 E2E 用例默认在 **`WEB_API_URL`/`WS_URL` 死端口、隔离测试库、已打包应用** 上运行；每个用例记录 UI 断言 + DB 断言 + 网络断言 + 存储断言。以下为必须全部通过的最小集合。

### E2E-00 离线空库进入生词页

- **步骤**：清空隔离库中 `vocabulary_cards`/`vocabulary_review_logs`（保留其他表），启动应用，等待初始化完成，从侧边栏或 hash 进入 `/vocabulary`。
- **通过条件**：
  - 页面显示 `vocabulary-page`、空状态 `vocabulary-review-empty` 和 `vocabulary-add-button`，不出现整页空白、不显示无限加载；
  - 进入该路由后 `/api/*` 新增请求数为 0；无未捕获 `pageerror`；生词页无新 `console.error`；
  - DB 两新表存在且为空；`localStorage` 未新增包含词卡数据/测试词的键值。

### E2E-01 手动添加、离线预填、重启持久化

- **步骤**：打开添加弹窗，输入 `independent`，等待防抖预填；填写中文释义 `独立的`、例句 `She is an independent thinker.`；点击保存；记录 DB 行；关闭应用后用同一配置/资料库重启，再进入 `/vocabulary` 并切到 `全部生词`。
- **通过条件**：
  - 输入后 `vocabulary-prefill-hint` 出现；`phonetic` 自动填为 `ˌɪn.dɪˈpen.dənt`（或非空且等于 camdict 返回值），`pos` 含 `adjective`，`definition` 非空，`translation` 未被自动填（保存前为 `独立的`）；用户已手改的非空字段未被覆盖；
  - 保存成功 toast/文案；DB 一行：`word="independent"`, `normalized_word="independent"`, `status="new"`, `ease=2.5`, `interval_days=0`, `reps=0`, `lapses=0`, `due_at≈创建时间`, `contexts.length=1` 且 `contexts[0].text` 精确匹配；context.id 为 UUID；
  - 保存动作前后 `/api/*` 请求计数差为 0；`localStorage` 无词卡数据；
  - 重启后列表显示该词与中文释义、语境数 1，DB 行仍在且字段一致；拼写模式下该卡可进入队列。

### E2E-02 重复词/语境去重与容量/长度边界

- **步骤**：通过 UI 添加 `independent`（已有卡）：
  1. 仅大小写/首尾空白不同的词 `  Independent ` + 与已有语境仅空白差异的 `She is an   independent thinker.`；观察提示；DB 查询；
  2. 同词 + 新例句 `Learning to be independent takes time.`；观察提示；DB 查询；
  3. 通过 API 对同一卡连续 `addContext` 至 20 条，再尝试用 UI 添加第 21 条新语境；另通过 API 传入 81 字符词、2001 字符语境、数组 21 项等；
  4. 直接调用 `create` 并发两个同词请求。
- **通过条件**：
  - 步骤 1：仍只有一张卡、`contexts.length` 不变（同规范化文本去重）；提示为「已存在，已在该语境中」类文案；`created:false, contextAdded:false`；
  - 步骤 2：仍一张卡、`contexts.length=2`，原卡 SRS 字段（status/ease/reps/lapses/due_at）未变；提示「已存在，已添加新语境」类文案；
  - 第 21 条：返回 `CONTEXT_LIMIT`；UI 显示错误且弹窗不关闭、不丢输入；DB 仍为 20 条；超长返回 `FIELD_TOO_LONG`、超数量/非法结构返回 `INVALID_INPUT`，均未产生新行或修改；
  - 并发创建同词仅 1 行；`findByWord` 返回该唯一卡。

### E2E-03 编辑、改名冲突、语境增删

- **步骤**：对 `independent` 打开编辑弹窗，修改中文释义为 `独立的；自主的`，修改英文释义；保存；再次编辑删除一个语境并添加新语境，保存；尝试把单词改为已存在的另一词（预先添加 `resilient`），保存；关闭弹窗（先取消，再重开验证未保存改动不落库）。
- **通过条件**：
  - 字段更新落库，`updated_at` 变化，SRS 字段不变；列表/复习提示同步；
  - 语境删除/追加后 DB `contexts` 准确；删除一个语境后 `contextCount` 变化；
  - 改名冲突：返回/显示 `WORD_EXISTS` 对应文案，DB `word`/`normalized_word` 保持 `independent`，弹窗未关闭、字段未丢；改为不存在的词时 normalized 更新且旧词可重新创建；
  - 取消/关闭不会写入任何修改；错误路径不产生部分更新（`update` 失败则字段不变）。

### E2E-04 查词弹窗三态加入与离线动作

- **步骤**（默认词典 Cambridge）：
  1. 确认 `independent` 已在生词本且含语境 1；打开查词弹窗：通过 `window.__ENJOY_APP__.lookup("independent", "Learning to be independent takes time.", {x: 300, y: 200})`（等价于点字幕/句子中的词触发 `Vocabulary` 同链路）；观察按钮状态并点击；
  2. 换一个未收录词 `resilient`（带语境 `She remained resilient after the setback.`），触发查词并点击加入；
  3. 再次触发同词 + 同语境（空白变体）观察状态并点击按钮；
  4. 触发同词 + 新语境 `Resilient people recover quickly.`，点击「添加语境」；
  5. 在查词弹窗中把 `independent` 的「已在生词本」按钮点击多次；
  6. 断网状态下把词典切到 AI（`currentDictValue="ai"`）触发查词，待其请求失败/无结果后点击加入一个新词 `curious`（有语境）。
- **通过条件**：
  - 步骤 1：按钮 `data-state="added"`（已收录且当前语境已存在），点击后卡仍存在、语境数不变（不删除）；
  - 步骤 2：按钮 `data-state="not-added"` → 点击后变 `added`；DB 新卡 `status=new`，`word="resilient"`，`contexts[0].text` 为当前语境，`phonetic/pos/definition` 已由本地 camdict 预填（非空），`translation` 为空（无 AI 结果不臆造）；操作期间 `/api/*` 请求增量为 0；
  - 步骤 3：按钮 `added`，点击无删除、无重复语境；DB 不变；
  - 步骤 4：按钮先为 `add-context`，点击后 `contexts.length` +1，按钮变 `added`；
  - 步骤 5：卡与日志均不变；
  - 步骤 6：AI 查词失败不阻塞加入；点击加入前后 `/api/*` 请求增量 0；`curious` 落库且字段来自本地词典；无未处理异常；
  - 全流程 `localStorage` 无词卡数据。

- **检查/修复**：`AddToVocabularyButton` 同时出现在查词弹窗与媒体右侧翻译面板；`E2E-04` 覆盖弹窗三态，媒体面板由 `tests/vocabulary/e2e-media-panel.mjs` 覆盖选词→加入→不误删→换词刷新。

### E2E-05 认词翻卡：翻面、三档评分、撤销、焦点保护

- **前置**：新建 3 张到期卡 `apple`、`bridge`、`candle`（手动添加中文释义与例句；必要时用 sqlite3 将 `due_at` 置为当前时间之前，确保到期且 `status=new`）。
- **步骤**：
  1. 进入认词模式，核对进度文案；不翻面直接按 `3`；按 `Space` 或点击翻面，检查背面字段；再按 `Space` 翻回正面；
  2. 翻到背面后点击「忘记」；等待下一张出现；记录 DB/日志；按 `U`；
  3. 翻到背面按 `2`（模糊）；下一张翻面后按 `3`（记得）；分别记录 DB/日志；
  4. 把焦点放入列表搜索框或打开添加弹窗并聚焦输入框（另一条测试可在列表测试中）；按 `Space`/`1`/`2`/`3`/`U`，断言输入框收到字符（如空格、数字、字母）且不触发评分/翻面/撤销；关闭弹窗后再验证快捷键可用；
  5. 双击评分按钮/快速连点：确认只产生一条日志（服务端 attemptId 同步验证，UI 按钮禁用）。
- **通过条件**：
  - 正面仅 `VocabularyReviewCard` 正面可见（背面字段不在可见 DOM 文本，或 `vocabulary-review-back` 不存在）；翻面后显示音标/词性/中文释义/英文释义/全部语境，`Mark` 高亮目标词（DOM 存在 `mark` 元素）；例句与英文释义的每个英文单词均为 `[data-lookup-word]` 可点击 span；
  - 正面按 `3` 不产生评分日志、`reps` 不变；
  - 「忘记」：DB `status="learning"`, `ease≈2.3`（初始 2.5 减 0.2，浮点用 ±1e-6）, `interval_days=0`, `due_at≈now+600000`（±5s）, `lapses=1`, `reps=1`, `last_grade="again"`；log `{mode:"recognize",correct:null,grade:"again",attempt_id非空,previous_state/next_state完整}`；评分后自动显示下一张正面；`vocabulary-undo-button` 可见；
  - 按 `U`：该卡 DB 恢复为评分前（`status="new"`, `ease=2.5`, `interval_days=0`, `due_at` 等于原创建时间（或评分前值 ±0）, `lapses=0`, `reps=0`, `last_grade=NULL`, `last_reviewed_at=NULL`），日志行数 0；UI 回到该卡并显示正面/或按设计显示该卡；撤销按钮消失（无其他可撤销动作时）；`stats.due`/进度恢复；
  - 「模糊」：新词 → `review`, `interval_days=1`, `ease≈2.35`, `due_at≈now+86400000`, `reps=1`, `lapses=0`, `last_grade="hard"`；「记得」：`review`, `interval_days=3`, `ease=2.5`, `due_at≈now+259200000`, `last_grade="good"`；
  - 输入框聚焦快捷键：输入值出现相应字符、卡不翻面、日志/`reps` 不变；关闭弹窗后 Space/1/2/3/U 恢复正常；
  - 双击只产生 1 条日志（DB 日志计数与 `reps` +1 匹配）。

### E2E-06 认词复习卡到期推进（learning/review）

- **步骤**：准备新词卡，按上面流程 `good` 使其 `review/I=3/EF=2.5`；用 sqlite3 将 `due_at` 改为 `Date.now()-1000`（应用空闲/重载页面后）进入复习，翻面按 `3`；另一张 `review/I=8/EF=2.5` 置为到期后按 `2`；再一张 `review/I=8/EF=2.5` 置为到期后按 `1`。
- **通过条件**：
  - `I=3, EF=2.5, good` → `interval_days=8`, `due_at≈now+8*86400000`, `ease=2.5`, `reps+1`；
  - `I=8, EF=2.5, hard` → `interval_days=10`（`round(9.6)`）, `ease=2.35`；
  - `I=8, EF=2.5, again` → `status="learning"`, `interval_days=0`, `due_at≈now+600000`, `ease≈2.15`, `lapses+1`；
  - 每次操作前卡确实出现在 `findDue` 与 UI；操作后按相同配置重新进入页面，该卡不在当前到期队列（除非 again 后把时间推进），`nextDueAt` 合理；日志 `mode="recognize"`。

### E2E-07 拼写检测提示、遮罩与队列过滤

- **前置**：创建并使其到期：
  - `independent`（中文释义 `独立的`，英文释义含 `independent`，例句 `She is an independent thinker.`，音标非空）；
  - `resilient`（无中文释义；英文释义 `able to recover quickly after difficulties`，例句 `She remained resilient after the setback.`）；
  - `obscure`（仅 word，字段/语境全空；不可拼写）；
  - `echo`（仅 definition=`echo`；遮罩后无可用文字；不可拼写）；
  - `look forward to`（短语，中文释义 `期待`，例句 `I look forward to hearing from you.`）。
- **步骤**：切换到 `拼写检测`；观察进度/队列；逐一查看前几张提示；在全部生词视图检查 `obscure`/`echo` 行提示；切回认词模式看队列；回到拼写模式编辑 `obscure` 添加中文释义，保存后刷新拼写模式。
- **通过条件**：
  - 拼写进度/`dueCount` 不包含 `obscure`/`echo`，只含可拼写卡（本用例为 `independent`、`resilient`、`look forward to` 3 张；如有额外夹具卡按实际数量）；`stats.due` 仍统计全部到期卡；若有到期但全部不可拼写，显示 `vocabulary-spelling-unspellable` 提示与切换入口，而非空白页；
  - `independent` 拼写卡 DOM/可见文本中**不包含** `independent`（不区分大小写）与音标字符串；中文释义 `独立的` 可见；英文释义中目标词显示为 `____`；例句显示 `She is an ____ thinker.`；无 `____` 单独成句的字段被丢弃；
  - `resilient` 提示含英文释义与例句且目标词遮为 `____`；`look forward to` 提示含中文释义与遮罩后的例句（`I ____ hearing from you.`），无泄露完整短语（DOM 文本不区分大小写搜索短语不命中，除非浏览器把 `____` 与文本分隔无关）；
  - `obscure`/`echo` 行显示 `vocabulary-row-spellable-hint`；切回认词模式它们出现在认词到期队列并可正常评分；给 `obscure` 编辑中文释义保存后，拼写队列包含它；
  - 拼写模式下卡正面不出现 `card.phonetic`；不渲染认词翻卡组件；此时按 `Space/1/2/3/U` 不触发认词评分/撤销。

### E2E-08 拼写错误路径、自动 again、差异与撤销

- **步骤**：使 `independent` 到期且仅保留本卡可拼写；切到拼写模式，输入 `independant` 后按 `Enter`；查看结果区；记录 DB/日志；在结果区按 `U`；再输入错误答案并提交，点击「下一张」/按 Enter。
- **通过条件**：
  - 结果区 `vocabulary-spelling-feedback[data-result="wrong"]` 显示「拼写错误」；`vocabulary-spelling-expected` 显示 `independent` 与音标；`vocabulary-spelling-diff` 标出 `independant` 与 `independent` 的差异段（DOM 文本含正确单词且差异标识存在）；不显示「下一张」前的自动跳转（结果停留直到用户操作）；
  - DB：`status="learning"`, `interval_days=0`, `due_at≈now+600000`, `ease≈2.3`（若此前初始 2.5；重复评分按当前 EF 递推）, `lapses` +1, `reps` +1, `last_grade="again"`；日志一条 `{mode:"spelling", correct:0, grade:"again", attempt_id非空}`；日志行/所有列中不保存 `independant` 原始文本（字符串检查不命中）；
  - 结果态按 `U`：卡片恢复评分前状态、日志删除、`mode` 保持 spelling、界面回到 `vocabulary-spelling-input`、输入框清空并聚焦、提示区仍在、不残留错误结果区；
  - 再次输入错误并提交后按 `Enter`（或点击 `vocabulary-spelling-next`）：进入下一张或完成态；若队列空，显示 `vocabulary-review-done` 且 `vocabulary-next-due` 约 10 分钟后（不是「全部背完/空白」）。

### E2E-09 拼写正确路径与规范化

- **步骤**：分别对到期卡 `independent`、`look forward to` 在拼写模式输入：
  - `independent`：输入 `  Independent  `（大小写与首尾/内部多余空白变体；可用 `fill` 写入，若 `maxLength` 截断仍保持 ≤80 且规范化后为 `independent`）；
  - `look forward to`：输入 `Look   Forward  To`；
  - 新建一张含弯撇号的卡 `don't`（中文释义「不要」）或 `don’t`，输入直撇号 `don't` 验证归一；提交。
- **通过条件**：
  - 结果区 `data-result="correct"` 显示「拼写正确」；显示单词 `independent` 与音标；
  - DB：`status="review"`, `interval_days=3`, `due_at≈now+259200000`, `ease=2.5`（初始值）, `lapses=0`, `reps=1`, `last_grade="good"`；日志 `{mode:"spelling", correct:1, grade:"good"}`；`attempt_id` 非空；不保存原始输入字符串；
  - 短语卡与撇号卡同样 `correct=true`、`review/3 天/good`，`normalized_word` 为 `look forward to` / `don't`；
  - 结果态 `Enter` 或「下一张」进入下一张；点击「下一张」后焦点自动进入下一个拼写输入框；
  - 过程中无 `/api/*` 请求、无 `localStorage` 词卡写入。

### E2E-10 拼写输入边界：空输入、快捷键、IME

- **步骤**：
  1. 拼写输入态，不输入直接按 `Enter` 或点击「检查」；输入纯空格后按 `Enter`；
  2. 聚焦输入框，用键盘依次输入 `u`、`Space`、`1`、`2`、`3` 后检查输入值与页面状态；
  3. 在输入框使用 CDP `Input.imeSetComposition` 设置组合文本（如 `"indep"`）并发送 `Enter`（keyDown/keyUp，组合中），再 `Input.insertText` 提交文本/结束组合，最后正常输入完整词并 `Enter` 提交；
  4. 用中文输入法输入无关文本/emoji，确认不触发评分或快捷键。
- **通过条件**：
  - 空/纯空白：页面出现内联错误（`vocabulary-spelling-empty-error`）且无 toast 级崩溃；DB 无日志、`reps` 不变、卡仍在 input 态；直接 API 调用返回 `EMPTY_ANSWER`；
  - 输入框内 `u`、空格、`1`/`2`/`3` 作为字符出现在输入框中；卡未翻面、未评分、未撤销、日志数不变；
  - IME 组合中的 `Enter` 不提交（无结果区/无 API 调用）；组合结束后正常提交才判分（API 仅调用一次，日志 1 条）；
  - 页面无未捕获异常；
  - 结果态输入框只读/失焦；再按 `Enter` 才进入下一张，`U` 才撤销。

### E2E-11 幂等、并发、双击与连续评分

- **步骤**：
  1. 创建到期卡；通过 `page.evaluate` 同时发起两次 `vocabularyCards.submitSpelling(id, "correctword", "attempt-same")`（`Promise.all`）并查询 DB 日志与卡；另用同一 `attemptId` 发起不同答案；
  2. 对另一到期卡同时发起两次相同 `attemptId` 的 `rate(id, "good", "attempt-rate")`；
  3. 在 UI 上快速双击「下一张/撤销」、双击评分按钮；记录日志数；
  4. 两次不同 `attemptId` 连续评分后调用两次 `undoLastReview`，检查状态恢复顺序。
- **通过条件**：
  - 步骤 1/2：每次卡仅 1 条日志、`reps` 仅 +1、SRS 仅推进一次；两次响应状态一致（重放不二次更新）；不同答案但同 attemptId 亦不二次更新；
  - 步骤 3：UI 按钮禁用/单飞，DB 日志数/DOM 结果只一份；
  - 步骤 4：第一次撤销恢复第一次评分后状态并删除第二条日志，第二次撤销恢复初始状态并删除第一条日志；无日志后再撤销返回 `null`；UI 无异常。
  - 直接 API 用不存在的 id/空答案/超长答案均返回错误码且不产生任何日志/状态变化。

### E2E-12 模式切换持久化与完成态/下一到期

- **步骤**：在拼写模式完成全部可拼写到期卡（可只剩一张并答对/答错）；观察完成态与下一到期；切换到认词模式，再切回拼写；关闭并重启应用后进入 `/vocabulary`；查询 `user_settings`。
- **通过条件**：
  - 完成拼写评分并离开结果后（若队列已空），显示 `vocabulary-review-done` + `vocabulary-next-due`（时间约为最近未来到期；若 last_grade=good 新词则约 3 天后，若 again 则约 10 分钟后）；不显示空白；若还有不可拼写到期卡，显示 `vocabulary-spelling-unspellable` 与切换提示；
  - `user_settings` 存在 `key="vocabulary_review_mode", value="spelling"`（以实际存储 JSON/字符串为准）；重启后页面仍默认拼写模式；切回认词后写回 `recognize`；
  - 切换后 `dueCount`/队列/统计与当前模式一致；切换时清空上一次撤销按钮（避免跨模式误撤销）；
  - 无 `/api/*` 新请求、无未捕获异常。

### E2E-13 生词列表：搜索、筛选、分页、编辑入口、删除级联

- **步骤**：准备 ≥3 张不同状态卡（new/learning/review，可通过评分构造，必要时用 sqlite3 更新 `due_at`/状态辅助）并给其中一张留 2 条日志；进入列表；搜索 `indep`、`100%`（构造含 `%` 的释义验证非通配）；按状态筛选 `学习中`；若数据超过 50 条用脚本预置 60 条验证「加载更多」；打开某行编辑修改字段保存；点击删除 → 取消 → 再删除 → 确认；DB 查询；重启复查。
- **通过条件**：
  - 搜索结果只包含 word/translation/definition 子串命中（大小写不敏感）；`%`/`_` 按字面匹配（`100%` 只命中含 `100%` 的卡，不匹配任意 `100x`）；状态筛选与行状态一致；分页 offset 无重复/遗漏，`total` 正确；
  - 编辑入口打开预填弹窗，保存后列表行即时刷新、DB 字段更新；行内显示 `contexts.length` 与 `due` 格式化文本；不可拼写卡显示 `vocabulary-row-spellable-hint`；
  - 取消删除卡与日志均保留；确认删除后列表移除该行，DB 卡片行不存在且该卡 `vocabulary_review_logs` 行数为 0，其他卡及日志不受影响；重启后不复活；
  - 删除/取消/搜索/加载均无 `/api/*` 请求；`localStorage` 无词卡数据；无未捕获异常。

### E2E-14 快捷键与输入保护（非拼写场景）

- **步骤**：在列表搜索框及编辑弹窗输入框分别测试 `Space/1/2/3/U`；在弹窗打开时按这些键；在输入法组合状态下按 `Enter`；关闭弹窗后在认词背面与拼写结果态再按快捷键。
- **通过条件**：输入类元素聚焦时不会翻卡/评分/撤销/跳转，输入框正常收字符；弹窗打开时页面快捷键不触发评分；弹窗关闭后认词/拼写快捷键正常；组合输入期间 `Enter` 不提交表单/不进入下一张；所有按钮点击后焦点不残留导致下一次 `Space` 二次触发。

### E2E-15 完整离线闭环与重启

- **步骤**：在全新隔离库中按「添加生词（手动 + 查词加入）→ 认词评分 → 拼写评分 → 撤销 → 编辑 → 搜索 → 删除部分」完成一次闭环，全程记录 `/api/*`、WS、`localStorage`、`pageerror`；关闭重启后再进入 `/vocabulary`。
- **通过条件**：全流程 `/api/*` 与 WS 新增请求为 0；无新词卡数据写入 `localStorage`；无未捕获 `pageerror`；重启后剩余卡片、SRS 状态、模式设置、日志均保持一致；卡片上下文/释义与 DB 一致。

### E2E-16 回归（与旧基线对照）

- **步骤**：在安装新包后的环境中运行既有 Engclaw Gate 1 自动化脚本（`tests/e2e-gate1.mjs` 或等价回归）与默认 Azure 路径检查；打开词卡页期间执行一次 Engclaw 本地分析/原始发音回放；核对官方 0.7.9 安装目录、资料库备份目录未被修改。
- **通过条件**：Engclaw Gate 1 的既有通过项无回退（至少：默认 Azure/本地开关状态、本地 worker 启动、按 `A` 自动分析、原生风格结果、原始发音即点即播、连续/切换词区间正常）；词卡页面不改变录音评估数据库表；官方 0.7.9 目录与 `Enjoy.lnk` 未改动。

---

## 十三、Gate V3：打包、安装版验收与新基线

| ID | 项目 | 通过条件 |
|---|---|---|
| V3-01 | 代码与依赖审计 | `git diff`/快照核对仅涉及第二章列出的文件；`package.json` 依赖无新增；`engclaw-worker`、模型文件哈希未变；`forge.config.js` extraResources 未变 |
| V3-02 | 构建与产物 | 清 `.vite` 后构建成功；`app.asar` 可检索到新迁移/模型/handler/shared/页面代码；`resources/engclaw-worker/worker.cjs` 哈希与 `engclaw-baseline-2026-12-16` 一致；无新原生依赖 |
| V3-03 | 安装包 | Inno Setup 生成新安装包；静默安装到隔离目录（`/DIR=C:/e079-vocab-installed`）退出码 0；安装目录与构建输出 `app.asar`/worker 哈希一致；未触碰官方 0.7.9 与冻结基线目录 |
| V3-04 | 安装版 E2E | 用 `C:/e079-vocab-installed/enjoy.exe`、隔离库与死端口运行 Gate V2 全部 E2E 用例（至少 E2E-00、01、02、04、05、07、08、09、10、12、13、15、16）通过；截图/日志/JSON 报告归档 |
| V3-05 | 迁移实测 | 在安装版首次启动旧库副本上复跑 V0-01…V0-06 通过（备份生成、旧表无损失、可重复启动） |
| V3-06 | 新基线归档 | 创建 `releases/engclaw-vocab-baseline-<date>/`：安装包、源码快照（不含 node_modules/models/out）、`BASELINE.json`、`SHA256SUMS.txt`、`RELEASE_NOTES.md`、技术方案与测试报告；记录 installer/app.asar/worker.cjs 哈希；旧基线目录只读未改 |

**总通过标准**：V0、V1、V2（E2E-00…16）、V3 全部通过；任一用例失败则不得签署新基线；若某场景因环境限制无法执行，必须在 `RELEASE_NOTES.md` 的已知限制中明确写出，不得默认为通过。

---

## 十四、实施顺序与交付物

1. **阶段 0（Gate V0）**：先写迁移与 `migration-gate.mjs`，在两份真实用户库副本上验证备份、旧表零损失、可逆迁移与唯一约束。
2. **阶段 1（纯函数 + 单测）**：`shared/vocabulary/*`、类型声明、`unit.test.mjs`，达到覆盖目标。
3. **阶段 2（数据与 API）**：模型、service、validate、handler、preload、`enjoy-app.d.ts`；通过 V1 全部 API/事务/幂等测试。
4. **阶段 3（认词页面）**：页面骨架、hook、认词卡、添加/编辑弹窗、列表、i18n；通过 E2E-00…06、13、14 中认词部分。
5. **阶段 4（拼写检测）**：拼写卡、模式切换、设置持久化、队列过滤；通过 E2E-07…12、14。
6. **阶段 5（查词集成）**：`AddToVocabularyButton`、`AiLookupResult.onResult`、三态流程；通过 E2E-04 与离线断言。
7. **阶段 6（回归与发布）**：E2E-15/16、打包安装、V3 检查、新基线归档。

**阶段交付物**：每个阶段产出对应脚本/报告；最终交付物包括：修改后的源码、`docs/vocabulary-cards-tech-spec.md`（本文）、`docs/vocabulary-cards-plan.md`（需求基线）、测试报告 JSON/截图、安装包、源码快照、基线清单与 SHA256。

### E2E-18 复习卡片词语点击查词并加入生词本

- **步骤**：创建到期卡 `harbor`（含英文释义与带翻译例句），进入认词翻卡；点击正面例句中的 `children` → 查词弹窗打开且按钮 `not-added` → 点击「加入生词本」；按 `Esc` 关闭；翻到背面，点击英文释义中的 `shelter` → 弹窗打开 → 加入生词本；关闭弹窗。
- **断言**：新增 `children`/`shelter` 卡各 1 张，语境分别为完整例句与英文释义；新卡含本地词典中文释义/音标；`harbor` 的 `reps=0`、无日志、原字段与语境不变（点击未触发翻面/评分）；无 `/api` 新增请求；无 vocabulary 相关 `pageerror`。
- **通过条件**：`tests/vocabulary/e2e-review-lookup.mjs` 11/11 通过（打包版与安装版各一次）。

