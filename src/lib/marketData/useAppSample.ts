import { createContext, useContext } from "react";

/**
 * True while the whole app shows sample data and the toolbar says so (demo mode, or the proxy is
 * offline). Provided by the app shell, so pages and cards inside it do not repeat the label, while
 * anything drawn without the toolbar still labels itself. A single feed that falls back to sample
 * while the proxy is up, and saved data shown while the device is offline, keep their own labels.
 */
export const AppSampleContext = createContext(false);

export function useAppSample(): boolean {
  return useContext(AppSampleContext);
}
