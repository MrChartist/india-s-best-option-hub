import { useCallback, useEffect, useState } from "react";
import { getActiveBroker, onBrokerCredentialsChange } from "@/lib/brokerConfig";
import { BROKER_PRESETS } from "@/lib/options/charges";

/** localStorage key holding the broker last picked in any charges selector. */
export const CHARGES_BROKER_KEY = "mc_charges_broker_v1";
export const FALLBACK_CHARGES_BROKER = "zerodha";

/** Broker Settings ids that name the same broker as a differently spelled charges preset. */
const SETTINGS_TO_PRESET: Record<string, string> = { angelone: "angel" };

const hasPreset = (id: string | null | undefined): id is string => !!id && BROKER_PRESETS.some((b) => b.id === id);

/**
 * The broker a charges selector starts from:
 * 1. the broker chosen in Broker Settings, when it has a charges preset;
 * 2. else the broker last picked in any charges selector;
 * 3. else Zerodha.
 */
export function resolveDefaultChargesBroker(settingsBrokerId: string | null | undefined, lastPicked: string | null | undefined): string {
  const mapped = settingsBrokerId ? (SETTINGS_TO_PRESET[settingsBrokerId] ?? settingsBrokerId) : null;
  if (hasPreset(mapped)) return mapped;
  if (hasPreset(lastPicked)) return lastPicked;
  return FALLBACK_CHARGES_BROKER;
}

function readLastPicked(): string | null {
  try {
    return window.localStorage.getItem(CHARGES_BROKER_KEY);
  } catch {
    return null;
  }
}

function writeLastPicked(id: string): void {
  try {
    window.localStorage.setItem(CHARGES_BROKER_KEY, id);
  } catch {
    /* storage unavailable: the choice lasts for this page only */
  }
}

function currentDefault(): string {
  let settingsId: string | null = null;
  try {
    settingsId = getActiveBroker()?.brokerId ?? null;
  } catch {
    settingsId = null;
  }
  return resolveDefaultChargesBroker(settingsId, readLastPicked());
}

/**
 * State for a charges broker selector. Starts from resolveDefaultChargesBroker(); picking a broker
 * stores it as the last choice. Until the user picks one on this page, a change in Broker Settings
 * (save, unlock, switch active) moves the default with it.
 */
export function useDefaultChargesBroker(): [string, (id: string) => void] {
  const [picked, setPicked] = useState<string | null>(null);
  const [fallback, setFallback] = useState(currentDefault);

  useEffect(() => onBrokerCredentialsChange(() => setFallback(currentDefault())), []);

  const choose = useCallback((id: string) => {
    setPicked(id);
    writeLastPicked(id);
  }, []);

  return [picked ?? fallback, choose];
}
