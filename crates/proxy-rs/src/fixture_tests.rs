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
