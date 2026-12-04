import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { LanguageProvider } from "@/i18n/LanguageContext"
import type { FetchResult, NavUpdateStatus, Position } from "@/api/types"
import { localDateStr } from "@/lib/format"
import NavUpdate from "./NavUpdate"

const mocks = vi.hoisted(() => ({
  getPositions: vi.fn(),
  getNavUpdateStatus: vi.fn(),
  updateNav: vi.fn(),
}))

vi.mock("@/api/client", () => ({ api: mocks }))

function position(fundCode: string, latestDate: string | null): Position {
  return {
    fund_code: fundCode,
    fund_name: `基金${fundCode}`,
    fund_type: "混合型",
    sector: "消费",
    channel: "支付宝",
    tracking_index: "",
    risk_level: "中风险",
    held_shares: 100,
    total_cost: 1000,
    avg_cost_nav: 10,
    latest_nav: latestDate ? 1.2 : null,
    latest_date: latestDate,
    market_value: 120,
    unrealized_pnl: 20,
    realized_pnl: 0,
    return_rate: 0.02,
    annualized_return: null,
    weight: 0.5,
    buy_count: 1,
    sell_count: 0,
    dividend_count: 0,
    dividend_total: 0,
    total_pnl: 20,
    is_open: true,
  }
}

function idleStatus(results: FetchResult[] = []): NavUpdateStatus {
  return { running: false, total: results.length, done: results.length, current: "", phase: "", results, error: "" }
}

function result(fundCode: string, ok: boolean, message = ""): FetchResult {
  return { fund_code: fundCode, ok, written: ok ? 1 : 0, message, code: "", latest_date: null, latest_nav: null }
}

function renderPage() {
  return render(
    <LanguageProvider>
      <NavUpdate />
    </LanguageProvider>,
  )
}

const today = localDateStr()
const yesterday = localDateStr(new Date(Date.now() - 86400000))

beforeEach(() => {
  mocks.getPositions.mockReset()
  mocks.getNavUpdateStatus.mockReset().mockResolvedValue(idleStatus())
  mocks.updateNav.mockReset()
})

describe("NavUpdate 状态列渲染（renderStatus 各分支）", () => {
  it("无更新结果：无净值→待更新徽章，净值过时→过时徽章，当日净值→已是最新图标", async () => {
    mocks.getPositions.mockResolvedValue([
      position("000001", null),
      position("000002", yesterday),
      position("000003", today),
    ])
    renderPage()

    expect(await screen.findByText("待更新")).toBeInTheDocument()
    expect(screen.getByText("过时")).toBeInTheDocument()
    expect(screen.getByTitle("已是最新")).toBeInTheDocument()
    expect(screen.queryByTitle("更新成功")).not.toBeInTheDocument()
  })

  it("有更新结果：成功基金显示成功图标，失败基金 title 展示失败原因", async () => {
    mocks.getPositions.mockResolvedValue([
      position("000001", today),
      position("000002", null),
    ])
    mocks.getNavUpdateStatus.mockResolvedValue(idleStatus([
      result("000001", true),
      result("000002", false, "抓取失败"),
    ]))
    renderPage()

    expect(await screen.findByTitle("更新成功")).toBeInTheDocument()
    expect(screen.getByTitle("抓取失败")).toBeInTheDocument()
    // 失败明细同时汇总展示
    expect(screen.getByText("000002: 抓取失败")).toBeInTheDocument()
    // 结果优先于新鲜度徽章
    expect(screen.queryByText("待更新")).not.toBeInTheDocument()
  })
})

describe("NavUpdate 启动防重复", () => {
  it("启动请求返回后到轮询确认前按钮保持禁用，重复点击不再次触发更新", async () => {
    mocks.getPositions.mockResolvedValue([position("000001", yesterday)])
    let running = false
    mocks.getNavUpdateStatus.mockImplementation(() =>
      Promise.resolve(running ? { ...idleStatus(), running: true } : idleStatus()),
    )
    // 模拟后端：POST 返回即置 running，但状态要等下一次轮询（1.5s）才可见
    mocks.updateNav.mockImplementation(() => {
      running = true
      return Promise.resolve({ ok: true, message: "净值更新已启动", total: 1 })
    })
    renderPage()

    const btn = await screen.findByRole("button", { name: /更新全部基金净值/ })
    fireEvent.click(btn)
    expect(mocks.updateNav).toHaveBeenCalledTimes(1)

    // 请求已返回但轮询尚未确认：按钮禁用，再点不会触发第二次
    expect(btn).toBeDisabled()
    fireEvent.click(btn)
    expect(mocks.updateNav).toHaveBeenCalledTimes(1)

    // 轮询确认 running 后进入更新中：启动按钮消失
    await waitFor(
      () => {
        expect(screen.queryByRole("button", { name: /更新全部基金净值/ })).not.toBeInTheDocument()
      },
      { timeout: 4000 },
    )
  })

  it("启动失败时按钮恢复可用并提示错误", async () => {
    mocks.getPositions.mockResolvedValue([position("000001", yesterday)])
    mocks.updateNav.mockRejectedValue(new Error("净值更新正在进行中"))
    renderPage()

    const btn = await screen.findByRole("button", { name: /更新全部基金净值/ })
    fireEvent.click(btn)
    expect(mocks.updateNav).toHaveBeenCalledTimes(1)

    // 失败即放开按钮，可再次尝试（错误提示渲染在按钮上方）
    await waitFor(() => expect(btn).toBeEnabled())
    expect(await screen.findByText(/净值更新正在进行中/)).toBeInTheDocument()
  })
})