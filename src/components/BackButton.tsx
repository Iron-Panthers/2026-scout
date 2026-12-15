import type { ComponentProps } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The app's one back button (the My Profile page's): a small ghost button with an arrow and
 * "Back". Where it goes is up to `onClick`; say where in `aria-label`/`title` when it isn't
 * simply the previous page. `className` is for placement only (margins, visibility).
 */
export function BackButton({ className, children = "Back", ...props }: Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return (
    <Button variant="ghost" size="sm" className={cn("gap-2 px-2", className)} {...props}>
      <ArrowLeft className="h-4 w-4" />
      {children}
    </Button>
  );
}
