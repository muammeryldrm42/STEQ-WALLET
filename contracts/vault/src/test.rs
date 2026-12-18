#![allow(clippy::too_many_arguments)]
extern crate std;

use crate::test_vectors::{NOBLE_PAYLOAD, NOBLE_PK, NOBLE_SIG, NOBLE_SIG_WRONG_CONTEXT};
use crate::{Vault, VaultClient, VaultError, SIGNING_CONTEXT};
use ml_dsa::{ExpandedSigningKey, MlDsa87, SigningKey};
use proptest::prelude::*;
use soroban_sdk::{
    auth::Context,
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    xdr::{
        Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs,
        Limits, ScAddress, ScBytes, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, TryFromVal, Val, Vec,
};
use std::vec::Vec as StdVec;

// ---------- helpers ----------

fn hex(s: &str) -> StdVec<u8> {
    assert!(s.len().is_multiple_of(2));
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}

struct Key {
    sk: ExpandedSigningKey<MlDsa87>,
}

impl Key {
    fn from_seed(byte: u8) -> Self {
        let seed = [byte; 32];
        let sk = SigningKey::<MlDsa87>::from_seed(&seed.into());
        Key {
            sk: sk.expanded_key().clone(),
        }
    }

    fn public_key(&self, env: &Env) -> BytesN<2592> {
        let encoded = self.sk.verifying_key().encode();
        BytesN::from_array(env, &encoded.as_slice().try_into().unwrap())
    }

    fn sign_raw(&self, msg: &[u8], ctx: &[u8]) -> StdVec<u8> {
        self.sk
            .sign_deterministic(msg, ctx)
            .unwrap()
            .encode()
            .as_slice()
            .to_vec()
    }

    fn sign(&self, env: &Env, msg: &[u8; 32]) -> BytesN<4627> {
        let raw = self.sign_raw(msg, SIGNING_CONTEXT);
        BytesN::from_array(env, &raw.as_slice().try_into().unwrap())
    }
}

fn setup(env: &Env, key: &Key) -> (Address, VaultClient<'static>) {
    let id = env.register(Vault, (key.public_key(env),));
    let client = VaultClient::new(env, &id);
    (id, client)
}

fn check(env: &Env, vault: &Address, payload: &[u8; 32], sig: &BytesN<4627>) -> bool {
    env.try_invoke_contract_check_auth::<VaultError>(
        vault,
        &BytesN::from_array(env, payload),
        sig.into_val(env),
        &Vec::<Context>::new(env),
    )
    .is_ok()
}

fn bytes_n<const N: usize>(env: &Env, v: &[u8]) -> BytesN<N> {
    BytesN::from_array(env, &v.try_into().unwrap())
}

// ---------- signature checks ----------

#[test]
fn accepts_valid_signature() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (vault, _) = setup(&env, &key);
    let payload = [7u8; 32];
    assert!(check(&env, &vault, &payload, &key.sign(&env, &payload)));
}

#[test]
fn accepts_signature_made_by_noble_in_the_browser() {
    let env = Env::default();
    let pk: BytesN<2592> = bytes_n(&env, &hex(NOBLE_PK));
    let vault = env.register(Vault, (pk,));
    let payload: [u8; 32] = hex(NOBLE_PAYLOAD).try_into().unwrap();
    let sig: BytesN<4627> = bytes_n(&env, &hex(NOBLE_SIG));
    assert!(check(&env, &vault, &payload, &sig));
}

#[test]
fn rejects_noble_signature_with_other_context() {
    let env = Env::default();
    let pk: BytesN<2592> = bytes_n(&env, &hex(NOBLE_PK));
    let vault = env.register(Vault, (pk,));
    let payload: [u8; 32] = hex(NOBLE_PAYLOAD).try_into().unwrap();
    let sig: BytesN<4627> = bytes_n(&env, &hex(NOBLE_SIG_WRONG_CONTEXT));
    assert!(!check(&env, &vault, &payload, &sig));
}

#[test]
fn rejects_signature_from_another_key() {
    let env = Env::default();
    let owner = Key::from_seed(1);
    let attacker = Key::from_seed(2);
    let (vault, _) = setup(&env, &owner);
    let payload = [7u8; 32];
    assert!(!check(
        &env,
        &vault,
        &payload,
        &attacker.sign(&env, &payload)
    ));
}

#[test]
fn rejects_signature_for_another_payload() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (vault, _) = setup(&env, &key);
    let signed = [7u8; 32];
    let mut other = signed;
    other[31] ^= 1;
    assert!(!check(&env, &vault, &other, &key.sign(&env, &signed)));
}

#[test]
fn rejects_signature_without_context() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (vault, _) = setup(&env, &key);
    let payload = [7u8; 32];
    let raw = key.sign_raw(&payload, b"");
    let sig: BytesN<4627> = bytes_n(&env, &raw);
    assert!(!check(&env, &vault, &payload, &sig));
}

#[test]
fn rejects_all_zero_signature() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (vault, _) = setup(&env, &key);
    let sig = BytesN::from_array(&env, &[0u8; 4627]);
    assert!(!check(&env, &vault, &[7u8; 32], &sig));
}

// ---------- admin functions ----------

#[test]
fn exposes_public_key_and_version() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (_, client) = setup(&env, &key);
    assert_eq!(client.public_key(), key.public_key(&env));
    assert_eq!(client.version(), crate::VERSION);
}

#[test]
fn rotate_key_requires_vault_authorization() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (_, client) = setup(&env, &key);
    let new_key = Key::from_seed(3);
    // No authorization supplied: the call must fail.
    assert!(client.try_rotate_key(&new_key.public_key(&env)).is_err());
    assert_eq!(client.public_key(), key.public_key(&env));
}

#[test]
fn rotate_key_switches_the_accepted_key() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let old_key = Key::from_seed(1);
    let (vault, client) = setup(&env, &old_key);
    let new_key = Key::from_seed(3);
    let new_pk = new_key.public_key(&env);

    let entry = signed_entry(
        &env,
        &old_key,
        &vault,
        &vault,
        "rotate_key",
        std::vec![scval(&env, new_pk.to_val())],
        1,
        false,
    );
    env.set_auths(&[entry]);
    client.rotate_key(&new_pk);
    assert_eq!(client.public_key(), new_pk);

    let payload = [9u8; 32];
    assert!(check(&env, &vault, &payload, &new_key.sign(&env, &payload)));
    assert!(!check(
        &env,
        &vault,
        &payload,
        &old_key.sign(&env, &payload)
    ));
}

#[test]
fn rotate_key_rejects_signature_from_another_key() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let owner = Key::from_seed(1);
    let attacker = Key::from_seed(2);
    let (vault, client) = setup(&env, &owner);
    let attacker_pk = attacker.public_key(&env);

    let entry = signed_entry(
        &env,
        &attacker,
        &vault,
        &vault,
        "rotate_key",
        std::vec![scval(&env, attacker_pk.to_val())],
        1,
        false,
    );
    env.set_auths(&[entry]);
    assert!(client.try_rotate_key(&attacker_pk).is_err());
    assert_eq!(client.public_key(), owner.public_key(&env));
}

#[test]
fn upgrade_requires_vault_authorization() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (_, client) = setup(&env, &key);
    let fake_hash = BytesN::from_array(&env, &[1u8; 32]);
    assert!(client.try_upgrade(&fake_hash).is_err());
}

// ---------- full authorization path ----------

fn scval(env: &Env, v: Val) -> ScVal {
    ScVal::try_from_val(env, &v).unwrap()
}

/// Builds a real authorization entry for one call that needs the vault's
/// authorization, computes the payload exactly as the host does, signs it with
/// ML-DSA-87 and returns the entry. This is the same flow the extension uses.
fn signed_entry(
    env: &Env,
    key: &Key,
    vault: &Address,
    contract: &Address,
    function: &str,
    args: std::vec::Vec<ScVal>,
    nonce: i64,
    tamper: bool,
) -> SorobanAuthorizationEntry {
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: ScAddress::from(contract),
            function_name: function.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: VecM::default(),
    };
    let expiration = env.ledger().sequence() + 100;
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: XdrHash(env.ledger().network_id().to_array()),
        nonce,
        signature_expiration_ledger: expiration,
        invocation: invocation.clone(),
    });
    let preimage_xdr = preimage.to_xdr(Limits::none()).unwrap();
    let payload = env
        .crypto()
        .sha256(&Bytes::from_slice(env, &preimage_xdr))
        .to_array();
    let mut signed = payload;
    if tamper {
        signed[0] ^= 0xff;
    }
    let sig = key.sign_raw(&signed, SIGNING_CONTEXT);
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: ScAddress::from(vault),
            nonce,
            signature_expiration_ledger: expiration,
            signature: ScVal::Bytes(ScBytes(sig.try_into().unwrap())),
        }),
        root_invocation: invocation,
    }
}

fn signed_transfer_entry(
    env: &Env,
    key: &Key,
    vault: &Address,
    token: &Address,
    to: &Address,
    amount: i128,
    nonce: i64,
    tamper: bool,
) -> SorobanAuthorizationEntry {
    let args = std::vec![
        scval(env, vault.to_val()),
        scval(env, to.to_val()),
        scval(env, IntoVal::<Env, Val>::into_val(&amount, env)),
    ];
    signed_entry(env, key, vault, token, "transfer", args, nonce, tamper)
}

fn funded_vault(env: &Env, key: &Key) -> (Address, Address, TokenClient<'static>) {
    let (vault, _) = setup(env, key);
    let admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token = sac.address();
    env.mock_all_auths();
    StellarAssetClient::new(env, &token).mint(&vault, &10_000_000_000);
    (vault, token.clone(), TokenClient::new(env, &token))
}

#[test]
fn transfer_out_of_vault_with_ml_dsa_signature() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let key = Key::from_seed(1);
    let (vault, token, client) = funded_vault(&env, &key);
    let to = Address::generate(&env);

    let entry = signed_transfer_entry(&env, &key, &vault, &token, &to, 2_500_000_000, 42, false);
    env.set_auths(&[entry]);
    client.transfer(&vault, &to, &2_500_000_000);

    assert_eq!(client.balance(&to), 2_500_000_000);
    assert_eq!(client.balance(&vault), 7_500_000_000);
}

#[test]
fn transfer_fails_with_signature_over_wrong_payload() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let key = Key::from_seed(1);
    let (vault, token, client) = funded_vault(&env, &key);
    let to = Address::generate(&env);

    let entry = signed_transfer_entry(&env, &key, &vault, &token, &to, 2_500_000_000, 42, true);
    env.set_auths(&[entry]);
    assert!(client.try_transfer(&vault, &to, &2_500_000_000).is_err());
    assert_eq!(client.balance(&vault), 10_000_000_000);
}

#[test]
fn transfer_fails_when_signed_by_another_key() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let owner = Key::from_seed(1);
    let attacker = Key::from_seed(2);
    let (vault, token, client) = funded_vault(&env, &owner);
    let to = Address::generate(&env);

    let entry = signed_transfer_entry(
        &env,
        &attacker,
        &vault,
        &token,
        &to,
        2_500_000_000,
        42,
        false,
    );
    env.set_auths(&[entry]);
    assert!(client.try_transfer(&vault, &to, &2_500_000_000).is_err());
    assert_eq!(client.balance(&vault), 10_000_000_000);
}

#[test]
fn signed_entry_cannot_be_replayed() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let key = Key::from_seed(1);
    let (vault, token, client) = funded_vault(&env, &key);
    let to = Address::generate(&env);

    let entry = signed_transfer_entry(&env, &key, &vault, &token, &to, 1_000_000_000, 7, false);
    env.set_auths(core::slice::from_ref(&entry));
    client.transfer(&vault, &to, &1_000_000_000);

    // Same nonce, same signature: the host must refuse it.
    env.set_auths(&[entry]);
    assert!(client.try_transfer(&vault, &to, &1_000_000_000).is_err());
    assert_eq!(client.balance(&to), 1_000_000_000);
}

#[test]
fn signed_entry_cannot_change_amount_or_recipient() {
    let env = Env::default();
    env.ledger().set_sequence_number(1000);
    let key = Key::from_seed(1);
    let (vault, token, client) = funded_vault(&env, &key);
    let to = Address::generate(&env);
    let thief = Address::generate(&env);

    let entry = signed_transfer_entry(&env, &key, &vault, &token, &to, 100_000_000, 9, false);
    env.set_auths(core::slice::from_ref(&entry));
    assert!(client.try_transfer(&vault, &to, &9_000_000_000).is_err());
    env.set_auths(&[entry]);
    assert!(client.try_transfer(&vault, &thief, &100_000_000).is_err());
    assert_eq!(client.balance(&vault), 10_000_000_000);
}

#[test]
fn reports_check_auth_cost() {
    let env = Env::default();
    let key = Key::from_seed(1);
    let (vault, _) = setup(&env, &key);
    let payload = [5u8; 32];
    let sig = key.sign(&env, &payload);
    env.cost_estimate().budget().reset_default();
    assert!(check(&env, &vault, &payload, &sig));
    let cpu = env.cost_estimate().budget().cpu_instruction_cost();
    let mem = env.cost_estimate().budget().memory_bytes_cost();
    std::println!("__check_auth cost: {cpu} cpu instructions, {mem} memory bytes");
    // Well under the per-transaction limit, leaving room for swaps.
    assert!(cpu < 10_000_000);
}

// ---------- property tests ----------

proptest! {
    #![proptest_config(ProptestConfig::with_cases(24))]

    #[test]
    fn any_payload_signed_by_owner_is_accepted(payload in any::<[u8; 32]>()) {
        let env = Env::default();
        let key = Key::from_seed(1);
        let (vault, _) = setup(&env, &key);
        prop_assert!(check(&env, &vault, &payload, &key.sign(&env, &payload)));
    }

    #[test]
    fn any_single_bit_flip_in_signature_is_rejected(
        payload in any::<[u8; 32]>(),
        byte in 0usize..4627,
        bit in 0u8..8,
    ) {
        let env = Env::default();
        let key = Key::from_seed(1);
        let (vault, _) = setup(&env, &key);
        let mut raw = key.sign_raw(&payload, SIGNING_CONTEXT);
        raw[byte] ^= 1 << bit;
        let sig: BytesN<4627> = bytes_n(&env, &raw);
        prop_assert!(!check(&env, &vault, &payload, &sig));
    }
}
