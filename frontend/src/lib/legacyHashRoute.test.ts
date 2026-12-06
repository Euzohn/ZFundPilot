import { describe, expect, it, vi } from "vitest"

import { legacyHashTarget, redirectLegacyHashRoute } from "./legacyHashRoute"

describe("legacyHashTarget", () => {
  it("把旧 Hash 路由转换为站内路径", () => {
    expect(legacyHashTarget("#/overview")).toBe("/overview")
    expect(legacyHashTarget("#/transactions?tab=logs")).toBe(
      "/transactions?tab=logs",
    )
    expect(legacyHashTarget("#/fund/005827")).toBe("/fund/005827")
    expect(legacyHashTarget("#/")).toBe("/")
  })

  it("普通锚点与空 hash 不处理", () => {
    expect(legacyHashTarget("")).toBeNull()
    expect(legacyHashTarget("#")).toBeNull()
    expect(legacyHashTarget("#overview")).toBeNull()
    expect(legacyHashTarget("#section-1")).toBeNull()
  })

  it("拒绝协议相对地址", () => {
    expect(legacyHashTarget("#//evil.example/path")).toBeNull()
    expect(legacyHashTarget("#///evil.example/path")).toBeNull()
  })
})

describe("redirectLegacyHashRoute", () => {
  it("命中旧 Hash 链接时原地改写地址", () => {
    const replaceState = vi.fn()

    expect(
      redirectLegacyHashRoute({ hash: "#/risk?tab=overview" }, { replaceState }),
    ).toBe(true)
    expect(replaceState).toHaveBeenCalledWith(null, "", "/risk?tab=overview")
  })

  it("非旧 Hash 链接不做任何改写", () => {
    const replaceState = vi.fn()

    expect(redirectLegacyHashRoute({ hash: "#section" }, { replaceState })).toBe(
      false,
    )
    expect(replaceState).not.toHaveBeenCalled()
  })

  it("replaceState 抛错时不阻塞启动", () => {
    const replaceState = vi.fn(() => {
      throw new Error("history unavailable")
    })

    expect(
      redirectLegacyHashRoute({ hash: "#/overview" }, { replaceState }),
    ).toBe(false)
  })
})
