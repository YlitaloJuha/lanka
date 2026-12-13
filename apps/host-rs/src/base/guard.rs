//! core `SignInGuard`: ten wrong tries within 15 minutes lock a key (a link, an address, an email) for 15 minutes. In memory.

use std::collections::HashMap;

const LOCK_AFTER: u32 = 10;
const LOCK_WINDOW_MS: i64 = 15 * 60_000;
const LOCK_MS: i64 = 15 * 60_000;

struct Seen {
    fails: u32,
    since: i64,
    until: Option<i64>,
}

#[derive(Default)]
pub struct SignInGuard {
    seen: HashMap<String, Seen>,
}

impl SignInGuard {
    /// Milliseconds left on a lock; 0 when free.
    pub fn locked(&self, key: &str, now: i64) -> i64 {
        match self.seen.get(&key.to_lowercase()).and_then(|s| s.until) {
            Some(until) if until > now => until - now,
            _ => 0,
        }
    }

    pub fn failed(&mut self, key: &str, now: i64) {
        let key = key.to_lowercase();
        let mut s = match self.seen.remove(&key) {
            Some(s) if now - s.since <= LOCK_WINDOW_MS && !s.until.is_some_and(|u| u <= now) => s,
            _ => Seen {
                fails: 0,
                since: now,
                until: None,
            },
        };
        s.fails += 1;
        if s.fails >= LOCK_AFTER && s.until.is_none() {
            s.until = Some(now + LOCK_MS);
        }
        self.seen.insert(key, s);
        if self.seen.len() > 5000 {
            self.seen.retain(|_, v| !(now - v.since > LOCK_WINDOW_MS && !v.until.is_some_and(|u| u > now)));
        }
    }

    pub fn clear(&mut self, key: &str) {
        self.seen.remove(&key.to_lowercase());
    }

    /// Takes back a try counted before it was checked and found right; a lock it left short of ten tries lifts.
    pub fn forgive(&mut self, key: &str, now: i64) {
        if let Some(s) = self.seen.get_mut(&key.to_lowercase()) {
            s.fails = s.fails.saturating_sub(1);
            if s.fails < LOCK_AFTER && s.until.is_some_and(|u| u > now) {
                s.until = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ten_wrong_tries_lock_for_fifteen_minutes() {
        let mut g = SignInGuard::default();
        for _ in 0..9 {
            g.failed("ip:1", 0);
        }
        assert_eq!(g.locked("ip:1", 0), 0);
        g.failed("IP:1", 0);
        assert_eq!(g.locked("ip:1", 1000), LOCK_MS - 1000);
        assert_eq!(g.locked("ip:1", LOCK_MS), 0);
        g.clear("ip:1");
        assert_eq!(g.locked("ip:1", 0), 0);
    }

    #[test]
    fn tries_outside_the_window_start_again() {
        let mut g = SignInGuard::default();
        for _ in 0..9 {
            g.failed("k", 0);
        }
        g.failed("k", LOCK_WINDOW_MS + 1);
        assert_eq!(g.locked("k", LOCK_WINDOW_MS + 1), 0);
    }

    #[test]
    fn a_forgiven_try_is_taken_back_and_lifts_the_lock_it_set() {
        let mut g = SignInGuard::default();
        for _ in 0..10 {
            g.failed("k", 0);
        }
        assert_eq!(g.locked("k", 0), LOCK_MS);
        g.forgive("K", 0);
        assert_eq!(g.locked("k", 0), 0);
        g.failed("k", 1);
        assert_eq!(g.locked("k", 1), LOCK_MS);
        g.failed("k", LOCK_MS + 1);
        assert_eq!(g.locked("k", LOCK_MS + 1), 0, "after a lock, tries start again");
    }
}
