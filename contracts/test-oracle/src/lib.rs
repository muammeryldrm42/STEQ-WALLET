//! A stand-in for the Reflector oracle on testnet and in tests: the same `decimals` and
//! `lastprice` calls (SEP-40), with prices set by whoever deployed it. Mainnet uses the
//! real Reflector oracle; this contract is never deployed there.
#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OracleAsset {
    Stellar(Address),
    Other(Symbol),
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}
#[contracttype]
enum Key {
    Admin,
    Live,
    Price(Symbol),
}

#[contract]
pub struct TestOracle;

#[contractimpl]
impl TestOracle {
    /// `live`: report every price as fresh (testnet, so nobody has to keep pushing prices).
    /// Tests pass false to check how a stale price is handled.
    pub fn __constructor(env: Env, admin: Address, live: bool) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Live, &live);
    }
    /// Sets a price (14 decimals) stamped with the current ledger time.
    pub fn set_price(env: Env, symbol: Symbol, price: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().persistent().set(
            &Key::Price(symbol),
            &PriceData {
                price,
                timestamp: env.ledger().timestamp(),
            },
        );
        env.storage().instance().extend_ttl(17_280, 535_680);
    }
    pub fn decimals(_env: Env) -> u32 {
        14
    }
    pub fn lastprice(env: Env, asset: OracleAsset) -> Option<PriceData> {
        let live: bool = env.storage().instance().get(&Key::Live).unwrap_or(false);
        match asset {
            OracleAsset::Other(s) => env
                .storage()
                .persistent()
                .get::<_, PriceData>(&Key::Price(s))
                .map(|p| {
                    if live {
                        PriceData {
                            price: p.price,
                            timestamp: env.ledger().timestamp(),
                        }
                    } else {
                        p
                    }
                }),
            OracleAsset::Stellar(_) => None,
        }
    }
}
