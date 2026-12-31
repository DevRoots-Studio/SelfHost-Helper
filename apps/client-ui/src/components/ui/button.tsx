import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

/** Buttons (design: T3 Code). `render` turns it into a link or any other element. */
export const buttonVariants = cva(
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[var(--control-radius)] border text-sm font-medium outline-none [transition:box-shadow_150ms_ease,background-color_150ms_ease,color_150ms_ease,scale_160ms_var(--ease-out)] select-none before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--control-radius)-1px)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background active:not-aria-[haspopup]:scale-[0.97] disabled:pointer-events-none disabled:opacity-60 aria-disabled:pointer-events-none aria-disabled:opacity-60 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "border-primary bg-primary text-primary-foreground shadow-xs shadow-primary/24 inset-shadow-[0_1px_--theme(--color-white/16%)] hover:bg-primary/90 active:inset-shadow-[0_1px_--theme(--color-black/8%)]",
        outline:
          "border-input bg-popover text-foreground shadow-xs/5 hover:bg-accent/60 dark:bg-input/32 dark:hover:bg-input/64 [&_svg]:text-muted-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground hover:bg-accent",
        ghost:
          "border-transparent text-foreground hover:bg-accent data-[popup-open]:bg-accent [&_svg]:text-muted-foreground",
        "ghost-muted":
          "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground data-[popup-open]:bg-accent",
        destructive:
          "border-destructive bg-destructive text-white shadow-xs shadow-destructive/24 inset-shadow-[0_1px_--theme(--color-white/16%)] hover:bg-destructive/90",
        "destructive-outline":
          "border-input bg-popover text-destructive-foreground shadow-xs/5 hover:border-destructive/32 hover:bg-destructive/4 dark:bg-input/32",
        link: "border-transparent px-0 text-primary underline-offset-4 hover:underline",
      },
      size: {
        xs: "h-6 gap-1.5 rounded-md px-2 text-xs touch:h-9 touch:rounded-lg touch:px-3 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-7 gap-1.5 px-2.5 touch:h-10 touch:px-3.5",
        default: "h-8 px-3 touch:h-11 touch:px-4",
        lg: "h-9 px-3.5 touch:h-12 touch:px-5",
        icon: "size-8 touch:size-11 touch:[&_svg:not([class*='size-'])]:size-5",
        "icon-sm": "size-7 touch:size-10",
        "icon-xs":
          "size-6 rounded-md touch:size-9 touch:rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface ButtonProps
  extends useRender.ComponentProps<"button">, VariantProps<typeof buttonVariants> {}

export function Button({ className, variant, size, render, ...props }: ButtonProps) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        className: cn(buttonVariants({ variant, size }), className),
        ...(render ? {} : { type: "button" as const }),
      },
      props,
    ),
  });
}
