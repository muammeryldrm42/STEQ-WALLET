extern crate std;
use super::*;
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, BytesN, Env};

mod vault {
    soroban_sdk::contractimport!(file = "../../wasm/steq_vault.wasm");
}

/// A look-alike: answers public_key() like a vault, but is not the vault code.
#[contract]
pub struct Fake;
#[contractimpl]
impl Fake {
    pub fn __constructor(env: Env, pk: BytesN<2592>) {
        env.storage().instance().set(&0u32, &pk);
    }
    pub fn public_key(env: Env) -> BytesN<2592> {
        env.storage().instance().get(&0u32).unwrap()
    }
}

fn pk(env: &Env, b: u8) -> BytesN<2592> {
    BytesN::from_array(env, &[b; 2592])
}

struct T {
    env: Env,
    d: DirectoryClient<'static>,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    let wasm = env.deployer().upload_contract_wasm(vault::WASM);
    let d = env.register(Directory, (wasm,));
    T { d: DirectoryClient::new(&env, &d), env }
}

fn new_vault(t: &T, key: &BytesN<2592>) -> Address {
    t.env.register(vault::WASM, (key.clone(),))
}

fn hash(env: &Env, key: &BytesN<2592>) -> BytesN<32> {
    env.crypto().sha256(&Bytes::from(key.clone())).into()
}

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

#[test]
fn a_real_vault_registers_under_its_own_key() {
    let t = setup();
    let k = pk(&t.env, 1);
    let v = new_vault(&t, &k);
    assert_eq!(t.d.register(&v), hash(&t.env, &k));
    // the vault itself authorized it
    let auths = t.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, v);
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)), soroban_sdk::vec![&t.env, v.clone()]);
}

#[test]
fn a_look_alike_contract_is_refused() {
    let t = setup();
    let k = pk(&t.env, 2);
    let fake = t.env.register(Fake, (k.clone(),));
    assert_eq!(t.d.try_register(&fake), Err(Ok(ce(Error::NotAVault))));
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)).len(), 0);
}

#[test]
fn accounts_and_token_contracts_are_refused() {
    let t = setup();
    let g = Address::generate(&t.env);
    assert!(t.d.try_register(&g).is_err());
    let sac = t.env.register_stellar_asset_contract_v2(Address::generate(&t.env));
    assert!(t.d.try_register(&sac.address()).is_err());
}

#[test]
fn nothing_is_recorded_without_the_vaults_signature() {
    let t = setup();
    let k = pk(&t.env, 3);
    let v = new_vault(&t, &k);
    t.env.set_auths(&[]);
    assert!(t.d.try_register(&v).is_err());
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)).len(), 0);
}

#[test]
fn after_a_key_change_the_vault_is_found_from_the_new_key() {
    let t = setup();
    let a = pk(&t.env, 4);
    let b = pk(&t.env, 5);
    let v = new_vault(&t, &a);
    vault::Client::new(&t.env, &v).rotate_key(&b);
    t.d.register(&v);
    assert_eq!(t.d.vaults_of(&hash(&t.env, &b)), soroban_sdk::vec![&t.env, v.clone()]);
    // the old key never recorded anything; the key is read from the vault, not chosen by the caller
    assert_eq!(t.d.vaults_of(&hash(&t.env, &a)).len(), 0);
}

#[test]
fn registering_twice_keeps_one_entry_and_the_list_is_capped() {
    let t = setup();
    t.env.cost_estimate().budget().reset_unlimited();
    let k = pk(&t.env, 6);
    let v = new_vault(&t, &k);
    t.d.register(&v);
    t.d.register(&v);
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)).len(), 1);
    for _ in 1..MAX_PER_KEY {
        let w = new_vault(&t, &k);
        t.d.register(&w);
    }
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)).len(), MAX_PER_KEY);
    let extra = new_vault(&t, &k);
    assert_eq!(t.d.try_register(&extra), Err(Ok(ce(Error::Full))));
}

#[test]
fn extend_is_harmless() {
    let t = setup();
    let k = pk(&t.env, 7);
    t.d.extend(&hash(&t.env, &k));
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)).len(), 0);
    let v = new_vault(&t, &k);
    t.d.register(&v);
    t.d.extend(&hash(&t.env, &k));
    assert_eq!(t.d.vaults_of(&hash(&t.env, &k)).len(), 1);
}
