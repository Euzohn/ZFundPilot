import { useEffect, useRef, type ReactNode } from "react"
import { cn } from "@/lib/utils"

interface PageHeaderProps {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  icon?: ReactNode
  tracking?: "default" | "tight"
  truncate?: boolean
  /** 固定在滚动容器顶部；页面自带头部区块（如基金详情）可关闭。 */
  sticky?: boolean
  /** 标题下方的二级导航（Tabs / 筛选栏），随标题栏一起吸顶。 */
  subheader?: ReactNode
  className?: string
}

export default function PageHeader({
  title,
  subtitle,
  actions,
  icon,
  tracking = "tight",
  truncate = false,
  sticky = true,
  subheader,
  className,
}: PageHeaderProps) {
  const rootRef = useRef<HTMLDivElement>(null)

  // 把吸顶标题栏的实际高度暴露给 CSS，供页面内二级吸顶栏定位
  useEffect(() => {
    const el = rootRef.current
    if (!sticky || !el) return
    const root = document.documentElement
    const update = () => root.style.setProperty("--page-header-height", `${el.offsetHeight}px`)
    update()

    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(update)
      observer.observe(el)
    } else {
      window.addEventListener("resize", update)
    }
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", update)
      root.style.removeProperty("--page-header-height")
    }
  }, [sticky])

  return (
    <div
      ref={rootRef}
      className={cn(
        sticky && [
          // 顶栏在移动端已移出滚动容器（不再覆盖内容），吸顶 top 统一为 0；
          // 负外边距只用于抵消内容区内边距、让背景满宽，不参与吸顶定位
          "sticky top-0 z-30 -mx-4 -mt-4 px-4 pb-2 pt-3 page-header-glass",
          "md:-mx-8 md:-mt-6 md:px-8 md:pb-4 md:pt-6",
        ],
        className,
      )}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {icon && <span className="shrink-0 text-primary">{icon}</span>}
          <div className="min-w-0">
            <h1
              className={cn(
                "text-2xl md:text-3xl font-bold",
                tracking === "tight" && "tracking-tight",
                truncate && "truncate",
              )}
            >
              {title}
            </h1>
            {subtitle && (
              <p className="mt-0.5 text-xs text-muted-foreground md:mt-1 md:text-sm">{subtitle}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {subheader && <div className="mt-2 md:mt-3">{subheader}</div>}
    </div>
  )
}
