//! Fixture tests: the ported parsers and normalisers against the output the Node proxy's own
//! functions produce for the same fixtures (recorded by tests/parity/record-node-outputs.mjs into
//! tests/fixtures/node/). Compared as serialized JSON, byte for byte.

use serde_json::Value;

use crate::js::to_json;
use crate::x::parse;

fn fixture(name: &str) -> String {
    let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn node(name: &str) -> String {
    fixture(&format!("node/{name}")).trim_end().to_string()
}

fn json(name: &str) -> Value {
    serde_json::from_str(&fixture(name)).unwrap()
}

fn rows(v: Vec<Value>) -> String {
    to_json(&Value::Array(v))
}

#[test]
fn participant_files_and_fii_stats() {
    let oi = parse::parse_participant_csv(&fixture("participant_oi.csv"), "2025-10-20").unwrap();
    let vol = parse::parse_participant_csv(&fixture("participant_vol.csv"), "2025-10-20").unwrap();
    assert_eq!(rows(oi.clone()), node("participant_oi.json"));
    assert_eq!(rows(vol.clone()), node("participant_vol.json"));
    assert_eq!(
        rows(parse::derive_fii_stats(&oi, Some(&vol)).unwrap()),
        node("fii_stats.json")
    );
    assert_eq!(
        rows(parse::derive_fii_stats(&oi, None).unwrap()),
        node("fii_stats_no_vol.json")
    );
}

#[test]
fn archive_csvs() {
    assert_eq!(
        to_json(&parse::parse_ban_list(&fixture("fo_secban.csv"))),
        node("ban_list.json")
    );
    assert_eq!(
        rows(parse::parse_mwpl_csv(&fixture("mwpl.csv")).unwrap()),
        node("mwpl.json")
    );
    assert_eq!(
        rows(parse::parse_lot_sizes(&fixture("fo_mktlots.csv")).unwrap()),
        node("lot_sizes.json")
    );
    assert_eq!(
        rows(parse::parse_bhavcopy_fo(&fixture("bhavcopy_fo.csv")).unwrap()),
        node("bhavcopy_fo.json")
    );
}

#[test]
fn zipped_archives() {
    let csv = fixture("bhavcopy_fo.csv");
    for deflate in [false, true] {
        let zip = crate::testutil::zip_one("BhavCopy.csv", csv.as_bytes(), deflate);
        assert_eq!(parse::unzip_first(&zip).unwrap(), csv);
    }
}

#[test]
fn nse_json_lists() {
    let u = json("nse_oi_spurts_underlyings.json");
    let c = json("nse_oi_spurts_contracts.json");
    assert_eq!(
        rows(parse::normalise_oi_spurts(&u, "underlyings").unwrap()),
        node("oi_spurts_underlyings.json")
    );
    assert_eq!(
        rows(parse::normalise_oi_spurts(&c, "contracts").unwrap()),
        node("oi_spurts_contracts.json")
    );
    let ma = json("nse_most_active.json");
    assert_eq!(
        rows(parse::normalise_most_active(ma["volume"]["data"].as_array().unwrap()).unwrap()),
        node("most_active.json")
    );
    let deals = json("nse_large_deals.json");
    assert_eq!(
        rows(parse::normalise_deals(deals["BULK_DEALS_DATA"].as_array().unwrap()).unwrap()),
        node("bulk_deals.json")
    );
}

#[test]
fn nse_option_chain_v3() {
    let out = crate::nse::normalise_nse_v3(&json("nse_oc_v3.json"), "2025-10-28").unwrap();
    assert_eq!(to_json(&out), node("nse_oc_v3_normalised.json"));
}

#[test]
fn dates_and_numbers() {
    let to_iso: serde_json::Map<String, Value> =
        serde_json::from_str(&node("to_iso.json")).unwrap();
    for (input, want) in to_iso {
        assert_eq!(
            crate::validate::to_iso(&input),
            want.as_str().unwrap(),
            "toIso({input:?})"
        );
    }
    let iso_to_nse: serde_json::Map<String, Value> =
        serde_json::from_str(&node("iso_to_nse.json")).unwrap();
    for (input, want) in iso_to_nse {
        assert_eq!(
            crate::validate::iso_to_nse(&input),
            want.as_str().unwrap(),
            "isoToNse({input:?})"
        );
    }
    // JSON.stringify of awkward doubles, re-parsed and re-serialized.
    let nums = node("numbers.json");
    assert_eq!(to_json(&serde_json::from_str(&nums).unwrap()), nums);
}

// ── Live feed (vectors generated and decoded by Node in record-node-outputs.mjs) ──

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

fn node_json(name: &str) -> Value {
    serde_json::from_str(&node(name)).unwrap()
}

#[test]
fn dhan_frames_match_node() {
    use crate::feed::dhan_frame::{parse_dhan_frame, Packet};
    let cases = node_json("dhan_frames.json");
    for (n, c) in cases.as_array().unwrap().iter().enumerate() {
        let out: Vec<Value> = parse_dhan_frame(&hex(c["hex"].as_str().unwrap()))
            .into_iter()
            .map(|p| match p {
                Packet::Tick(m) => Value::Object(m),
                Packet::Disconnect { code } => serde_json::json!({ "disconnectCode": code }),
            })
            .collect();
        // Node's disconnect packets carry the base fields too; only the code is used.
        let want: Vec<Value> = c["out"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                if p["type"] == "disconnect" {
                    serde_json::json!({ "disconnectCode": p["disconnectCode"] })
                } else {
                    p.clone()
                }
            })
            .collect();
        assert_eq!(rows(out), rows(want), "frame {n}: {}", c["hex"]);
    }
}

#[test]
fn kite_frames_match_node() {
    use crate::feed::kite::parse_kite_frame;
    let cases = node_json("kite_frames.json");
    for (n, c) in cases.as_array().unwrap().iter().enumerate() {
        let d = c["divisor"].as_f64().unwrap();
        let out: Vec<Value> = parse_kite_frame(&hex(c["hex"].as_str().unwrap()), |_| d)
            .iter()
            .map(|p| p.to_json())
            .collect();
        assert_eq!(rows(out), to_json(&c["out"]), "frame {n}: {}", c["hex"]);
    }
}

#[test]
fn subscription_registry_matches_node() {
    use crate::feed::registry::{Instrument, SubscriptionRegistry};
    let mut r = SubscriptionRegistry::new(
        6,
        &[
            Instrument::new("IDX_I", "13"),
            Instrument::new("IDX_I", "25"),
        ],
    );
    let inst = |id: u64| {
        if id < 3 {
            Instrument::new("IDX_I", ["13", "25", "27"][id as usize])
        } else {
            Instrument::new("NSE_FNO", &id.to_string())
        }
    };
    let list = |v: &[Instrument]| Value::Array(v.iter().map(Instrument::to_json).collect());
    for (n, op) in node_json("subscription_ops.json")
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
    {
        let owner = op["owner"].as_u64().unwrap();
        let ids: Vec<Instrument> = op["ids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| inst(i.as_u64().unwrap()))
            .collect();
        let out = match op["kind"].as_str().unwrap() {
            "sub" => match r.subscribe(owner, &ids) {
                Ok(c) => {
                    serde_json::json!({ "added": list(&c.added), "released": list(&c.released) })
                }
                Err(e) => serde_json::json!({ "error": e.message() }),
            },
            "unsub" => serde_json::json!({ "released": list(&r.unsubscribe(owner, &ids)) }),
            _ => serde_json::json!({ "released": list(&r.release(owner)) }),
        };
        assert_eq!(to_json(&out), to_json(&op["out"]), "op {n}: {op}");
        let values: Vec<String> = r.values().iter().map(Instrument::key).collect();
        assert_eq!(serde_json::json!(values), op["values"], "op {n}");
        assert_eq!(r.len() as u64, op["size"].as_u64().unwrap());
    }
}

#[test]
fn validate_subscribe_matches_node() {
    use crate::feed::registry::{validate_subscribe, Instrument};
    for c in node_json("validate_subscribe.json").as_array().unwrap() {
        let input = if c["undef"] == true {
            None
        } else {
            Some(&c["input"])
        };
        match validate_subscribe(input) {
            Ok(list) => assert_eq!(
                Value::Array(list.iter().map(Instrument::to_json).collect()),
                c["out"],
                "{c}"
            ),
            Err(e) => assert_eq!(e.message(), c["error"].as_str().unwrap(), "{c}"),
        }
    }
}

#[test]
fn kite_csv_and_relay_ticks_match_node() {
    use crate::feed::kite::{parse_kite_csv, to_relay_tick, KiteQuote, KiteRef};
    let c = node_json("kite_csv.json");
    let rows = parse_kite_csv(c["csv"].as_str().unwrap());
    let want = c["rows"].as_array().unwrap();
    assert_eq!(rows.len(), want.len());
    for (r, w) in rows.iter().zip(want) {
        let w = w.as_object().unwrap();
        assert_eq!(r.len(), w.len());
        for (k, v) in w {
            assert_eq!(Some(r[k].as_str()), v.as_str(), "{k}");
        }
    }
    let r = KiteRef {
        token: "1".into(),
        exchange: "NSE".into(),
        symbol: "NIFTY".into(),
        security_id: 13,
    };
    for c in node_json("relay_ticks.json").as_array().unwrap() {
        let t = &c["tick"];
        let f = |k: &str| t[k].as_f64();
        let q = KiteQuote {
            token: t["token"].as_str().unwrap().into(),
            ltp: f("ltp").unwrap(),
            open: f("open"),
            high: f("high"),
            low: f("low"),
            close: f("close"),
            ..Default::default()
        };
        assert_eq!(
            to_json(&Value::Object(to_relay_tick(&q, &r, 1_761_021_000_000))),
            to_json(&c["out"])
        );
    }
}
