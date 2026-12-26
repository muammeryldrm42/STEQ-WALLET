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
//! The index has no size limit: it is stored in pages of 100 ids, once for all
//! listings and once per collection, so flooding the market with listings of a junk
//! collection can neither block new listings nor hide another collection's listings.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Env, Map, Vec,
};

const TTL_THRESHOLD: u32 = 17_280; // about a day
const TTL_EXTEND: u32 = 535_680; // about 31 days
/// Listing ids per index page (one storage entry each, so every entry stays small).
pub const PAGE_SIZE: u32 = 100;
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

/// An index of active listings: every listing, or the listings of one collection.
#[contracttype]
#[derive(Clone)]
pub enum Scope {
    All,
    Nft(Address),
}

#[contracttype]
enum Key {
    NextId,
    Listing(u64),
    Stats(Address),
    /// number of pages in a scope's index
    Pages(Scope),
    /// one page of listing ids
    Page(Scope, u32),
    /// which page of a scope holds a listing id
    Where(Scope, u64),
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
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn persist<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, v: &V) {
    env.storage().persistent().set(key, v);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn pages(env: &Env, scope: &Scope) -> u32 {
    env.storage()
        .persistent()
        .get(&Key::Pages(scope.clone()))
        .unwrap_or(0)
}

fn page(env: &Env, scope: &Scope, n: u32) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(&Key::Page(scope.clone(), n))
        .unwrap_or(Vec::new(env))
}

/// Active listings in a scope: full pages plus the last one.
fn scope_count(env: &Env, scope: &Scope) -> u32 {
    let n = pages(env, scope);
    if n == 0 {
        0
    } else {
        (n - 1) * PAGE_SIZE + page(env, scope, n - 1).len()
    }
}

/// Appends `id` to the last page of the scope, opening a new page when it is full.
fn index_add(env: &Env, scope: &Scope, id: u64) {
    let mut n = pages(env, scope);
    let mut last = if n == 0 {
        Vec::new(env)
    } else {
        page(env, scope, n - 1)
    };
    if n == 0 || last.len() >= PAGE_SIZE {
        n += 1;
        persist(env, &Key::Pages(scope.clone()), &n);
        last = Vec::new(env);
    }
    last.push_back(id);
    persist(env, &Key::Page(scope.clone(), n - 1), &last);
    persist(env, &Key::Where(scope.clone(), id), &(n - 1));
}

/// Removes `id` and keeps the pages dense: the last id of the last page fills the gap.
fn index_remove(env: &Env, scope: &Scope, id: u64) {
    let wkey = Key::Where(scope.clone(), id);
    let p: u32 = match env.storage().persistent().get(&wkey) {
        Some(p) => p,
        None => return,
    };
    env.storage().persistent().remove(&wkey);
    let n = pages(env, scope);
    let mut last = page(env, scope, n - 1);
    let tail = last.pop_back().unwrap();
    if tail != id {
        let mut target = if p == n - 1 {
            last.clone()
        } else {
            page(env, scope, p)
        };
        let i = target.first_index_of(id).unwrap();
        target.set(i, tail);
        if p == n - 1 {
            last = target;
        } else {
            persist(env, &Key::Page(scope.clone(), p), &target);
        }
        persist(env, &Key::Where(scope.clone(), tail), &p);
    }
    if last.is_empty() {
        env.storage()
            .persistent()
            .remove(&Key::Page(scope.clone(), n - 1));
        if n == 1 {
            env.storage()
                .persistent()
                .remove(&Key::Pages(scope.clone()));
        } else {
            persist(env, &Key::Pages(scope.clone()), &(n - 1));
        }
    } else {
        persist(env, &Key::Page(scope.clone(), n - 1), &last);
    }
}

/// Listings of a scope from position `start` (at most `MAX_PAGE`).
fn scope_listings(env: &Env, scope: &Scope, start: u32, limit: u32) -> Vec<Listing> {
    let mut out = Vec::new(env);
    let end = core::cmp::min(
        scope_count(env, scope),
        start.saturating_add(core::cmp::min(limit, MAX_PAGE)),
    );
    let mut i = start;
    let mut cached: Option<(u32, Vec<u64>)> = None;
    while i < end {
        let pn = i / PAGE_SIZE;
        if cached.as_ref().map(|c| c.0) != Some(pn) {
            cached = Some((pn, page(env, scope, pn)));
        }
        let id = cached.as_ref().unwrap().1.get_unchecked(i % PAGE_SIZE);
        if let Some(l) = env
            .storage()
            .persistent()
            .get::<Key, Listing>(&Key::Listing(id))
        {
            out.push_back(l);
        }
        i += 1;
    }
    out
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
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn remove(env: &Env, l: &Listing) {
    env.storage().persistent().remove(&Key::Listing(l.id));
    index_remove(env, &Scope::All, l.id);
    index_remove(env, &Scope::Nft(l.nft.clone()), l.id);
}

#[contractimpl]
impl Marketplace {
    /// Lists `token_id` of `nft` for `price` units of `pay_token`. The NFT moves into
    /// this contract until it is sold or the listing is cancelled. Returns the listing id.
    pub fn list(
        env: Env,
        seller: Address,
        nft: Address,
        token_id: u32,
        pay_token: Address,
        price: i128,
    ) -> u64 {
        seller.require_auth();
        if price <= 0 {
            panic_with_error!(&env, Error::BadPrice);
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
        let l = Listing {
            id,
            seller: seller.clone(),
            nft: nft.clone(),
            token_id,
            pay_token,
            price,
            listed_at: env.ledger().timestamp(),
        };
        save(&env, &l);
        index_add(&env, &Scope::All, id);
        index_add(&env, &Scope::Nft(nft.clone()), id);
        Listed {
            nft,
            seller,
            listing: l,
        }
        .publish(&env);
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
        remove(&env, &l);
        token::Client::new(&env, &l.pay_token).transfer(&buyer, &l.seller, &l.price);
        let c = NftClient::new(&env, &l.nft);
        c.transfer(&env.current_contract_address(), &buyer, &l.token_id);
        if c.owner_of(&l.token_id) != buyer {
            panic_with_error!(&env, Error::NotDelivered);
        }
        let key = Key::Stats(l.nft.clone());
        let mut s: Stats = env.storage().persistent().get(&key).unwrap_or(Stats {
            sales: 0,
            volume: Map::new(&env),
        });
        s.sales += 1;
        let v = s.volume.get(l.pay_token.clone()).unwrap_or(0);
        s.volume.set(l.pay_token.clone(), v + l.price);
        env.storage().persistent().set(&key, &s);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        bump_instance(&env);
        Sale {
            nft: l.nft.clone(),
            buyer,
            listing: l,
        }
        .publish(&env);
    }

    /// Cancels listing `id` and returns the NFT to its seller.
    pub fn cancel(env: Env, id: u64) {
        let l = load(&env, id);
        l.seller.require_auth();
        remove(&env, &l);
        NftClient::new(&env, &l.nft).transfer(
            &env.current_contract_address(),
            &l.seller,
            &l.token_id,
        );
        bump_instance(&env);
        Cancelled {
            nft: l.nft,
            seller: l.seller,
            id,
        }
        .publish(&env);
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
        PriceSet {
            nft: l.nft.clone(),
            seller: l.seller.clone(),
            listing: l,
        }
        .publish(&env);
    }

    pub fn get_listing(env: Env, id: u64) -> Option<Listing> {
        env.storage().persistent().get(&Key::Listing(id))
    }

    /// Number of active listings.
    pub fn count(env: Env) -> u32 {
        scope_count(&env, &Scope::All)
    }

    /// Active listings from position `start` (at most 100 per call). Positions are
    /// dense; a removal moves the last listing into the freed position.
    pub fn listings(env: Env, start: u32, limit: u32) -> Vec<Listing> {
        scope_listings(&env, &Scope::All, start, limit)
    }

    /// Number of active listings of one collection.
    pub fn count_of(env: Env, nft: Address) -> u32 {
        scope_count(&env, &Scope::Nft(nft))
    }

    /// Active listings of one collection from position `start` (at most 100 per call).
    pub fn listings_of(env: Env, nft: Address, start: u32, limit: u32) -> Vec<Listing> {
        scope_listings(&env, &Scope::Nft(nft), start, limit)
    }

    /// Sales count and volume per payment token for one collection.
    pub fn stats(env: Env, nft: Address) -> Stats {
        env.storage()
            .persistent()
            .get(&Key::Stats(nft))
            .unwrap_or(Stats {
                sales: 0,
                volume: Map::new(&env),
            })
    }
}

#[cfg(test)]
mod test;
