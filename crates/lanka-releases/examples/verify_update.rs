//! Check staged payloads with the same verifier and public key as the desktop updater.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};
use std::{env, fs};

fn decode(text: &str) -> Result<String, Box<dyn std::error::Error>> {
    Ok(String::from_utf8(STANDARD.decode(text.trim())?)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let key = PublicKey::decode(&decode(&env::var("LANKA_UPDATER_PUBKEY")?)?)?;
    let mut files = env::args().skip(1).peekable();
    if files.peek().is_none() {
        return Err("Missing update payload".into());
    }
    for file in files {
        let bytes = fs::read(&file)?;
        if bytes.is_empty() {
            return Err(format!("Empty update payload: {file}").into());
        }
        let signature = Signature::decode(&decode(&fs::read_to_string(format!("{file}.sig"))?)?)?;
        key.verify(&bytes, &signature, true)?;
    }
    Ok(())
}
