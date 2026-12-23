import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

/** Token helper: every colour is an HSL channel triple in src/index.css. */
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`;

/** A pixel size that follows the user's text size (Personalise › Text size sets --text-scale). */
const scaled = (px: number) => `calc(${px}px * var(--text-scale, 1))`;

export default {
  darkMode: ["class"],
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "Inter Fallback", "system-ui", "-apple-system", "Segoe UI", "sans-serif"],
        num: ["Inter", "Inter Fallback", "system-ui", "-apple-system", "sans-serif"],
        brand: ['"Plus Jakarta Sans"', "Inter", "system-ui", "sans-serif"],
        display: ["Inter", "Inter Fallback", "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "SF Mono", "Menlo", "monospace"],
      },
      // Calm-fintech type scale: 14px body, two weights (450 regular, 550 medium), hierarchy from
      // size and colour. Numbers get their own hero/large sizes.
      // Every named size follows --text-scale (90 %, 100 %, 110 % or 120 %, set on <html>).
      fontSize: {
        micro: [scaled(10), { lineHeight: scaled(12), letterSpacing: "0.02em", fontWeight: "550" }],
        colhead: [scaled(11), { lineHeight: scaled(14), letterSpacing: "0.04em", fontWeight: "550" }],
        label: [scaled(12), { lineHeight: scaled(16), letterSpacing: "0", fontWeight: "450" }],
        "body-sm": [scaled(12), { lineHeight: scaled(16), fontWeight: "500" }],
        body: [scaled(14), { lineHeight: scaled(20), fontWeight: "450" }],
        headline: [scaled(14), { lineHeight: scaled(20), fontWeight: "550" }],
        lead: [scaled(15), { lineHeight: scaled(20), fontWeight: "550" }],
        title: [scaled(18), { lineHeight: scaled(24), letterSpacing: "-0.005em", fontWeight: "550" }],
        display: [scaled(24), { lineHeight: scaled(32), letterSpacing: "-0.01em", fontWeight: "600" }],
        "num-lg": [scaled(20), { lineHeight: scaled(26), letterSpacing: "-0.005em", fontWeight: "550" }],
        "num-hero": [scaled(28), { lineHeight: scaled(32), letterSpacing: "-0.01em", fontWeight: "550" }],
        // Tailwind's default steps, same sizes, scaled.
        xs: [scaled(12), { lineHeight: scaled(16) }],
        sm: [scaled(14), { lineHeight: scaled(20) }],
        base: [scaled(16), { lineHeight: scaled(24) }],
        lg: [scaled(18), { lineHeight: scaled(28) }],
        xl: [scaled(20), { lineHeight: scaled(28) }],
        "2xl": [scaled(24), { lineHeight: scaled(32) }],
        "3xl": [scaled(30), { lineHeight: scaled(36) }],
      },
      // Inter is a variable font: "medium" is 550 (between Groww-like 535 and semibold), "regular" 450.
      fontWeight: {
        regular: "450",
        medium: "550",
      },
      colors: {
        border: token("border"),
        input: token("input"),
        ring: token("ring"),
        background: token("background"),
        foreground: token("foreground"),
        surface: token("surface"),
        window: {
          DEFAULT: token("window"),
          backdrop: token("window-backdrop"),
        },
        // Alpha is part of these tokens, so they take no <alpha-value>.
        separator: {
          DEFAULT: "hsl(var(--separator))",
          strong: "hsl(var(--separator-strong))",
        },
        selection: {
          DEFAULT: token("selection-focused"),
          foreground: token("selection-focused-foreground"),
          unfocused: "hsl(var(--selection-unfocused))",
        },
        control: {
          DEFAULT: token("control"),
          track: "hsl(var(--control-track))",
        },
        // Segmented controls: recessed track, raised thumb.
        segment: {
          DEFAULT: token("segment-on"),
          track: "hsl(var(--segment-track))",
        },
        knob: token("knob"),
        // Grouped (inset) lists: System Settings-style backdrop and the rows that sit on it.
        grouped: {
          DEFAULT: token("grouped"),
          row: token("grouped-row"),
        },
        zebra: "hsl(var(--zebra))",
        primary: {
          DEFAULT: token("primary"),
          foreground: token("primary-foreground"),
          hover: token("primary-hover"),
          ink: token("primary-ink"),
        },
        secondary: {
          DEFAULT: token("secondary"),
          foreground: token("secondary-foreground"),
        },
        destructive: {
          DEFAULT: token("destructive"),
          foreground: token("destructive-foreground"),
        },
        muted: {
          DEFAULT: token("muted"),
          foreground: token("muted-foreground"),
          "foreground-subtle": token("muted-foreground-subtle"),
        },
        accent: {
          DEFAULT: token("accent"),
          foreground: token("accent-foreground"),
        },
        popover: {
          DEFAULT: token("popover"),
          foreground: token("popover-foreground"),
        },
        card: {
          DEFAULT: token("card"),
          foreground: token("card-foreground"),
        },
        sidebar: {
          DEFAULT: token("sidebar-background"),
          foreground: token("sidebar-foreground"),
          accent: token("sidebar-accent"),
          "accent-foreground": token("sidebar-accent-foreground"),
          border: token("sidebar-border"),
          ring: token("sidebar-ring"),
        },
        bullish: {
          DEFAULT: token("bullish"),
          foreground: token("bullish-foreground"),
        },
        bearish: {
          DEFAULT: token("bearish"),
          foreground: token("bearish-foreground"),
        },
        warning: token("warning"),
        info: token("info"),
        product: {
          DEFAULT: token("product"),
          wash: token("wash-info"),
        },
        wash: {
          profit: token("wash-profit"),
          loss: token("wash-loss"),
          warning: token("wash-warning"),
          brand: token("wash-brand"),
          info: token("wash-info"),
          itm: token("wash-itm"),
        },
        chart: {
          call: token("chart-call"),
          put: token("chart-put"),
          1: token("chart-1"),
          2: token("chart-2"),
          3: token("chart-3"),
          4: token("chart-4"),
          5: token("chart-5"),
          "4-ink": token("chart-4-ink"),
          "5-ink": token("chart-5-ink"),
        },
      },
      // macOS radius scale: text fields 5px, push buttons and segments 6px, menus 8px, group boxes 10px, sheets 12px.
      // Personalise › Corners (html[data-corners]) swaps these variables; the fallbacks are the
      // default "round" look.
      borderRadius: {
        lg: "var(--radius)",
        md: "var(--radius-md, 8px)",
        sm: "var(--radius-sm, 5px)",
        // Capsule design: every control (button, tab, chip, badge, select, input) is fully round;
        // surfaces get soft, generous corners.
        segment: "var(--radius-segment, 7px)",
        chip: "var(--radius-pill, 999px)",
        pill: "var(--radius-pill, 999px)",
        tab: "var(--radius-pill, 999px)",
        tile: "var(--radius-tile, 14px)",
        card: "var(--radius-card, 18px)",
        panel: "var(--radius-panel, 20px)",
        capsule: "var(--radius-pill, 999px)",
      },
      boxShadow: {
        card: "var(--shadow-card)",
        "card-hover": "var(--shadow-card-hover)",
        float: "var(--shadow-float)",
        ember: "var(--shadow-ember)",
        focus: "var(--focus-ring)",
        control: "var(--shadow-control)",
        segment: "var(--shadow-segment)",
        window: "var(--shadow-window)",
      },
      transitionTimingFunction: {
        expo: "cubic-bezier(0.16, 1, 0.3, 1)",
        press: "cubic-bezier(0.25, 1, 0.5, 1)",
        out: "var(--ease-out)",
        spring: "var(--ease-spring)",
      },
      transitionDuration: {
        fast: "120ms",
        base: "180ms",
        page: "160ms",
        hover: "150ms",
        sheet: "280ms",
        settle: "500ms",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
      },
    },
  },
  plugins: [tailwindcssAnimate],
} satisfies Config;
