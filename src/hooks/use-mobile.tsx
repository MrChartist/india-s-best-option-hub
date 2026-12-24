import * as React from "react";

const MOBILE_BREAKPOINT = 768;
const isPhoneWidth = () => typeof window !== "undefined" && window.innerWidth < MOBILE_BREAKPOINT;

/**
 * True below 768 px. Known from the first render: starting with "no" drew the desktop layout first on
 * every phone and then swapped it, which cost time and made the page jump.
 */
export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState(isPhoneWidth);

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const onChange = () => setIsMobile(isPhoneWidth());
    mql.addEventListener("change", onChange);
    onChange();
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return isMobile;
}
