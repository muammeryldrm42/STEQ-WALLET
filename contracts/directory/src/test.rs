extern crate std;
use super::*;
use ml_dsa::{ExpandedSigningKey, MlDsa87, SigningKey};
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

struct K(ExpandedSigningKey<MlDsa87>);
impl K {
    fn new(b: u8) -> Self {
        K(SigningKey::<MlDsa87>::from_seed(&[b; 32].into())
            .expanded_key()
            .clone())
    }
    fn pk(&self, env: &Env) -> BytesN<2592> {
        BytesN::from_array(
            env,
            &self
                .0
                .verifying_key()
                .encode()
                .as_slice()
                .try_into()
                .unwrap(),
        )
    }
    fn sign(&self, env: &Env, msg: &BytesN<32>, ctx: &[u8]) -> BytesN<4627> {
        let sig = self
            .0
            .sign_deterministic(&msg.to_array(), ctx)
            .unwrap()
            .encode();
        BytesN::from_array(env, &sig.as_slice().try_into().unwrap())
    }
}

struct T {
    env: Env,
    wasm: BytesN<32>,
    d: DirectoryClient<'static>,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let wasm = env.deployer().upload_contract_wasm(vault::WASM);
    let d = env.register(Directory, (wasm.clone(),));
    T {
        d: DirectoryClient::new(&env, &d),
        wasm,
        env,
    }
}

impl T {
    fn vault(&self, k: &K) -> Address {
        self.env.register(vault::WASM, (k.pk(&self.env),))
    }
    fn sig(&self, k: &K, v: &Address) -> BytesN<4627> {
        k.sign(&self.env, &self.d.message_to_sign(v), REGISTER_CONTEXT)
    }
    fn hash(&self, k: &K) -> BytesN<32> {
        self.env
            .crypto()
            .sha256(&Bytes::from(k.pk(&self.env)))
            .into()
    }
    fn listed(&self, k: &K) -> Vec<Address> {
        self.d.vaults_of(&self.hash(k))
    }
}

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

#[test]
fn a_real_vault_registers_with_its_keys_signature() {
    let t = setup();
    let k = K::new(1);
    let v = t.vault(&k);
    let sig = t.sig(&k, &v);
    t.env.set_auths(&[]); // the signature is all it takes, anyone may submit it
    assert_eq!(t.d.register(&v, &sig), t.hash(&k));
    assert_eq!(t.listed(&k), soroban_sdk::vec![&t.env, v]);
}

#[test]
fn the_vaults_authorization_does_not_replace_the_keys_signature() {
    let t = setup(); // every require_auth succeeds here
    let (owner, other) = (K::new(2), K::new(3));
    let v = t.vault(&other);
    vault::Client::new(&t.env, &v).rotate_key(&owner.pk(&t.env));
    assert!(t.d.try_register(&v, &t.sig(&other, &v)).is_err());
    assert!(t
        .d
        .try_register(&v, &BytesN::from_array(&t.env, &[0; 4627]))
        .is_err());
    assert_eq!(t.listed(&owner).len(), 0);
    assert_eq!(t.listed(&other).len(), 0);
}

#[test]
fn a_signature_is_good_for_one_vault_one_directory_and_one_purpose() {
    let t = setup();
    let k = K::new(4);
    let (v, w) = (t.vault(&k), t.vault(&k));
    let sig = t.sig(&k, &v);
    assert!(t.d.try_register(&w, &sig).is_err());
    let d2 = DirectoryClient::new(&t.env, &t.env.register(Directory, (t.wasm.clone(),)));
    assert!(d2.try_register(&v, &sig).is_err());
    // the context vault transactions are signed with
    let tx = k.sign(&t.env, &t.d.message_to_sign(&v), b"steq/v1");
    assert!(t.d.try_register(&v, &tx).is_err());
    assert_eq!(t.listed(&k).len(), 0);
    t.d.register(&v, &sig);
    assert_eq!(t.listed(&k).len(), 1);
}

#[test]
fn a_look_alike_contract_is_refused() {
    let t = setup();
    let k = K::new(5);
    let fake = t.env.register(Fake, (k.pk(&t.env),));
    assert_eq!(
        t.d.try_register(&fake, &t.sig(&k, &fake)),
        Err(Ok(ce(Error::NotAVault)))
    );
    assert_eq!(t.listed(&k).len(), 0);
}

#[test]
fn accounts_and_token_contracts_are_refused() {
    let t = setup();
    let k = K::new(6);
    let g = Address::generate(&t.env);
    assert!(t.d.try_register(&g, &t.sig(&k, &g)).is_err());
    let sac = t
        .env
        .register_stellar_asset_contract_v2(Address::generate(&t.env))
        .address();
    assert!(t.d.try_register(&sac, &t.sig(&k, &sac)).is_err());
}

#[test]
fn after_a_key_change_the_vault_is_found_from_the_new_key() {
    let t = setup();
    let (a, b) = (K::new(7), K::new(8));
    let v = t.vault(&a);
    vault::Client::new(&t.env, &v).rotate_key(&b.pk(&t.env));
    t.d.register(&v, &t.sig(&b, &v));
    assert_eq!(t.listed(&b), soroban_sdk::vec![&t.env, v]);
    assert_eq!(t.listed(&a).len(), 0);
}

#[test]
fn registering_twice_keeps_one_entry_and_the_list_is_capped() {
    let t = setup();
    let k = K::new(9);
    let v = t.vault(&k);
    t.d.register(&v, &t.sig(&k, &v));
    t.d.register(&v, &t.sig(&k, &v));
    assert_eq!(t.listed(&k).len(), 1);
    for _ in 1..MAX_PER_KEY {
        let w = t.vault(&k);
        t.d.register(&w, &t.sig(&k, &w));
    }
    assert_eq!(t.listed(&k).len(), MAX_PER_KEY);
    let extra = t.vault(&k);
    assert_eq!(
        t.d.try_register(&extra, &t.sig(&k, &extra)),
        Err(Ok(ce(Error::Full)))
    );
}

#[test]
fn extend_is_harmless() {
    let t = setup();
    let k = K::new(10);
    t.d.extend(&t.hash(&k));
    assert_eq!(t.listed(&k).len(), 0);
    let v = t.vault(&k);
    t.d.register(&v, &t.sig(&k, &v));
    t.d.extend(&t.hash(&k));
    assert_eq!(t.listed(&k).len(), 1);
}
