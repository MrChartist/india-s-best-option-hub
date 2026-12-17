//! Clock and IST calendar helpers (ports `istNow`, `addDaysIso`, `recentWeekdays`, `ddmmyyyy`,
//! `ddDashMmDashYyyy`, `defaultArchiveDate` and `isRecordingWindow` from proxy-server.mjs).

use std::time::{SystemTime, UNIX_EPOCH};

pub const DAY_MS: i64 = 86_400_000;
pub const IST_OFFSET_MS: i64 = 330 * 60_000;

/// `Date.now()`.
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
pub fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// (year, month, day) for days since 1970-01-01.
pub fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

pub fn iso_of_days(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Parse "yyyy-mm-dd" (digits only) into (y, m, d) without range checks.
pub fn split_iso(iso: &str) -> Option<(i64, i64, i64)> {
    let b = iso.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    Some((
        iso[0..4].parse().ok()?,
        iso[5..7].parse().ok()?,
        iso[8..10].parse().ok()?,
    ))
}

/// Whether "yyyy-mm-dd" is a real calendar date (vDate's `toISOString().slice(0, 10) === s`).
pub fn is_real_date(iso: &str) -> bool {
    let Some((y, m, d)) = split_iso(iso) else {
        return false;
    };
    if !(1..=12).contains(&m) || d < 1 {
        return false;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ][(m - 1) as usize];
    d <= dim
}

fn days_of(iso: &str) -> i64 {
    let (y, m, d) = split_iso(iso).unwrap_or((1970, 1, 1));
    days_from_civil(y, m, d)
}

/// `Date.parse(`${iso}T${hh}:${mm}:${ss}+05:30`)`.
pub fn ist_ms(iso: &str, hh: i64, mm: i64, ss: i64) -> i64 {
    days_of(iso) * DAY_MS + ((hh * 60 + mm) * 60 + ss) * 1000 - IST_OFFSET_MS
}

/// `istNow(now)`: the IST calendar date, hour, minute and weekday (0 = Sunday).
pub struct IstNow {
    pub iso: String,
    pub hh: i64,
    pub mm: i64,
    pub weekday: i64,
}

pub fn ist_now_at(now_ms: i64) -> IstNow {
    let t = now_ms + IST_OFFSET_MS;
    let days = t.div_euclid(DAY_MS);
    let ms_of_day = t.rem_euclid(DAY_MS);
    IstNow {
        iso: iso_of_days(days),
        hh: ms_of_day / 3_600_000,
        mm: (ms_of_day / 60_000) % 60,
        weekday: (days + 4).rem_euclid(7),
    }
}

pub fn ist_now() -> IstNow {
    ist_now_at(now_ms())
}

pub fn add_days_iso(iso: &str, n: i64) -> String {
    iso_of_days(days_of(iso) + n)
}

fn weekday_of(iso: &str) -> i64 {
    (days_of(iso) + 4).rem_euclid(7)
}

/// `recentWeekdays(fromIso, count)`: weekdays on or before `fromIso`, newest first.
pub fn recent_weekdays(from_iso: &str, count: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut d = from_iso.to_string();
    let mut i = 0;
    while out.len() < count && i < count * 2 + 10 {
        let wd = weekday_of(&d);
        if wd != 0 && wd != 6 {
            out.push(d.clone());
        }
        d = add_days_iso(&d, -1);
        i += 1;
    }
    out
}

/// "2025-10-21" → "21102025".
pub fn ddmmyyyy(iso: &str) -> String {
    format!("{}{}{}", &iso[8..10], &iso[5..7], &iso[0..4])
}

/// "2025-10-21" → "21-10-2025".
pub fn dd_mm_yyyy(iso: &str) -> String {
    format!("{}-{}-{}", &iso[8..10], &iso[5..7], &iso[0..4])
}

/// `defaultArchiveDate()`: today after 19:00 IST, otherwise yesterday.
pub fn default_archive_date() -> String {
    let t = ist_now();
    if t.hh >= 19 {
        t.iso
    } else {
        add_days_iso(&t.iso, -1)
    }
}

/// `isRecordingWindow()`: Mon–Fri 09:15–15:30 IST.
pub fn is_recording_window(now_ms: i64) -> bool {
    let t = ist_now_at(now_ms);
    if t.weekday == 0 || t.weekday == 6 {
        return false;
    }
    let m = t.hh * 60 + t.mm;
    (9 * 60 + 15..=15 * 60 + 30).contains(&m)
}

/// `Date.parse` for an IMF-fixdate HTTP date ("Wed, 21 Oct 2015 07:28:00 GMT"); None otherwise.
pub fn parse_http_date(s: &str) -> Option<i64> {
    let parts: Vec<&str> = s.split_whitespace().collect();
    if parts.len() != 6 || !parts[0].ends_with(',') || parts[5] != "GMT" {
        return None;
    }
    let d: i64 = parts[1].parse().ok()?;
    let mon = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ]
    .iter()
    .position(|m| *m == parts[2])? as i64
        + 1;
    let y: i64 = parts[3].parse().ok()?;
    let hms: Vec<i64> = parts[4]
        .split(':')
        .map(|x| x.parse().ok())
        .collect::<Option<_>>()?;
    if hms.len() != 3 {
        return None;
    }
    Some(days_from_civil(y, mon, d) * DAY_MS + (hms[0] * 3600 + hms[1] * 60 + hms[2]) * 1000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_round_trip() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(iso_of_days(days_from_civil(2025, 10, 21)), "2025-10-21");
        assert_eq!(add_days_iso("2024-03-01", -1), "2024-02-29");
        assert!(is_real_date("2024-02-29"));
        assert!(!is_real_date("2025-02-29"));
        assert!(!is_real_date("2025-13-01"));
    }

    #[test]
    fn ist_and_weekdays() {
        // 2025-10-21T18:30:00Z is 2025-10-22 00:00 IST, a Wednesday.
        let t = ist_now_at(ist_ms("2025-10-22", 0, 0, 0));
        assert_eq!(
            (t.iso.as_str(), t.hh, t.mm, t.weekday),
            ("2025-10-22", 0, 0, 3)
        );
        assert_eq!(ist_ms("2025-10-21", 18, 30, 0), 1_761_051_600_000);
        // 2025-10-20 is a Monday.
        assert_eq!(
            recent_weekdays("2025-10-20", 3),
            vec!["2025-10-20", "2025-10-17", "2025-10-16"]
        );
        assert_eq!(ddmmyyyy("2025-10-21"), "21102025");
        assert_eq!(dd_mm_yyyy("2025-10-21"), "21-10-2025");
        assert_eq!(
            parse_http_date("Wed, 21 Oct 2015 07:28:00 GMT"),
            Some(1_445_412_480_000)
        );
    }
}
