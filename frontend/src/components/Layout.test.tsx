import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { LanguageProvider } from "@/i18n/LanguageContext"
import { CompareProvider } from "@/contexts/CompareContext"
import Layout from "./Layout"

const mocks = vi.hoisted(() => ({
  getPendingDividendAlertCount: vi.fn(),
  getPendingAlertCount: vi.fn(),
  getProposalCount: vi.fn(),
  getNotificationCount: vi.fn(),
  getPreferences: vi.fn(),
  savePreferences: vi.fn(),
}))

vi.mock("@/api/client", () => ({ api: mocks }))

beforeEach(() => {
  mocks.getPendingDividendAlertCount.mockReset().mockResolvedValue({ count: 0 })
  mocks.getPendingAlertCount.mockReset().mockResolvedValue({ count: 0 })
  mocks.getProposalCount.mockReset().mockResolvedValue({ pending: 2 })
  mocks.getNotificationCount.mockReset().mockResolvedValue({ count: 0 })
  mocks.getPreferences.mockReset().mockResolvedValue({})
  mocks.savePreferences.mockReset().mockResolvedValue({ ok: true })
})

describe("Layout", () => {
  it("收到提案变更事件后重新拉取待处理角标", async () => {
    render(
      <MemoryRouter>
        <LanguageProvider>
          <CompareProvider>
            <Layout />
          </CompareProvider>
        </LanguageProvider>
      </MemoryRouter>,
    )

    await waitFor(() => expect(mocks.getProposalCount).toHaveBeenCalledTimes(1))

    fireEvent(window, new Event("zfund:proposals-changed"))

    await waitFor(() => expect(mocks.getProposalCount).toHaveBeenCalledTimes(2))
  })

  it("通知徽章挂载时拉取未读数，通知变更事件后刷新", async () => {
    mocks.getNotificationCount.mockResolvedValue({ count: 3 })
    render(
      <MemoryRouter>
        <LanguageProvider>
          <CompareProvider>
            <Layout />
          </CompareProvider>
        </LanguageProvider>
      </MemoryRouter>,
    )

    // 移动端顶栏 + 桌面侧栏各一个 Bell，两者都挂载
    await waitFor(() => expect(mocks.getNotificationCount).toHaveBeenCalledTimes(2))

    fireEvent(window, new Event("zfund:notifications-changed"))

    await waitFor(() => expect(mocks.getNotificationCount).toHaveBeenCalledTimes(4))
  })

  it("移动抽屉锁定主滚动容器，Esc 关闭并还原焦点", async () => {
    const { container } = render(
      <MemoryRouter>
        <LanguageProvider>
          <CompareProvider>
            <Layout />
          </CompareProvider>
        </LanguageProvider>
      </MemoryRouter>,
    )

    const trigger = screen.getByRole("button", { name: "打开菜单" })
    fireEvent.click(trigger)

    const dialog = await screen.findByRole("dialog")
    const main = container.querySelector("main") as HTMLElement
    expect(main.style.overflow).toBe("hidden")
    expect(screen.getByRole("button", { name: "关闭菜单" })).toHaveFocus()

    fireEvent.keyDown(dialog, { key: "Escape" })

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(main.style.overflow).toBe("")
  })

  it("路由切换后主滚动容器回到顶部，侧栏品牌不再占用 h1", async () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/overview"]}>
        <LanguageProvider>
          <CompareProvider>
            <Routes>
              <Route element={<Layout />}>
                <Route path="overview" element={<div>overview</div>} />
                <Route path="positions" element={<div>positions</div>} />
              </Route>
            </Routes>
          </CompareProvider>
        </LanguageProvider>
      </MemoryRouter>,
    )

    const main = container.querySelector("main") as HTMLElement
    Object.defineProperty(main, "scrollTop", { value: 480, writable: true, configurable: true })
    expect(container.querySelector("h1")).toBeNull()

    fireEvent.click(container.querySelector('a[href="/positions"]') as HTMLElement)

    await waitFor(() => expect(main.scrollTop).toBe(0))
  })
  it("移动抽屉与桌面侧栏都提供主题和语言入口", async () => {
    render(
      <MemoryRouter>
        <LanguageProvider>
          <CompareProvider>
            <Layout />
          </CompareProvider>
        </LanguageProvider>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole("button", { name: "打开菜单" }))
    const dialog = await screen.findByRole("dialog")

    expect(dialog).toHaveTextContent("主题")
    expect(dialog).toHaveTextContent("语言")
  })

})
