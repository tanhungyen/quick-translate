use super::{Result, STORE};
use chacha20poly1305::{
    aead::{rand_core::RngCore, Aead, OsRng, Payload},
    AeadCore, KeyInit, XChaCha20Poly1305, XNonce,
};
use zeroize::Zeroizing;
pub(super) type Key = Zeroizing<[u8; 32]>;
pub(super) fn key() -> Key {
    let mut k = Zeroizing::new([0; 32]);
    OsRng.fill_bytes(k.as_mut());
    k
}
pub(super) fn seal(key: &[u8; 32], aad: &str, plain: &[u8]) -> Result<Vec<u8>> {
    let cipher = XChaCha20Poly1305::new(key.into());
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let mut result = nonce.to_vec();
    result.extend(
        cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: plain,
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| STORE)?,
    );
    Ok(result)
}
pub(super) fn open(key: &[u8; 32], aad: &str, sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if sealed.len() < 40 || sealed.len() > 16_000_000 {
        return Err(STORE);
    }
    let cipher = XChaCha20Poly1305::new(key.into());
    cipher
        .decrypt(
            XNonce::from_slice(&sealed[..24]),
            Payload {
                msg: &sealed[24..],
                aad: aad.as_bytes(),
            },
        )
        .map(Zeroizing::new)
        .map_err(|_| STORE)
}
pub(super) fn password_record(password: &[u8]) -> Result<Vec<u8>> {
    let mut salt = [0; 16];
    OsRng.fill_bytes(&mut salt);
    let k = derive(password, &salt)?;
    let mut record = salt.to_vec();
    record.extend(seal(
        &k,
        "qt-history-password-v1",
        b"Quick Translate history lock",
    )?);
    Ok(record)
}
fn derive(password: &[u8], salt: &[u8]) -> Result<Key> {
    let mut output = Zeroizing::new([0; 32]);
    argon2::Argon2::default()
        .hash_password_into(password, salt, output.as_mut())
        .map_err(|_| STORE)?;
    Ok(output)
}
pub(super) fn verify_password(password: &[u8], record: &[u8]) -> bool {
    record.len() >= 56
        && derive(password, &record[..16])
            .and_then(|k| open(&k, "qt-history-password-v1", &record[16..]))
            .is_ok_and(|p| p.as_slice() == b"Quick Translate history lock")
}
