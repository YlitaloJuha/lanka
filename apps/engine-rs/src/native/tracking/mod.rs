//! Spec tracking: the index of tracked items and their marks, the change log, the item
//! lists, votes on proposals, milestones, and what changed for the person (a canvas's changes, the badges). `notices`
//! holds the notifications these send and the daily morning check and digest; `import` brings a backlog in from a CSV.

pub mod api_track;
pub mod changes;
pub mod docs;
pub mod import;
pub mod milestones;
pub mod notices;
pub mod routes;
pub mod service;
pub mod track;

use std::cmp::Ordering;

/// `localeCompare` as Lanka's lists meet it: letters before case, lower case first on a tie.
pub fn locale_cmp(a: &str, b: &str) -> Ordering {
    let fold = |s: &str| s.chars().flat_map(char::to_lowercase).collect::<String>();
    fold(a).cmp(&fold(b)).then_with(|| {
        let flip = |s: &str| s.chars().map(|c| if c.is_uppercase() { 1 } else { 0 }).collect::<Vec<u8>>();
        flip(a).cmp(&flip(b))
    })
}

/// `todayIso`: the local calendar day.
pub fn today_iso() -> String {
    day_of(std::time::SystemTime::now())
}

/// The local calendar day of a time.
pub fn day_of(t: std::time::SystemTime) -> String {
    let secs = t.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    #[cfg(unix)]
    {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        let at: libc::time_t = secs as libc::time_t;
        // SAFETY: both pointers are to locals that live through the call
        if !unsafe { libc::localtime_r(&at, &mut tm) }.is_null() {
            return format!("{:04}-{:02}-{:02}", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday);
        }
    }
    crate::native::canvas::format::iso_s(secs * 1000)[..10].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_sort_as_people_read() {
        let mut v = vec!["b", "B", "a", "C"];
        v.sort_by(|a, b| locale_cmp(a, b));
        assert_eq!(v, vec!["a", "b", "B", "C"]);
        assert_eq!(today_iso().len(), 10);
    }
}
