import { afterEach, describe, expect, it, vi } from "vitest"
import { act, render } from "@testing-library/react"
import AppToaster from "./AppToaster"

type ToasterProps = { theme?: string; position?: string; offset?: number; mobileOffset?: number }

const toaster = vi.hoisted(() => vi.fn((_props: ToasterProps) => null))

vi.mock("sonner", () => ({ Toaster: toaster }))

afterEach(() => {
  document.documentElement.classList.remove("dark")
  toaster.mockClear()
})

describe("AppToaster", () => {
  it("跟随应用深色主题切换", async () => {
    render(<AppToaster />)
    expect(toaster.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ theme: "light", position: "bottom-right" }),
    )

    await act(async () => {
      document.documentElement.classList.add("dark")
    })

    expect(toaster.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ theme: "dark" }),
    )
  })
})
