extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::TokenClient,
    Address, Env, String,
};

const SUPPLY: i128 = 1_000_000_000 * 10_000_000;

fn setup() -> (
    Env,
    Address,
    TokenClient<'static>,
    LaunchTokenClient<'static>,
) {
    let env = Env::default();
    env.mock_all_auths();
    let holder = Address::generate(&env);
    let id = env.register(
        LaunchToken,
        (
            holder.clone(),
            String::from_str(&env, "Quantum Cat"),
            String::from_str(&env, "QCAT"),
            String::from_str(&env, "https://x.y/c.png"),
            SUPPLY,
        ),
    );
    (
        env.clone(),
        holder,
        TokenClient::new(&env, &id),
        LaunchTokenClient::new(&env, &id),
    )
}

#[test]
fn whole_supply_goes_to_the_holder_once() {
    let (_env, holder, t, lt) = setup();
    assert_eq!(t.balance(&holder), SUPPLY);
    assert_eq!(lt.total_supply(), SUPPLY);
    assert_eq!(t.decimals(), 7);
    assert_eq!(t.symbol(), String::from_str(&t.env, "QCAT"));
    assert_eq!(lt.image(), String::from_str(&t.env, "https://x.y/c.png"));
}

#[test]
fn transfer_and_allowance() {
    let (env, holder, t, _) = setup();
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    t.transfer(&holder, &a, &100);
    assert_eq!(t.balance(&a), 100);
    assert_eq!(
        t.try_transfer(&a, &b, &101).unwrap_err().unwrap(),
        soroban_sdk::Error::from_contract_error(Error::InsufficientBalance as u32)
    );
    assert!(t.try_transfer(&a, &b, &-1).is_err());
    t.approve(&a, &b, &40, &(env.ledger().sequence() + 100));
    t.transfer_from(&b, &a, &b, &30);
    assert_eq!(t.allowance(&a, &b), 10);
    assert!(t.try_transfer_from(&b, &a, &b, &11).is_err());
    env.ledger().with_mut(|l| l.sequence_number += 101);
    assert_eq!(t.allowance(&a, &b), 0);
}

#[test]
fn burn_lowers_the_supply() {
    let (_env, holder, t, lt) = setup();
    t.burn(&holder, &500);
    assert_eq!(lt.total_supply(), SUPPLY - 500);
    assert_eq!(t.balance(&holder), SUPPLY - 500);
}

#[test]
#[should_panic]
fn bad_metadata_is_refused() {
    let env = Env::default();
    let holder = Address::generate(&env);
    env.register(
        LaunchToken,
        (
            holder,
            String::from_str(&env, ""),
            String::from_str(&env, "X"),
            String::from_str(&env, ""),
            SUPPLY,
        ),
    );
}
