import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
import PageHeader from "./PageHeader"

describe("PageHeader", () => {
  it("默认固定在滚动容器顶部", () => {
    const { container } = render(<PageHeader title="组合总览" />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain("sticky")
    expect(root.className).toContain("top-0")
    expect(root.className).not.toContain("top-14")
    expect(root.className).toContain("page-header-glass")
  })

  it("sticky=false 时保留普通文档流", () => {
    const { container } = render(<PageHeader title="组合总览" sticky={false} />)
    expect((container.firstElementChild as HTMLElement).className).not.toContain("sticky")
  })

  it("subheader 与标题一起渲染在吸顶容器内", () => {
    const { getByText, container } = render(
      <PageHeader title="持仓明细" subheader={<span>二级导航</span>} />,
    )
    expect(getByText("二级导航")).toBeInTheDocument()
    expect(container.firstElementChild?.textContent).toContain("二级导航")
  })
})
