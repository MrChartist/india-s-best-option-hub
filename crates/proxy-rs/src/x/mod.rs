//! Envelope routes `/api/x/*` (ports SECTION 3d: `envelope`, `requireList`, `participantFile`,
//! `latestParticipant`, `participantHistory`, `bhavcopyRows` and the `handleX` dispatcher).
//!
//! Every answer is `{ data, meta: { source, asOf, stale, reason? } }`.

pub mod chain;
pub mod parse;
pub mod snapshots;

use std::future::Future;
use std::sync::Arc;

use serde_json::{json, Map, Value};

use crate::dhan::{cred_tag, Creds};
use crate::error::{ProxyError, Result};
use crate::js::{self, get, or, to_num, truthy};
use crate::state::AppState;
use crate::time::{self, ist_ms, now_ms};
use crate::validate::{to_iso_value, v_date, v_enum, v_expiry, v_int, v_symbol};
use crate::Query;

/// What a fetcher returns: `{ data, source?, asOf?, reason?, meta? }` (`meta`: extra fields for
/// the envelope's `meta`, such as chain-multi's `missing`).
pub struct Fetched {
    pub data: Value,
    pub source: Option<&'static str>,
    pub as_of: Option<i64>,
    pub reason: Option<String>,
    pub meta: Option<Map<String, Value>>,
}

impl Fetched {
    pub fn data(data: Value) -> Self {
        Self {
            data,
            source: None,
            as_of: None,
            reason: None,
            meta: None,
        }
    }

    fn into_value(self) -> Value {
        let mut m = Map::new();
        m.insert("data".into(), self.data);
        js::set_opt(&mut m, "source", self.source.map(|s| json!(s)));
        js::set_opt(&mut m, "asOf", self.as_of.map(|a| json!(a)));
        js::set_opt(&mut m, "reason", self.reason.map(Value::String));
        js::set_opt(&mut m, "meta", self.meta.map(Value::Object));
        Value::Object(m)
    }
}

/// `{ data: null, meta: { source, asOf: now, stale: true, reason } }`.
pub fn outage(source: &str, reason: &str) -> Value {
    json!({ "data": null, "meta": { "source": source, "asOf": now_ms(), "stale": true, "reason": reason } })
}

/// `requireList(value, what)`: an unexpected payload must not be cached as an empty list.
fn require_list<'a>(value: Option<&'a Value>, what: &str) -> Result<&'a [Value]> {
    match value {
        Some(Value::Array(a)) => Ok(a),
        _ => Err(ProxyError::upstream(
            "nse",
            204,
            format!("NSE returned an unexpected {what} payload"),
        )),
    }
}

/// `x.map(...)` over a value that must be an array when truthy.
fn list_or_empty<'a>(value: Option<&'a Value>, expr: &str) -> Result<&'a [Value]> {
    match or(value, None) {
        None => Ok(&[]),
        Some(Value::Array(a)) => Ok(a),
        Some(_) => Err(ProxyError::other(format!("{expr}.map is not a function"))),
    }
}

fn eod_as_of(date: &str) -> i64 {
    ist_ms(date, 18, 30, 0)
}

fn rows_of(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

impl AppState {
    /// `envelope(key, ttlMs, defaultSource, fetcher)`: cache → coalesced fetch → last-good.
    pub async fn envelope<F, Fut>(
        self: &Arc<Self>,
        key: &str,
        ttl_ms: u64,
        default_source: &'static str,
        fetcher: F,
    ) -> Result<(u16, Value)>
    where
        F: FnOnce(Arc<AppState>) -> Fut,
        Fut: Future<Output = Result<Fetched>> + Send + 'static,
    {
        let ck = format!("x:{key}");
        if let Some(hit) = self.cache.get(&ck) {
            // `{ ...hit.extra, source, asOf, stale: false, reason? }`
            let mut meta = match hit.get("extra") {
                Some(Value::Object(m)) => m.clone(),
                _ => Map::new(),
            };
            meta.insert("source".into(), hit["source"].clone());
            meta.insert("asOf".into(), hit["asOf"].clone());
            meta.insert("stale".into(), json!(false));
            if let Some(r) = hit.get("reason").filter(|v| truthy(Some(v))) {
                meta.insert("reason".into(), r.clone());
            }
            return Ok((200, json!({ "data": hit["data"], "meta": meta })));
        }
        let lg_key = if key.starts_with("archive:") {
            key.to_string()
        } else {
            format!("lastgood:x:{key}")
        };
        let st = self.clone();
        let fut = fetcher(st);
        match self
            .inflight
            .run(
                &ck,
                move || async move { fut.await.map(Fetched::into_value) },
            )
            .await
        {
            Ok(r) => {
                let source = match r.get("source") {
                    Some(Value::String(s)) if !s.is_empty() => s.clone(),
                    _ => default_source.to_string(),
                };
                let as_of = r
                    .get("asOf")
                    .filter(|v| truthy(Some(v)))
                    .cloned()
                    .unwrap_or_else(|| json!(now_ms()));
                let data = r.get("data").cloned().unwrap_or(Value::Null);
                let mut entry = json!({ "data": data, "source": source, "asOf": as_of });
                // Optional extra meta from the fetcher (chain-multi's `missing` expiries).
                let extra = match r.get("meta") {
                    Some(Value::Object(m)) if !m.is_empty() => Some(m.clone()),
                    _ => None,
                };
                if let Some(x) = &extra {
                    entry["extra"] = Value::Object(x.clone());
                }
                let reason = r.get("reason").filter(|v| truthy(Some(v))).cloned();
                if let Some(rs) = &reason {
                    entry["reason"] = rs.clone();
                }
                self.cache.set(&ck, entry.clone(), ttl_ms);
                self.last_good.set(&lg_key, entry, &source);
                let mut meta = extra.unwrap_or_default();
                meta.insert("source".into(), json!(source));
                meta.insert("asOf".into(), as_of.clone());
                meta.insert("stale".into(), json!(false));
                if let Some(reason) = reason {
                    meta.insert("reason".into(), reason);
                }
                Ok((200, json!({ "data": data, "meta": meta })))
            }
            Err(e) if e.is_input() => Err(e),
            Err(e) => {
                let reason = js::truncate(
                    if e.message().is_empty() {
                        "upstream failed"
                    } else {
                        e.message()
                    },
                    200,
                );
                Ok(match self.last_good.get(&lg_key) {
                    Some(lg) => {
                        let as_of = js::or(lg.data.get("asOf"), None)
                            .cloned()
                            .unwrap_or_else(|| json!(lg.timestamp));
                        let mut body = Map::new();
                        js::set_opt(&mut body, "data", lg.data.get("data").cloned());
                        body.insert("meta".into(), json!({ "source": "cache", "asOf": as_of, "stale": true, "reason": reason }));
                        (200, Value::Object(body))
                    }
                    None => (502, outage(default_source, &reason)),
                })
            }
        }
    }

    /// `participantFile(kind, dateIso)`: one day's participant-wise OI or volume file.
    pub async fn participant_file(
        self: &Arc<Self>,
        kind: &'static str,
        date_iso: &str,
    ) -> Result<Vec<Value>> {
        let key = format!("archive:participant-{kind}:{date_iso}");
        if let Some(hit) = self.cache.get(&key) {
            return Ok(rows_of(&hit));
        }
        let st = self.clone();
        let (k, date) = (key.clone(), date_iso.to_string());
        let v = self
            .inflight
            .run(&key, move || async move {
                if let Some(lg) = st.last_good.get(&k) {
                    return Ok(lg.data);
                }
                let buf = st
                    .nse_archive(
                        &format!(
                            "/content/nsccl/fao_participant_{kind}_{}.csv",
                            time::ddmmyyyy(&date)
                        ),
                        30_000,
                    )
                    .await?;
                let rows = Value::Array(parse::parse_participant_csv(
                    &js::buffer_to_string(&buf),
                    &date,
                )?);
                st.cache.set(&k, rows.clone(), 12 * 3_600_000);
                st.last_good.set(&k, rows.clone(), "nse");
                Ok(rows)
            })
            .await?;
        Ok(rows_of(&v))
    }

    /// `latestParticipant(kind, dateIso)`: the newest file on or before `dateIso` (six weekdays).
    pub async fn latest_participant(
        self: &Arc<Self>,
        kind: &'static str,
        date_iso: &str,
    ) -> Result<Vec<Value>> {
        let mut last_err = None;
        for d in time::recent_weekdays(date_iso, 6) {
            match self.participant_file(kind, &d).await {
                Ok(rows) => return Ok(rows),
                Err(e) => {
                    let fatal = e.is_walk_back_fatal();
                    last_err = Some(e);
                    if fatal {
                        break;
                    }
                }
            }
        }
        Err(last_err.unwrap_or_else(|| ProxyError::other("No participant file found")))
    }

    /// `participantHistory(days)`: participant OI rows for the last `days` trading days.
    pub async fn participant_history(self: &Arc<Self>, days: usize) -> Vec<Value> {
        let mut out: Vec<Value> = Vec::new();
        let distinct = |rows: &[Value]| {
            let mut ds: Vec<String> = rows
                .iter()
                .filter_map(|r| r["date"].as_str().map(str::to_string))
                .collect();
            ds.sort();
            ds.dedup();
            ds
        };
        for d in time::recent_weekdays(
            &time::default_archive_date(),
            (days as f64 * 1.5).ceil() as usize + 4,
        ) {
            if out.len() >= days {
                break;
            }
            match self.participant_file("oi", &d).await {
                Ok(rows) => out.extend(rows),
                Err(e) if e.is_walk_back_fatal() => break,
                Err(_) => {}
            }
            if distinct(&out).len() >= days {
                break;
            }
        }
        let all = distinct(&out);
        let keep: Vec<String> = all[all.len().saturating_sub(days)..].to_vec();
        out.retain(|r| {
            r["date"]
                .as_str()
                .is_some_and(|d| keep.iter().any(|k| k == d))
        });
        out.sort_by(|a, b| {
            let (da, db) = (
                a["date"].as_str().unwrap_or(""),
                b["date"].as_str().unwrap_or(""),
            );
            da.cmp(db).then_with(|| {
                a["participant"]
                    .as_str()
                    .unwrap_or("")
                    .cmp(b["participant"].as_str().unwrap_or(""))
            })
        });
        out
    }

    /// `bhavcopyRows(dateIso)`: the UDiFF F&O bhavcopy for one day.
    pub async fn bhavcopy_rows(self: &Arc<Self>, date_iso: &str) -> Result<Vec<Value>> {
        let key = format!("bhav:{date_iso}");
        if let Some(hit) = self.cache.get(&key) {
            return Ok(rows_of(&hit));
        }
        let st = self.clone();
        let (k, ymd) = (key.clone(), date_iso.replace('-', ""));
        let v = self
            .inflight
            .run(&key, move || async move {
                let buf = st
                    .nse_archive(
                        &format!("/content/fo/BhavCopy_NSE_FO_0_0_0_{ymd}_F_0000.csv.zip"),
                        60_000,
                    )
                    .await?;
                let rows = Value::Array(parse::parse_bhavcopy_fo(&parse::unzip_first(&buf)?)?);
                st.cache.set(&k, rows.clone(), 6 * 3_600_000);
                Ok(rows)
            })
            .await?;
        Ok(rows_of(&v))
    }

    fn nse_referer(&self, page: &str) -> String {
        format!("{}{}", self.upstreams.nse_base, page)
    }

    /// `handleX(route, params, creds)`: `None` for an unknown route (→ 404). `creds` is the
    /// request's resolved Dhan credentials; only chain-multi looks at it, so a malformed
    /// `x-dhan-*` header does not turn NSE-only routes into 400s.
    pub async fn handle_x(
        self: &Arc<Self>,
        route: &str,
        q: &Query,
        creds: Result<Option<Creds>>,
    ) -> Option<Result<(u16, Value)>> {
        Some(match route {
            "lot-sizes" => {
                self.envelope("lot-sizes", 6 * 3_600_000, "nse", |st| async move {
                    let buf = st.nse_archive("/content/fo/fo_mktlots.csv", 30_000).await?;
                    Ok(Fetched::data(Value::Array(parse::parse_lot_sizes(&js::buffer_to_string(&buf))?)))
                })
                .await
            }
            "holidays" => self.x_holidays(q).await,
            "participant-oi" | "participant-vol" => self.x_participant(route, q).await,
            "participant-oi/history" => self.x_participant_history(q).await,
            "fii-stats" => self.x_fii_stats(q).await,
            "ban-list" => {
                self.envelope("ban-list", 30 * 60_000, "nse", |st| async move {
                    let buf = st.nse_archive("/content/fo/fo_secban.csv", 30_000).await?;
                    Ok(Fetched::data(parse::parse_ban_list(&js::buffer_to_string(&buf))))
                })
                .await
            }
            "mwpl" => {
                self.envelope("mwpl", 60 * 60_000, "nse", |st| async move {
                    let mut last_err = None;
                    for d in time::recent_weekdays(&time::ist_now().iso, 6) {
                        let r: Result<Fetched> = async {
                            let buf = st.nse_archive(&format!("/archives/nsccl/mwpl/combineoi_{}.zip", time::ddmmyyyy(&d)), 30_000).await?;
                            let rows = parse::parse_mwpl_csv(&parse::unzip_first(&buf)?)?;
                            Ok(Fetched { as_of: Some(eod_as_of(&d)), ..Fetched::data(Value::Array(rows)) })
                        }
                        .await;
                        match r {
                            Ok(f) => return Ok(f),
                            Err(e) => {
                                let fatal = e.is_walk_back_fatal();
                                last_err = Some(e);
                                if fatal {
                                    break;
                                }
                            }
                        }
                    }
                    Err(last_err.unwrap_or_else(|| ProxyError::other("No MWPL file found")))
                })
                .await
            }
            "vix-history" => self.x_vix_history(q).await,
            "oi-spurts" => self.x_oi_spurts(q).await,
            "most-active" => self.x_most_active(q).await,
            "bhavcopy-fo" => self.x_bhavcopy(q).await,
            "event-calendar" => {
                self.envelope("event-calendar", 6 * 3_600_000, "nse", |st| async move {
                    let referer = st.nse_referer("/companies-listing/corporate-filings-event-calendar");
                    let json = st.nse_json("/api/event-calendar", Some(&referer), 15_000).await?;
                    let list = match &json {
                        Value::Array(a) => a.as_slice(),
                        other => require_list(get(Some(other), "data"), "event calendar")?,
                    };
                    let mut out = Vec::new();
                    for d in list {
                        if d.is_null() {
                            return Err(ProxyError::other("Cannot read properties of null (reading 'symbol')"));
                        }
                        let d = Some(d);
                        let symbol = js::str_or_empty(get(d, "symbol")).to_uppercase();
                        let date = js::str_or_empty(get(d, "date"));
                        let date = to_iso_value(Some(&json!(date)));
                        if symbol.is_empty() || date.is_empty() {
                            continue;
                        }
                        let dflt = |k: &str| or(get(d, k), None).cloned().unwrap_or(json!(""));
                        out.push(json!({ "symbol": symbol, "company": dflt("company"), "purpose": dflt("purpose"), "description": dflt("bm_desc"), "date": date }));
                    }
                    Ok(Fetched::data(Value::Array(out)))
                })
                .await
            }
            "bulk-deals" | "block-deals" => {
                let field = if route == "bulk-deals" { "BULK_DEALS_DATA" } else { "BLOCK_DEALS_DATA" };
                let what: &'static str = if route == "bulk-deals" { "bulk-deals" } else { "block-deals" };
                self.envelope(what, 15 * 60_000, "nse", move |st| async move {
                    let referer = st.nse_referer("/market-data/large-deals");
                    let json = st.nse_json("/api/snapshot-capital-market-largedeal", Some(&referer), 15_000).await?;
                    Ok(Fetched::data(Value::Array(parse::normalise_deals(require_list(get(Some(&json), field), what)?)?)))
                })
                .await
            }
            "snapshots" => self.handle_snapshots(q).await,
            "snapshots/status" => {
                Ok((200, json!({ "data": self.recorder_status(), "meta": { "source": "cache", "asOf": now_ms(), "stale": false } })))
            }
            "chain-multi" => self.x_chain_multi(q, creds).await,
            _ => return None,
        })
    }

    async fn x_holidays(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let segment = v_enum(
            q.get("segment"),
            &["FO", "CM", "CD", "COM"],
            "FO",
            "segment",
        )?;
        self.envelope(&format!("holidays:{segment}"), 12 * 3_600_000, "nse", move |st| async move {
            let referer = st.nse_referer("/resources/exchange-communication-holidays");
            let json = st.nse_json("/api/holiday-master?type=trading", Some(&referer), 15_000).await?;
            let list = list_or_empty(get(Some(&json), &segment), "(json?.[segment] || [])")?;
            let mut rows = Vec::new();
            for h in list {
                if h.is_null() {
                    return Err(ProxyError::other("Cannot read properties of null (reading 'tradingDate')"));
                }
                let h = Some(h);
                let date = to_iso_value(get(h, "tradingDate"));
                if date.is_empty() {
                    continue;
                }
                let dflt = |k: &str| or(get(h, k), None).cloned().unwrap_or(json!(""));
                rows.push(json!({ "date": date, "weekday": dflt("weekDay"), "description": dflt("description"), "segment": segment }));
            }
            if rows.is_empty() {
                return Err(ProxyError::upstream("nse", 204, "NSE returned no holidays"));
            }
            rows.sort_by(|a, b| a["date"].as_str().cmp(&b["date"].as_str()));
            Ok(Fetched::data(Value::Array(rows)))
        })
        .await
    }

    async fn x_participant(self: &Arc<Self>, route: &str, q: &Query) -> Result<(u16, Value)> {
        let kind: &'static str = if route == "participant-oi" {
            "oi"
        } else {
            "vol"
        };
        let date = v_date(q.get("date"))?;
        let key = format!(
            "participant-{kind}:{}",
            if date.is_empty() { "latest" } else { &date }
        );
        let ttl = if date.is_empty() {
            30 * 60_000
        } else {
            12 * 3_600_000
        };
        self.envelope(&key, ttl, "nse", move |st| async move {
            let rows = if date.is_empty() {
                st.latest_participant(kind, &time::default_archive_date())
                    .await?
            } else {
                st.participant_file(kind, &date).await?
            };
            let d = rows
                .first()
                .and_then(|r| r["date"].as_str())
                .unwrap_or("")
                .to_string();
            Ok(Fetched {
                as_of: Some(eod_as_of(&d)),
                ..Fetched::data(Value::Array(rows))
            })
        })
        .await
    }

    async fn x_participant_history(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let days = v_int(q.get("days"), 1, 60, 20)? as usize;
        self.envelope(
            &format!("participant-oi-history:{days}"),
            30 * 60_000,
            "nse",
            move |st| async move {
                let rows = st.participant_history(days).await;
                let Some(last) = rows.last() else {
                    return Err(ProxyError::upstream(
                        "nse",
                        404,
                        "No participant OI files found",
                    ));
                };
                let as_of = eod_as_of(last["date"].as_str().unwrap_or(""));
                Ok(Fetched {
                    as_of: Some(as_of),
                    ..Fetched::data(Value::Array(rows))
                })
            },
        )
        .await
    }

    async fn x_fii_stats(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let date = v_date(q.get("date"))?;
        let key = format!(
            "fii-stats:{}",
            if date.is_empty() { "latest" } else { &date }
        );
        self.envelope(&key, 30 * 60_000, "nse", move |st| async move {
            let oi = if date.is_empty() {
                st.latest_participant("oi", &time::default_archive_date())
                    .await?
            } else {
                st.participant_file("oi", &date).await?
            };
            let d = oi
                .first()
                .and_then(|r| r["date"].as_str())
                .unwrap_or("")
                .to_string();
            let vol = st.participant_file("vol", &d).await.ok();
            Ok(Fetched {
                as_of: Some(eod_as_of(&d)),
                reason: Some("Derived from NSE participant-wise OI and volume (FII rows)".into()),
                ..Fetched::data(Value::Array(parse::derive_fii_stats(&oi, vol.as_deref())?))
            })
        })
        .await
    }

    async fn x_vix_history(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let days = v_int(q.get("days"), 5, 730, 365)?;
        self.envelope(
            &format!("vix-history:{days}"),
            60 * 60_000,
            "nse",
            move |st| async move {
                let to = time::ist_now().iso;
                let from = time::add_days_iso(&to, -days);
                let nse: Result<Vec<Value>> = async {
                    let mut rows: Vec<(String, Value)> = Vec::new();
                    let mut start = from.clone();
                    while start <= to {
                        let end = std::cmp::min(time::add_days_iso(&start, 364), to.clone());
                        let path = format!(
                            "/api/historical/vixhistory?from={}&to={}",
                            time::dd_mm_yyyy(&start),
                            time::dd_mm_yyyy(&end)
                        );
                        let json = st
                            .nse_json(
                                &path,
                                Some(&st.nse_referer("/reports-indices-historical-vix")),
                                15_000,
                            )
                            .await?;
                        if let Some(Value::Array(list)) = or(get(Some(&json), "data"), None) {
                            for d in list {
                                if d.is_null() {
                                    return Err(ProxyError::other(
                                        "Cannot read properties of null (reading 'EOD_TIMESTAMP')",
                                    ));
                                }
                                let d = Some(d);
                                let date = to_iso_value(Some(&json!(js::str_or_empty(or(
                                    get(d, "EOD_TIMESTAMP"),
                                    get(d, "TIMESTAMP")
                                )))));
                                let close = to_num(get(d, "EOD_CLOSE_INDEX_VAL"));
                                if date.is_empty() || close <= 0.0 {
                                    continue;
                                }
                                let mut row = Map::new();
                                row.insert("date".into(), json!(date));
                                row.insert("close".into(), js::num(close));
                                for (k, f) in [
                                    ("open", "EOD_OPEN_INDEX_VAL"),
                                    ("high", "EOD_HIGH_INDEX_VAL"),
                                    ("low", "EOD_LOW_INDEX_VAL"),
                                ] {
                                    let v = to_num(get(d, f));
                                    js::set_opt(&mut row, k, (v != 0.0).then(|| js::num(v)));
                                }
                                rows.push((date, Value::Object(row)));
                            }
                        }
                        start = time::add_days_iso(&start, 365);
                    }
                    if rows.is_empty() {
                        return Err(ProxyError::upstream(
                            "nse",
                            204,
                            "NSE returned no VIX history",
                        ));
                    }
                    // `[...new Map(rows.map((r) => [r.date, r])).values()]`: first position, last value.
                    let mut uniq: indexmap::IndexMap<String, Value> = indexmap::IndexMap::new();
                    for (d, r) in rows {
                        uniq.insert(d, r);
                    }
                    let mut out: Vec<(String, Value)> = uniq.into_iter().collect();
                    out.sort_by(|a, b| a.0.cmp(&b.0));
                    Ok(out.into_iter().map(|(_, v)| v).collect())
                }
                .await;
                let nse_err = match nse {
                    Ok(rows) => {
                        return Ok(Fetched {
                            source: Some("nse"),
                            ..Fetched::data(Value::Array(rows))
                        })
                    }
                    Err(e) => e,
                };
                let y = st.yahoo_chart("INDIAVIX", "D", &from, &to).await?;
                let data = &y["data"];
                let ts = match &data["timestamp"] {
                    Value::Array(a) => a.clone(),
                    _ => {
                        return Err(ProxyError::other(
                            "y.data.timestamp.forEach is not a function",
                        ))
                    }
                };
                let mut rows = Vec::new();
                for (i, t) in ts.iter().enumerate() {
                    let close = js::idx(Some(&data["close"]), i);
                    if close.is_none_or(Value::is_null) {
                        continue;
                    }
                    let opt = |v: Option<&Value>| match v {
                        None | Some(Value::Null) => None,
                        v => Some(js::num(js::n2(v))),
                    };
                    let mut row = Map::new();
                    let secs = to_num(Some(t));
                    row.insert(
                        "date".into(),
                        json!(time::ist_now_at((secs * 1000.0) as i64).iso),
                    );
                    row.insert("close".into(), js::num(js::n2(close)));
                    js::set_opt(&mut row, "open", opt(js::idx(Some(&data["open"]), i)));
                    js::set_opt(&mut row, "high", opt(js::idx(Some(&data["high"]), i)));
                    js::set_opt(&mut row, "low", opt(js::idx(Some(&data["low"]), i)));
                    rows.push(Value::Object(row));
                }
                if rows.is_empty() {
                    return Err(nse_err);
                }
                Ok(Fetched {
                    source: Some("yahoo"),
                    reason: Some(format!(
                        "NSE unavailable ({}); Yahoo Finance used",
                        js::truncate(nse_err.message(), 80)
                    )),
                    ..Fetched::data(Value::Array(rows))
                })
            },
        )
        .await
    }

    async fn x_chain_multi(
        self: &Arc<Self>,
        q: &Query,
        creds: Result<Option<Creds>>,
    ) -> Result<(u16, Value)> {
        let symbol = v_symbol(q.get("symbol"), Some("NIFTY"))?;
        let raw = match q.get("expiries") {
            Some(s) if !s.is_empty() => s.to_string(),
            _ => "next3".to_string(),
        };
        let raw_ok = (10..=120).contains(&raw.len())
            && raw
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b',' || b == b'-');
        if raw != "next3" && raw != "all" && !raw_ok {
            return Err(ProxyError::Input(
                "expiries must be next3, all or a comma list of dates".into(),
            ));
        }
        let creds = creds?;
        let key = format!(
            "chain-multi:{symbol}:{raw}:{}",
            match &creds {
                Some(c) => format!("d{}", cred_tag(Some(c))),
                None => "n".into(),
            }
        );
        let source = if creds.is_some() { "dhan" } else { "nse" };
        self.envelope(&key, 15_000, source, move |st| async move {
            st.chain_multi(&symbol, &raw, creds.as_ref()).await
        })
        .await
    }

    async fn x_oi_spurts(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let ty = v_enum(
            q.get("type"),
            &["underlyings", "contracts"],
            "underlyings",
            "type",
        )?;
        self.envelope(
            &format!("oi-spurts:{ty}"),
            3 * 60_000,
            "nse",
            move |st| async move {
                let referer = st.nse_referer("/market-data/oi-spurts");
                let json = st
                    .nse_json(
                        &format!("/api/live-analysis-oi-spurts-{ty}"),
                        Some(&referer),
                        15_000,
                    )
                    .await?;
                require_list(get(Some(&json), "data"), "OI spurts")?;
                Ok(Fetched::data(Value::Array(parse::normalise_oi_spurts(
                    &json, &ty,
                )?)))
            },
        )
        .await
    }

    async fn x_most_active(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let ty = v_enum(
            q.get("type"),
            &["contracts", "futures"],
            "contracts",
            "type",
        )?;
        let sort = v_enum(q.get("sort"), &["volume", "value"], "volume", "sort")?;
        self.envelope(
            &format!("most-active:{ty}:{sort}"),
            2 * 60_000,
            "nse",
            move |st| async move {
                let referer = st.nse_referer("/market-data/most-active-contracts");
                let json = st
                    .nse_json(
                        &format!("/api/snapshot-derivatives-equity?index={ty}&limit=20"),
                        Some(&referer),
                        15_000,
                    )
                    .await?;
                let list = require_list(get(get(Some(&json), &sort), "data"), "most-active")?;
                Ok(Fetched::data(Value::Array(parse::normalise_most_active(
                    list,
                )?)))
            },
        )
        .await
    }

    async fn x_bhavcopy(self: &Arc<Self>, q: &Query) -> Result<(u16, Value)> {
        let date = v_date(q.get("date"))?;
        let symbol = match q.get("symbol") {
            Some(s) if !s.is_empty() => v_symbol(Some(s), None)?,
            _ => String::new(),
        };
        let exp = v_expiry(q.get("expiry"))?;
        let key = format!(
            "bhavcopy-fo:{}:{symbol}:{exp}",
            if date.is_empty() { "latest" } else { &date }
        );
        self.envelope(&key, 6 * 3_600_000, "nse", move |st| async move {
            let (rows, used) = if !date.is_empty() {
                (st.bhavcopy_rows(&date).await?, date.clone())
            } else {
                let mut found = None;
                let mut last_err = None;
                for d in time::recent_weekdays(&time::default_archive_date(), 6) {
                    match st.bhavcopy_rows(&d).await {
                        Ok(rows) => {
                            found = Some((rows, d));
                            break;
                        }
                        Err(e) => {
                            let fatal = e.is_walk_back_fatal();
                            last_err = Some(e);
                            if fatal {
                                break;
                            }
                        }
                    }
                }
                found.ok_or_else(|| {
                    last_err.unwrap_or_else(|| ProxyError::other("No bhavcopy found"))
                })?
            };
            let filtered: Vec<Value> = rows
                .into_iter()
                .filter(|r| {
                    (symbol.is_empty() || r["symbol"] == symbol.as_str())
                        && (exp.is_empty() || r["expiry"] == exp.as_str())
                })
                .collect();
            Ok(Fetched {
                as_of: Some(eod_as_of(&used)),
                ..Fetched::data(Value::Array(filtered))
            })
        })
        .await
    }
}
