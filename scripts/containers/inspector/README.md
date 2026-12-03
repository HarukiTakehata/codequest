# cq-inspector

Internal c2w container daemon. It listens only on the guest virtual NIC, requires
`CQ_INSPECTOR_TOKEN`, and exposes the inspect/exec/file API used by classic c2w
judging. The browser runtime prefers this daemon and falls back to the BusyBox
`nc` agent only when the daemon asset is missing.

## Build

```bash
npm run inspector:build          # build via golang:1.26-bookworm + update web asset
node scripts/build-inspector-daemon.mjs --skip-build   # reuse an existing binary
```

Output:

- `scripts/containers/inspector/cq-inspector-linux-amd64`

This binary exists only while building the language images. After packaging the
images, delete it and keep only the Go source in the repository.

## Run

```bash
CQ_INSPECTOR_TOKEN=test-token CQ_INSPECTOR_PORT=8123 ./cq-inspector-linux-amd64
```

Environment:

- `CQ_INSPECTOR_TOKEN`：必填，`Authorization: Bearer <token>`。
- `CQ_INSPECTOR_PORT`：默认 `8123`。
- `CQ_INSPECTOR_ROOTS`：允许访问的根目录，默认 `/workspace:/tmp:/home/student:/opt/cq-inspector`。

## API

- `GET /v1/health`
- `GET /v1/processes`
- `GET /v1/ports`
- `GET /v1/fs/stat?path=...`
- `GET /v1/fs/list?path=...&limit=...`
- `GET /v1/fs/read?path=...&maxBytes=...`
- `GET /v1/fs/export?path=...`
- `POST /v1/shell/exec`（JSON：`cmd`/`cwd`/`stdin`/`timeoutMs`）
- `POST /v1/fs/import`（JSON：`path`/`contentBase64`/`mkdirp`/`overwrite`）

兼容旧 shell agent 的 `/cgi-bin/inspector?action=...` 表单接口。

## 设计约束

- 只绑定虚拟 NIC，不桥接外网。
- `/bin/sh -c` 非交互执行，带超时、输出上限和进程组回收。
- 文件路径必须落在 `CQ_INSPECTOR_ROOTS` 内。
- 不向 stdout/stderr 写访问日志，避免污染 xterm。
