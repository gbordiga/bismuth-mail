import { cn } from "@/lib/utils"

/**
 * Hopper-crystal mark — nested isometric terrace, single currentColor.
 */
export function BismuthMark({
  className,
  title = "Bismuth",
  decorative = false,
}: {
  className?: string
  title?: string
  decorative?: boolean
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={28}
      height={28}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("bismuth-mark shrink-0", className)}
      aria-hidden={decorative ? true : undefined}
      role={decorative ? undefined : "img"}
    >
      {!decorative ? <title>{title}</title> : null}
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M4 12.5 16 5l12 7.5v9L16 29 4 21.5v-9Zm8.5 3.2L16 13.6l3.5 2.1v3.6L16 21.4l-3.5-2.1v-3.6Z"
      />
    </svg>
  )
}
