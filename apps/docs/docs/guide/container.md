---
title: Container Shell
sidebar_position: 9
description: 在浏览器真实容器中使用 Shell、C/C++、Java、Python 与 JavaScript。
---

# Container Shell

Container Shell 提供五种 Alpine 开发环境（Shell、C/C++、Java、Python、JavaScript），通过浏览器内的 container2wasm 运行。xterm 只传输字节，命令由容器内的真实 Shell 执行。

## 进入、切换与退出

1. 从课程列表或自由模式的 Shell 标签进入；未登录访问 `/container` 会先跳登录。
2. 顶栏选择器切换环境；切换环境或首次进入会下载对应运行时工件。
3. 重置会关闭旧会话并新开容器，清空文件与历史状态；退出会关闭会话。
4. 五种环境都包含 git/vim/nano。Shell 额外提供 procps 与 iproute；C/C++ 含编译器与 GDB，Java 含 OpenJDK 21。

## 文件与判题

- 可以把文件写入容器，再用 Shell 脚本读取、转换或检查。
- Shell 脚本题与文件存在性检查在同一真实容器会话中完成；stdin 与预设文件真实写入容器。
- 自动判题每次运行使用独立临时目录、串行执行、独立超时与 1 MiB 输出上限。
- `file-exists` 与 `command-stdout` 通过容器内 Shell 探针完成，不是前端模拟状态。

## 网络、缓存与尺寸

- 容器默认禁网，不能访问外网或本地端口。
- SharedArrayBuffer 与 WasmGC 需要 COOP/COEP 跨源隔离头和较新的浏览器。
- 工件压缩字节先做 SHA-256 校验，再通过 Cache API 缓存；首次下载会显示进度。
- 当前纯 WASI 容器没有 PTY resize 通道。窗口缩放后网格保持不变，需要新尺寸请重启容器。

:::warning 工件由实例提供

运行时工件由部署者构建并上传到 R2，不从第三方 CDN 热链。工件缺失时界面会提示环境不可用，请联系实例管理员。

:::
