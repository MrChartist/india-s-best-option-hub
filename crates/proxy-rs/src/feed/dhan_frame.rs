//! The Dhan v2 live-feed binary decoder (ports `EXCHANGE_SEGMENTS`, `PACKET_SIZES`,
//! `DISCONNECT_MESSAGES`, `parsePacket` and `parseDhanFrame` of proxy-server.mjs).
//!
//! This is the correct decoder (prices float32, quantities int32, little-endian), not the
//! deprecated `server/lib/dhanPacketParser.mjs`. Packets come out as JSON objects with the same
//! keys, key order and number rounding as Node's, so a merged tick serialises byte for byte.

use serde_json::{Map, Value};

use crate::dhan::INDEX_SECURITY_IDS;
use crate::js::{self, num};

/// `EXCHANGE_SEGMENTS`: segment number → name.
pub const EXCHANGE_SEGMENTS: [(u8, &str); 8] = [
    (0, "IDX_I"),
    (1, "NSE_EQ"),
    (2, "NSE_FNO"),
    (3, "NSE_CURRENCY"),
    (4, "BSE_EQ"),
    (5, "MCX_COMM"),
    (7, "BSE_CURRENCY"),
    (8, "BSE_FNO"),
];

/// `SEGMENT_NAMES.has(name)`.
pub fn is_segment_name(name: &str) -> bool {
    EXCHANGE_SEGMENTS.iter().any(|(_, n)| *n == name)
}

/// `PACKET_SIZES`: fixed packet sizes (bytes, including the 8-byte header).
fn packet_size(code: u8) -> Option<usize> {
    Some(match code {
        2 => 16,
        4 => 50,
        5 => 12,
        6 => 16,
        7 => 8,
        8 => 162,
        50 => 10,
        _ => return None,
    })
}

/// `DISCONNECT_MESSAGES[code]`.
pub fn disconnect_message(code: i64) -> Option<&'static str> {
    Some(match code {
        805 => "Too many Dhan feed connections for this account.",
        806 => "Dhan Data APIs are not enabled on this account.",
        807 => "Dhan access token has expired.",
        808 => "Dhan rejected the client ID or access token.",
        809 => "Dhan access token is invalid.",
        810 => "Dhan client ID is invalid.",
        _ => return None,
    })
}

/// One decoded packet.
#[derive(Debug, Clone, PartialEq)]
pub enum Packet {
    /// Response code 50: the feed is about to drop the connection.
    Disconnect { code: i64 },
    /// Every other packet, as Node's object (`responseCode`, `exchangeSegment`, `securityId`,
    /// `key`, `symbol`, `type`, then the fields of that packet type).
    Tick(Map<String, Value>),
}

struct View<'a>(&'a [u8]);

impl View<'_> {
    fn u8(&self, o: usize) -> u8 {
        self.0[o]
    }
    fn u16(&self, o: usize) -> u16 {
        u16::from_le_bytes([self.0[o], self.0[o + 1]])
    }
    fn u32(&self, o: usize) -> u32 {
        u32::from_le_bytes(self.0[o..o + 4].try_into().unwrap_or([0; 4]))
    }
    fn i32(&self, o: usize) -> i64 {
        i64::from(i32::from_le_bytes(
            self.0[o..o + 4].try_into().unwrap_or([0; 4]),
        ))
    }
    fn i16(&self, o: usize) -> i64 {
        i64::from(i16::from_le_bytes([self.0[o], self.0[o + 1]]))
    }
    /// `Math.round(view.getFloat32(o, true) * 100) / 100`.
    fn f32(&self, o: usize) -> Value {
        let f = f32::from_le_bytes(self.0[o..o + 4].try_into().unwrap_or([0; 4]));
        num(js::round(f64::from(f) * 100.0) / 100.0)
    }
}

/// `parsePacket(view, offset)`: `p` starts at the packet and holds at least its whole size.
fn parse_packet(p: &[u8]) -> Option<Packet> {
    let v = View(p);
    let code = v.u8(0);
    let seg_num = v.u8(3);
    let security_id = v.u32(4);
    if code == 50 {
        return Some(Packet::Disconnect { code: v.i16(8) });
    }
    if !matches!(code, 2 | 4 | 5 | 6 | 8) {
        return None;
    }
    let segment = EXCHANGE_SEGMENTS
        .iter()
        .find(|(n, _)| *n == seg_num)
        .map(|(_, s)| (*s).to_string())
        .unwrap_or_else(|| format!("SEG_{seg_num}"));
    let symbol = if segment == "IDX_I" {
        INDEX_SECURITY_IDS
            .iter()
            .find(|(_, id)| *id == i64::from(security_id))
            .map(|(s, _)| (*s).to_string())
    } else {
        None
    }
    .unwrap_or_else(|| format!("ID_{security_id}"));
    let mut m = Map::new();
    m.insert("responseCode".into(), Value::from(code));
    m.insert("exchangeSegment".into(), Value::from(segment.clone()));
    m.insert("securityId".into(), Value::from(security_id));
    m.insert(
        "key".into(),
        Value::from(format!("{segment}:{security_id}")),
    );
    m.insert("symbol".into(), Value::from(symbol));
    let mut put = |k: &str, x: Value| {
        m.insert(k.to_string(), x);
    };
    match code {
        2 => {
            put("type", "ticker".into());
            put("ltp", v.f32(8));
            put("ltt", v.i32(12).into());
        }
        4 => {
            put("type", "quote".into());
            put("ltp", v.f32(8));
            put("ltq", v.i16(12).into());
            put("ltt", v.i32(14).into());
            put("avgPrice", v.f32(18));
            put("volume", v.i32(22).into());
            put("totalSellQty", v.i32(26).into());
            put("totalBuyQty", v.i32(30).into());
            put("open", v.f32(34));
            put("close", v.f32(38));
            put("high", v.f32(42));
            put("low", v.f32(46));
        }
        5 => {
            put("type", "oi".into());
            put("oi", v.i32(8).into());
        }
        6 => {
            put("type", "prevClose".into());
            put("prevClose", v.f32(8));
            put("prevOI", v.i32(12).into());
        }
        _ => {
            // 8: full packet with five depth levels.
            let depth: Vec<Value> = (0..5)
                .map(|lvl| {
                    let o = 62 + lvl * 20;
                    let mut d = Map::new();
                    d.insert("bidQty".into(), v.i32(o).into());
                    d.insert("askQty".into(), v.i32(o + 4).into());
                    d.insert("bidOrders".into(), v.i16(o + 8).into());
                    d.insert("askOrders".into(), v.i16(o + 10).into());
                    d.insert("bid".into(), v.f32(o + 12));
                    d.insert("ask".into(), v.f32(o + 16));
                    Value::Object(d)
                })
                .collect();
            put("type", "full".into());
            put("ltp", v.f32(8));
            put("ltq", v.i16(12).into());
            put("ltt", v.i32(14).into());
            put("avgPrice", v.f32(18));
            put("volume", v.i32(22).into());
            put("totalSellQty", v.i32(26).into());
            put("totalBuyQty", v.i32(30).into());
            put("oi", v.i32(34).into());
            put("oiDayHigh", v.i32(38).into());
            put("oiDayLow", v.i32(42).into());
            put("open", v.f32(46));
            put("close", v.f32(50));
            put("high", v.f32(54));
            put("low", v.f32(58));
            put("depth", Value::Array(depth));
        }
    }
    Some(Packet::Tick(m))
}

/// `parseDhanFrame(buffer)`: a WebSocket frame may hold several concatenated packets. Unknown codes
/// are skipped by their header length (when it is at least 8); a truncated packet ends the frame.
pub fn parse_dhan_frame(buf: &[u8]) -> Vec<Packet> {
    let mut out = Vec::new();
    let mut offset = 0;
    while offset + 8 <= buf.len() {
        let v = View(&buf[offset..]);
        let code = v.u8(0);
        let header_len = usize::from(v.u16(1));
        let size = packet_size(code).unwrap_or(if header_len >= 8 { header_len } else { 0 });
        if size == 0 || offset + size > buf.len() {
            break;
        }
        if let Some(p) = parse_packet(&buf[offset..offset + size]) {
            out.push(p);
        }
        offset += size;
    }
    out
}

/// Test helpers: build packets the way the Dhan feed sends them.
#[cfg(test)]
pub mod build {
    pub fn header(code: u8, len: u16, seg: u8, id: u32) -> Vec<u8> {
        let mut b = vec![code];
        b.extend_from_slice(&len.to_le_bytes());
        b.push(seg);
        b.extend_from_slice(&id.to_le_bytes());
        b
    }
    pub fn f(b: &mut Vec<u8>, x: f32) {
        b.extend_from_slice(&x.to_le_bytes());
    }
    pub fn i(b: &mut Vec<u8>, x: i32) {
        b.extend_from_slice(&x.to_le_bytes());
    }
    pub fn s(b: &mut Vec<u8>, x: i16) {
        b.extend_from_slice(&x.to_le_bytes());
    }
}

#[cfg(test)]
mod tests {
    use super::build::*;
    use super::*;
    use serde_json::json;

    fn ticks(buf: &[u8]) -> Vec<Value> {
        parse_dhan_frame(buf)
            .into_iter()
            .map(|p| match p {
                Packet::Tick(m) => Value::Object(m),
                Packet::Disconnect { code } => json!({ "disconnect": code }),
            })
            .collect()
    }

    fn ticker(seg: u8, id: u32, ltp: f32, ltt: i32) -> Vec<u8> {
        let mut b = header(2, 16, seg, id);
        f(&mut b, ltp);
        i(&mut b, ltt);
        b
    }

    #[test]
    fn ticker_packet() {
        let out = ticks(&ticker(0, 13, 25_123.45, 1_761_021_000));
        assert_eq!(
            js::to_json(&out[0]),
            r#"{"responseCode":2,"exchangeSegment":"IDX_I","securityId":13,"key":"IDX_I:13","symbol":"NIFTY","type":"ticker","ltp":25123.45,"ltt":1761021000}"#
        );
    }

    #[test]
    fn float32_rounding_matches_js() {
        // 0.1 is not representable in float32: 0.10000000149… × 100 rounds to 10 → 0.1.
        let out = ticks(&ticker(2, 35_001, 0.1, 0));
        assert_eq!(out[0]["ltp"], json!(0.1));
        assert_eq!(out[0]["symbol"], "ID_35001");
        assert_eq!(out[0]["key"], "NSE_FNO:35001");
        // 182.35 in float32 is 182.3500061…: two decimals.
        assert_eq!(ticks(&ticker(2, 1, 182.35, 0))[0]["ltp"], json!(182.35));
        // NaN becomes null (Math.round(NaN) / 100 = NaN, JSON.stringify → null).
        assert_eq!(
            js::to_json(&ticks(&ticker(2, 1, f32::NAN, 0))[0]["ltp"]),
            "null"
        );
        // Negative half-way values round towards +∞ like Math.round.
        assert_eq!(ticks(&ticker(2, 1, -0.125, 0))[0]["ltp"], json!(-0.12));
    }

    #[test]
    fn quote_packet() {
        let mut b = header(4, 50, 2, 35_001);
        f(&mut b, 182.4);
        s(&mut b, 75);
        i(&mut b, 1_761_021_001);
        f(&mut b, 181.95);
        i(&mut b, 2_500_000);
        i(&mut b, 120_000);
        i(&mut b, 130_000);
        f(&mut b, 170.0);
        f(&mut b, 200.6);
        f(&mut b, 190.25);
        f(&mut b, 160.05);
        assert_eq!(b.len(), 50);
        assert_eq!(
            js::to_json(&ticks(&b)[0]),
            r#"{"responseCode":4,"exchangeSegment":"NSE_FNO","securityId":35001,"key":"NSE_FNO:35001","symbol":"ID_35001","type":"quote","ltp":182.4,"ltq":75,"ltt":1761021001,"avgPrice":181.95,"volume":2500000,"totalSellQty":120000,"totalBuyQty":130000,"open":170,"close":200.6,"high":190.25,"low":160.05}"#
        );
    }

    #[test]
    fn oi_prev_close_and_disconnect() {
        let mut oi = header(5, 12, 2, 35_001);
        i(&mut oi, 5_123_400);
        let mut pc = header(6, 16, 0, 25);
        f(&mut pc, 56_000.5);
        i(&mut pc, 0);
        let mut dc = header(50, 10, 0, 0);
        s(&mut dc, 807);
        let frame = [oi, pc, dc].concat();
        let out = parse_dhan_frame(&frame);
        assert_eq!(out.len(), 3);
        let Packet::Tick(a) = &out[0] else { panic!() };
        assert_eq!(a["type"], "oi");
        assert_eq!(a["oi"], 5_123_400);
        let Packet::Tick(b) = &out[1] else { panic!() };
        assert_eq!(
            js::to_json(&Value::Object(b.clone())),
            r#"{"responseCode":6,"exchangeSegment":"IDX_I","securityId":25,"key":"IDX_I:25","symbol":"BANKNIFTY","type":"prevClose","prevClose":56000.5,"prevOI":0}"#
        );
        assert_eq!(out[2], Packet::Disconnect { code: 807 });
    }

    #[test]
    fn full_packet_with_depth() {
        let mut b = header(8, 162, 8, 1_234_567);
        f(&mut b, 100.5); // ltp
        s(&mut b, -1); // ltq (int16)
        i(&mut b, 1_761_021_002);
        f(&mut b, 99.99);
        i(&mut b, 10);
        i(&mut b, 20);
        i(&mut b, 30);
        i(&mut b, 40); // oi
        i(&mut b, 50);
        i(&mut b, 35);
        f(&mut b, 98.0);
        f(&mut b, 97.0);
        f(&mut b, 101.0);
        f(&mut b, 96.5);
        for lvl in 0..5 {
            i(&mut b, 100 + lvl);
            i(&mut b, 200 + lvl);
            s(&mut b, 3);
            s(&mut b, 4);
            f(&mut b, 100.0 - lvl as f32 * 0.05);
            f(&mut b, 100.55 + lvl as f32 * 0.05);
        }
        assert_eq!(b.len(), 162);
        let t = &ticks(&b)[0];
        assert_eq!(t["exchangeSegment"], "BSE_FNO");
        assert_eq!(t["ltq"], -1);
        assert_eq!(t["oi"], 40);
        assert_eq!(t["oiDayLow"], 35);
        assert_eq!(t["low"], json!(96.5));
        assert_eq!(
            js::to_json(&t["depth"][4]),
            r#"{"bidQty":104,"askQty":204,"bidOrders":3,"askOrders":4,"bid":99.8,"ask":100.75}"#
        );
        let keys: Vec<&String> = t.as_object().unwrap().keys().collect();
        assert_eq!(keys.last().unwrap().as_str(), "depth");
    }

    #[test]
    fn multi_packet_unknown_and_truncated() {
        // Unknown code 3 with a 12-byte header length is skipped by that length; code 7 (market
        // status, 8 bytes) is skipped; an unknown segment becomes SEG_<n>.
        let mut unknown = header(3, 12, 0, 13);
        i(&mut unknown, 0);
        let status = header(7, 8, 0, 0);
        let seg9 = ticker(9, 77, 1.5, 0);
        let frame = [ticker(0, 13, 1.0, 0), unknown, status, seg9.clone()].concat();
        let out = ticks(&frame);
        assert_eq!(out.len(), 2);
        assert_eq!(out[1]["exchangeSegment"], "SEG_9");
        assert_eq!(out[1]["key"], "SEG_9:77");
        // Truncated tail: the complete packets before it survive.
        let mut t = [ticker(0, 13, 1.0, 0), ticker(0, 25, 2.0, 0)].concat();
        t.truncate(16 + 10);
        assert_eq!(ticks(&t).len(), 1);
        // Unknown code with a header length below 8: stop.
        let bad = [header(99, 4, 0, 1), ticker(0, 13, 1.0, 0)].concat();
        assert!(ticks(&bad).is_empty());
        // Shorter than a header.
        assert!(ticks(&[2, 16, 0, 0]).is_empty());
        assert!(ticks(&[]).is_empty());
        // A text frame (JSON) is parsed as bytes and yields nothing useful, as in Node.
        assert!(ticks(br#"{"type":"x"}"#).is_empty());
    }

    #[test]
    fn disconnect_messages() {
        assert_eq!(
            disconnect_message(805),
            Some("Too many Dhan feed connections for this account.")
        );
        assert_eq!(disconnect_message(811), None);
        assert!(is_segment_name("MCX_COMM"));
        assert!(!is_segment_name("SEG_6"));
    }
}
