/**
 * Monaco 语言服务 worker。
 *
 * classic 课程只注册 basic-languages 的 Monarch 高亮（JavaScript/Python/Java/C++/Shell），
 * 这些高亮在主线程完成，不需要语言服务；因此这里保持一个最小 worker，
 * 既保留 `MonacoEnvironment.getWorker` 接线，又不把 TypeScript / JSON / CSS / HTML
 * 语言服务（合计数 MB）打进产物。未来若接入语言服务，再在此按需引入。
 */
self.onmessage = () => undefined;
