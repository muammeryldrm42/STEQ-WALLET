//! STEQ launchpad.
//!
//! - `launch` deploys a new launch token (fixed supply of 1,000,000,000, no admin, no mint)
//!   and puts the whole supply in its own pool inside this contract. The dev (the
//!   address that launches it) can store a small logo on chain and make the first buy in
//!   the same transaction, so nobody can buy before them. A short description and
//!   links (website, X, Telegram, one more) are stored with it, once, never changed.
//! - Symbols are A-Z and 0-9 only, every symbol can be launched once, and the symbols of
//!   real assets (XLM, USDC, BTC...) are reserved, so a launch cannot pose as another.
//! - The dev's first buy may take at most 5% of the supply.
//! - Each pool trades against one quote asset the dev picks at launch: XLM, USDC, EURC or
//!   USDT0. Liquidity, trades and dev fees are all in that asset.
//! - `buy` and `sell` trade against that pool on a constant-product curve
//!   (x * y = k) whose quote side starts with a virtual reserve worth $3,200 at the
//!   oracle (Reflector) price at launch, so every token starts at a $3,200 market value
//!   and moves as people trade. A stale or missing oracle price stops the launch.
//! - Every trade pays a 0.3% pool fee that stays in the pool, plus the dev fee
//!   (0% to 1%) for the token's dev (the address that launched it). Dev fees collect in
//!   the contract, booked per token, and the dev claims them whenever they like. The dev
//!   fee is chosen at launch and can never change. The launchpad itself takes nothing.
//! - While on the curve there is no way to withdraw a pool: liquidity is locked, so a dev
//!   cannot pull it. No admin, no owner, no upgrade.
//!
//! Graduation and the STEQ DEX:
//! - Once a curve holds GRAD_MULT (3) times its virtual reserve in real quote, the token
//!   graduates in that same buy: the buy that crosses the line is cut at the line and the
//!   rest of the buyer's quote is never taken. The curve's real quote and just enough of its
//!   tokens to keep the price where the curve left it move into a STEQ DEX pair (a plain
//!   x * y = k pool with real reserves only); the tokens left over are burned.
//! - The liquidity shares of that first deposit belong to nobody: the base of the pair is
//!   locked forever. After graduation anyone can add liquidity to a pair and take out only
//!   the shares they added. The 0.3% pool fee stays in the pair, so it goes to the
//!   liquidity (the locked base and everyone who added). The dev fee keeps going to the dev.
//! - Anyone can open more pairs for a graduated token against another allowed quote asset,
//!   with their own liquidity. A pair opened that way locks MIN_LIQUIDITY shares forever.
//!
//! Anyone can trade. Pools and pairs that share an asset share one balance of it, but each
//! keeps its own books (reserves + unclaimed dev fees) and x * y = k guarantees none ever
//! pays out more than it holds.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, xdr::ToXdr, Address, Bytes, BytesN, ContractExecutable, Env, IntoVal,
    Map, String, Symbol, Vec,
};

const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = DAY;
const TTL_EXTEND: u32 = 31 * DAY;

/// 1,000,000,000 tokens with 7 decimals.
pub const SUPPLY: i128 = 1_000_000_000 * 10_000_000;
/// Every launch starts at this market value, in US dollars: the curve's quote side gets a
/// virtual reserve worth this much, priced by the oracle at launch.
pub const START_USD: i128 = 3_200;
/// The oracle's price must be at most this old (seconds) for a launch.
pub const ORACLE_MAX_AGE: u64 = 900;
/// Pool fee, kept in the pool: 0.3%.
pub const POOL_FEE_BPS: i128 = 30;
/// Highest dev fee: 1%.
pub const MAX_DEV_FEE_BPS: u32 = 100;
const BPS: i128 = 10_000;
/// Most pools returned by one `pools` call.
pub const MAX_PAGE: u32 = 50;
/// A token graduates once its curve holds this many times its virtual reserve in real quote:
/// the price is then (1 + GRAD_MULT)^2 = 16 times the start; with the tokens burned at
/// graduation the market value is about $48,000.
pub const GRAD_MULT: i128 = 3;
/// Shares locked forever when anyone opens a new pair, so a pair can never be emptied.
pub const MIN_LIQUIDITY: i128 = 1_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
// Numbered from 100 so they never read like a token contract's own errors (#10 is "balance").
pub enum Error {
    NotFound = 101,
    BadAmount = 102,
    FeeTooHigh = 103,
    Slippage = 104,
    PoolEmpty = 107,
    LogoTooLarge = 108,
    NotImage = 109,
    LogoAlreadySet = 110,
    InfoTooLong = 111,
    NothingToClaim = 112,
    BadSymbol = 113,
    SymbolTaken = 114,
    FirstBuyTooLarge = 115,
    QuoteNotAllowed = 116,
    OracleUnavailable = 117,
    NotGraduated = 118,
    PairExists = 119,
    NoPair = 120,
    TooLittleLiquidity = 121,
    NotEnoughShares = 122,
    BadRecipient = 123,
    FeesAlreadyRedirected = 124,
}

/// Reflector's asset and price types (SEP-40).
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
#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: OracleAsset) -> Option<PriceData>;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pool {
    pub token: Address,
    pub dev: Address,
    pub name: String,
    pub symbol: String,
    pub created_at: u64,
    /// Index of this pool in launch order.
    pub index: u32,
    /// The asset the pool trades against (XLM, USDC, EURC or USDT0), chosen at launch.
    pub quote: Address,
    /// Virtual quote reserve: worth START_USD at the oracle price at launch. The curve uses
    /// virtual_reserve + quote_reserve on its quote side.
    pub virtual_reserve: i128,
    /// Real quote held for this pool (pool fees included).
    pub quote_reserve: i128,
    /// Tokens left in the pool.
    pub token_reserve: i128,
    /// Dev fee in basis points, fixed at launch.
    pub dev_fee_bps: u32,
    /// Dev fees earned and not claimed yet (held by this contract until the dev claims).
    pub dev_fees: i128,
    /// Dev fees already claimed.
    pub dev_fees_claimed: i128,
    /// Total quote traded, both sides.
    pub volume: i128,
    pub trades: u32,
    /// True once the curve has moved into its STEQ DEX pair. From then on the curve holds
    /// nothing (quote_reserve and token_reserve are 0) and trades go to the pair.
    pub graduated: bool,
    /// Where the dev fees go, if the dev redirected them (once, for good). None: to the dev.
    pub fee_to: Option<Address>,
}

/// A STEQ DEX pair: launch token against one quote asset, real reserves only.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pair {
    pub token: Address,
    pub quote: Address,
    /// The token's dev and dev fee, copied from its launch.
    pub dev: Address,
    pub dev_fee_bps: u32,
    pub quote_reserve: i128,
    pub token_reserve: i128,
    /// All liquidity shares.
    pub shares: i128,
    /// Shares nobody owns: locked forever.
    pub locked: i128,
    pub dev_fees: i128,
    pub dev_fees_claimed: i128,
    pub volume: i128,
    pub trades: u32,
    pub created_at: u64,
}

#[contracttype]
enum Key {
    TokenWasm,
    Oracle,
    /// quote asset -> its oracle symbol
    Quotes,
    Count,
    Pool(Address),
    ByIndex(u32),
    Logo(Address),
    Info(Address),
    /// which token holds a symbol: every symbol can be launched once
    Symbol(String),
    /// (token, quote) -> Pair
    Pair(Address, Address),
    /// token -> quote assets it has pairs with, the graduation pair first
    Pairs(Address),
    /// (token, quote, owner) -> liquidity shares
    Share(Address, Address, Address),
}

/// The dev's first buy may take at most this share of the supply: 5%.
pub const MAX_FIRST_BUY_BPS: i128 = 500;
/// Most characters in a symbol.
pub const MAX_SYMBOL: u32 = 12;
/// Symbols of real assets nobody may launch here, so no launch can pose as them.
const RESERVED: [&str; 13] = [
    "XLM", "USDC", "EURC", "USDT", "USDT0", "BTC", "ETH", "SOL", "AQUA", "YXLM", "PYUSD", "USD",
    "EUR",
];

/// 1 to MAX_SYMBOL characters, each A-Z or 0-9, and not a reserved symbol.
fn check_symbol(env: &Env, symbol: &String) {
    let n = symbol.len();
    if n == 0 || n > MAX_SYMBOL {
        panic_with_error!(env, Error::BadSymbol);
    }
    let mut buf = [0u8; MAX_SYMBOL as usize];
    symbol.copy_into_slice(&mut buf[..n as usize]);
    let b = &buf[..n as usize];
    if !b
        .iter()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        panic_with_error!(env, Error::BadSymbol);
    }
    if RESERVED.iter().any(|r| r.as_bytes() == b) {
        panic_with_error!(env, Error::BadSymbol);
    }
}

/// What the dev says about the token, written once at launch and never changed.
/// Links are stored as the dev typed them; wallets show them as plain text links.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Info {
    pub description: String,
    pub website: String,
    pub x: String,
    pub telegram: String,
    pub other: String,
}
pub const MAX_DESCRIPTION: u32 = 280;
pub const MAX_LINK: u32 = 120;

fn info_is_empty(i: &Info) -> bool {
    i.description.len() == 0
        && i.website.len() == 0
        && i.x.len() == 0
        && i.telegram.len() == 0
        && i.other.len() == 0
}

/// Largest logo, in bytes (a 96 x 96 WebP is 2 to 4 KB).
pub const MAX_LOGO_BYTES: u32 = 8_192;
/// How long a logo stays live once written or bumped: about 31 days, like every other entry. Anyone can bump it.
const LOGO_LIVE: u32 = 31 * DAY;

/// PNG, JPEG, GIF or WebP, by their first bytes.
fn is_image(data: &Bytes) -> bool {
    let b = |i: u32| data.get(i).unwrap_or(0);
    let png = b(0) == 0x89 && b(1) == b'P' && b(2) == b'N' && b(3) == b'G';
    let jpg = b(0) == 0xFF && b(1) == 0xD8 && b(2) == 0xFF;
    let gif = b(0) == b'G' && b(1) == b'I' && b(2) == b'F';
    let webp = b(0) == b'R'
        && b(1) == b'I'
        && b(2) == b'F'
        && b(3) == b'F'
        && b(8) == b'W'
        && b(9) == b'E'
        && b(10) == b'B'
        && b(11) == b'P';
    png || jpg || gif || webp
}

fn store_logo(env: &Env, token: &Address, data: &Bytes) {
    if data.len() > MAX_LOGO_BYTES {
        panic_with_error!(env, Error::LogoTooLarge);
    }
    if !is_image(data) {
        panic_with_error!(env, Error::NotImage);
    }
    let key = Key::Logo(token.clone());
    if env.storage().persistent().has(&key) {
        panic_with_error!(env, Error::LogoAlreadySet);
    }
    env.storage().persistent().set(&key, data);
    env.storage()
        .persistent()
        .extend_ttl(&key, LOGO_LIVE, LOGO_LIVE);
    LogoSet {
        token: token.clone(),
        size: data.len(),
    }
    .publish(env);
}

/// `launch` event: topics ("launch", token, dev), data the new pool.
#[contractevent(data_format = "single-value")]
pub struct Launched {
    #[topic]
    pub token: Address,
    #[topic]
    pub dev: Address,
    pub pool: Pool,
}

/// `trade` event: topics ("trade", token, trader). Price after the trade, in the pool's
/// quote asset, is (virtual_reserve + quote_reserve) / token_reserve.
#[contractevent(data_format = "map")]
pub struct Trade {
    #[topic]
    pub token: Address,
    #[topic]
    pub trader: Address,
    pub buy: bool,
    /// Quote paid in (buy) or received (sell), fees included for buys and excluded for sells.
    pub amount: i128,
    pub tokens: i128,
    pub dev_fee: i128,
    pub quote_reserve: i128,
    pub token_reserve: i128,
}

/// `claim` event: topics ("claim", token, dev). Dev fees paid, in the quote asset, to `to`
/// (the dev, or the wallet the dev chose).
#[contractevent(data_format = "map")]
pub struct Claimed {
    #[topic]
    pub token: Address,
    #[topic]
    pub dev: Address,
    pub to: Address,
    pub amount: i128,
}

/// `fee_to` event: topics ("fee_to", token, dev). The dev fees now go to `to`, for good.
#[contractevent(data_format = "single-value")]
pub struct FeesRedirected {
    #[topic]
    pub token: Address,
    #[topic]
    pub dev: Address,
    pub to: Address,
}

/// `logo` event: topics ("logo", token), data the image size in bytes.
#[contractevent(data_format = "single-value")]
pub struct LogoSet {
    #[topic]
    pub token: Address,
    pub size: u32,
}

/// `graduated` event: topics ("graduated", token). The curve moved into its STEQ DEX pair.
#[contractevent(data_format = "map")]
pub struct Graduated {
    #[topic]
    pub token: Address,
    pub quote: Address,
    /// Quote and tokens put into the pair, with shares locked forever.
    pub quote_amount: i128,
    pub token_amount: i128,
    /// Tokens burned: what the curve held beyond what the pair needed at the curve's price.
    pub burned: i128,
}

/// `swap` event: topics ("swap", token, trader). A trade on a STEQ DEX pair. Price after
/// it, in `quote`, is quote_reserve / token_reserve.
#[contractevent(data_format = "map")]
pub struct Swap {
    #[topic]
    pub token: Address,
    #[topic]
    pub trader: Address,
    pub quote: Address,
    pub buy: bool,
    /// Quote paid in (buy) or received (sell), fees included for buys and excluded for sells.
    pub amount: i128,
    pub tokens: i128,
    pub dev_fee: i128,
    pub quote_reserve: i128,
    pub token_reserve: i128,
}

/// `liquidity` event: topics ("liquidity", token, owner). Shares added or taken out.
#[contractevent(data_format = "map")]
pub struct Liquidity {
    #[topic]
    pub token: Address,
    #[topic]
    pub owner: Address,
    pub quote: Address,
    pub add: bool,
    pub quote_amount: i128,
    pub token_amount: i128,
    pub shares: i128,
}

/// `pair_claim` event: topics ("pair_claim", token, dev). Dev fees of one pair paid in its quote.
#[contractevent(data_format = "map")]
pub struct PairClaimed {
    #[topic]
    pub token: Address,
    #[topic]
    pub dev: Address,
    /// the dev, or the wallet the dev redirected the fees to
    pub to: Address,
    pub quote: Address,
    pub amount: i128,
}

#[contract]
pub struct Launchpad;

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn persist<V: IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, v: &V) {
    env.storage().persistent().set(key, v);
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

fn load(env: &Env, token: &Address) -> Pool {
    let k = Key::Pool(token.clone());
    match env.storage().persistent().get::<_, Pool>(&k) {
        Some(p) => {
            env.storage()
                .persistent()
                .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
            p
        }
        None => panic_with_error!(env, Error::NotFound),
    }
}

fn quote<'a>(env: &'a Env, p: &Pool) -> token::Client<'a> {
    token::Client::new(env, &p.quote)
}

/// The virtual reserve worth START_USD of `asset`, from the oracle's latest price.
fn virtual_reserve(env: &Env, asset: &Address) -> i128 {
    let quotes: Map<Address, Symbol> = env.storage().instance().get(&Key::Quotes).unwrap();
    let sym = match quotes.get(asset.clone()) {
        Some(s) => s,
        None => panic_with_error!(env, Error::QuoteNotAllowed),
    };
    let oracle = OracleClient::new(
        env,
        &env.storage()
            .instance()
            .get::<_, Address>(&Key::Oracle)
            .unwrap(),
    );
    let odec = oracle.decimals();
    let pd = match oracle.lastprice(&OracleAsset::Other(sym)) {
        Some(p) => p,
        None => panic_with_error!(env, Error::OracleUnavailable),
    };
    let now = env.ledger().timestamp();
    if pd.price <= 0 || pd.timestamp + ORACLE_MAX_AGE < now || odec > 18 {
        panic_with_error!(env, Error::OracleUnavailable);
    }
    let qdec = token::Client::new(env, asset).decimals();
    if qdec > 18 {
        panic_with_error!(env, Error::QuoteNotAllowed);
    }
    let v = START_USD * 10i128.pow(qdec) * 10i128.pow(odec) / pd.price;
    if v <= 0 {
        panic_with_error!(env, Error::OracleUnavailable);
    }
    v
}

fn fee(amount: i128, bps: i128) -> i128 {
    amount * bps / BPS
}

/// Tokens out for `quote_in` (fees included), with the fees taken.
fn quote_buy_parts(p: &Pool, quote_in: i128) -> (i128, i128, i128) {
    let dev_fee = fee(quote_in, p.dev_fee_bps as i128);
    let pool_fee = fee(quote_in, POOL_FEE_BPS);
    let net = quote_in - dev_fee - pool_fee;
    let x = p.virtual_reserve + p.quote_reserve;
    let out = p.token_reserve * net / (x + net);
    (out, dev_fee, pool_fee)
}

/// Quote out for `tokens_in`: (to the trader, dev fee, pool fee).
fn quote_sell_parts(p: &Pool, tokens_in: i128) -> (i128, i128, i128) {
    let x = p.virtual_reserve + p.quote_reserve;
    let gross = x * tokens_in / (p.token_reserve + tokens_in);
    let dev_fee = fee(gross, p.dev_fee_bps as i128);
    let pool_fee = fee(gross, POOL_FEE_BPS);
    (gross - dev_fee - pool_fee, dev_fee, pool_fee)
}

/// The part of `quote_in` a curve buy may use before the pool reaches its graduation line.
/// The pool's quote reserve grows by what is used minus the dev fee, so the cut is the
/// smallest amount that reaches the line (rounded up, so the line is always reached).
fn usable(p: &Pool, quote_in: i128) -> i128 {
    let room = p.virtual_reserve * GRAD_MULT - p.quote_reserve;
    let keep = BPS - p.dev_fee_bps as i128;
    if quote_in - fee(quote_in, p.dev_fee_bps as i128) <= room {
        return quote_in;
    }
    let cut = (room * BPS + keep - 1) / keep;
    if cut < quote_in {
        cut
    } else {
        quote_in
    }
}

fn do_buy(env: &Env, trader: &Address, p: &mut Pool, quote_in: i128, min_out: i128) -> i128 {
    if quote_in <= 0 || min_out < 0 {
        panic_with_error!(env, Error::BadAmount);
    }
    if p.graduated {
        let mut pr = load_pair(env, &p.token, &p.quote);
        return pair_buy(env, trader, &mut pr, quote_in, min_out);
    }
    // The buy that crosses the graduation line is cut at it; the rest is never taken.
    // `min_out` stays the least number of tokens the buyer accepts (`quote_buy` already
    // prices the cut), so the cut never loosens the buyer's slippage limit.
    let used = usable(p, quote_in);
    let need = min_out;
    let (out, dev_fee, pool_fee) = quote_buy_parts(p, used);
    if out <= 0 || out >= p.token_reserve {
        panic_with_error!(env, Error::PoolEmpty);
    }
    if out < need {
        panic_with_error!(env, Error::Slippage);
    }
    let me = env.current_contract_address();
    quote(env, p).transfer(trader, &me, &used);
    token::Client::new(env, &p.token).transfer(&me, trader, &out);
    p.quote_reserve += used - dev_fee;
    p.dev_fees += dev_fee;
    p.token_reserve -= out;
    p.volume += used;
    p.trades += 1;
    let _ = pool_fee;
    Trade {
        token: p.token.clone(),
        trader: trader.clone(),
        buy: true,
        amount: used,
        tokens: out,
        dev_fee,
        quote_reserve: p.quote_reserve,
        token_reserve: p.token_reserve,
    }
    .publish(env);
    if p.quote_reserve >= p.virtual_reserve * GRAD_MULT {
        graduate(env, p);
    }
    persist(env, &Key::Pool(p.token.clone()), p);
    out
}

/// Integer square root, rounded down.
fn isqrt(n: i128) -> i128 {
    if n <= 0 {
        return 0;
    }
    let n = n as u128;
    let mut x = n;
    let mut y = (x + 1) / 2;
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x as i128
}

/// Moves a curve that reached its line into its STEQ DEX pair, at the curve's price.
/// The pair gets all the curve's real quote and the tokens that keep
/// quote / tokens = (virtual + quote_reserve) / token_reserve; the other tokens are burned.
/// The pair's first shares belong to nobody, so its base is locked forever.
fn graduate(env: &Env, p: &mut Pool) {
    let x = p.virtual_reserve + p.quote_reserve;
    let real = p.quote_reserve;
    let to_pair = real * p.token_reserve / x;
    let burned = p.token_reserve - to_pair;
    let me = env.current_contract_address();
    if burned > 0 {
        token::Client::new(env, &p.token).burn(&me, &burned);
    }
    let shares = isqrt(real * to_pair);
    if shares <= 0 {
        panic_with_error!(env, Error::TooLittleLiquidity);
    }
    let pr = Pair {
        token: p.token.clone(),
        quote: p.quote.clone(),
        dev: p.dev.clone(),
        dev_fee_bps: p.dev_fee_bps,
        quote_reserve: real,
        token_reserve: to_pair,
        shares,
        locked: shares,
        dev_fees: 0,
        dev_fees_claimed: 0,
        volume: 0,
        trades: 0,
        created_at: env.ledger().timestamp(),
    };
    save_pair(env, &pr);
    let mut list = Vec::new(env);
    list.push_back(p.quote.clone());
    persist(env, &Key::Pairs(p.token.clone()), &list);
    p.graduated = true;
    p.quote_reserve = 0;
    p.token_reserve = 0;
    Graduated {
        token: p.token.clone(),
        quote: p.quote.clone(),
        quote_amount: real,
        token_amount: to_pair,
        burned,
    }
    .publish(env);
}

fn load_pair(env: &Env, token: &Address, quote: &Address) -> Pair {
    let k = Key::Pair(token.clone(), quote.clone());
    match env.storage().persistent().get::<_, Pair>(&k) {
        Some(p) => {
            env.storage()
                .persistent()
                .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
            p
        }
        None => panic_with_error!(env, Error::NoPair),
    }
}

fn save_pair(env: &Env, pr: &Pair) {
    persist(env, &Key::Pair(pr.token.clone(), pr.quote.clone()), pr);
}

/// Tokens out for `quote_in` on a pair (fees included): (out, dev fee).
fn pair_buy_parts(pr: &Pair, quote_in: i128) -> (i128, i128) {
    let dev_fee = fee(quote_in, pr.dev_fee_bps as i128);
    let net = quote_in - dev_fee - fee(quote_in, POOL_FEE_BPS);
    (pr.token_reserve * net / (pr.quote_reserve + net), dev_fee)
}

/// Quote out for `tokens_in` on a pair: (to the trader, dev fee, pool fee).
fn pair_sell_parts(pr: &Pair, tokens_in: i128) -> (i128, i128, i128) {
    let gross = pr.quote_reserve * tokens_in / (pr.token_reserve + tokens_in);
    let dev_fee = fee(gross, pr.dev_fee_bps as i128);
    let pool_fee = fee(gross, POOL_FEE_BPS);
    (gross - dev_fee - pool_fee, dev_fee, pool_fee)
}

fn pair_buy(env: &Env, trader: &Address, pr: &mut Pair, quote_in: i128, min_out: i128) -> i128 {
    if quote_in <= 0 || min_out < 0 {
        panic_with_error!(env, Error::BadAmount);
    }
    let (out, dev_fee) = pair_buy_parts(pr, quote_in);
    if out <= 0 || out >= pr.token_reserve {
        panic_with_error!(env, Error::PoolEmpty);
    }
    if out < min_out {
        panic_with_error!(env, Error::Slippage);
    }
    let me = env.current_contract_address();
    token::Client::new(env, &pr.quote).transfer(trader, &me, &quote_in);
    token::Client::new(env, &pr.token).transfer(&me, trader, &out);
    pr.quote_reserve += quote_in - dev_fee;
    pr.dev_fees += dev_fee;
    pr.token_reserve -= out;
    pr.volume += quote_in;
    pr.trades += 1;
    save_pair(env, pr);
    Swap {
        token: pr.token.clone(),
        trader: trader.clone(),
        quote: pr.quote.clone(),
        buy: true,
        amount: quote_in,
        tokens: out,
        dev_fee,
        quote_reserve: pr.quote_reserve,
        token_reserve: pr.token_reserve,
    }
    .publish(env);
    out
}

fn pair_sell(env: &Env, trader: &Address, pr: &mut Pair, tokens_in: i128, min_out: i128) -> i128 {
    if tokens_in <= 0 || min_out < 0 {
        panic_with_error!(env, Error::BadAmount);
    }
    let (out, dev_fee, pool_fee) = pair_sell_parts(pr, tokens_in);
    if out <= 0 || out + dev_fee >= pr.quote_reserve {
        panic_with_error!(env, Error::PoolEmpty);
    }
    if out < min_out {
        panic_with_error!(env, Error::Slippage);
    }
    let me = env.current_contract_address();
    token::Client::new(env, &pr.token).transfer(trader, &me, &tokens_in);
    token::Client::new(env, &pr.quote).transfer(&me, trader, &out);
    pr.quote_reserve -= out + dev_fee;
    pr.dev_fees += dev_fee;
    pr.token_reserve += tokens_in;
    pr.volume += out + dev_fee + pool_fee;
    pr.trades += 1;
    save_pair(env, pr);
    Swap {
        token: pr.token.clone(),
        trader: trader.clone(),
        quote: pr.quote.clone(),
        buy: false,
        amount: out,
        tokens: tokens_in,
        dev_fee,
        quote_reserve: pr.quote_reserve,
        token_reserve: pr.token_reserve,
    }
    .publish(env);
    out
}

fn share_of(env: &Env, token: &Address, quote: &Address, owner: &Address) -> i128 {
    env.storage()
        .persistent()
        .get(&Key::Share(token.clone(), quote.clone(), owner.clone()))
        .unwrap_or(0)
}

fn set_share(env: &Env, token: &Address, quote: &Address, owner: &Address, shares: i128) {
    let k = Key::Share(token.clone(), quote.clone(), owner.clone());
    if shares == 0 {
        env.storage().persistent().remove(&k);
    } else {
        persist(env, &k, &shares);
    }
}

fn is_quote(env: &Env, asset: &Address) -> bool {
    let quotes: Map<Address, Symbol> = env.storage().instance().get(&Key::Quotes).unwrap();
    quotes.contains_key(asset.clone())
}

#[contractimpl]
impl Launchpad {
    /// `token_wasm`: hash of the uploaded launch token wasm. `oracle`: a SEP-40 price oracle
    /// (Reflector). `quotes`: the assets a pool may trade against, each with its oracle symbol.
    /// Fixed for good: there is no admin to change them.
    pub fn __constructor(
        env: Env,
        token_wasm: BytesN<32>,
        oracle: Address,
        quotes: Map<Address, Symbol>,
    ) {
        env.storage().instance().set(&Key::TokenWasm, &token_wasm);
        env.storage().instance().set(&Key::Oracle, &oracle);
        env.storage().instance().set(&Key::Quotes, &quotes);
        env.storage().instance().set(&Key::Count, &0u32);
        bump(&env);
    }

    /// Launches a token and its pool. `first_buy` (in the quote asset, may be 0) is the dev's
    /// own buy, made in the same transaction before anyone else can trade.
    /// The token address depends on the dev and `salt`, so nobody can take it first.
    pub fn launch(
        env: Env,
        dev: Address,
        name: String,
        symbol: String,
        quote_asset: Address,
        dev_fee_bps: u32,
        logo: Bytes,
        info: Info,
        salt: BytesN<32>,
        first_buy: i128,
        min_out: i128,
    ) -> Address {
        dev.require_auth();
        bump(&env);
        if dev_fee_bps > MAX_DEV_FEE_BPS {
            panic_with_error!(&env, Error::FeeTooHigh);
        }
        if first_buy < 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        check_symbol(&env, &symbol);
        let sym_key = Key::Symbol(symbol.clone());
        if env.storage().persistent().has(&sym_key) {
            panic_with_error!(&env, Error::SymbolTaken);
        }
        if info.description.len() > MAX_DESCRIPTION
            || info.website.len() > MAX_LINK
            || info.x.len() > MAX_LINK
            || info.telegram.len() > MAX_LINK
            || info.other.len() > MAX_LINK
        {
            panic_with_error!(&env, Error::InfoTooLong);
        }
        let virtual_q = virtual_reserve(&env, &quote_asset);
        let mut seed = Bytes::new(&env);
        seed.append(&dev.clone().to_xdr(&env));
        seed.append(&salt.into());
        let salt: BytesN<32> = env.crypto().sha256(&seed).into();
        let wasm: BytesN<32> = env.storage().instance().get(&Key::TokenWasm).unwrap();
        let me = env.current_contract_address();
        let token = env.deployer().with_current_contract(salt).deploy_contract(
            ContractExecutable::Wasm(wasm),
            (
                me,
                name.clone(),
                symbol.clone(),
                String::from_str(&env, ""),
                SUPPLY,
            ),
        );
        let index: u32 = env.storage().instance().get(&Key::Count).unwrap_or(0);
        env.storage().instance().set(&Key::Count, &(index + 1));
        let mut pool = Pool {
            token: token.clone(),
            dev: dev.clone(),
            name,
            symbol,
            created_at: env.ledger().timestamp(),
            index,
            quote: quote_asset,
            virtual_reserve: virtual_q,
            quote_reserve: 0,
            token_reserve: SUPPLY,
            dev_fee_bps,
            dev_fees: 0,
            dev_fees_claimed: 0,
            volume: 0,
            trades: 0,
            graduated: false,
            fee_to: None,
        };
        persist(&env, &Key::Pool(token.clone()), &pool);
        persist(&env, &Key::ByIndex(index), &token);
        persist(&env, &sym_key, &token);
        Launched {
            token: token.clone(),
            dev: dev.clone(),
            pool: pool.clone(),
        }
        .publish(&env);
        if logo.len() > 0 {
            store_logo(&env, &token, &logo);
        }
        if !info_is_empty(&info) {
            persist(&env, &Key::Info(token.clone()), &info);
        }
        if first_buy > 0 {
            let got = do_buy(&env, &dev, &mut pool, first_buy, min_out);
            if got * 10_000 > SUPPLY * MAX_FIRST_BUY_BPS {
                panic_with_error!(&env, Error::FirstBuyTooLarge);
            }
        }
        token
    }

    /// Buys tokens with `quote_in` of the pool's quote asset (fees included). Fails if fewer than `min_out` would arrive.
    pub fn buy(env: Env, trader: Address, token: Address, quote_in: i128, min_out: i128) -> i128 {
        trader.require_auth();
        bump(&env);
        let mut p = load(&env, &token);
        do_buy(&env, &trader, &mut p, quote_in, min_out)
    }

    /// Sells `tokens_in` for the pool's quote asset. Fails if less than `min_out` would arrive.
    pub fn sell(env: Env, trader: Address, token: Address, tokens_in: i128, min_out: i128) -> i128 {
        trader.require_auth();
        bump(&env);
        if tokens_in <= 0 || min_out < 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let mut p = load(&env, &token);
        if p.graduated {
            let mut pr = load_pair(&env, &token, &p.quote);
            return pair_sell(&env, &trader, &mut pr, tokens_in, min_out);
        }
        let (out, dev_fee, pool_fee) = quote_sell_parts(&p, tokens_in);
        // The curve keeps virtual + quote_reserve >= virtual * SUPPLY / token_reserve,
        // so this cannot fail; it is checked anyway so a pool can never touch another's funds.
        if out <= 0 || out + dev_fee > p.quote_reserve {
            panic_with_error!(&env, Error::PoolEmpty);
        }
        if out < min_out {
            panic_with_error!(&env, Error::Slippage);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &token).transfer(&trader, &me, &tokens_in);
        quote(&env, &p).transfer(&me, &trader, &out);
        p.quote_reserve -= out + dev_fee;
        p.dev_fees += dev_fee;
        p.token_reserve += tokens_in;
        p.volume += out + dev_fee + pool_fee;
        p.trades += 1;
        persist(&env, &Key::Pool(token.clone()), &p);
        Trade {
            token,
            trader,
            buy: false,
            amount: out,
            tokens: tokens_in,
            dev_fee,
            quote_reserve: p.quote_reserve,
            token_reserve: p.token_reserve,
        }
        .publish(&env);
        out
    }

    /// Pays the dev fees earned so far: the curve's and, once graduated, those of the
    /// graduation pair (same quote asset). They go to the dev, or to the wallet the dev
    /// redirected them to with `redirect_fees`.
    pub fn claim(env: Env, token: Address) -> i128 {
        bump(&env);
        let mut p = load(&env, &token);
        // Before a redirect only the dev claims. After it the money can only go to the chosen
        // wallet, so anyone may press claim (that wallet may not be a STEQ vault).
        let to = match p.fee_to.clone() {
            Some(to) => to,
            None => {
                p.dev.require_auth();
                p.dev.clone()
            }
        };
        let mut amount = p.dev_fees;
        if p.graduated {
            let mut pr = load_pair(&env, &token, &p.quote);
            if pr.dev_fees > 0 {
                amount += pr.dev_fees;
                pr.dev_fees_claimed += pr.dev_fees;
                pr.dev_fees = 0;
                save_pair(&env, &pr);
            }
        }
        if amount <= 0 {
            panic_with_error!(&env, Error::NothingToClaim);
        }
        p.dev_fees_claimed += p.dev_fees;
        p.dev_fees = 0;
        persist(&env, &Key::Pool(token.clone()), &p);
        quote(&env, &p).transfer(&env.current_contract_address(), &to, &amount);
        Claimed {
            token,
            dev: p.dev,
            to,
            amount,
        }
        .publish(&env);
        amount
    }

    /// Sends this token's dev fees to `to` from now on, for good: the curve's, every pair's,
    /// and those not claimed yet. Only the dev, and only once; it can never be changed back.
    /// The dev stays the dev (logo and nothing else changes).
    pub fn redirect_fees(env: Env, token: Address, to: Address) {
        bump(&env);
        let mut p = load(&env, &token);
        p.dev.require_auth();
        if p.fee_to.is_some() {
            panic_with_error!(&env, Error::FeesAlreadyRedirected);
        }
        if to == env.current_contract_address() || to == p.dev || to == token {
            panic_with_error!(&env, Error::BadRecipient);
        }
        p.fee_to = Some(to.clone());
        persist(&env, &Key::Pool(token.clone()), &p);
        FeesRedirected {
            token,
            dev: p.dev,
            to,
        }
        .publish(&env);
    }

    /// Writes the logo of a token launched without one. Only its dev, and only once.
    pub fn set_logo(env: Env, token: Address, logo: Bytes) {
        bump(&env);
        let p = load(&env, &token);
        p.dev.require_auth();
        store_logo(&env, &token, &logo);
    }

    /// The token's logo, if it has one.
    pub fn logo(env: Env, token: Address) -> Option<Bytes> {
        env.storage().persistent().get(&Key::Logo(token))
    }

    /// The token launched with `symbol`, if any. Each symbol can be launched once.
    pub fn token_of(env: Env, symbol: String) -> Option<Address> {
        env.storage().persistent().get(&Key::Symbol(symbol))
    }

    /// The description and links the dev wrote at launch, if any.
    pub fn info(env: Env, token: Address) -> Option<Info> {
        env.storage().persistent().get(&Key::Info(token))
    }

    /// Keeps a token's logo and info live for another ~31 days. Anyone may pay for it.
    pub fn bump_logo(env: Env, token: Address) {
        for key in [Key::Logo(token.clone()), Key::Info(token)] {
            if env.storage().persistent().has(&key) {
                env.storage()
                    .persistent()
                    .extend_ttl(&key, LOGO_LIVE, LOGO_LIVE);
            }
        }
    }

    /// Tokens `quote_in` (in the pool's quote asset, fees included) would buy right now.
    pub fn quote_buy(env: Env, token: Address, quote_in: i128) -> i128 {
        bump(&env);
        if quote_in <= 0 {
            return 0;
        }
        let p = load(&env, &token);
        if p.graduated {
            return pair_buy_parts(&load_pair(&env, &token, &p.quote), quote_in).0;
        }
        quote_buy_parts(&p, usable(&p, quote_in)).0
    }

    /// The part of `quote_in` a buy would use right now: all of it, except for the buy that
    /// reaches a curve's graduation line, which is cut there.
    pub fn quote_used(env: Env, token: Address, quote_in: i128) -> i128 {
        bump(&env);
        let p = load(&env, &token);
        if p.graduated || quote_in <= 0 {
            return quote_in;
        }
        usable(&p, quote_in)
    }

    /// Quote selling `tokens_in` would pay right now, after fees.
    pub fn quote_sell(env: Env, token: Address, tokens_in: i128) -> i128 {
        bump(&env);
        if tokens_in <= 0 {
            return 0;
        }
        let p = load(&env, &token);
        if p.graduated {
            return pair_sell_parts(&load_pair(&env, &token, &p.quote), tokens_in).0;
        }
        quote_sell_parts(&p, tokens_in).0
    }

    pub fn pool(env: Env, token: Address) -> Pool {
        bump(&env);
        load(&env, &token)
    }

    /// Number of launched tokens.
    pub fn count(env: Env) -> u32 {
        bump(&env);
        env.storage().instance().get(&Key::Count).unwrap_or(0)
    }

    /// Pools in launch order, from index `start`, at most MAX_PAGE.
    pub fn pools(env: Env, start: u32, limit: u32) -> Vec<Pool> {
        bump(&env);
        let n: u32 = env.storage().instance().get(&Key::Count).unwrap_or(0);
        let end = core::cmp::min(n, start.saturating_add(core::cmp::min(limit, MAX_PAGE)));
        let mut out = Vec::new(&env);
        let mut i = start;
        while i < end {
            let k = Key::ByIndex(i);
            if let Some(t) = env.storage().persistent().get::<_, Address>(&k) {
                env.storage()
                    .persistent()
                    .extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
                out.push_back(load(&env, &t));
            }
            i += 1;
        }
        out
    }

    // ---------------- STEQ DEX ----------------

    /// Trades on the STEQ DEX pair of `token` against `quote`. `buy`: pays `amount_in` of the
    /// quote asset (fees included) for tokens; otherwise sells `amount_in` tokens for quote.
    /// Fails if less than `min_out` would arrive.
    pub fn swap(
        env: Env,
        trader: Address,
        token: Address,
        quote: Address,
        buy: bool,
        amount_in: i128,
        min_out: i128,
    ) -> i128 {
        trader.require_auth();
        bump(&env);
        let mut pr = load_pair(&env, &token, &quote);
        if buy {
            pair_buy(&env, &trader, &mut pr, amount_in, min_out)
        } else {
            pair_sell(&env, &trader, &mut pr, amount_in, min_out)
        }
    }

    /// Opens a new pair for a graduated token against another allowed quote asset, with the
    /// owner's own tokens and quote. MIN_LIQUIDITY shares are locked forever; the owner gets the rest.
    pub fn create_pair(
        env: Env,
        owner: Address,
        token: Address,
        quote: Address,
        token_amount: i128,
        quote_amount: i128,
    ) -> i128 {
        owner.require_auth();
        bump(&env);
        let p = load(&env, &token);
        if !p.graduated {
            panic_with_error!(&env, Error::NotGraduated);
        }
        if !is_quote(&env, &quote) {
            panic_with_error!(&env, Error::QuoteNotAllowed);
        }
        if env
            .storage()
            .persistent()
            .has(&Key::Pair(token.clone(), quote.clone()))
        {
            panic_with_error!(&env, Error::PairExists);
        }
        if token_amount <= 0 || quote_amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let shares = isqrt(token_amount * quote_amount);
        if shares <= MIN_LIQUIDITY {
            panic_with_error!(&env, Error::TooLittleLiquidity);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &token).transfer(&owner, &me, &token_amount);
        token::Client::new(&env, &quote).transfer(&owner, &me, &quote_amount);
        let pr = Pair {
            token: token.clone(),
            quote: quote.clone(),
            dev: p.dev.clone(),
            dev_fee_bps: p.dev_fee_bps,
            quote_reserve: quote_amount,
            token_reserve: token_amount,
            shares,
            locked: MIN_LIQUIDITY,
            dev_fees: 0,
            dev_fees_claimed: 0,
            volume: 0,
            trades: 0,
            created_at: env.ledger().timestamp(),
        };
        save_pair(&env, &pr);
        let mut list: Vec<Address> = env
            .storage()
            .persistent()
            .get(&Key::Pairs(token.clone()))
            .unwrap_or(Vec::new(&env));
        list.push_back(quote.clone());
        persist(&env, &Key::Pairs(token.clone()), &list);
        let mine = shares - MIN_LIQUIDITY;
        set_share(&env, &token, &quote, &owner, mine);
        Liquidity {
            token,
            owner,
            quote,
            add: true,
            quote_amount,
            token_amount,
            shares: mine,
        }
        .publish(&env);
        mine
    }

    /// Adds liquidity to a pair at its current ratio, using at most `max_token` tokens and
    /// `max_quote` quote. Fails if fewer than `min_shares` shares would be made.
    pub fn add_liquidity(
        env: Env,
        owner: Address,
        token: Address,
        quote: Address,
        max_token: i128,
        max_quote: i128,
        min_shares: i128,
    ) -> i128 {
        owner.require_auth();
        bump(&env);
        if max_token <= 0 || max_quote <= 0 || min_shares < 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let mut pr = load_pair(&env, &token, &quote);
        // Amounts are rounded up and shares down, so adding never takes value from the pair.
        let q_need = (max_token * pr.quote_reserve + pr.token_reserve - 1) / pr.token_reserve;
        let (t, q) = if q_need <= max_quote {
            (max_token, q_need)
        } else {
            let t_need = (max_quote * pr.token_reserve + pr.quote_reserve - 1) / pr.quote_reserve;
            (core::cmp::min(t_need, max_token), max_quote)
        };
        let shares = core::cmp::min(
            t * pr.shares / pr.token_reserve,
            q * pr.shares / pr.quote_reserve,
        );
        if shares <= 0 || t <= 0 || q <= 0 {
            panic_with_error!(&env, Error::TooLittleLiquidity);
        }
        if shares < min_shares {
            panic_with_error!(&env, Error::Slippage);
        }
        let me = env.current_contract_address();
        token::Client::new(&env, &token).transfer(&owner, &me, &t);
        token::Client::new(&env, &quote).transfer(&owner, &me, &q);
        pr.token_reserve += t;
        pr.quote_reserve += q;
        pr.shares += shares;
        save_pair(&env, &pr);
        let total = share_of(&env, &token, &quote, &owner) + shares;
        set_share(&env, &token, &quote, &owner, total);
        Liquidity {
            token,
            owner,
            quote,
            add: true,
            quote_amount: q,
            token_amount: t,
            shares,
        }
        .publish(&env);
        shares
    }

    /// Takes `shares` of the owner's own liquidity out of a pair, paying their part of both
    /// reserves (fees earned included). Locked shares belong to nobody and never come out.
    pub fn remove_liquidity(
        env: Env,
        owner: Address,
        token: Address,
        quote: Address,
        shares: i128,
        min_token: i128,
        min_quote: i128,
    ) -> (i128, i128) {
        owner.require_auth();
        bump(&env);
        if shares <= 0 || min_token < 0 || min_quote < 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        let held = share_of(&env, &token, &quote, &owner);
        if shares > held {
            panic_with_error!(&env, Error::NotEnoughShares);
        }
        let mut pr = load_pair(&env, &token, &quote);
        let t = shares * pr.token_reserve / pr.shares;
        let q = shares * pr.quote_reserve / pr.shares;
        if t < min_token || q < min_quote {
            panic_with_error!(&env, Error::Slippage);
        }
        pr.token_reserve -= t;
        pr.quote_reserve -= q;
        pr.shares -= shares;
        save_pair(&env, &pr);
        set_share(&env, &token, &quote, &owner, held - shares);
        let me = env.current_contract_address();
        if t > 0 {
            token::Client::new(&env, &token).transfer(&me, &owner, &t);
        }
        if q > 0 {
            token::Client::new(&env, &quote).transfer(&me, &owner, &q);
        }
        Liquidity {
            token,
            owner,
            quote,
            add: false,
            quote_amount: q,
            token_amount: t,
            shares,
        }
        .publish(&env);
        (t, q)
    }

    /// Pays the dev fees of one pair, in its quote asset, to the token's dev (only the dev may
    /// claim) or, once redirected, to the chosen wallet (anyone may claim).
    pub fn claim_pair(env: Env, token: Address, quote: Address) -> i128 {
        bump(&env);
        let mut pr = load_pair(&env, &token, &quote);
        let to = match load(&env, &token).fee_to {
            Some(to) => to,
            None => {
                pr.dev.require_auth();
                pr.dev.clone()
            }
        };
        let amount = pr.dev_fees;
        if amount <= 0 {
            panic_with_error!(&env, Error::NothingToClaim);
        }
        pr.dev_fees = 0;
        pr.dev_fees_claimed += amount;
        save_pair(&env, &pr);
        token::Client::new(&env, &quote).transfer(&env.current_contract_address(), &to, &amount);
        PairClaimed {
            token,
            dev: pr.dev,
            to,
            quote,
            amount,
        }
        .publish(&env);
        amount
    }

    pub fn pair(env: Env, token: Address, quote: Address) -> Pair {
        bump(&env);
        load_pair(&env, &token, &quote)
    }

    /// Every pair of a token, the graduation pair first. Empty before graduation.
    pub fn pairs_of(env: Env, token: Address) -> Vec<Pair> {
        bump(&env);
        let list: Vec<Address> = env
            .storage()
            .persistent()
            .get(&Key::Pairs(token.clone()))
            .unwrap_or(Vec::new(&env));
        let mut out = Vec::new(&env);
        for q in list.iter() {
            out.push_back(load_pair(&env, &token, &q));
        }
        out
    }

    /// Liquidity shares `owner` holds in a pair.
    pub fn share(env: Env, token: Address, quote: Address, owner: Address) -> i128 {
        bump(&env);
        share_of(&env, &token, &quote, &owner)
    }

    /// What a swap on a pair would pay right now, after fees.
    pub fn quote_swap(
        env: Env,
        token: Address,
        quote: Address,
        buy: bool,
        amount_in: i128,
    ) -> i128 {
        bump(&env);
        if amount_in <= 0 {
            return 0;
        }
        let pr = load_pair(&env, &token, &quote);
        if buy {
            pair_buy_parts(&pr, amount_in).0
        } else {
            pair_sell_parts(&pr, amount_in).0
        }
    }

    /// Graduation constants: (GRAD_MULT, MIN_LIQUIDITY).
    pub fn dex_params(_env: Env) -> (i128, i128) {
        (GRAD_MULT, MIN_LIQUIDITY)
    }

    /// The constants: (supply, starting market value in USD, pool fee bps, max dev fee bps).
    pub fn params(_env: Env) -> (i128, i128, u32, u32) {
        (SUPPLY, START_USD, POOL_FEE_BPS as u32, MAX_DEV_FEE_BPS)
    }

    /// The assets a pool may trade against, with their oracle symbols.
    pub fn quotes(env: Env) -> Map<Address, Symbol> {
        bump(&env);
        env.storage().instance().get(&Key::Quotes).unwrap()
    }

    /// The price oracle used to set each launch's starting value.
    pub fn oracle(env: Env) -> Address {
        bump(&env);
        env.storage().instance().get(&Key::Oracle).unwrap()
    }

    /// Hash of the token wasm launched by this contract.
    pub fn token_wasm(env: Env) -> BytesN<32> {
        bump(&env);
        env.storage().instance().get(&Key::TokenWasm).unwrap()
    }
}

#[cfg(test)]
mod test;
