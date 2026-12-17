import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Renders `children` only once the placeholder comes within `rootMargin` of the viewport, so heavy
 * below-the-fold widgets (and the code they lazy-load, such as the chart library) do not slow the
 * first paint. Once shown, they stay mounted. Without IntersectionObserver (tests, old browsers)
 * the children render at once.
 */
export function DeferUntilVisible({
  children,
  fallback,
  rootMargin = "200px",
  className,
}: {
  children: ReactNode;
  fallback: ReactNode;
  rootMargin?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, rootMargin]);

  if (visible) return <>{children}</>;
  return (
    <div ref={ref} className={className}>
      {fallback}
    </div>
  );
}
