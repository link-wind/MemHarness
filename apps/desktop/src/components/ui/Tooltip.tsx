import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { useState, type ReactElement, type ReactNode } from "react";
import { cn } from "./cn";

export interface TooltipProps {
  children: ReactElement;
  content: ReactNode;
  delay?: number;
  side?: "top" | "bottom" | "left" | "right";
  positionerClassName?: string;
  popupClassName?: string;
}

export function Tooltip({
  children,
  content,
  delay,
  side = "top",
  positionerClassName,
  popupClassName,
}: TooltipProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger ref={setAnchor} render={children} delay={delay} />
      <BaseTooltip.Portal container={anchor?.closest<HTMLElement>("dialog, [data-overlay-root]") ?? undefined}>
        <BaseTooltip.Positioner
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className={cn("z-50", positionerClassName)}
        >
          <BaseTooltip.Popup
            role="tooltip"
            className={
              popupClassName ??
              "mc-glass-popover max-w-64 rounded-lg px-2.5 py-1.5 text-xs text-ink-primary"
            }
          >
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
