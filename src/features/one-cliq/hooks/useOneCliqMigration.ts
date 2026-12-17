import { useEffect, useState } from "react";
import { toast } from "sonner";
import { migrateOneCliqPositions, migrationMessage, type OneCliqMigrationResult } from "../lib/paperLedger";

/**
 * Run the one-time move of 1Cliq paper rows from Positions into the paper account, before the
 * calling page reads either store (call it above the page's own state), and toast the count once.
 */
export function useOneCliqMigration(): OneCliqMigrationResult {
  const [result] = useState(() => migrateOneCliqPositions());
  useEffect(() => {
    const msg = migrationMessage(result);
    if (msg) toast.success(msg.title, { id: "1cliq-paper-migration", description: msg.description });
  }, [result]);
  return result;
}
