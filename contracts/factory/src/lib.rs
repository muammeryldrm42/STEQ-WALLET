//! STEQ factory.
//!
//! Deploys one vault per ML-DSA-65 public key. The vault address is derived
//! from sha256(public key), so a wallet restored from its seed can compute its
//! vault address without asking any server.
//!
//! Anyone may call `deploy`: the vault obeys only the key passed in, so a third
//! party deploying a vault for someone only pays that person's fee.
#![no_std]

use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, ContractExecutable, Env,
};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    VaultWasm,
}

/// Emitted when a new vault is deployed.
#[contractevent]
pub struct VaultDeployed {
    #[topic]
    pub vault: Address,
}

#[contract]
pub struct Factory;

fn salt_for(env: &Env, public_key: &BytesN<1952>) -> BytesN<32> {
    env.crypto().sha256(&public_key.clone().into()).into()
}

#[contractimpl]
impl Factory {
    /// Stores the hash of the uploaded vault wasm. Runs once, at deployment.
    pub fn __constructor(env: Env, vault_wasm: BytesN<32>) {
        env.storage()
            .instance()
            .set(&DataKey::VaultWasm, &vault_wasm);
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max / 2, max);
    }

    /// Deploys the vault for `public_key` and returns its address.
    /// Fails if that vault already exists.
    pub fn deploy(env: Env, public_key: BytesN<1952>) -> Address {
        let wasm: BytesN<32> = env.storage().instance().get(&DataKey::VaultWasm).unwrap();
        let max = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max / 2, max);
        let salt = salt_for(&env, &public_key);
        let vault = env
            .deployer()
            .with_current_contract(salt)
            .deploy_contract(ContractExecutable::Wasm(wasm), (public_key,));
        VaultDeployed {
            vault: vault.clone(),
        }
        .publish(&env);
        vault
    }

    /// The address the vault for `public_key` has, or will have once deployed.
    pub fn address_of(env: Env, public_key: BytesN<1952>) -> Address {
        let salt = salt_for(&env, &public_key);
        env.deployer()
            .with_current_contract(salt)
            .deployed_address()
    }

    /// Hash of the vault wasm this factory deploys.
    pub fn vault_wasm(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::VaultWasm).unwrap()
    }
}

#[cfg(test)]
mod test;
