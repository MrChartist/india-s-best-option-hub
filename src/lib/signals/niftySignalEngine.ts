/**
 * NIFTY Options 5-Minute Signal Engine — TypeScript facade over `server/lib/niftySignalCore.mjs`.
 *
 * Keeping the runtime engine in `server/lib/niftySignalCore.mjs` lets both the React UI and
 * the headless Node.js server runner (`server/lib/signalRunner.mjs`) share the exact same
 * 281126 CALL/PUT evaluation, 5-strike basket, TSL, Near-Target Protection, and 5-Strike OI
 * Extend Target state machine without duplication.
 */
export * from "../../../server/lib/niftySignalCore.mjs";
