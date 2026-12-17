import { Toaster as Sonner, toast } from "sonner";
import { useTheme } from "@/hooks/useTheme";
import { useIsMobile } from "@/hooks/use-mobile";

type ToasterProps = React.ComponentProps<typeof Sonner>;

/**
 * Ink "snackbar" toasts: foreground-coloured capsule-cornered card with background-coloured text
 * (auto-inverts in dark mode). The type is carried by the leading icon colour only, never by a
 * washed background. Gain/loss icons are mixed from --bullish/--bearish so the CVD palette still
 * applies; they are lightened on the dark ink (light theme) and darkened on the light ink (dark).
 */
const iconTone = (token: string) =>
  `group-[.toaster]:[&_[data-icon]]:text-[color-mix(in_srgb,hsl(var(--${token}))_55%,white)] dark:group-[.toaster]:[&_[data-icon]]:text-[color-mix(in_srgb,hsl(var(--${token}))_60%,black)]`;

const Toaster = ({ ...props }: ToasterProps) => {
  const { mode } = useTheme();
  const isMobile = useIsMobile();

  return (
    <Sonner
      theme={mode as ToasterProps["theme"]}
      className="toaster group"
      position={isMobile ? "bottom-center" : "bottom-right"}
      duration={4000}
      toastOptions={{
        classNames: {
          toast:
            "group toast group-[.toaster]:rounded-[14px] group-[.toaster]:border-0 group-[.toaster]:bg-foreground group-[.toaster]:px-4 group-[.toaster]:py-3 group-[.toaster]:font-sans group-[.toaster]:text-[14px] group-[.toaster]:text-background group-[.toaster]:shadow-float",
          title: "group-[.toast]:font-[550]",
          description: "group-[.toast]:text-background/75",
          actionButton:
            "group-[.toast]:!bg-transparent group-[.toast]:!px-1 group-[.toast]:font-[550] group-[.toast]:!text-[hsl(var(--orange-300))] hover:group-[.toast]:underline dark:group-[.toast]:!text-[hsl(var(--orange-900))]",
          cancelButton: "group-[.toast]:!bg-transparent group-[.toast]:!px-1 group-[.toast]:font-[550] group-[.toast]:!text-background/75",
          closeButton:
            "group-[.toast]:!border-background/20 group-[.toast]:!bg-foreground group-[.toast]:!text-background",
          success: iconTone("bullish"),
          error: iconTone("bearish"),
          warning: iconTone("warning"),
          info: iconTone("info"),
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
