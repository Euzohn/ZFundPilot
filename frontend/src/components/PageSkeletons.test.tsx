import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import { OverviewSkeleton, PositionsSkeleton, TransactionListSkeleton } from "./PageSkeletons"

describe("PageSkeletons", () => {
  it("骨架屏带可访问的加载状态与标签", () => {
    const { rerender } = render(<OverviewSkeleton title="组合总览" label="加载中..." />)
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true")
    expect(screen.getByText("加载中...")).toBeInTheDocument()

    rerender(<PositionsSkeleton title="持仓明细" label="加载持仓..." />)
    expect(screen.getByText("加载持仓...")).toBeInTheDocument()

    rerender(<TransactionListSkeleton label="加载流水..." />)
    expect(screen.getByText("加载流水...")).toBeInTheDocument()
  })
})
