//! STEQ launch token.
//!
//! A plain SEP-41 token made by the STEQ launchpad:
//!
//! - the whole supply is minted once, in the constructor, to one holder (the launchpad pool);
//! - there is no admin, no mint, no freeze and no upgrade, so nobody can ever create more
//!   tokens or take them from a holder;
//! - name, symbol and an image link are set once and never change.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Env, MuxedAddress, String,
};

const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = DAY;
const TTL_EXTEND: u32 = 31 * DAY;
pub const DECIMALS: u32 = 7;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NegativeAmount = 1,
    InsufficientBalance = 2,
    InsufficientAllowance = 3,
    BadExpiration = 4,
    BadMetadata = 5,
}

#[contracttype]
#[derive(Clone)]
pub struct Meta {
    pub name: String,
    pub symbol: String,
    pub image: String,
    pub supply: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Allowance {
    pub amount: i128,
    pub live_until: u32,
}

#[contracttype]
enum Key {
    Meta,
    Balance(Address),
    Allowance(Address, Address),
}

/// SEP-41 events.
#[contractevent(data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent(data_format = "vec")]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contractevent(data_format = "single-value")]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contract]
pub struct LaunchToken;

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn nonneg(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, Error::NegativeAmount);
    }
}

fn balance_of(env: &Env, id: &Address) -> i128 {
    let k = Key::Balance(id.clone());
    match env.storage().persistent().get::<_, i128>(&k) {
        Some(b) => {
            env.storage()
                .persistent()
                .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
            b
        }
        None => 0,
    }
}

fn set_balance(env: &Env, id: &Address, amount: i128) {
    let k = Key::Balance(id.clone());
    env.storage().persistent().set(&k, &amount);
    env.storage()
        .persistent()
        .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
}

fn spend(env: &Env, from: &Address, amount: i128) {
    let b = balance_of(env, from);
    if b < amount {
        panic_with_error!(env, Error::InsufficientBalance);
    }
    set_balance(env, from, b - amount);
}

fn move_tokens(env: &Env, from: &Address, to: &Address, amount: i128) {
    nonneg(env, amount);
    spend(env, from, amount);
    set_balance(env, to, balance_of(env, to) + amount);
    Transfer {
        from: from.clone(),
        to: to.clone(),
        amount,
    }
    .publish(env);
}

fn allowance_of(env: &Env, from: &Address, spender: &Address) -> Allowance {
    let a: Option<Allowance> = env
        .storage()
        .temporary()
        .get(&Key::Allowance(from.clone(), spender.clone()));
    match a {
        Some(a) if a.live_until >= env.ledger().sequence() => a,
        _ => Allowance {
            amount: 0,
            live_until: 0,
        },
    }
}

fn spend_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let a = allowance_of(env, from, spender);
    if a.amount < amount {
        panic_with_error!(env, Error::InsufficientAllowance);
    }
    if amount > 0 {
        env.storage().temporary().set(
            &Key::Allowance(from.clone(), spender.clone()),
            &Allowance {
                amount: a.amount - amount,
                live_until: a.live_until,
            },
        );
    }
}

/// Burned tokens leave the supply for good.
fn burn_supply(env: &Env, amount: i128) {
    let mut m = meta(env);
    m.supply -= amount;
    env.storage().instance().set(&Key::Meta, &m);
}

fn meta(env: &Env) -> Meta {
    bump(env);
    env.storage().instance().get(&Key::Meta).unwrap()
}

#[contractimpl]
impl LaunchToken {
    /// Mints the whole `supply` to `holder`, once. There is no way to mint again.
    pub fn __constructor(
        env: Env,
        holder: Address,
        name: String,
        symbol: String,
        image: String,
        supply: i128,
    ) {
        if supply <= 0
            || name.len() == 0
            || name.len() > 32
            || symbol.len() == 0
            || symbol.len() > 12
            || image.len() > 200
        {
            panic_with_error!(&env, Error::BadMetadata);
        }
        env.storage().instance().set(
            &Key::Meta,
            &Meta {
                name,
                symbol,
                image,
                supply,
            },
        );
        bump(&env);
        set_balance(&env, &holder, supply);
    }

    /// Link to the token image, set at launch.
    pub fn image(env: Env) -> String {
        meta(&env).image
    }

    /// Total supply: fixed at launch, lower only after burns.
    pub fn total_supply(env: Env) -> i128 {
        meta(&env).supply
    }
}

#[contractimpl]
impl token::TokenInterface for LaunchToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        bump(&env);
        allowance_of(&env, &from, &spender).amount
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        nonneg(&env, amount);
        bump(&env);
        if amount > 0 && live_until_ledger < env.ledger().sequence() {
            panic_with_error!(&env, Error::BadExpiration);
        }
        let k = Key::Allowance(from.clone(), spender.clone());
        env.storage().temporary().set(
            &k,
            &Allowance {
                amount,
                live_until: live_until_ledger,
            },
        );
        if amount > 0 {
            let live_for = live_until_ledger - env.ledger().sequence();
            env.storage().temporary().extend_ttl(&k, live_for, live_for);
        }
        Approve {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        bump(&env);
        balance_of(&env, &id)
    }

    fn transfer(env: Env, from: Address, to_muxed: MuxedAddress, amount: i128) {
        from.require_auth();
        bump(&env);
        move_tokens(&env, &from, &to_muxed.address(), amount);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        nonneg(&env, amount);
        bump(&env);
        spend_allowance(&env, &from, &spender, amount);
        move_tokens(&env, &from, &to, amount);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        nonneg(&env, amount);
        bump(&env);
        spend(&env, &from, amount);
        burn_supply(&env, amount);
        Burn { from, amount }.publish(&env);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        nonneg(&env, amount);
        bump(&env);
        spend_allowance(&env, &from, &spender, amount);
        spend(&env, &from, amount);
        burn_supply(&env, amount);
        Burn { from, amount }.publish(&env);
    }

    fn decimals(_env: Env) -> u32 {
        DECIMALS
    }

    fn name(env: Env) -> String {
        meta(&env).name
    }

    fn symbol(env: Env) -> String {
        meta(&env).symbol
    }
}

#[cfg(test)]
mod test;
