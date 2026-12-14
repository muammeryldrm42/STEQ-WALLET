//! STEQ vault.
//!
//! A Soroban custom account (smart account) whose only authority is an
//! ML-DSA-65 (FIPS 204) public key. Every call that needs this account's
//! authorization, such as a token transfer out of the vault, reaches
//! `__check_auth`, which verifies a post-quantum signature over the
//! authorization payload the host computed.
//!
//! Design rules:
//! - No admin, no pause, no fee account with power: only an ML-DSA-65
//!   signature over the payload can authorize anything.
//! - Replay protection comes from Soroban's auth framework: every payload
//!   commits to the network id, a single-use nonce and an expiration ledger.
//! - Signatures are domain separated with the context string `steq/v1`, so a
//!   signature made for another application with the same key cannot be
//!   replayed here.
#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    Bytes, BytesN, ContractExecutable, Env, Vec,
};

/// ML-DSA-65 encoded verifying key length (FIPS 204).
pub const PK_LEN: u32 = 1952;
/// ML-DSA-65 encoded signature length (FIPS 204).
pub const SIG_LEN: u32 = 3309;
/// Domain separation context passed to ML-DSA sign and verify.
pub const SIGNING_CONTEXT: &[u8] = b"steq/v1";
/// Contract version, bumped on every behaviour change.
pub const VERSION: u32 = 1;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    PublicKey,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    /// The vault has no public key. Cannot happen after the constructor ran.
    NotInitialized = 1,
}

/// Emitted when the vault's ML-DSA public key is replaced.
#[contractevent]
pub struct KeyRotated {
    pub new_public_key: BytesN<1952>,
}

/// Emitted when the vault's code is upgraded.
#[contractevent]
pub struct Upgraded {
    pub wasm_hash: BytesN<32>,
}

#[contract]
pub struct Vault;

fn read_public_key(env: &Env) -> Result<BytesN<1952>, VaultError> {
    env.storage()
        .instance()
        .get(&DataKey::PublicKey)
        .ok_or(VaultError::NotInitialized)
}

/// Keeps the instance (key and code reference) alive. Extends only when the
/// remaining TTL has fallen below half of the maximum, so most calls pay
/// nothing extra.
fn bump_instance(env: &Env) {
    let max = env.storage().max_ttl();
    env.storage().instance().extend_ttl(max / 2, max);
}

#[contractimpl]
impl Vault {
    /// Stores the owner's ML-DSA-65 public key. Runs once, at deployment.
    pub fn __constructor(env: Env, public_key: BytesN<1952>) {
        env.storage()
            .instance()
            .set(&DataKey::PublicKey, &public_key);
        bump_instance(&env);
    }

    /// The ML-DSA-65 public key that controls this vault.
    pub fn public_key(env: Env) -> Result<BytesN<1952>, VaultError> {
        read_public_key(&env)
    }

    /// Replaces the controlling key, for example after moving to a new seed.
    /// Requires a signature from the current key.
    pub fn rotate_key(env: Env, new_public_key: BytesN<1952>) {
        env.current_contract_address().require_auth();
        env.storage()
            .instance()
            .set(&DataKey::PublicKey, &new_public_key);
        bump_instance(&env);
        KeyRotated { new_public_key }.publish(&env);
    }

    /// Replaces the vault's code with an already uploaded wasm.
    /// Requires a signature from the current key.
    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
        env.current_contract_address().require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash.clone()));
        Upgraded { wasm_hash }.publish(&env);
    }

    /// Extends the vault's storage lifetime. Anyone may pay for this.
    pub fn extend_ttl(env: Env) {
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max, max);
    }

    /// Contract version.
    pub fn version() -> u32 {
        VERSION
    }
}

#[contractimpl]
impl CustomAccountInterface for Vault {
    type Signature = BytesN<3309>;
    type Error = VaultError;

    /// Called by the host for every authorization of this account.
    /// Panics (failing the whole transaction) unless `signature` is a valid
    /// ML-DSA-65 signature of `signature_payload` by the stored key, made with
    /// the `steq/v1` context.
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<3309>,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), VaultError> {
        let public_key = read_public_key(&env)?;
        let payload: BytesN<32> = signature_payload.to_bytes();
        let message = Bytes::from_array(&env, &payload.to_array());
        let context = Bytes::from_slice(&env, SIGNING_CONTEXT);
        env.crypto()
            .ml_dsa_65_verify(&public_key, &message, &signature, &context);
        bump_instance(&env);
        Ok(())
    }
}

#[cfg(test)]
mod test_vectors;

#[cfg(test)]
mod test;
