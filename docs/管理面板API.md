# 管理面板 API（M6.1）

> 设计依据：`docs/编程学习系统设计书.md` §7.1 / §7.3 / §8 M6.1。所有接口位于 `/api/v1/admin`。
> 除 `GET /accounts/download/:token` 外，均要求活跃的教师或管理员会话；学生调用返回 403。`/audit`、`/check` 与 `/settings` 仅管理员可用。

## 通用约定

- JSON 错误：`{ "error": { "code": string, "message": string, "request_id": string } }`。
- 列表使用 `limit`（1–100，默认 20）与 `offset`（≥0）分页，返回 `{ items, total, limit, offset }` 中的实际字段名。
- 时间均为 ISO 8601 UTC。
- 创建发号批次、重置密码的响应含一次性凭据；其余列表/概览/审计接口绝不返回密码、CSV 或下载 token。

## 会话与配置

| 方法 | 路径 | 响应 |
|---|---|---|
| GET | `/config` | `{ instance_name: string, editor_url: string \| null, learner_url: string \| null, download_link_ttl_hours: number }`；env 优先、D1 兜底，兼容教师访问 |
| GET | `/overview` | `{ accounts: { total, active, disabled, password_change_required }, teachers: { total, active }, courses: { total, enabled }, batches: { pending, downloaded, expired, revoked }, recent_batches: IssuedBatch[], recent_audit: AuditEvent[] }`；教师的 `recent_audit` 为空 |
| GET | `/audit?limit=&offset=` | `{ events: AuditEvent[], total, limit, offset }` |

`IssuedBatch`：`{ id, filename, role: "student"|"teacher", count, status: "pending"|"downloaded"|"expired"|"revoked", expires_at, downloaded_at: string|null, revoked_at: string|null, created_at }`。

`AuditEvent`：`{ id, actor_id, actor_username, actor_email: string|null, action, target_type, target_id: string|null, metadata: Record<string, unknown>, created_at }`。

## 维护环境

`migrations/0001_init.sql` 已包含 `settings(key, value, updated_at, updated_by)`。字符串直接保存，数字/布尔值以 JSON 标量保存；初始化页的 `instance_settings.instance_name` 作为兼容回退。

| 字段 | 默认值 | 约束 |
|---|---|---|
| `instance_name` | `CodeQuest` | 1–120 字符 |
| `registration_enabled` | `false` | 布尔；实际控制注册 API |
| `maintenance_mode` | `false` | 布尔；仅保存，尚未拦截请求 |
| `download_link_ttl_hours` | `24` | 1–8760 整数；实际控制新批次有效期 |
| `editor_url` | `/editor/` | HTTP(S) 或同源绝对路径，最长 500 |
| `learner_url` | `""` | 同上；空值表示当前 Origin |
| `smtp_host` | `""` | 最长 253，不含空白 |
| `smtp_port` | `587` | 1–65535，禁止 25 |
| `smtp_secure` | `starttls` | `tls` / `starttls` / `none` |
| `smtp_user` | `""` | 最长 200 |
| `smtp_password` | `""` | 最长 300；只写不读，留空保持原值 |
| `smtp_from` | `""` | 邮箱或 `名称 <邮箱>`，最长 254 |

| 方法 | 路径 | 请求 / 响应 |
|---|---|---|
| GET | `/settings` | `{ settings, locks, secrets: { smtpPasswordSet }, envNames }` |
| PUT | `/settings` | 上述字段的部分更新；响应同 GET。至少一个字段，未知字段或非法值返回 400 |
| POST | `/settings/test-mail` | 无请求体；`{ ok: true }`，发送到当前管理员邮箱 |

`settings` 返回 D1 表单值但不含 `smtp_password`。`locks` 的键与设置字段相同（另含 `smtp_password`），值为锁定的 env 变量名或 `null`；`GET /settings` 不返回任何 env 值。`secrets.smtpPasswordSet` 只表示 env 或 D1 中是否存在密码。

env 锁定表：`INSTANCE_NAME → instance_name`、`REGISTRATION_ENABLED → registration_enabled`、`DOWNLOAD_LINK_TTL_HOURS → download_link_ttl_hours`、`EDITOR_URL → editor_url`、`LEARNER_URL → learner_url`、`SMTP_HOST/PORT/SECURE/USER/PASS/FROM → smtp_host/smtp_port/smtp_secure/smtp_user/smtp_password/smtp_from`。非空 env 值优先，锁定字段的 PUT 值被忽略；`maintenance_mode` 当前没有 env 覆盖。

SMTP 解析按字段执行 env 优先、D1 兜底，再校验主机、发件人、端口、加密方式及 USER/PASS 配对。忘记密码与测试邮件共用该解析结果；生产 transport 只接收解析后的 `SmtpConfig`，测试可注入 fake transport。保存成功写入 `settings_updated` 审计，`metadata.fields` 仅含字段名，不含任何值。

测试邮件错误码：未配置/非法配置返回 400 `SMTP_CONFIGURATION`，当前管理员无邮箱返回 400 `ADMIN_EMAIL_REQUIRED`；连接、超时、认证、收件人、STARTTLS 或协议失败分别返回 502 `SMTP_CONNECTION`、`SMTP_TIMEOUT`、`SMTP_AUTHENTICATION`、`SMTP_RECIPIENT_REJECTED`、`SMTP_STARTTLS`、`SMTP_PROTOCOL`。错误响应不携带 SMTP 原始响应、密钥或邮件内容。

## 批量发号

CSV 列为 `username,email,display_name[,password][,class_name]`；首行可选。用户名必填且唯一，邮箱列可留空，显示名留空时使用用户名，空密码列表示系统生成，`class_name` 为可选班级（最长 64 字符，仅学生使用）。也接受表头 `username,email,display_name,class_name` 的四列形式（无密码列）。单次 1–500 个账号，用户名与邮箱均不区分大小写。指定密码至少 10 个字符且不能以 `=`、`+`、`-`、`@` 开头，避免电子表格公式注入。

上传文件优先按 UTF-8 解码，非法 UTF-8 时回退 GB18030（兼容中文 Windows Excel 的 GBK CSV），也支持带 BOM 的 UTF-16；粘贴内容按浏览器实际 Unicode 文本提交。班级名为空、纯空白或仅含 `?` / `？` / 替换字符时按未设置处理，避免把无法恢复的乱码写入账号。

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/accounts/batch/preview` | `{ csv, filename?, role?: "student" \| "teacher" }` | `{ filename, count, generated_count, specified_count, rows: { username, email: string|null, display_name, class_name: string\|null, password_mode }[], conflicts: string[] }` |
| POST | `/accounts/batch` | `{ csv, filename?, role?: "student" \| "teacher" }` | 201：`{ batch: IssuedBatch, download_url: string }` |
| GET | `/accounts/batches?limit=&offset=` | — | `{ batches: IssuedBatch[], total, limit, offset }` |
| DELETE | `/accounts/batches/:id` | — | `{ ok: true }`；仅撤销 pending 批次 |
| GET | `/accounts/download/:token` | — | 一次性 CSV 附件；默认 24 小时过期（可由设置调整）；已撤销/已领取/过期均返回 404 |

预览中的 `conflicts` 是数据库中已存在的用户名或邮箱；预览不建号，也不生成最终随机密码。正式创建时仍由数据库唯一约束保证原子回滚。下载使用条件 `UPDATE ... RETURNING` 原子消费，响应带 `Cache-Control: no-store`；领取后清空 `csv_text`。

## 通用账号管理

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/accounts?query=&status=&role=&password_state=&limit=&offset=` | `role: student\|teacher\|admin` | `{ accounts: AdminAccount[], total, limit, offset }` |
| PATCH | `/accounts/:id` | `{ username?: string, email?: string \| null, display_name?: string, class_name?: string \| null, status?: "active" \| "disabled", role?: "student" \| "teacher" \| "admin" }` | `{ account: AdminAccount }` |
| PATCH | `/accounts/bulk` | `{ ids: string[], class_name: string \| null }` | `{ updated: number, class_name: string \| null }`；一次 1–100 个学生；非学生、不存在或越权账号返回 400 `BULK_CLASS_SELECTION_INVALID` |
| POST | `/accounts/:id/password-reset` | — | `{ temporary_password: string, must_change_password: true }`；目标为当前管理员时返回 403 `CANNOT_RESET_OWN_PASSWORD` |

`AdminAccount`：`{ id, username, email: string|null, display_name, class_name: string|null, role: "student"|"teacher"|"admin", status, must_change_password, created_at, last_seen_at: string|null, password_updated_at: string|null, batch_id: string|null, batch_filename: string|null }`。用户名必填且唯一，邮箱可空；非空邮箱唯一。`class_name` 最长 64 字符，空字符串会规范化为 `null`；教师也可编辑学生班级。教师只能查询和管理学生；管理员可查询和管理全部角色，包括管理员本人，但重置本人密码仍返回 403 `CANNOT_RESET_OWN_PASSWORD`。仅管理员可修改角色，角色变更会撤销目标账号会话；降级或停用最后一个活跃管理员返回 409 `LAST_ACTIVE_ADMIN`。重置其他账号密码会撤销目标账号全部会话，且不改变启停状态；管理员本人应使用个人资料中的 `/api/v1/auth/password` 自助改密。`PATCH /accounts/bulk` 只接受学生账号 id；`class_name` 必须存在，传 `null` 或空白字符串表示清空班级；重复 id 会自动去重，更新与审计在同一 D1 batch 中提交。

## 当前用户资料

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/v1/me` | — | `{ user: PublicUser }` |
| PATCH | `/api/v1/me` | `{ display_name?: string \| null }` | `{ user: PublicUser }` |

`PublicUser`：`{ id, username, email: string|null, display_name: string|null, class_name: string|null, role, status, must_change_password, created_at, last_seen_at }`。用户只能修改自己的 `display_name`；用户名、邮箱与班级由管理端维护。空字符串、纯空白或仅含 `?` / `？` / 替换字符的显示名统一保存为 `null`，界面回退到用户名。临时密码会话可读取 `/api/v1/me`，但不能修改资料。

## 课程

学习端课程接口由通用 provider 与已发布课程合并；学生只收到 `enabled=1` 且按班级可见的课程，详情、整包、单文件与 classic 接口对不可见课程统一返回 404。管理端课程 API 与课程包存储保留给课程发布使用。

> main 发布线只接受 `classic/course.json` 的 classic 课程包；RPGJS artifact/manifest 格式在 `dev` 分支继续，不属于当前上传契约。

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/courses` | — | `{ courses: AdminCourse[] }` |
| POST | `/courses` | `{ pack: Record<string, string> }` | 201：`{ course: AdminCourse }` |
| PATCH | `/courses/:id` | `{ enabled?: boolean, visible_classes?: string[] \| null }` | `{ course: AdminCourse }` |
| GET | `/classes` | — | `{ classes: string[] }`；仅管理员，返回学生班级与课程已引用班级的并集 |

`AdminCourse` 在学习端课程字段基础上增加 `enabled: boolean, visible_classes: string[] | null, created_at, updated_at`。`visible_classes` 为 `null` 表示全部班级可见；数组表示仅这些班级的学生可见（空数组表示对全部学生隐藏）。教师可继续上下架课程，但只有管理员能修改 `visible_classes`。学生端课程目录会过滤不可见课程，课程详情/包/文件与 classic 接口对不可见课程统一返回 404。上传沿用服务端课程包 schema 校验；同 slug 上传会创建新版本并启用课程。配置 R2 时课程正文写入尝试唯一的版本化对象，D1 只保存元数据，`pack_json` 为 `NULL`；R2 写失败不修改 D1，D1 写失败会清理本次 R2 对象，课程元数据与审计同批提交。读取 R2 时校验字节数和 SHA-256，损坏、不可用或对象缺失返回 503；未配置 R2 时只使用 D1 `pack_json`，不再回读历史 R2/D1 双写数据。编码后超过 1.5 MB 仍返回 413，作为当前上传 API 的统一限制。

## 初始化入口

唯一初始化入口为 `POST /api/v1/setup`，只允许空实例调用，返回 `201 { user, instance_name }`。学习端四步向导使用该入口；管理面板空实例时根据 `GET /api/v1/auth/status` 的 `setup_url` 跳转，不再提供初始化表单。`/setup` 创建首个管理员、写入实例名（默认 `CodeQuest`）、记录 `bootstrap` 审计并签发会话；可选传 `course_pack`，请求格式为 `{ instance_name, admin: { username, email?, password, display_name? }, course_pack? }`。登录 `POST /api/v1/auth/login` 使用 `{ identifier, password }`，identifier 可为用户名或邮箱，用户名匹配优先。重复初始化返回 409 `SETUP_COMPLETED`。`auth/status.setup_url` 默认 `/setup`，配置 `LEARNER_URL` 时为其末尾拼接 `/setup`。
