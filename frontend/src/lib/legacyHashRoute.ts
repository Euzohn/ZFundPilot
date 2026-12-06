type LegacyHashLocation = Pick<Location, "hash">
type LegacyHashHistory = Pick<History, "replaceState">

/**
 * HashRouter 时代的站内链接形如 ``/#/overview?tab=positions``。切换到
 * BrowserRouter 后浏览器会忽略 hash，直接落在首页，因此启动时需要把
 * ``#/overview?tab=positions`` 归一化为 ``/overview?tab=positions``。
 *
 * 只接受站内绝对路径，协议相对地址（如 ``#//example.com``）原样忽略。
 */
export function legacyHashTarget(hash: string): string | null {
  if (!hash.startsWith("#/")) return null
  const target = hash.slice(1)
  if (!target.startsWith("/") || target.startsWith("//")) return null
  return target
}

/** 命中旧 HashRouter 链接时原地改写地址栏，返回是否发生重写。 */
export function redirectLegacyHashRoute(
  location: LegacyHashLocation = window.location,
  history: LegacyHashHistory = window.history,
): boolean {
  const target = legacyHashTarget(location.hash)
  if (target === null) return false
  try {
    history.replaceState(null, "", target)
    return true
  } catch {
    // 地址改写失败不应阻塞应用启动。
    return false
  }
}
