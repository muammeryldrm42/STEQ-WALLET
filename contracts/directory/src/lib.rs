//! STEQ vault directory.
//!
//! A vault's address comes from the factory and the key it was created with, so
//! once its key has been changed (`rotate_key`), the new seed phrase alone cannot
//! find it. This contract records, for a vault, the ML-DSA-87 key that controls it,
//! so a wallet restored from the new words can look its vault up.
//!
//! What can be recorded is checked on chain, so a wallet never has to trust the entry:
//! - the key an entry is filed under must sign for it: an ML-DSA-87 signature over this
//!   network, this directory and the vault's address, checked in `register` itself. The
//!   vault's own authorization is not enough, since a vault says which key it obeys;
//! - the address must run the official STEQ vault code (its Wasm hash is compared
//!   with the one fixed at deployment), so a look-alike contract cannot be listed;
//! - the key is read from the vault (`public_key()`), not taken from the caller.
//!
//! No admin, no fees, no upgrade, no funds held. Wallets still check `public_key()`
//! again before using an entry, since a vault may have changed its key since.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, xdr::ToXdr, Address, Bytes, BytesN, Env, Executable, Vec,
};

const TTL_THRESHOLD: u32 = 518_400; // about 30 days
const TTL_EXTEND: u32 = 3_110_400; // about 180 days, the network maximum
/// Vaults kept per key. Only the key's owner can add to its list, so this is generous.
pub const MAX_PER_KEY: u32 = 20;

/// ML-DSA context of a registration, so the signature is good for nothing else.
pub const REGISTER_CONTEXT: &[u8] = b"steq-directory/v1";

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotAVault = 1,
    Full = 2,
}

#[contracttype]
enum Key {
    VaultWasm,
    /// sha256 of an ML-DSA-87 public key -> vaults it controls
    Vaults(BytesN<32>),
}

/// `register` event: topics ("register", vault), data sha256 of the vault's key.
#[contractevent(data_format = "single-value")]
pub struct Registered {
    #[topic]
    pub vault: Address,
    pub key_hash: BytesN<32>,
}

/// The part of the STEQ vault interface the directory reads.
#[contractclient(name = "VaultClient")]
pub trait VaultView {
    fn public_key(env: Env) -> BytesN<2592>;
}

#[contract]
pub struct Directory;

fn key_hash(env: &Env, public_key: &BytesN<2592>) -> BytesN<32> {
    env.crypto().sha256(&Bytes::from(public_key.clone())).into()
}

/// sha256(network id || this directory || vault), addresses as XDR: what the key signs.
fn message(env: &Env, vault: &Address) -> BytesN<32> {
    let mut m = Bytes::from(env.ledger().network_id());
    m.append(&env.current_contract_address().to_xdr(env));
    m.append(&vault.clone().to_xdr(env));
    env.crypto().sha256(&m).into()
}

fn bump(env: &Env, k: &Key) {
    env.storage()
        .persistent()
        .extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[contractimpl]
impl Directory {
    /// `vault_wasm`: the Wasm hash of the official STEQ vault code.
    pub fn __constructor(env: Env, vault_wasm: BytesN<32>) {
        env.storage().instance().set(&Key::VaultWasm, &vault_wasm);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    pub fn vault_wasm(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::VaultWasm).unwrap()
    }

    /// The 32 bytes the vault's key signs for `register`. Wallets work them out themselves.
    pub fn message_to_sign(env: Env, vault: Address) -> BytesN<32> {
        message(&env, &vault)
    }

    /// Records that `vault` is controlled by its current key. That key must have signed
    /// `message_to_sign(vault)` (context `steq-directory/v1`) and the vault must run the
    /// official vault code. Anyone may submit it. Returns the sha256 of the key.
    pub fn register(env: Env, vault: Address, signature: BytesN<4627>) -> BytesN<32> {
        let official = Self::vault_wasm(env.clone());
        match vault.executable() {
            Some(Executable::Wasm(h)) if h == official => {}
            _ => panic_with_error!(&env, Error::NotAVault),
        }
        let public_key = VaultClient::new(&env, &vault).public_key();
        // stops the whole call unless the signature is by this key
        env.crypto().ml_dsa_87_verify(
            &public_key,
            &Bytes::from(message(&env, &vault)),
            &signature,
            &Bytes::from_slice(&env, REGISTER_CONTEXT),
        );
        let kh = key_hash(&env, &public_key);
        let k = Key::Vaults(kh.clone());
        let mut list: Vec<Address> = env.storage().persistent().get(&k).unwrap_or(Vec::new(&env));
        if !list.contains(&vault) {
            if list.len() >= MAX_PER_KEY {
                panic_with_error!(&env, Error::Full);
            }
            list.push_back(vault.clone());
            env.storage().persistent().set(&k, &list);
        }
        bump(&env, &k);
        Registered {
            vault,
            key_hash: kh.clone(),
        }
        .publish(&env);
        kh
    }

    /// Vaults recorded for the key whose sha256 is `key_hash`. An entry is a hint:
    /// check the vault's `public_key()` before using it.
    pub fn vaults_of(env: Env, key_hash: BytesN<32>) -> Vec<Address> {
        env.storage()
            .persistent()
            .get(&Key::Vaults(key_hash))
            .unwrap_or(Vec::new(&env))
    }

    /// Keeps an entry from being archived. Anyone can call it; it changes nothing else.
    pub fn extend(env: Env, key_hash: BytesN<32>) {
        let k = Key::Vaults(key_hash);
        if env.storage().persistent().has(&k) {
            bump(&env, &k);
        }
    }
}

#[cfg(test)]
mod test;
