//! The vault key: 32 random bytes that seal the engine's host sessions. It lives in
//! `vault.key`, sealed the way Chromium's OSCrypt does: on a Mac with a password in the Keychain, on Windows with a key in `window/Local State` sealed by DPAPI. It
//! reaches the engine only over its stdin. No safe storage (Linux): no key, and sessions last until Lanka stops.

use std::fs;
use std::path::Path;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;

/// Without access to an existing key, use session-only storage and leave the file for a later restart.
/// `LANKA_DESKTOP_VAULT=off`: none. An e2e build's `=test`: the system's store stays untouched, and the password is
/// `LANKA_DESKTOP_VAULT_TEST_PASSWORD` (the desktop e2e; a rebuilt test binary would meet the Keychain's access prompt).
pub fn vault_key(app_data: &Path) -> Option<Vec<u8>> {
    let mode = std::env::var("LANKA_DESKTOP_VAULT").unwrap_or_default();
    if mode == "off" || crate::paths::DEV_BUILD {
        return None;
    }
    let store = SafeStorage::open(app_data, mode == "test")?;
    open_vault(app_data, &store)
}

fn open_vault(app_data: &Path, store: &SafeStorage) -> Option<Vec<u8>> {
    let file = app_data.join("vault.key");
    match fs::read(&file) {
        Ok(sealed) => {
            let text = store.decrypt(&sealed)?;
            let key = STANDARD.decode(text.trim()).ok()?;
            return (key.len() == 32).then_some(key);
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return None,
    }
    let mut key = vec![0u8; 32];
    getrandom::fill(&mut key).ok()?;
    let sealed = store.encrypt(STANDARD.encode(&key).as_bytes())?;
    write_private(&file, &sealed).ok()?;
    Some(key)
}

fn write_private(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let temp = file.with_extension("key.tmp");
    let _ = fs::remove_file(&temp);
    let mut o = fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    o.open(&temp)?.write_all(bytes)?;
    fs::rename(&temp, file)
}

#[cfg(any(target_os = "macos", windows, test))]
const PREFIX: &[u8] = b"v10";

// --- Mac: the Keychain item ("<app name> Safe Storage"), AES-128-CBC as Chromium does

#[cfg(target_os = "macos")]
struct SafeStorage {
    key: [u8; 16],
}

#[cfg(target_os = "macos")]
impl SafeStorage {
    /// The Keychain items, by name (the first is the older name).
    const NAMES: [(&str, &str); 2] = [("@lanka/desktop Safe Storage", "@lanka/desktop Key"), ("Lanka Safe Storage", "Lanka Key")];

    fn open(app_data: &Path, test: bool) -> Option<SafeStorage> {
        use security_framework::passwords::{get_generic_password, set_generic_password};
        if test {
            return test_password().map(|p| SafeStorage { key: mac_key(&p) });
        }
        const ITEM_NOT_FOUND: i32 = -25300; // errSecItemNotFound
        for (service, account) in Self::NAMES {
            match get_generic_password(service, account) {
                Ok(password) => return Some(SafeStorage { key: mac_key(&password) }),
                Err(e) if e.code() == ITEM_NOT_FOUND => {}
                Err(_) => return None,
            }
        }
        if app_data.join("vault.key").try_exists().ok()? {
            return None;
        }
        let mut raw = [0u8; 16];
        getrandom::fill(&mut raw).ok()?;
        let password = STANDARD.encode(raw).into_bytes();
        let (service, account) = Self::NAMES[0];
        set_generic_password(service, account, &password).ok()?;
        Some(SafeStorage { key: mac_key(&password) })
    }

    fn encrypt(&self, plain: &[u8]) -> Option<Vec<u8>> {
        Some(mac_seal(&self.key, plain))
    }

    fn decrypt(&self, sealed: &[u8]) -> Option<String> {
        mac_open(&self.key, sealed)
    }
}

#[cfg(all(feature = "e2e", any(target_os = "macos", windows)))]
fn test_password() -> Option<Vec<u8>> {
    std::env::var("LANKA_DESKTOP_VAULT_TEST_PASSWORD")
        .ok()
        .filter(|p| !p.is_empty())
        .map(String::into_bytes)
}

#[cfg(all(not(feature = "e2e"), any(target_os = "macos", windows)))]
fn test_password() -> Option<Vec<u8>> {
    None
}

/// Chromium's: PBKDF2-SHA1 of the Keychain's password, "saltysalt", 1003 rounds.
#[cfg(any(target_os = "macos", test))]
fn mac_key(password: &[u8]) -> [u8; 16] {
    let mut key = [0u8; 16];
    pbkdf2::pbkdf2_hmac::<sha1::Sha1>(password, b"saltysalt", 1003, &mut key);
    key
}

#[cfg(any(target_os = "macos", test))]
fn mac_seal(key: &[u8; 16], plain: &[u8]) -> Vec<u8> {
    use cbc::cipher::{BlockModeEncrypt, KeyIvInit, block_padding::Pkcs7};
    let sealed = cbc::Encryptor::<aes::Aes128>::new(key.into(), &[b' '; 16].into()).encrypt_padded_vec::<Pkcs7>(plain);
    [PREFIX, &sealed].concat()
}

#[cfg(any(target_os = "macos", test))]
fn mac_open(key: &[u8; 16], sealed: &[u8]) -> Option<String> {
    use cbc::cipher::{BlockModeDecrypt, KeyIvInit, block_padding::Pkcs7};
    let body = sealed.strip_prefix(PREFIX)?;
    let plain = cbc::Decryptor::<aes::Aes128>::new(key.into(), &[b' '; 16].into())
        .decrypt_padded_vec::<Pkcs7>(body)
        .ok()?;
    String::from_utf8(plain).ok()
}

// --- Windows: Chromium's AES-256-GCM key in `Local State`, sealed by DPAPI for this user

#[cfg(windows)]
struct SafeStorage {
    key: [u8; 32],
}

#[cfg(windows)]
impl SafeStorage {
    fn open(app_data: &Path, test: bool) -> Option<SafeStorage> {
        if test {
            let p = test_password()?;
            let mut key = [0u8; 32];
            pbkdf2::pbkdf2_hmac::<sha1::Sha1>(&p, b"saltysalt", 1003, &mut key);
            return Some(SafeStorage { key });
        }
        let file = app_data.join("window").join("Local State");
        let mut state: serde_json::Value = match fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).ok()?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
            Err(_) => return None,
        };
        let fields = state.as_object_mut()?;
        if let Some(crypt) = fields.get("os_crypt")
            && let Some(encoded) = crypt.as_object()?.get("encrypted_key")
        {
            let sealed = STANDARD.decode(encoded.as_str()?).ok()?;
            let key = dpapi::unprotect(sealed.strip_prefix(b"DPAPI")?)?;
            return Some(SafeStorage { key: key.try_into().ok()? });
        }
        if app_data.join("vault.key").try_exists().ok()? {
            return None;
        }
        let mut key = [0u8; 32];
        getrandom::fill(&mut key).ok()?;
        let sealed = [b"DPAPI".as_slice(), &dpapi::protect(&key)?].concat();
        state["os_crypt"]["encrypted_key"] = serde_json::json!(STANDARD.encode(sealed));
        fs::create_dir_all(file.parent()?).ok()?;
        write_private(&file, state.to_string().as_bytes()).ok()?;
        Some(SafeStorage { key })
    }

    fn encrypt(&self, plain: &[u8]) -> Option<Vec<u8>> {
        use aes_gcm::aead::{Aead, KeyInit};
        let mut nonce = [0u8; 12];
        getrandom::fill(&mut nonce).ok()?;
        let sealed = aes_gcm::Aes256Gcm::new(&self.key.into()).encrypt(&nonce.into(), plain).ok()?;
        Some([PREFIX, &nonce, &sealed].concat())
    }

    fn decrypt(&self, sealed: &[u8]) -> Option<String> {
        use aes_gcm::aead::{Aead, KeyInit};
        let body = sealed.strip_prefix(PREFIX)?;
        if body.len() < 12 {
            return None;
        }
        let (nonce, rest) = body.split_at(12);
        let plain = aes_gcm::Aes256Gcm::new(&self.key.into()).decrypt(nonce.into(), rest).ok()?;
        String::from_utf8(plain).ok()
    }
}

#[cfg(windows)]
mod dpapi {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CryptProtectData, CryptUnprotectData};

    fn run(data: &[u8], protect: bool) -> Option<Vec<u8>> {
        let input = CRYPT_INTEGER_BLOB {
            cbData: data.len() as u32,
            pbData: data.as_ptr() as *mut u8,
        };
        let mut out = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: std::ptr::null_mut(),
        };
        let ok = unsafe {
            if protect {
                CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out)
            } else {
                CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out)
            }
        };
        if ok == 0 {
            return None;
        }
        let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize) }.to_vec();
        unsafe { LocalFree(out.pbData as _) };
        Some(bytes)
    }

    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        run(data, true)
    }

    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        run(data, false)
    }
}

// --- Elsewhere: none

#[cfg(not(any(target_os = "macos", windows)))]
struct SafeStorage;

#[cfg(not(any(target_os = "macos", windows)))]
impl SafeStorage {
    fn open(_app_data: &Path, _test: bool) -> Option<SafeStorage> {
        None
    }
    fn encrypt(&self, _plain: &[u8]) -> Option<Vec<u8>> {
        None
    }
    fn decrypt(&self, _sealed: &[u8]) -> Option<String> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Chromium's own: "v10" + AES-128-CBC under PBKDF2("peanuts", "saltysalt", 1003), IV of spaces (os_crypt_mac).
    #[test]
    fn seals_as_chromium_does() {
        let key = mac_key(b"peanuts");
        assert_eq!(
            key,
            [0xd9, 0xa0, 0x9d, 0x49, 0x9b, 0x4e, 0x1b, 0x74, 0x61, 0xf2, 0x8e, 0x67, 0x97, 0x2c, 0x6d, 0xbd]
        );
        let sealed = mac_seal(&key, b"hello");
        // Node's crypto, as an outside check
        assert_eq!(
            sealed,
            [
                0x76, 0x31, 0x30, 0x86, 0x90, 0xa7, 0xcb, 0x3c, 0x78, 0x71, 0xd1, 0xa1, 0x60, 0x24, 0x46, 0x9c, 0xe3, 0x5b, 0x43
            ]
        );
        assert_eq!(mac_open(&key, &sealed).as_deref(), Some("hello"));
        assert_eq!(mac_open(&mac_key(b"other"), &sealed), None);
        assert_eq!(mac_open(&key, b"v11whatever"), None);
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn unavailable_or_unrecognized_keys_survive_restart() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("vault.key");
        fn fresh<const N: usize>() -> [u8; N] {
            let mut key = [0; N];
            getrandom::fill(&mut key).unwrap();
            key
        }
        let store = SafeStorage { key: fresh() };
        let other = SafeStorage { key: fresh() };
        let original = open_vault(dir.path(), &store).unwrap();
        let sealed = fs::read(&file).unwrap();
        assert!(open_vault(dir.path(), &other).is_none());
        assert!(fs::read(&file).unwrap() == sealed);
        assert!(open_vault(dir.path(), &store).unwrap() == original);
        fs::write(&file, b"unrecognized format").unwrap();
        assert!(open_vault(dir.path(), &store).is_none());
        assert_eq!(fs::read(&file).unwrap(), b"unrecognized format");
    }

    #[cfg(windows)]
    #[test]
    fn malformed_local_state_is_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("window").join("Local State");
        fs::create_dir(file.parent().unwrap()).unwrap();
        for bad in ["{", "[]", r#"{"os_crypt":{"encrypted_key":"unavailable"}}"#] {
            fs::write(&file, bad).unwrap();
            assert!(SafeStorage::open(dir.path(), false).is_none());
            assert_eq!(fs::read_to_string(&file).unwrap(), bad);
        }
    }

    #[test]
    fn off_means_none() {
        // SAFETY: the only test touching this variable
        unsafe { std::env::set_var("LANKA_DESKTOP_VAULT", "off") };
        assert_eq!(vault_key(Path::new("/nonexistent")), None);
    }
}
