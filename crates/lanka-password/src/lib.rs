//! Shared OPAQUE suite. Only protocol messages cross the host boundary.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use opaque_ke::*;
use rand::{rand_core::UnwrapErr, rngs::SysRng};

pub struct Suite;
impl CipherSuite for Suite {
    type OprfCs = Ristretto255;
    type KeyExchange = TripleDh<Ristretto255, sha2::Sha512>;
    type Ksf = argon2::Argon2<'static>;
}
pub type Setup = ServerSetup<Suite>;
pub type Registration = ClientRegistration<Suite>;
pub type Login = ClientLogin<Suite>;
pub struct Challenge(ServerLogin<Suite>, String);

fn rng() -> UnwrapErr<SysRng> {
    UnwrapErr(SysRng)
}

fn decode(message: &str) -> Option<Vec<u8>> {
    if message.len() > 1024 {
        return None;
    }
    B64.decode(message).ok()
}

pub fn setup() -> Setup {
    Setup::new(&mut rng())
}

pub fn register(password: &[u8]) -> Option<(Registration, String)> {
    let start = Registration::start(&mut rng(), password).ok()?;
    Some((start.state, B64.encode(start.message.serialize())))
}

pub fn registration_reply(setup: &Setup, request: &str, user: &str) -> Option<String> {
    let message = RegistrationRequest::deserialize(&decode(request)?).ok()?;
    let result = ServerRegistration::start(setup, message, user.as_bytes()).ok()?;
    Some(B64.encode(result.message.serialize()))
}

pub fn upload(state: Registration, password: &[u8], reply: &str) -> Option<String> {
    let message = RegistrationResponse::deserialize(&decode(reply)?).ok()?;
    let result = state.finish(&mut rng(), password, message, Default::default()).ok()?;
    Some(B64.encode(result.message.serialize()))
}

pub fn record(upload: &str) -> Option<Vec<u8>> {
    let message = RegistrationUpload::<Suite>::deserialize(&decode(upload)?).ok()?;
    Some(ServerRegistration::finish(message).serialize().to_vec())
}

pub fn login(password: &[u8]) -> Option<(Login, String)> {
    let start = Login::start(&mut rng(), password).ok()?;
    Some((start.state, B64.encode(start.message.serialize())))
}

// Bind the proof to the computer being enrolled.
fn params(key: &str) -> ServerLoginParameters<'_, 'static> {
    ServerLoginParameters {
        context: Some(key.as_bytes()),
        ..Default::default()
    }
}

pub fn challenge(setup: &Setup, file: Option<&[u8]>, user: &str, key: &str, request: &str) -> Option<(Challenge, String)> {
    let message = CredentialRequest::deserialize(&decode(request)?).ok()?;
    let file = file.map(ServerRegistration::deserialize).transpose().ok()?;
    let result = ServerLogin::start(&mut rng(), setup, file, message, user.as_bytes(), params(key)).ok()?;
    Some((Challenge(result.state, key.into()), B64.encode(result.message.serialize())))
}

pub fn prove(state: Login, password: &[u8], key: &str, reply: &str) -> Option<String> {
    let message = CredentialResponse::deserialize(&decode(reply)?).ok()?;
    let params = ClientLoginFinishParameters {
        context: Some(key.as_bytes()),
        ..Default::default()
    };
    let result = state.finish(&mut rng(), password, message, params).ok()?;
    Some(B64.encode(result.message.serialize()))
}

pub fn verify(challenge: Challenge, proof: &str) -> bool {
    let Some(message) = decode(proof).and_then(|b| CredentialFinalization::deserialize(&b).ok()) else {
        return false;
    };
    challenge.0.finish(message, params(&challenge.1)).is_ok()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn registration_login_and_device_binding() {
        let password = b"example for a test";
        let server = Setup::new(&mut rng());
        let (start, request) = register(password).unwrap();
        let reply = registration_reply(&server, &request, "user").unwrap();
        let file = record(&upload(start, password, &reply).unwrap()).unwrap();
        for (typed, key, valid) in [
            (password.as_slice(), "device", true),
            (b"other", "device", false),
            (password, "different", false),
        ] {
            let (start, request) = login(typed).unwrap();
            let (challenge, response) = challenge(&server, Some(&file), "user", "device", &request).unwrap();
            let accepted = prove(start, typed, key, &response).is_some_and(|proof| verify(challenge, &proof));
            assert_eq!(accepted, valid);
        }
    }
}
