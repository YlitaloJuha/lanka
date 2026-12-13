//! The window's frosted frame: the system blurs what's behind it (vibrancy on a Mac, Mica on Windows 11) and the page's
//! frame lets that through (styles.css `data-frost`). Windows 10 and other systems get a solid window, and the page a solid frame.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Frost {
    Mac,
    Win,
}

impl Frost {
    pub fn name(self) -> &'static str {
        match self {
            Frost::Mac => "mac",
            Frost::Win => "win",
        }
    }
}

/// Windows 11 22H2: the first with a backdrop material for any window.
const MICA_BUILD: u32 = 22621;

pub fn frost_of(os: &str, windows_build: Option<u32>) -> Option<Frost> {
    match os {
        "macos" => Some(Frost::Mac),
        "windows" if windows_build.is_some_and(|b| b >= MICA_BUILD) => Some(Frost::Win),
        _ => None,
    }
}

/// This computer's.
pub fn frost() -> Option<Frost> {
    frost_of(std::env::consts::OS, windows_build())
}

#[cfg(windows)]
fn windows_build() -> Option<u32> {
    use windows_sys::Win32::System::SystemInformation::{GetVersionExW, OSVERSIONINFOW};
    // The app's manifest names Windows 10 and 11, so the build number is the real one
    let mut info: OSVERSIONINFOW = unsafe { std::mem::zeroed() };
    info.dwOSVersionInfoSize = std::mem::size_of::<OSVERSIONINFOW>() as u32;
    (unsafe { GetVersionExW(&mut info) } != 0).then_some(info.dwBuildNumber)
}

#[cfg(not(windows))]
fn windows_build() -> Option<u32> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mac_always_windows_from_22h2_others_never() {
        assert_eq!(frost_of("macos", None), Some(Frost::Mac));
        assert_eq!(frost_of("windows", Some(22621)), Some(Frost::Win));
        assert_eq!(frost_of("windows", Some(26100)), Some(Frost::Win));
        assert_eq!(frost_of("windows", Some(19045)), None);
        assert_eq!(frost_of("windows", None), None);
        assert_eq!(frost_of("linux", None), None);
    }
}
