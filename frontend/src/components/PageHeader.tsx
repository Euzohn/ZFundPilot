import type { ReactNode } from "react"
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
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex items-start justify-between gap-4",
        sticky && [
          // 抵消 Layout 内容区上下内边距，让标题栏在滚动时贴住顶栏且背景满宽
          "sticky top-14 z-30 -mx-4 -mt-4 border-b border-border/50 bg-background/95 px-4 pb-3 pt-4",
          "backdrop-blur-md md:top-0 md:-mx-8 md:-mt-6 md:px-8 md:pb-4 md:pt-6",
        ],
        className,
      )}
    >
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
            <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
          )}
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
