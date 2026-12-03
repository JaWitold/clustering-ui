import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Tabs as TabsPrimitive } from "radix-ui"

function Tabs({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  return (
    <TabsPrimitive.Root
      data-slot="tabs"
      data-orientation={orientation}
      className={cn(
        "group/tabs flex gap-2 data-horizontal:flex-col",
        className
      )}
      {...props}
    />
  )
}

const tabsListVariants = cva(
  "group/tabs-list relative inline-flex items-center text-muted-foreground",
  {
    variants: {
      variant: {
        default: "w-fit justify-center rounded-lg bg-muted p-[3px] group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
        line: "w-fit justify-center gap-1 rounded-none bg-transparent group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col",
        pill: "flex-wrap max-w-full rounded-lg bg-muted/70 border border-border/70 p-0.5 text-xs gap-0.5 h-auto",
        underline: "w-full justify-start gap-1 rounded-none border-b border-border bg-transparent p-0 h-auto overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function TabsList({
  className,
  variant = "default",
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List> &
  VariantProps<typeof tabsListVariants>) {
  const listRef = React.useRef<HTMLDivElement | null>(null)
  const [indicator, setIndicator] = React.useState<{ x: number; y: number; w: number; h: number; animated: boolean } | null>(null)
  const useSlider = variant === "pill" || variant === "underline"

  React.useLayoutEffect(() => {
    const el = listRef.current
    if (!el || !useSlider) return

    const sync = (animated: boolean) => {
      const active = el.querySelector<HTMLElement>('[data-slot="tabs-trigger"][data-state="active"], [data-slot="tabs-trigger"][aria-selected="true"]')
      if (!active) {
        setIndicator(null)
        return
      }
      setIndicator((prev) => ({
        x: active.offsetLeft,
        y: active.offsetTop,
        w: active.offsetWidth,
        h: active.offsetHeight,
        animated: prev !== null && animated,
      }))
    }

    sync(false)
    const mo = new MutationObserver(() => sync(true))
    mo.observe(el, { subtree: true, attributes: true, attributeFilter: ["data-state", "aria-selected"] })
    const ro = new ResizeObserver(() => sync(false))
    ro.observe(el)
    return () => {
      mo.disconnect()
      ro.disconnect()
    }
  }, [useSlider])

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      data-variant={variant}
      data-has-indicator={indicator ? "true" : undefined}
      className={cn(tabsListVariants({ variant }), className)}
      {...props}
    >
      {useSlider && indicator && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-0 left-0 z-0 motion-reduce:transition-none",
            variant === "pill"
              ? "rounded-md bg-background border border-border/60 shadow-xs"
              : "bottom-0 top-auto h-[2px] rounded-full bg-primary",
            indicator.animated && "transition-[transform,width,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
          )}
          style={
            variant === "pill"
              ? {
                  width: indicator.w,
                  height: indicator.h,
                  transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)`,
                }
              : {
                  width: indicator.w,
                  transform: `translate3d(${indicator.x}px, 0, 0)`,
                }
          }
        />
      )}
      {children}
    </TabsPrimitive.List>
  )
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative z-10 inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        "group-data-[variant=default]/tabs-list:h-[calc(100%-1px)] group-data-[variant=default]/tabs-list:flex-1 group-data-[variant=default]/tabs-list:rounded-md group-data-[variant=default]/tabs-list:border group-data-[variant=default]/tabs-list:border-transparent group-data-[variant=default]/tabs-list:px-1.5 group-data-[variant=default]/tabs-list:py-0.5 group-data-[variant=default]/tabs-list:text-sm group-data-[variant=default]/tabs-list:text-foreground/60 group-data-[variant=default]/tabs-list:hover:text-foreground group-data-[variant=default]/tabs-list:data-active:bg-background group-data-[variant=default]/tabs-list:data-active:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm",
        "group-data-[variant=pill]/tabs-list:px-3 group-data-[variant=pill]/tabs-list:py-1.5 group-data-[variant=pill]/tabs-list:rounded-md group-data-[variant=pill]/tabs-list:border group-data-[variant=pill]/tabs-list:border-transparent group-data-[variant=pill]/tabs-list:text-xs group-data-[variant=pill]/tabs-list:text-muted-foreground group-data-[variant=pill]/tabs-list:hover:text-foreground group-data-[variant=pill]/tabs-list:data-active:text-foreground group-data-[variant=pill]/tabs-list:not-group-data-[has-indicator=true]/tabs-list:data-active:bg-background group-data-[variant=pill]/tabs-list:not-group-data-[has-indicator=true]/tabs-list:data-active:border-border/60 group-data-[variant=pill]/tabs-list:not-group-data-[has-indicator=true]/tabs-list:data-active:shadow-sm",
        "group-data-[variant=underline]/tabs-list:px-2.5 group-data-[variant=underline]/tabs-list:sm:px-3 group-data-[variant=underline]/tabs-list:py-2 group-data-[variant=underline]/tabs-list:text-xs group-data-[variant=underline]/tabs-list:font-semibold group-data-[variant=underline]/tabs-list:border-b-2 group-data-[variant=underline]/tabs-list:border-transparent group-data-[variant=underline]/tabs-list:rounded-none group-data-[variant=underline]/tabs-list:text-muted-foreground group-data-[variant=underline]/tabs-list:hover:text-foreground group-data-[variant=underline]/tabs-list:data-active:text-foreground group-data-[variant=underline]/tabs-list:not-group-data-[has-indicator=true]/tabs-list:data-active:border-primary",
        "group-data-[variant=line]/tabs-list:px-1.5 group-data-[variant=line]/tabs-list:py-0.5 group-data-[variant=line]/tabs-list:text-sm group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:text-foreground/60 group-data-[variant=line]/tabs-list:hover:text-foreground group-data-[variant=line]/tabs-list:data-active:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants }
