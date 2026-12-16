# 生词卡版本验收与发布签署（2026-12-16）

## 发布标识

- **版本号**：`0.7.9-engclaw-vocab.20261216`
- **发布标签**：`v0.7.9-engclaw-vocab-20261216`
- **基线 ID**：`engclaw-vocab-baseline-2026-12-16`（冻结）
- **基线目录**：`releases/engclaw-vocab-baseline-2026-12-16/`
- **基础基线**：`engclaw-baseline-2026-12-16`（保持只读未改动）＋官方 Enjoy 0.7.9
- **验收确认**：用户于 2026-12-16 18:57（GMT+8）确认“已完成验收”，并指示完成基线确定与发版
- **发布签署时间**：2026-12-16 18:58（GMT+8）

## 交付范围

在冻结基线之上新增本地生词卡模块，全部数据保存在每用户本地 SQLite，不写 `localStorage`、不调用云同步接口：

- 生词本页面与认词翻卡：三档评分、SM-2 简化调度、`Space` 翻面、`1/2/3` 评分、`U` 撤销、完成态与下次到期时间。
- 拼写检测（MVP）：遮词提示、主进程规范化精确比对、拼对自动 `good`（3 天）、拼错自动 `again`（10 分钟）、逐字符差异、不保存原始错误输入；结果可撤销；输入阶段隔离快捷键与 IME。
- 添加/编辑与本地词典增强：合并内置 `camdict` 与已安装双语词典（LDOCE5++ 等），自动补全多个音标、全部词性、按词性分组中文释义、带翻译例句、词组搭配、派生词与近义词；支持换词清理旧自动值；`details` JSON 迁移幂等可回滚。
- 查词入口：悬浮查词弹窗三态按钮；音频/视频右侧「翻译」标签选词三态按钮；复习卡片正面/背面例句与英文释义点击生词查词并直接加入生词本（不翻面、不评分；拼写卡不启用）。
- 数据模型：`vocabulary_cards`、`vocabulary_review_logs` 及 `1733000000001-add-vocabulary-card-details.js` 迁移；同词唯一、语境去重/上限 20、`attempt_id` 幂等、写操作串行化、删除级联。
- 双语文案、列表搜索筛选、删除确认、模式持久化（`user_settings.vocabulary_review_mode`）。

## 验收结果（最终基线）

| 门槛 | 用例/范围 | 结果 |
|---|---|---|
| 纯函数单测 | 规范化、遮词提示、SRS、差异、错误类型 | **7/7 通过** |
| Gate V0 迁移 | 两份真实用户库副本；旧表哈希不变、备份、约束、`details` 列 up/down/幂等 | **90/90 通过** |
| Gate V1 API/事务/幂等 | 打包版 & 安装版各一次 | **118/118 通过** |
| Gate V2 生词卡断网 E2E | 打包版 & 安装版各一次；死端口断网、隔离库 | **75/75 通过** |
| Gate V2 媒体面板 E2E | 打包版 & 安装版各一次 | **6/6 通过** |
| Gate V2 复习卡查词 E2E | 打包版 & 安装版各一次 | **11/11 通过** |
| Engclaw 回归 | 安装版：默认 Azure/local 关闭、本地 worker ready、分析 81.89、Azure 表未改、停用 worker stopped | **7/7 通过** |

原始证据：`test-reports/`（各 `*.json`、`*-run.log`、`*-installed.log` 与截图）。

## 产物与哈希（SHA-256）

| 产物 | SHA-256 |
|---|---|
| `Enjoy-0.7.9-EngclawLocal-Vocab-Setup-20261216.exe`（1,214,884,247 字节，未签名） | `ffc8f8a76a8d3046be5648f2e6eb53b62114483d3a8816be1767508a02c405b8` |
| 已安装 `resources/app.asar` | `534d0ed306c835aa32acc3bbce34b1092ca82df9281b073dfeba777bbbcc8b77` |
| `resources/engclaw-worker/worker.cjs`（与基线一致） | `bf438e3a4e50f68fad780eeabe82cf378b63ac43bc72015ea0ae6289f95926de` |
| `resources/engclaw-worker/manifest.json`（与基线一致） | `d12df979378ebaf989df242a63a4409f75f942f59b6d678a069729b0c26f2496` |
| 源码快照 `enjoy-0.7.9-vocab-source-baseline.tar.gz` | 见最新 `BASELINE.json` 与 `SHA256SUMS.txt` |

其他文件哈希见同目录 `SHA256SUMS.txt`（在该目录内执行 `cd releases/engclaw-vocab-baseline-2026-12-16 && sha256sum -c SHA256SUMS.txt` 校验）。

## 安装与基线保护

- 静默安装参数：`/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOICONS`；安装后本机目录 `%LOCALAPPDATA%\Programs\EnjoyEngclawLocalVocab`，`enjoy.exe` 与 `resources/app.asar` 存在且哈希与构建产物一致。
- 本次发版安装版复测：API 118/118、生词 E2E 75/75、媒体面板 6/6、复习卡查词 11/11、Engclaw 回归 7/7。
- 旧 Engclaw 基线 `releases/engclaw-baseline-2026-12-16/` 校验全部 OK；旧安装 `%LOCALAPPDATA%\Programs\EnjoyEngclawLocal\resources\app.asar` 仍为 `31c8025f...`；`worker.cjs` 未变。
- 官方 0.7.9 安装目录 `%LOCALAPPDATA%\enjoy\app-0.7.9` 未被改动；既有用户资料库未被覆盖。

## 已知限制（随版发布说明）

- 安装包未签名；未在干净 Windows 虚拟机执行断网安装/卸载测试。
- 高级词典内容（词性分组中文释义、词组搭配、派生、近义）主要依据已安装的 `ldoce5`（LDOCE5++）结构；其他词典或未安装中英词典时回退为扁平中文义项/留空；未解析 MDict（`.mdx/.mdd`）。
- 查词弹窗/媒体面板的 AI 离线失败分支未单独做 UI 自动化；离线本地词典与加入流程已覆盖。
- 列表超过 50 条的 UI「加载更多」未做 60 条 UI E2E；后端分页已由 API 测试覆盖。
- IME 使用合成 composition 事件验证，不等同真实中文输入法全流程。
- Engclaw 准确性 Gate 2 等基线原有未完成项状态不变。

## 冻结规则

自本签署起，`releases/engclaw-vocab-baseline-2026-12-16/` 为正式冻结基线；任何代码、文案、安装包或配置变更必须建立新的基线 ID 与新归档目录，不得就地修改本目录产物。复现校验命令见 `docs/vocabulary-cards-implementation-report.md` 第 5 节。
