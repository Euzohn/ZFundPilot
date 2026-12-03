import type { ReactNode } from "react"
import PageHeader from "./PageHeader"
import { Card, CardContent } from "./ui/card"
import { Skeleton } from "./ui/skeleton"
import { cn } from "@/lib/utils"

function SkeletonStatus({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

/** 表格骨架：用于首屏加载，避免整页 spinner 造成的布局跳动。 */
export function TableSkeleton({
  rows = 6,
  cols = 6,
  className,
}: {
  rows?: number
  cols?: number
  className?: string
}) {
  return (
    <div aria-hidden="true" className={cn("space-y-2", className)}>
      <div className="flex gap-3 rounded-md border border-border bg-muted/30 px-4 py-3">
        {Array.from({ length: cols }).map((_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-3 px-4 py-2.5">
          {Array.from({ length: cols }).map((_, c) => (
            <Skeleton key={c} className={cn("h-4 flex-1", c === 0 && "max-w-[26%]")} />
          ))}
        </div>
      ))}
    </div>
  )
}

export function OverviewSkeleton({
  title,
  icon,
  label,
}: {
  title: ReactNode
  icon?: ReactNode
  label: string
}) {
  return (
    <SkeletonStatus label={label}>
      <div className="space-y-6">
        <PageHeader title={title} icon={icon} />
        <div aria-hidden="true" className="space-y-3 md:space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5 md:gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-4">
            <Skeleton className="h-44 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
            <Skeleton className="h-44 rounded-xl" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4">
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4 md:gap-4 xl:grid-cols-5">
            <Skeleton className="h-64 rounded-xl md:col-span-2" />
            <Skeleton className="h-64 rounded-xl" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        </div>
      </div>
    </SkeletonStatus>
  )
}

export function PositionsSkeleton({
  title,
  icon,
  label,
}: {
  title: ReactNode
  icon?: ReactNode
  label: string
}) {
  return (
    <SkeletonStatus label={label}>
      <div className="space-y-6">
        <PageHeader
          title={title}
          icon={icon}
          subheader={
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-64 max-w-full" />
              <Skeleton className="hidden h-8 w-32 sm:block" />
            </div>
          }
        />
        <div aria-hidden="true" className="space-y-4">
          <Card>
            <CardContent className="pt-6">
              <TableSkeleton rows={8} cols={7} />
            </CardContent>
          </Card>
        </div>
      </div>
    </SkeletonStatus>
  )
}

export function TransactionListSkeleton({ label }: { label: string }) {
  return (
    <SkeletonStatus label={label}>
      <Card>
        <CardContent className="pt-6" aria-hidden="true">
          <div className="mb-4 flex flex-wrap gap-2">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-8 w-28" />
            <Skeleton className="ml-auto h-8 w-56 max-w-full" />
          </div>
          <TableSkeleton rows={8} cols={8} />
        </CardContent>
      </Card>
    </SkeletonStatus>
  )
}
