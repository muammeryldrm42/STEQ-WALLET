//! STEQ vault directory.
//!
//! A vault's address comes from the factory and the key it was created with, so
//! once its key has been changed (`rotate_key`), the new seed phrase alone cannot
//! find it. This contract records, for a vault, the ML-DSA-87 key that controls it,
//! so a wallet restored from the new words can look its vault up.
//!
//! What can be recorded is checked on chain, so a wallet never has to trust the entry:
//! - the vault itself must authorize the registration (`require_auth`, which for a
//!   STEQ vault means an ML-DSA-87 signature from its current key);
//! - the address must run the official STEQ vault code (its Wasm hash is compared
//!   with the one fixed at deployment), so a look-alike contract cannot be listed;
//! - the key is read from the vault (`public_key()`), not taken from the caller.
//!
//! No admin, no fees, no upgrade, no funds held. Wallets still check `public_key()`
//! again before using an entry, since a vault may have changed its key since.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address, Bytes, BytesN, Env, Executable, Vec,
};

const TTL_THRESHOLD: u32 = 518_400; // about 30 days
const TTL_EXTEND: u32 = 3_110_400; // about 180 days, the network maximum
/// Vaults kept per key. Only the key's owner can add to its list, so this is generous.
pub const MAX_PER_KEY: u32 = 20;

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

fn bump(env: &Env, k: &Key) {
    env.storage().persistent().extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND);
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[contractimpl]
impl Directory {
    /// `vault_wasm`: the Wasm hash of the official STEQ vault code.
    pub fn __constructor(env: Env, vault_wasm: BytesN<32>) {
        env.storage().instance().set(&Key::VaultWasm, &vault_wasm);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    pub fn vault_wasm(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::VaultWasm).unwrap()
    }

    /// Records that `vault` is controlled by its current key. The vault must authorize
    /// this and must run the official vault code. Returns the sha256 of the key.
    pub fn register(env: Env, vault: Address) -> BytesN<32> {
        vault.require_auth();
        let official = Self::vault_wasm(env.clone());
        match vault.executable() {
            Some(Executable::Wasm(h)) if h == official => {}
            _ => panic_with_error!(&env, Error::NotAVault),
        }
        let kh = key_hash(&env, &VaultClient::new(&env, &vault).public_key());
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
        Registered { vault, key_hash: kh.clone() }.publish(&env);
        kh
    }

    /// Vaults recorded for the key whose sha256 is `key_hash`. An entry is a hint:
    /// check the vault's `public_key()` before using it.
    pub fn vaults_of(env: Env, key_hash: BytesN<32>) -> Vec<Address> {
        env.storage().persistent().get(&Key::Vaults(key_hash)).unwrap_or(Vec::new(&env))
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
