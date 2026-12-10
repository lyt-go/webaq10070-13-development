# 构建溯源审查台

登记构建产物溯源，核对编译版本中的依赖列表与签名摘要。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 现场简报编辑台 · 受控交班

与上方 Vue 溯源台相互独立的一组原生 ESM 页面（同样由 Vite 构建，已在
`vite.config.ts` 中登记为多页入口）：

| 页面 | 入口 | 用途 |
| --- | --- | --- |
| 编辑台控制台 | `frontend/desk.html`（`desk.js` → `desk-ui.js` + `desk-store.js`） | 原编辑保存原稿、发起/撤回受控交班、发布已生效正文与公开说明；页内可切换四种身份演练全流程 |
| 接班人办事入口 | `frontend/entry.html`（`entry.js`） | 接班人领取交班、打开校对稿、保存校对、按授权送审、核查受理/退回结论 |
| 公开阅读区 | `frontend/public.html`、`frontend/bulletin.html`（`public.js`） | 浏览器公众只读页，只渲染已发布生效正文与公开说明 |

身份可通过页顶切换器切换，也可用 URL 参数指定：`desk.html?actor=editor|successor|publisher|reader`。
业务状态集中在 `frontend/desk-store.js` 的 `DeskStore`，持久化于
`localStorage` 键 `field-bulletin-desk-v1`（当前身份键 `field-bulletin-actor`，
旧原稿键 `field-bulletin` 继续同步），并在 `window.BulletinDesk.store` 暴露同一套动作。

受控规则（页面渲染与打印均遵守）：

- 交班单 `pending（未领取）` 时，原稿快照不进入接班人/读者的 DOM；只有接班人
  `accept` 且 `open` 过一次、交班仍为 `accepted` 时，校对稿才以 textarea 值形式渲染。
- 公开阅读区的 `#published` 只来自 `published`（已生效正文）；发布“公开说明”只追加
  notices，不改变正文——没有新的发布决定时，公众仍只看到原生效版本。
- 送审单带发起时刻授权快照，经 `sending → delivered → accepted/returned` 流转；
  投递到达时若交班已被撤回，判为 `returned / REVOKED_BEFORE_DELIVERY` 并记录退回原因；
  撤回前已 `accepted` 的历史回执永久可查，但撤回后任何再次送审都返回
  `AUTH_REVOKED` 且不产生新送审单。
- `desk.css` 的 `@media print` 在控制台页只输出 `#public-reading`，角色工作台
  （含交班/校对/送审节点）一律不打印；无权内容在普通页面也不会创建 DOM 节点。

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 构建产物 | `artifact` | 构建产物 | 产物路径、编译版本、签名摘要 |
| 依赖清单 | `dep` | 依赖清单 | 包名、安装版本、许可类型 |
| 锁定文件 | `lock` | 锁定文件 | 文件路径、锁定算法、锁定版本 |
| 许可证审计 | `license` | 许可证审计 | 许可名称、使用范围、合规判定 |
| 漏洞记录 | `vuln` | 漏洞记录 | 漏洞编号、受影响包、严重等级 |
| 补丁管理 | `patch` | 补丁管理 | 补丁编号、目标版本、应用时刻 |
| 构建配置 | `config` | 构建配置 | 配置键、配置值、生效环境 |
| 流水线记录 | `pipeline` | 流水线记录 | 运行编号、触发人、执行时长 |
| 签名验证 | `sign` | 签名验证 | 签名对象、签名算法、验证结果 |
| 环境变量 | `env_var` | 环境变量 | 变量键、脱敏值、注入方式 |
| 镜像层 | `docker` | 镜像层 | 层摘要、创建指令、层体积 |
| 构建缓存 | `cache2` | 构建缓存 | 缓存键、命中次数、失效规则 |
| 回滚记录 | `rollback` | 回滚记录 | 回滚版本、原版本号、回滚原因 |
| 构建标签 | `tag` | 构建标签 | 标签名称、绑定提交、创建时刻 |
| 构建监控 | `monitor` | 构建监控 | 监控项、阈值、当前值 |
| 审计日志 | `audit` | 审计日志 | 操作人、操作名称、操作时刻 |
| 密钥扫描 | `secrets` | 密钥扫描 | 扫描对象、命中规则、处理方式 |
| 部署验证 | `deploy` | 部署验证 | 部署环境、验证脚本、通过标记 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `build-trace-desk:entries` 这一项，或调用 `resetModule(模块)`。
