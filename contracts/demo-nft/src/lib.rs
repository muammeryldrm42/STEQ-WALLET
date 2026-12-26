//! A small NFT collection, so the STEQ wallet's NFT gallery can be tried
//! without any outside project. One wasm serves two collections: style 0 draws
//! a lattice from the token id (STEQ Lattice, testnet), style 1 draws the STEQ
//! logo (STEQ Genesis, the free mint on testnet and mainnet). It follows the SEP-50 / OpenZeppelin
//! `NonFungibleToken` function names the wallet reads: `name`, `symbol`,
//! `balance`, `owner_of`, `token_uri`, `transfer` and the enumerable
//! `get_owner_token_id`, and emits `transfer` / `mint` events.
//!
//! Anyone can mint to themselves for free (the recipient authorizes the mint;
//! only the network fee is paid), up to the per-address limit set at deploy.
//!
//! Fully on chain: `token_uri` builds the metadata and the artwork itself, a
//! lattice drawn from the token id, and returns them as a `data:` URI
//! (base64 JSON with a base64 SVG image). No server or website is involved.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, String, Vec,
};

const TTL_THRESHOLD: u32 = 17_280; // about a day
const TTL_EXTEND: u32 = 535_680; // about 31 days

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NonExistentToken = 1,
    IncorrectOwner = 2,
    MintLimit = 3,
    IndexOutOfBounds = 4,
}

#[contracttype]
enum Key {
    Name,
    Symbol,
    Style,
    MaxPerOwner,
    Supply,
    Owner(u32),
    Tokens(Address),
}

/// `transfer` event: topics ("transfer", from, to), data token_id (same shape as OpenZeppelin's).
#[contractevent(data_format = "single-value")]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub token_id: u32,
}

/// `mint` event: topics ("mint", to), data token_id.
#[contractevent(data_format = "single-value")]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub token_id: u32,
}

#[contract]
pub struct DemoNft;

/// Fixed-size byte buffer for building text without host calls per byte.
struct Buf<const N: usize> {
    b: [u8; N],
    n: usize,
}

impl<const N: usize> Buf<N> {
    fn new() -> Self {
        Self { b: [0; N], n: 0 }
    }
    fn bytes(&self) -> &[u8] {
        &self.b[..self.n]
    }
    fn byte(&mut self, c: u8) {
        if self.n < N {
            self.b[self.n] = c;
            self.n += 1;
        }
    }
    fn str(&mut self, s: &str) {
        for &c in s.as_bytes() {
            self.byte(c);
        }
    }
    fn num(&mut self, v: i32) {
        if v < 0 {
            self.byte(b'-');
        }
        let mut u = v.unsigned_abs();
        let mut tmp = [0u8; 10];
        let mut i = 0;
        loop {
            tmp[i] = b'0' + (u % 10) as u8;
            i += 1;
            u /= 10;
            if u == 0 {
                break;
            }
        }
        while i > 0 {
            i -= 1;
            self.byte(tmp[i]);
        }
    }
    fn b64(&mut self, data: &[u8]) {
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for chunk in data.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = *chunk.get(1).unwrap_or(&0) as u32;
            let b2 = *chunk.get(2).unwrap_or(&0) as u32;
            let n = (b0 << 16) | (b1 << 8) | b2;
            self.byte(T[(n >> 18) as usize & 63]);
            self.byte(T[(n >> 12) as usize & 63]);
            self.byte(if chunk.len() > 1 {
                T[(n >> 6) as usize & 63]
            } else {
                b'='
            });
            self.byte(if chunk.len() > 2 {
                T[n as usize & 63]
            } else {
                b'='
            });
        }
    }
}

/// The artwork: a skewed 2D lattice around the origin with one short vector, all from the token id.
mod art {
    use super::Buf;

    // (name, background, highlight, mid)
    const PALETTES: [(&str, &str, &str, &str); 8] = [
        ("Teal", "#0b1f22", "#5eead4", "#14b8a6"),
        ("Violet", "#160f2b", "#c4b5fd", "#8b5cf6"),
        ("Amber", "#221607", "#fcd34d", "#f59e0b"),
        ("Rose", "#26090f", "#fda4af", "#f43f5e"),
        ("Ice", "#08172a", "#bae6fd", "#38bdf8"),
        ("Lime", "#0f1d07", "#d9f99d", "#84cc16"),
        ("Mono", "#0d0d10", "#f4f4f5", "#a1a1aa"),
        ("Coral", "#24100a", "#fdba74", "#f97316"),
    ];

    pub fn palette(id: u32) -> (&'static str, &'static str, &'static str, &'static str) {
        PALETTES[(id % 8) as usize]
    }

    fn rng(id: u32) -> impl FnMut(i32) -> i32 {
        let mut s: u64 = 0x9E37_79B9_7F4A_7C15
            ^ (id as u64)
                .wrapping_add(1)
                .wrapping_mul(0xBF58_476D_1CE4_E5B9);
        move |m: i32| {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            (s % (m as u64)) as i32
        }
    }

    /// Basis vectors (b1, b2) for this token.
    fn basis(id: u32) -> ((i32, i32), (i32, i32)) {
        let mut r = rng(id);
        ((52 + r(14) - 7, r(24) - 12), (r(40) - 20, 52 + r(14) - 7))
    }

    fn inside(x: i32, y: i32) -> bool {
        x > 40 && x < 560 && y > 40 && y < 560
    }

    pub fn count_points(id: u32) -> u32 {
        let (b1, b2) = basis(id);
        let mut n = 0;
        for a in -5..=5 {
            for b in -5..=5 {
                if inside(300 + a * b1.0 + b * b2.0, 300 + a * b1.1 + b * b2.1) {
                    n += 1;
                }
            }
        }
        n
    }

    fn dist(x: i32, y: i32) -> i32 {
        // integer distance from the centre, good enough for shading
        let dx = (x - 300).abs();
        let dy = (y - 300).abs();
        let (big, small) = if dx > dy { (dx, dy) } else { (dy, dx) };
        big + small * 3 / 8
    }

    /// The STEQ logo on a dark card, with the edition number.
    pub fn logo<const N: usize>(o: &mut Buf<N>, id: u32) {
        o.str("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 600'><defs><radialGradient id='g' cx='50%' cy='42%' r='65%'><stop offset='0' stop-color='#14b8a6' stop-opacity='.38'/><stop offset='1' stop-color='#07090c' stop-opacity='0'/></radialGradient></defs><rect width='600' height='600' fill='#07090c'/><rect width='600' height='600' fill='url(#g)'/>");
        // faint lattice dots behind the mark
        o.str("<g fill='#5eead4' fill-opacity='.12'>");
        let mut y = 60;
        while y < 560 {
            let mut x = 60;
            while x < 560 {
                o.str("<circle cx='");
                o.num(x);
                o.str("' cy='");
                o.num(y);
                o.str("' r='2'/>");
                x += 40;
            }
            y += 40;
        }
        o.str("</g>");
        // the logo tile (48x48 artwork scaled 5x, centred)
        o.str("<g transform='translate(180 130) scale(5)'><rect width='48' height='48' rx='11' fill='#5EEAD4'/><path d='M36 11H18Q12 11 12 17V18Q12 24 18 24H30Q36 24 36 30V31Q36 37 30 37H12' fill='none' stroke='#0A0C0F' stroke-width='6' stroke-linecap='round' stroke-linejoin='round'/></g>");
        o.str("<text x='300' y='440' text-anchor='middle' font-family='Helvetica,Arial,sans-serif' font-size='44' font-weight='700' fill='#e8eef2' letter-spacing='6'>STEQ</text>");
        o.str("<text x='300' y='480' text-anchor='middle' font-family='monospace' font-size='16' fill='#5eead4' fill-opacity='.85'>GENESIS #");
        o.num(id as i32);
        o.str(" · ML-DSA-87</text></svg>");
    }

    pub fn draw<const N: usize>(o: &mut Buf<N>, id: u32) {
        let (name, bg, hi, mid) = palette(id);
        let _ = name;
        let (b1, b2) = basis(id);
        o.str("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 600 600'><defs><radialGradient id='g' cx='50%' cy='45%' r='70%'><stop offset='0' stop-color='");
        o.str(mid);
        o.str("' stop-opacity='.35'/><stop offset='1' stop-color='");
        o.str(bg);
        o.str("' stop-opacity='0'/></radialGradient></defs><rect width='600' height='600' fill='");
        o.str(bg);
        o.str("'/><rect width='600' height='600' fill='url(#g)'/>");
        // edges, in three distance bands so the lattice fades out
        for (band, opacity) in [(0, ".5"), (1, ".28"), (2, ".12")] {
            o.str("<path fill='none' stroke-width='1.6' stroke='");
            o.str(mid);
            o.str("' stroke-opacity='");
            o.str(opacity);
            o.str("' d='");
            for a in -5..=5 {
                for b in -5..=5 {
                    let x = 300 + a * b1.0 + b * b2.0;
                    let y = 300 + a * b1.1 + b * b2.1;
                    if !inside(x, y) {
                        continue;
                    }
                    let d = dist(x, y);
                    let bnd = if d < 120 {
                        0
                    } else if d < 200 {
                        1
                    } else {
                        2
                    };
                    if bnd != band {
                        continue;
                    }
                    for (da, db) in [(1, 0), (0, 1)] {
                        let x2 = 300 + (a + da) * b1.0 + (b + db) * b2.0;
                        let y2 = 300 + (a + da) * b1.1 + (b + db) * b2.1;
                        if inside(x2, y2) {
                            o.byte(b'M');
                            o.num(x);
                            o.byte(b' ');
                            o.num(y);
                            o.byte(b'L');
                            o.num(x2);
                            o.byte(b' ');
                            o.num(y2);
                        }
                    }
                }
            }
            o.str("'/>");
        }
        // points
        for (band, opacity, radius) in [(0, "1", "5"), (1, ".6", "3.5"), (2, ".3", "2.2")] {
            o.str("<g fill='");
            o.str(hi);
            o.str("' fill-opacity='");
            o.str(opacity);
            o.str("'>");
            for a in -5..=5 {
                for b in -5..=5 {
                    let x = 300 + a * b1.0 + b * b2.0;
                    let y = 300 + a * b1.1 + b * b2.1;
                    if !inside(x, y) {
                        continue;
                    }
                    let d = dist(x, y);
                    let bnd = if d < 120 {
                        0
                    } else if d < 200 {
                        1
                    } else {
                        2
                    };
                    if bnd == band {
                        o.str("<circle cx='");
                        o.num(x);
                        o.str("' cy='");
                        o.num(y);
                        o.str("' r='");
                        o.str(radius);
                        o.str("'/>");
                    }
                }
            }
            o.str("</g>");
        }
        // the short vector and the origin
        let mut r = rng(id ^ 0xA5A5);
        let k = 1 + r(2);
        let vx = 300 + b1.0 * k + b2.0 * r(2);
        let vy = 300 + b1.1 * k + b2.1 * r(2);
        o.str("<path d='M300 300L");
        o.num(vx);
        o.byte(b' ');
        o.num(vy);
        o.str("' stroke='");
        o.str(hi);
        o.str("' stroke-width='5' stroke-linecap='round'/><circle cx='300' cy='300' r='11' fill='");
        o.str(hi);
        o.str("'/><circle cx='300' cy='300' r='22' fill='none' stroke-opacity='.45' stroke-width='2' stroke='");
        o.str(hi);
        o.str("'/><text x='34' y='566' font-family='monospace' font-size='18' fill-opacity='.8' fill='");
        o.str(hi);
        o.str("'>STEQ LATTICE #");
        o.num(id as i32);
        o.str("</text></svg>");
    }
}

fn tokens_of(env: &Env, owner: &Address) -> Vec<u32> {
    env.storage()
        .persistent()
        .get(&Key::Tokens(owner.clone()))
        .unwrap_or(Vec::new(env))
}

fn set_tokens(env: &Env, owner: &Address, list: &Vec<u32>) {
    let key = Key::Tokens(owner.clone());
    env.storage().persistent().set(&key, list);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn set_owner(env: &Env, id: u32, owner: &Address) {
    let key = Key::Owner(id);
    env.storage().persistent().set(&key, owner);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

#[contractimpl]
impl DemoNft {
    /// `style`: 0 lattice, 1 STEQ logo. `max_per_owner`: free mints per address.
    pub fn __constructor(env: Env, name: String, symbol: String, style: u32, max_per_owner: u32) {
        env.storage().instance().set(&Key::Name, &name);
        env.storage().instance().set(&Key::Symbol, &symbol);
        env.storage().instance().set(&Key::Style, &style);
        env.storage()
            .instance()
            .set(&Key::MaxPerOwner, &max_per_owner);
        env.storage().instance().set(&Key::Supply, &0u32);
        bump_instance(&env);
    }

    pub fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    pub fn symbol(env: Env) -> String {
        env.storage().instance().get(&Key::Symbol).unwrap()
    }

    pub fn max_per_owner(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&Key::MaxPerOwner)
            .unwrap_or(10)
    }

    pub fn total_supply(env: Env) -> u32 {
        env.storage().instance().get(&Key::Supply).unwrap_or(0)
    }

    pub fn balance(env: Env, owner: Address) -> u32 {
        tokens_of(&env, &owner).len()
    }

    pub fn owner_of(env: Env, token_id: u32) -> Address {
        env.storage()
            .persistent()
            .get(&Key::Owner(token_id))
            .unwrap_or_else(|| panic_with_error!(&env, Error::NonExistentToken))
    }

    pub fn get_owner_token_id(env: Env, owner: Address, index: u32) -> u32 {
        tokens_of(&env, &owner)
            .get(index)
            .unwrap_or_else(|| panic_with_error!(&env, Error::IndexOutOfBounds))
    }

    /// `data:application/json;base64,...` with name, description, attributes and an SVG image, all built here.
    pub fn token_uri(env: Env, token_id: u32) -> String {
        Self::owner_of(env.clone(), token_id);
        let style: u32 = env.storage().instance().get(&Key::Style).unwrap_or(0);
        let mut svg = Buf::<12288>::new();
        let mut json = Buf::<20480>::new();
        if style == 1 {
            art::logo(&mut svg, token_id);
            json.str("{\"name\":\"STEQ Genesis #");
            json.num(token_id as i32);
            json.str("\",\"description\":\"A free NFT minted from a STEQ wallet, the post-quantum Stellar wallet. The vault that minted it signs with ML-DSA-87. The artwork is drawn by the contract, fully on chain.\",\"image\":\"data:image/svg+xml;base64,");
            json.b64(svg.bytes());
            json.str("\",\"attributes\":[{\"trait_type\":\"Edition\",\"value\":\"Genesis\"},{\"trait_type\":\"Signature\",\"value\":\"ML-DSA-87\"},{\"trait_type\":\"Storage\",\"value\":\"on chain\"}]}");
        } else {
            art::draw(&mut svg, token_id);
            let p = art::palette(token_id);
            json.str("{\"name\":\"STEQ Lattice #");
            json.num(token_id as i32);
            json.str("\",\"description\":\"A fully on-chain testnet NFT from the STEQ wallet. The contract draws a 2D lattice, the structure ML-DSA's security rests on, from the token id.\",\"image\":\"data:image/svg+xml;base64,");
            json.b64(svg.bytes());
            json.str("\",\"attributes\":[{\"trait_type\":\"Palette\",\"value\":\"");
            json.str(p.0);
            json.str("\"},{\"trait_type\":\"Lattice points\",\"value\":");
            json.num(art::count_points(token_id) as i32);
            json.str("},{\"trait_type\":\"Storage\",\"value\":\"on chain\"}]}");
        }
        let mut uri = Buf::<28672>::new();
        uri.str("data:application/json;base64,");
        uri.b64(json.bytes());
        String::from_bytes(&env, uri.bytes())
    }

    /// Mints the next token to `to`. The recipient signs, so a vault mint needs its ML-DSA-87 signature.
    pub fn mint(env: Env, to: Address) -> u32 {
        to.require_auth();
        let mut list = tokens_of(&env, &to);
        if list.len() >= Self::max_per_owner(env.clone()) {
            panic_with_error!(&env, Error::MintLimit);
        }
        let id: u32 = Self::total_supply(env.clone());
        env.storage().instance().set(&Key::Supply, &(id + 1));
        bump_instance(&env);
        set_owner(&env, id, &to);
        list.push_back(id);
        set_tokens(&env, &to, &list);
        Mint { to, token_id: id }.publish(&env);
        id
    }

    pub fn transfer(env: Env, from: Address, to: Address, token_id: u32) {
        from.require_auth();
        let owner = Self::owner_of(env.clone(), token_id);
        if owner != from {
            panic_with_error!(&env, Error::IncorrectOwner);
        }
        let mut src = tokens_of(&env, &from);
        if let Some(i) = src.first_index_of(token_id) {
            src.remove(i);
        }
        set_tokens(&env, &from, &src);
        let mut dst = tokens_of(&env, &to);
        dst.push_back(token_id);
        set_tokens(&env, &to, &dst);
        set_owner(&env, token_id, &to);
        bump_instance(&env);
        Transfer { from, to, token_id }.publish(&env);
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use soroban_sdk::{testutils::Address as _, Env};

    fn setup() -> (Env, DemoNftClient<'static>) {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register(
            DemoNft,
            (
                String::from_str(&env, "STEQ Lattice"),
                String::from_str(&env, "LATTICE"),
                0u32,
                10u32,
            ),
        );
        let client = DemoNftClient::new(&env, &id);
        (env, client)
    }

    #[test]
    fn mint_enumerate_transfer() {
        let (env, c) = setup();
        let a = Address::generate(&env);
        let b = Address::generate(&env);
        assert_eq!(c.mint(&a), 0);
        assert_eq!(c.mint(&a), 1);
        assert_eq!(c.balance(&a), 2);
        assert_eq!(c.get_owner_token_id(&a, &1), 1);
        let uri = c.token_uri(&1);
        let mut buf = [0u8; 28672];
        let n = uri.len() as usize;
        uri.copy_into_slice(&mut buf[..n]);
        assert!(buf[..n].starts_with(b"data:application/json;base64,"));
        assert_eq!(c.name(), String::from_str(&env, "STEQ Lattice"));
        c.transfer(&a, &b, &0);
        assert_eq!(c.owner_of(&0), b);
        assert_eq!(c.balance(&a), 1);
        assert_eq!(c.get_owner_token_id(&a, &0), 1);
        assert_eq!(c.balance(&b), 1);
        assert_eq!(c.total_supply(), 2);
    }

    #[test]
    fn on_chain_art_fits_and_differs() {
        let (env, c) = setup();
        let a = Address::generate(&env);
        for _ in 0..10 {
            c.mint(&a);
        }
        let mut seen = std::vec::Vec::new();
        for id in 0..10u32 {
            let mut svg = Buf::<12288>::new();
            art::draw(&mut svg, id);
            assert!(svg.n < 12288, "svg for {id} is {} bytes", svg.n);
            assert!(svg.bytes().ends_with(b"</svg>"));
            seen.push(svg.bytes().to_vec());
            let uri = c.token_uri(&id);
            assert!(uri.len() < 28672);
            std::println!("token {id}: svg {} bytes, uri {} bytes", svg.n, uri.len());
        }
        seen.sort();
        seen.dedup();
        assert_eq!(seen.len(), 10);
    }

    #[test]
    fn logo_style_and_limit() {
        let env = Env::default();
        env.mock_all_auths();
        let id = env.register(
            DemoNft,
            (
                String::from_str(&env, "STEQ Genesis"),
                String::from_str(&env, "STEQ"),
                1u32,
                3u32,
            ),
        );
        let c = DemoNftClient::new(&env, &id);
        let a = Address::generate(&env);
        for _ in 0..3 {
            c.mint(&a);
        }
        assert_eq!(
            c.try_mint(&a),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                Error::MintLimit as u32
            )))
        );
        let mut svg = Buf::<12288>::new();
        art::logo(&mut svg, 2);
        assert!(svg.bytes().ends_with(b"</svg>"));
        std::println!("logo svg {} bytes", svg.n);
        let uri = c.token_uri(&2);
        assert!(uri.len() < 28672);
    }

    #[test]
    fn transfer_needs_owner() {
        let (env, c) = setup();
        let a = Address::generate(&env);
        let b = Address::generate(&env);
        c.mint(&a);
        assert_eq!(
            c.try_transfer(&b, &a, &0),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                Error::IncorrectOwner as u32
            )))
        );
    }

    #[test]
    fn mint_limit() {
        let (env, c) = setup();
        let a = Address::generate(&env);
        for _ in 0..10 {
            c.mint(&a);
        }
        assert_eq!(
            c.try_mint(&a),
            Err(Ok(soroban_sdk::Error::from_contract_error(
                Error::MintLimit as u32
            )))
        );
    }
}
