extern crate std;

use crate::{Factory, FactoryClient};
use soroban_sdk::{BytesN, Env};

mod vault {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/steq_vault.wasm");
}

fn setup(env: &Env) -> FactoryClient<'static> {
    let wasm_hash = env.deployer().upload_contract_wasm(vault::WASM);
    let id = env.register(Factory, (wasm_hash,));
    FactoryClient::new(env, &id)
}

fn pk(env: &Env, byte: u8) -> BytesN<2592> {
    BytesN::from_array(env, &[byte; 2592])
}

#[test]
fn deploys_vault_at_predicted_address() {
    let env = Env::default();
    let factory = setup(&env);
    let key = pk(&env, 1);
    let predicted = factory.address_of(&key);
    let deployed = factory.deploy(&key);
    assert_eq!(predicted, deployed);

    let vault = vault::Client::new(&env, &deployed);
    assert_eq!(vault.public_key(), key);
    assert_eq!(vault.version(), 1);
}

#[test]
fn different_keys_get_different_vaults() {
    let env = Env::default();
    let factory = setup(&env);
    let a = factory.deploy(&pk(&env, 1));
    let b = factory.deploy(&pk(&env, 2));
    assert_ne!(a, b);
}

#[test]
fn same_key_cannot_be_deployed_twice() {
    let env = Env::default();
    let factory = setup(&env);
    let key = pk(&env, 1);
    factory.deploy(&key);
    assert!(factory.try_deploy(&key).is_err());
}

#[test]
fn deploy_needs_no_authorization() {
    // No mock_all_auths: deploying for a key requires no signature, because
    // the resulting vault obeys only that key.
    let env = Env::default();
    let factory = setup(&env);
    factory.deploy(&pk(&env, 9));
}

#[test]
fn reports_stored_wasm_hash() {
    let env = Env::default();
    let wasm_hash = env.deployer().upload_contract_wasm(vault::WASM);
    let id = env.register(Factory, (wasm_hash.clone(),));
    assert_eq!(FactoryClient::new(&env, &id).vault_wasm(), wasm_hash);
}
