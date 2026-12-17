#!/usr/bin/env node
// Records what the Node proxy's exported parsers/normalisers produce for the fixtures, into
// tests/fixtures/node/*.json. The Rust unit tests (src/x/parse.rs, src/nse.rs, src/js.rs) compare
// their output to these files byte for byte. Re-run after changing a fixture:
//
//   node crates/proxy-rs/tests/parity/record-node-outputs.mjs
//
// proxy-server.mjs is imported from a temp copy (server/ and node_modules/ symlinked) so its
// module-level .cache/ handling stays out of the repo; importing it does not start the server.
import { mkdtempSync, copyFileSync, symlinkSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../../..");
const FIX = resolve(HERE, "../fixtures");
const OUT = join(FIX, "node");

const work = mkdtempSync(join(tmpdir(), "proxy-record-"));
copyFileSync(join(REPO, "proxy-server.mjs"), join(work, "proxy-server.mjs"));
symlinkSync(join(REPO, "server"), join(work, "server"));
symlinkSync(join(REPO, "node_modules"), join(work, "node_modules"));
const m = await import(pathToFileURL(join(work, "proxy-server.mjs")).href);

const text = (f) => readFileSync(join(FIX, f), "utf8");
const json = (f) => JSON.parse(text(f));
mkdirSync(OUT, { recursive: true });
const write = (name, value) => writeFileSync(join(OUT, name), `${JSON.stringify(value)}\n`);

const oi = m.parseParticipantCsv(text("participant_oi.csv"), "2025-10-20");
const vol = m.parseParticipantCsv(text("participant_vol.csv"), "2025-10-20");
write("participant_oi.json", oi);
write("participant_vol.json", vol);
write("fii_stats.json", m.deriveFiiStats(oi, vol));
write("fii_stats_no_vol.json", m.deriveFiiStats(oi, null));
write("ban_list.json", m.parseBanList(text("fo_secban.csv")));
write("mwpl.json", m.parseMwplCsv(text("mwpl.csv")));
write("lot_sizes.json", m.parseLotSizes(text("fo_mktlots.csv")));
write("bhavcopy_fo.json", m.parseBhavcopyFo(text("bhavcopy_fo.csv")));
write("oi_spurts_underlyings.json", m.normaliseOiSpurts(json("nse_oi_spurts_underlyings.json"), "underlyings"));
write("oi_spurts_contracts.json", m.normaliseOiSpurts(json("nse_oi_spurts_contracts.json"), "contracts"));
write("most_active.json", m.normaliseMostActive(json("nse_most_active.json").volume.data));
write("bulk_deals.json", m.normaliseDeals(json("nse_large_deals.json").BULK_DEALS_DATA));
write("nse_oc_v3_normalised.json", m.normaliseNseV3(json("nse_oc_v3.json"), "2025-10-28"));

// Coercions and formatting.
const dates = ["21-Oct-2025", "1 October 2025", "2025-10-21T09:15", "21-10-2025", " 05-nov-2025 ", "21-Foo-2025", "", "2025-13-45", "7-Jan-2026"];
write("to_iso.json", Object.fromEntries(dates.map((d) => [d, m.toIso(d)])));
write("iso_to_nse.json", Object.fromEntries(["2025-10-07", "2025-01-31", "2025-13-45", "0099-02-03"].map((d) => [d, m.isoToNse(d)])));
const nums = [0, -0, 1, 100, -12.5, 0.1, 1e-6, 1e-7, 1.5e-7, 1e21, 1.5e21, 123456789012345680000, 2 ** 53 + 2, 25321.35, 0.30000000000000004, 1 / 3, -1e-10, 5e-324, 1.7976931348623157e308];
write("numbers.json", nums);
rmSync(work, { recursive: true, force: true });
console.log(`wrote ${OUT}`);
process.exit(0);
