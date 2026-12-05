import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { initialPositionsViewMode } from "./Positions"

function mockViewport(isMobile: boolean) {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === "(max-width: 767px)" ? isMobile : false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })))
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("Positions 视图偏好", () => {
  it("手机端优先尊重已保存的列表视图", () => {
    localStorage.setItem("zfundpilot_positionsView", "list")
    mockViewport(true)
    expect(initialPositionsViewMode()).toBe("list")
  })

  it("桌面端优先尊重已保存的网格视图", () => {
    localStorage.setItem("zfundpilot_positionsView", "grid")
    mockViewport(false)
    expect(initialPositionsViewMode()).toBe("grid")
  })

  it("首次手机访问默认网格卡片", () => {
    mockViewport(true)
    expect(initialPositionsViewMode()).toBe("grid")
  })

  it("首次桌面访问默认分析列表", () => {
    mockViewport(false)
    expect(initialPositionsViewMode()).toBe("list")
  })
})
