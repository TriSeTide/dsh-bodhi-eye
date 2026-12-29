# bodhi-eye · 善法之瞳

> **面向 DSH 的会话分页记忆插件**：把会话的原始对话日志整理成「分页目录 + 每页摘要」，让模型按轮按页回忆原文、搜索并按页检索，并在授权范围内读取其他会话。

## 这个插件是什么

`@trisetide/bodhi-eye`（显示名 **Elysium/Bodhi-Eye**，中文名「善法之瞳」，插件 id `bodhi-eye`）是一个只读的 ElyH／DSH Host 插件：把会话的整个原始对话日志整理成「分页目录 + 每页摘要」，让模型能按轮按页读原文、按页搜索，并能在授权范围内读取其他会话。它是三层记忆中的 Session 层：原始、近期、完整；固定层是 system prompt / AGENTS.md，外部长期层是 Wiki（例如 `vicissitude-plume`）。

## 用途

- 长会话被上下文压缩后，模型还能按页找回压缩前的原始细节。
- 日常聊天里想回忆“之前说过什么”时，模型先用分页目录或搜索定位，再读那一页/那一轮，而不是靠猜。
- 其他会话：若当前会话已加入 ElyH 会话群组，可读同一群组的成员会话（不再叠加同 cwd）；未加入群组（或无 `daybreak-sentinel`）时按同 cwd 读取。用 `session_recall` 的 `session_id`；自带的 `session_memory_list` 列出可读会话。

## 优势

- **分页 + 每页摘要**：按轮次与字符预算把会话切页；摘要由官方辅助模型生成并缓存，无模型时用可读预览退化。
- **按轮按页读**：读页只渲染用户提示、助手正文与工具调用的一声概括；不把大段工具结果原文塞回上下文。
- **跨会话**：`session_id` 省略即当前会话；已加入 ElyH 会话群组（`daybreak-sentinel`）时只允许自己与同群组会话；未加入群组（或没有 `daybreak-sentinel`）时按同工作目录（cwd 相同）的会话。无 `daybreak-sentinel` 时按 cwd 独立可用。
- **中文**：工具描述、参数、返回、错误、系统提示和显示名（「会话回忆」「列出会话」）都是中文。
- **只读**：不改会话日志、不改 `dsh/`、不写 Wiki；状态只保存在插件自己的目录。

## 功能

### 工具

| 工具 | 显示名 | 说明 |
|---|---|---|
| `session_recall` | 会话回忆 | `action="directory"` 看分页目录与摘要；`action="read"` 用 `page`（页号）或 `turn`（轮号）读原文，不填时读当前页；`action="search"` 会话内搜索并按页归组。`session_id` 可选，省略即当前会话。 |
| `session_memory_list` | 列出会话 | 列出可读取的会话：已入 ElyH 群组时只列自己+同群组；否则列自己+同工作目录。带会话 id、标题、时间与归属，支持 `page`/`limit` 分页。 |

### 系统提示词

- 每个 live Agent 注册固定中文指南 section（`bodhi-eye:guide`），说明何时用 `session_recall` 与三层记忆定位。
- 上下文压缩结束后（`compaction/end` 无 error），`bodhi-eye:directory` section 注入一次本会话压缩前的记录目录（页号、轮次区间、摘要），并提示用 `session_recall` 查看原文；后续普通轮次不会重复刷新。

### 页面与摘要

- 页由连续 turn 组成，默认每页 8 轮或约 4000 字（可配置）；最后一页是打开中的当前页。
- 每页摘要 1–3 句中文（默认 ≤220 字），经官方辅助模型槽 `bodhi-eye-pages`（偏好行 `auxiliary-model-bodhi-eye-pages`）生成，按页面内容 SHA-256 哈希缓存在 `<stateDir>/summaries.json`；内容变化即失效。
- 请求记录（内容哈希、摘要、模型名、更新时间）在状态文件内可追溯；不写回会话日志。

## 环境要求

- DSH `^0.4.0-rc.1`，Node `^24.22.3 || >=26.13.1`。
- 基础 DSH 服务 `tools`、`systemPrompt`、`sessionQuery`（基础 bundle 已提供）。
- 可选：`daybreakSentinel`（群组兼容）、`sessionSearch`（全文索引搜索；缺失时用页文本扫描退化）、`auxiliaryModel` + LLM（摘要生成；缺失时用预览退化）、`relentlessSword`（中文显示名，可选）。

## 安装

```sh
pnpm add @trisetide/bodhi-eye@0.1.0 --save-exact
```

把包加入 profile 的 `dependencies` 与 `dsh.profile.bundles`。包内 `cordis.patch.yml` 插入两行：`elysia-bodhi-eye`（Host 插件）与 `auxiliary-model-bodhi-eye-pages`（摘要任务的模型偏好行）。移除时一起删除。

## 配置

| 字段 | 默认 | 含义 |
|---|---|---|
| `stateDir` | 必填 | 插件状态目录；bundle 用 `!!js dshHomePath('bodhi-eye')`。 |
| `turnsPerPage` | `8` | 每页轮数（2–64）。 |
| `pageChars` | `4000` | 每页字符预算（200–60000）。 |
| `directoryPageSize` | `30` | 一次目录调用最多显示的页数。 |
| `maxReadChars` | `6000` | 一次读页/读轮最大字符数。 |
| `maxSearchPages` | `8` | 一次搜索最多显示的页组数。 |
| `maxSummaryChars` | `220` | 每页摘要最大字符数。 |
| `summaryInputChars` | `6000` | 发给摘要模型的页文本上限。 |
| `summaryOutputTokens` | `512` | 摘要请求的输出上限。 |
| `summaryTimeoutMs` | `20000` | 摘要请求总时限（毫秒）。 |
| `summaryWaitMs` | `1200` | 工具调用等待摘要完成的预算（毫秒）；超时用预览。 |
| `compactionDirectoryMaxChars` | `2400` | 压缩目录系统提示段的最大字符数。 |
| `maxListSessions` | `20` | `session_memory_list` 每页上限。 |

摘要模型可在模型设置里通过偏好行 `auxiliary-model-bodhi-eye-pages`（任务 id `bodhi-eye-pages`）覆盖；默认跟随共享辅助模型。

## 使用

- 模型通常先 `session_recall({ action: "directory" })` 看目录和摘要，再 `action: "read", page: N` 或 `turn: T` 读原文；找不到时用 `action: "search", query: "关键词"`。
- 读其他会话：先 `session_memory_list()` 拿 id，再 `session_recall({ action: "directory", session_id: "…" })`。已入 ElyH 会话群组时只允许同群组；未入群组时只允许同 cwd。
- 压缩后系统提示里直接出现压缩前页目录；普通使用无需手动调用，模型需要细节时才查。

## 数据与权限

- 只读会话日志；不追加、不替换任何会话事件。
- 状态文件：`<stateDir>/summaries.json`（摘要缓存，原子写入）；属于本地插件状态，不含其他敏感凭据。
- 跨会话范围：已加入 ElyH 会话群组（`daybreak-sentinel`）时只允许自己 + 同群组成员（同 cwd 不叠加）；未加入群组或没有 `daybreak-sentinel` 时允许自己 + cwd 完全相同的会话。越权返回 `SESSION_MEMORY_UNAUTHORIZED`，不泄露目标是否存在。
- `session_memory_list` 只列上述可读会话；与 `session_recall` 共用同一权限规则。

## 开发

```sh
cd bodhi-eye
pnpm run typecheck
pnpm test
pnpm run build
```

测试覆盖：工具注册/卸载、分页与内容哈希、摘要缓存读取与失效、假 LLM 摘要生成、状态持久化、目录/读页/读轮、索引搜索与文本退路、cwd 与群组权限、列会话分页、压缩后系统提示目录注入与卸载移除。测试基线：2 个测试文件、12 项测试。

## English

English README: [README.en.md](README.en.md).

## License

MIT
