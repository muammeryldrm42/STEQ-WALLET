//! STEQ NFT marketplace.
//!
//! Fixed-price listings for any SEP-50 style NFT contract with
//! `transfer(from, to, token_id)` and `owner_of(token_id)`:
//!
//! - `list` moves the NFT from the seller into this contract (escrow) and records
//!   the price in one payment token (XLM, USDC or any Stellar Asset Contract token).
//! - `buy` pays the seller the full price from the buyer and hands the NFT to the
//!   buyer, in one transaction. The buyer names the price and token they agreed to,
//!   so a seller cannot raise the price under a pending purchase.
//! - `cancel` returns the NFT to the seller; `set_price` changes the price.
//!
//! No fees, no admin, no owner, no upgrade: nobody but the seller can move a listed
//! NFT except a buyer who pays the listed price. Active listings are kept in
//! contract storage (not only in events), so wallets can read them without an indexer.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, Env, Map, Vec,
};

const TTL_THRESHOLD: u32 = 17_280; // about a day
const TTL_EXTEND: u32 = 535_680; // about 31 days
/// Active listings kept in the index at once; keeps every storage entry small.
pub const MAX_ACTIVE: u32 = 300;
/// Most listings returned by one `listings` call.
pub const MAX_PAGE: u32 = 100;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    NotSeller = 2,
    BadPrice = 3,
    PriceChanged = 4,
    Full = 5,
    NotEscrowed = 6,
    NotDelivered = 7,
    OwnListing = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Listing {
    pub id: u64,
    pub seller: Address,
    pub nft: Address,
    pub token_id: u32,
    pub pay_token: Address,
    pub price: i128,
    pub listed_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    pub sales: u32,
    /// Total paid per payment token.
    pub volume: Map<Address, i128>,
}

#[contracttype]
enum Key {
    NextId,
    Active,
    Listing(u64),
    Stats(Address),
}

/// `list` event: topics ("list", nft, seller), data the listing.
#[contractevent(data_format = "single-value")]
pub struct Listed {
    #[topic]
    pub nft: Address,
    #[topic]
    pub seller: Address,
    pub listing: Listing,
}

/// `sale` event: topics ("sale", nft, buyer), data the listing as it was sold.
#[contractevent(data_format = "single-value")]
pub struct Sale {
    #[topic]
    pub nft: Address,
    #[topic]
    pub buyer: Address,
    pub listing: Listing,
}

/// `cancel` event: topics ("cancel", nft, seller), data the listing id.
#[contractevent(data_format = "single-value")]
pub struct Cancelled {
    #[topic]
    pub nft: Address,
    #[topic]
    pub seller: Address,
    pub id: u64,
}

/// `price` event: topics ("price", nft, seller), data the updated listing.
#[contractevent(data_format = "single-value")]
pub struct PriceSet {
    #[topic]
    pub nft: Address,
    #[topic]
    pub seller: Address,
    pub listing: Listing,
}

/// The part of the SEP-50 interface the marketplace uses.
#[contractclient(name = "NftClient")]
pub trait Nft {
    fn transfer(env: Env, from: Address, to: Address, token_id: u32);
    fn owner_of(env: Env, token_id: u32) -> Address;
}

#[contract]
pub struct Marketplace;

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn active(env: &Env) -> Vec<u64> {
    env.storage().persistent().get(&Key::Active).unwrap_or(Vec::new(env))
}

fn set_active(env: &Env, list: &Vec<u64>) {
    env.storage().persistent().set(&Key::Active, list);
    env.storage().persistent().extend_ttl(&Key::Active, TTL_THRESHOLD, TTL_EXTEND);
}

fn load(env: &Env, id: u64) -> Listing {
    match env.storage().persistent().get(&Key::Listing(id)) {
        Some(l) => l,
        None => panic_with_error!(env, Error::NotFound),
    }
}

fn save(env: &Env, l: &Listing) {
    let key = Key::Listing(l.id);
    env.storage().persistent().set(&key, l);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn remove(env: &Env, id: u64) {
    env.storage().persistent().remove(&Key::Listing(id));
    let mut list = active(env);
    if let Some(i) = list.first_index_of(id) {
        list.remove(i);
    }
    set_active(env, &list);
}

#[contractimpl]
impl Marketplace {
    /// Lists `token_id` of `nft` for `price` units of `pay_token`. The NFT moves into
    /// this contract until it is sold or the listing is cancelled. Returns the listing id.
    pub fn list(env: Env, seller: Address, nft: Address, token_id: u32, pay_token: Address, price: i128) -> u64 {
        seller.require_auth();
        if price <= 0 {
            panic_with_error!(&env, Error::BadPrice);
        }
        let mut ids = active(&env);
        if ids.len() >= MAX_ACTIVE {
            panic_with_error!(&env, Error::Full);
        }
        let me = env.current_contract_address();
        let c = NftClient::new(&env, &nft);
        c.transfer(&seller, &me, &token_id);
        if c.owner_of(&token_id) != me {
            panic_with_error!(&env, Error::NotEscrowed);
        }
        let id: u64 = env.storage().instance().get(&Key::NextId).unwrap_or(0);
        env.storage().instance().set(&Key::NextId, &(id + 1));
        bump_instance(&env);
        let l = Listing { id, seller: seller.clone(), nft: nft.clone(), token_id, pay_token, price, listed_at: env.ledger().timestamp() };
        save(&env, &l);
        ids.push_back(id);
        set_active(&env, &ids);
        Listed { nft, seller, listing: l }.publish(&env);
        id
    }

    /// Buys listing `id`. `price` and `pay_token` must match the listing, so the buyer
    /// pays exactly what they agreed to. The seller gets the full price; there is no fee.
    pub fn buy(env: Env, buyer: Address, id: u64, pay_token: Address, price: i128) {
        buyer.require_auth();
        let l = load(&env, id);
        if l.price != price || l.pay_token != pay_token {
            panic_with_error!(&env, Error::PriceChanged);
        }
        if buyer == l.seller {
            panic_with_error!(&env, Error::OwnListing);
        }
        remove(&env, id);
        token::Client::new(&env, &l.pay_token).transfer(&buyer, &l.seller, &l.price);
        let c = NftClient::new(&env, &l.nft);
        c.transfer(&env.current_contract_address(), &buyer, &l.token_id);
        if c.owner_of(&l.token_id) != buyer {
            panic_with_error!(&env, Error::NotDelivered);
        }
        let key = Key::Stats(l.nft.clone());
        let mut s: Stats = env.storage().persistent().get(&key).unwrap_or(Stats { sales: 0, volume: Map::new(&env) });
        s.sales += 1;
        let v = s.volume.get(l.pay_token.clone()).unwrap_or(0);
        s.volume.set(l.pay_token.clone(), v + l.price);
        env.storage().persistent().set(&key, &s);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        bump_instance(&env);
        Sale { nft: l.nft.clone(), buyer, listing: l }.publish(&env);
    }

    /// Cancels listing `id` and returns the NFT to its seller.
    pub fn cancel(env: Env, id: u64) {
        let l = load(&env, id);
        l.seller.require_auth();
        remove(&env, id);
        NftClient::new(&env, &l.nft).transfer(&env.current_contract_address(), &l.seller, &l.token_id);
        bump_instance(&env);
        Cancelled { nft: l.nft, seller: l.seller, id }.publish(&env);
    }

    /// Changes the price of listing `id` (seller only).
    pub fn set_price(env: Env, id: u64, price: i128) {
        let mut l = load(&env, id);
        l.seller.require_auth();
        if price <= 0 {
            panic_with_error!(&env, Error::BadPrice);
        }
        l.price = price;
        save(&env, &l);
        bump_instance(&env);
        PriceSet { nft: l.nft.clone(), seller: l.seller.clone(), listing: l }.publish(&env);
    }

    pub fn get_listing(env: Env, id: u64) -> Option<Listing> {
        env.storage().persistent().get(&Key::Listing(id))
    }

    /// Number of active listings.
    pub fn count(env: Env) -> u32 {
        active(&env).len()
    }

    /// Active listings, oldest first, from position `start` (at most 100 per call).
    pub fn listings(env: Env, start: u32, limit: u32) -> Vec<Listing> {
        let ids = active(&env);
        let mut out = Vec::new(&env);
        let end = core::cmp::min(ids.len(), start.saturating_add(core::cmp::min(limit, MAX_PAGE)));
        let mut i = start;
        while i < end {
            if let Some(l) = env.storage().persistent().get::<Key, Listing>(&Key::Listing(ids.get_unchecked(i))) {
                out.push_back(l);
            }
            i += 1;
        }
        out
    }

    /// Sales count and volume per payment token for one collection.
    pub fn stats(env: Env, nft: Address) -> Stats {
        env.storage().persistent().get(&Key::Stats(nft)).unwrap_or(Stats { sales: 0, volume: Map::new(&env) })
    }
}

#[cfg(test)]
mod test;
