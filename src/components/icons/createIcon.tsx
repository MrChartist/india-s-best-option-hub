import { forwardRef, type ReactNode, type SVGProps } from "react";

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "ref"> {
  /** Pixel size (width = height). Defaults to 24; `className` sizing (e.g. `h-4 w-4`) also works. */
  size?: number | string;
  /** Stroke width in the 24-unit viewBox. Defaults to 1.75. */
  strokeWidth?: number | string;
}

/** Component type for any Option Hub icon (drop-in for lucide's `LucideIcon`). */
export type IconComponent = React.ForwardRefExoticComponent<IconProps & React.RefAttributes<SVGSVGElement>>;

/**
 * Option Hub icon factory. 24x24 viewBox, 20x20 live area, round caps/joins, currentColor.
 * Accent shapes inside `children` use `fill="currentColor"` with an opacity so they theme
 * automatically in light/dark and on the orange active pill.
 */
export function createIcon(displayName: string, children: ReactNode): IconComponent {
  const Icon = forwardRef<SVGSVGElement, IconProps>(
    ({ size = 24, strokeWidth = 1.75, "aria-hidden": ariaHidden = true, ...rest }, ref) => (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={ariaHidden}
        {...rest}
      >
        {children}
      </svg>
    ),
  );
  Icon.displayName = displayName;
  return Icon;
}
