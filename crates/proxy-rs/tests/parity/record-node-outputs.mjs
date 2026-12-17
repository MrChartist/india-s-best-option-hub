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

// ── Live feed: decoders, subscription registry, subscribe validation, Kite relay helpers ──
// Inputs are generated here from a seeded PRNG and stored with Node's output, so the Rust tests
// (src/fixture_tests.rs) replay exactly the same bytes and operations.
const kiteFeed = await import(pathToFileURL(join(work, "server/brokers/zerodhaFeed.mjs")).href);
const kiteInstr = await import(pathToFileURL(join(work, "server/brokers/zerodhaInstruments.mjs")).href);
const kiteRelay = await import(pathToFileURL(join(work, "server/lib/kiteIndexRelay.mjs")).href);
let seed = 0x5eed1234;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ri = (n) => Math.floor(rnd() * n);
const price = () => [() => ri(10000000) / 100, () => rnd() * 1e5, () => -rnd() * 10, () => ri(1000) / 100 + 0.005, () => [0, NaN, Infinity, 1e-7, 3.4e38][ri(5)]][ri(5)]();
const SIZES = { 2: 16, 4: 50, 5: 12, 6: 16, 7: 8, 8: 162, 50: 10 };
function dhanPacket(code) {
  const size = SIZES[code] ?? 8 + 4 * ri(4);
  const b = Buffer.alloc(size);
  b.writeUInt8(code, 0);
  b.writeUInt16LE(code in SIZES ? size : [size, ri(8)][ri(2)], 1);
  b.writeUInt8([0, 1, 2, 3, 4, 5, 7, 8, 6, 9][ri(10)], 3);
  b.writeUInt32LE([13, 25, 27, 442, 21, 51, 69, 35001, ri(4294967295), 0][ri(10)], 4);
  for (let o = 8; o + 4 <= size; o += 4) {
    if (rnd() < 0.5) b.writeFloatLE(price(), o);
    else b.writeInt32LE(ri(4294967296) - 2147483648, o);
  }
  if (code === 50) b.writeInt16LE([805, 806, 807, 808, 809, 810, 811, -1][ri(8)], 8);
  return b;
}
const dhanFrames = [];
for (let n = 0; n < 400; n++) {
  const codes = Array.from({ length: 1 + ri(4) }, () => [2, 4, 5, 6, 7, 8, 50, 1, 3, 99][ri(10)]);
  let frame = Buffer.concat(codes.map(dhanPacket));
  if (rnd() < 0.15) frame = frame.subarray(0, ri(frame.length + 1));
  dhanFrames.push({ hex: frame.toString("hex"), out: m.parseDhanFrame(frame) });
}
write("dhan_frames.json", dhanFrames);

function kitePacket() {
  const len = [8, 28, 32, 44, 184, 12, 0][ri(7)];
  const b = Buffer.alloc(len);
  if (len >= 4) b.writeUInt32BE(ri(4294967295), 0);
  for (let o = 4; o + 4 <= len; o += 4) b.writeInt32BE(ri(4294967296) - 2147483648, o);
  return b;
}
const kiteFrames = [];
for (let n = 0; n < 300; n++) {
  const packets = Array.from({ length: ri(4) }, kitePacket);
  const parts = [Buffer.alloc(2)];
  parts[0].writeInt16BE(packets.length + (rnd() < 0.1 ? 2 : 0), 0);
  for (const p of packets) { const l = Buffer.alloc(2); l.writeInt16BE(p.length, 0); parts.push(l, p); }
  let frame = Buffer.concat(parts);
  if (rnd() < 0.15) frame = frame.subarray(0, Math.max(4, ri(frame.length + 1)));
  const divisor = rnd() < 0.2 ? 10_000_000 : 100;
  let out;
  try { out = kiteFeed.parseKiteFrame(frame, () => divisor); } catch (e) { out = { throws: e.name }; }
  kiteFrames.push({ hex: frame.toString("hex"), divisor, out });
}
write("kite_frames.json", kiteFrames);

// SubscriptionRegistry: random subscribe / unsubscribe / release operations on a small budget.
const reg = new m.SubscriptionRegistry({ limit: 6, pinned: [{ ExchangeSegment: "IDX_I", SecurityId: "13" }, { ExchangeSegment: "IDX_I", SecurityId: "25" }] });
const owners = [{}, {}, {}];
const inst = (id) => ({ ExchangeSegment: id < 3 ? "IDX_I" : "NSE_FNO", SecurityId: String(id < 3 ? [13, 25, 27][id] : id) });
const ops = [];
for (let n = 0; n < 600; n++) {
  const o = ri(3);
  const kind = ["sub", "sub", "unsub", "release"][ri(4)];
  const ids = Array.from({ length: 1 + ri(6) }, () => ri(12));
  let out;
  try {
    if (kind === "sub") { const r = reg.subscribe(owners[o], ids.map(inst)); out = { added: r.added, released: r.released }; }
    else if (kind === "unsub") out = { released: reg.unsubscribe(owners[o], ids.map(inst)) };
    else out = { released: reg.release(owners[o]) };
  } catch (e) { out = { error: e.message }; }
  ops.push({ kind, owner: o, ids: kind === "release" ? [] : ids, out, size: reg.size, values: [...reg.values()].map((i) => `${i.ExchangeSegment}:${i.SecurityId}`) });
}
write("subscription_ops.json", ops);

const subscribePayloads = [undefined, null, [], "x", {}, [null], [{}], [{ ExchangeSegment: "IDX_I", SecurityId: 13 }], [{ ExchangeSegment: "NSE_FNO", SecurityId: "35001", x: 1 }], [{ ExchangeSegment: "NSE", SecurityId: "1" }], [{ ExchangeSegment: "IDX_I", SecurityId: "12345678901" }], [{ ExchangeSegment: "IDX_I", SecurityId: 1.5 }], [{ ExchangeSegment: "IDX_I", SecurityId: [7] }], [{ ExchangeSegment: ["IDX_I"], SecurityId: "7" }], [{ ExchangeSegment: "IDX_I", SecurityId: true }], [{ ExchangeSegment: "IDX_I", SecurityId: 1e21 }], Array.from({ length: 100 }, (_, i) => ({ ExchangeSegment: "NSE_FNO", SecurityId: i })), Array.from({ length: 101 }, (_, i) => ({ ExchangeSegment: "NSE_FNO", SecurityId: i }))];
write("validate_subscribe.json", subscribePayloads.map((p) => { try { return { input: p ?? null, undef: p === undefined, out: m.validateSubscribe(p) }; } catch (e) { return { input: p ?? null, undef: p === undefined, error: e.message }; } }));

const csv = 'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange\r\n256265,1001,NIFTY 50,"NIFTY 50",0,,0,0,0,EQ,INDICES,NSE\n260105,1016,NIFTY BANK,"NIFTY ""BANK""",0,,0,0,0,EQ,INDICES,NSE\n\n738561,2885,RELIANCE,RELIANCE,0,,0,0.05,1,EQ,NSE,NSE\nshort,row\n 264969 ,1035, INDIA VIX ,,0,,0,0,0,EQ,INDICES,NSE\n';
write("kite_csv.json", { csv, rows: kiteInstr.parseKiteCsv(csv) });
const relayRef = { symbol: "NIFTY", securityId: 13 };
const relayTicks = [
  { token: "256265", ltp: 25100, open: 25000, high: 25150, low: 24950, close: 25000 },
  { token: "256265", ltp: 25041.35, open: 0, high: null, low: 24921.3, close: 24936.15 },
  { token: "1", ltp: 10, open: null, high: null, low: null, close: null },
  { token: "1", ltp: 0.07, open: 0.01, high: 0.09, low: 0.05, close: 0.03 },
  { token: "1", ltp: 182.4, close: -5 },
];
write("relay_ticks.json", relayTicks.map((t) => ({ tick: t, out: kiteRelay.toRelayTick(t, relayRef, 1761021000000) })));

rmSync(work, { recursive: true, force: true });
console.log(`wrote ${OUT}`);
process.exit(0);
