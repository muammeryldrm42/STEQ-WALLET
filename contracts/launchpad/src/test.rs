extern crate std;
use super::*;
use soroban_sdk::{
    testutils::Ledger,
    testutils::{Address as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol,
};

mod launch_token {
    soroban_sdk::contractimport!(file = "../../wasm/steq_launch_token.wasm");
}
mod oracle {
    soroban_sdk::contractimport!(file = "../../wasm/steq_test_oracle.wasm");
}

/// Test prices (14 decimals): XLM $0.118, USDC $1, BTC $95,000.
const P_XLM: i128 = 11_800_000_000_000;
const P_USD: i128 = 100_000_000_000_000;
const P_BTC: i128 = 9_500_000_000_000_000_000;

const XLM: i128 = 10_000_000;

fn webp(env: &Env, len: usize) -> Bytes {
    let mut v = std::vec![0u8; len];
    v[..12].copy_from_slice(b"RIFF\0\0\0\0WEBP");
    Bytes::from_slice(env, &v)
}

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct T {
    env: Env,
    lp: LaunchpadClient<'static>,
    xlm: TokenClient<'static>,
    sac: StellarAssetClient<'static>,
    usdc: StellarAssetClient<'static>,
    btc: StellarAssetClient<'static>,
    oracle: oracle::Client<'static>,
    dev: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    let wasm = env.deployer().upload_contract_wasm(launch_token::WASM);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let usdc = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let btc = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let admin = Address::generate(&env);
    let oracle_id = env.register(oracle::WASM, (admin, false));
    let o = oracle::Client::new(&env, &oracle_id);
    o.set_price(&Symbol::new(&env, "XLM"), &P_XLM);
    o.set_price(&Symbol::new(&env, "USDC"), &P_USD);
    o.set_price(&Symbol::new(&env, "BTC"), &P_BTC);
    let mut quotes = Map::new(&env);
    quotes.set(sac.address(), Symbol::new(&env, "XLM"));
    quotes.set(usdc.address(), Symbol::new(&env, "USDC"));
    quotes.set(btc.address(), Symbol::new(&env, "BTC"));
    let lp_id = env.register(Launchpad, (wasm, oracle_id, quotes));
    let dev = Address::generate(&env);
    T {
        lp: LaunchpadClient::new(&env, &lp_id),
        xlm: TokenClient::new(&env, &sac.address()),
        sac: StellarAssetClient::new(&env, &sac.address()),
        usdc: StellarAssetClient::new(&env, &usdc.address()),
        btc: StellarAssetClient::new(&env, &btc.address()),
        oracle: o,
        dev,
        env,
    }
}

fn no_info(env: &Env) -> Info {
    let e = String::from_str(env, "");
    Info {
        description: e.clone(),
        website: e.clone(),
        x: e.clone(),
        telegram: e.clone(),
        other: e,
    }
}

fn salt(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

fn launch(t: &T, fee_bps: u32, n: u8) -> Address {
    t.lp.launch(
        &t.dev,
        &String::from_str(&t.env, "Quantum Cat"),
        &String::from_str(&t.env, &std::format!("QCAT{}", n)),
        &t.xlm.address,
        &fee_bps,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, n),
        &0,
        &0,
    )
}

fn funded(t: &T, xlm: i128) -> Address {
    let a = Address::generate(&t.env);
    t.sac.mint(&a, &(xlm * XLM));
    a
}

/// Sum of every pool's and pair's books must equal what the contract really holds,
/// token by token and quote asset by quote asset.
fn books_match(t: &T) {
    let mut sums: std::vec::Vec<(Address, i128)> = std::vec::Vec::new();
    let mut add = |a: &Address, v: i128| {
        if let Some(e) = sums.iter_mut().find(|e| &e.0 == a) {
            e.1 += v;
        } else {
            sums.push((a.clone(), v));
        }
    };
    for p in t.lp.pools(&0, &50).iter() {
        assert!(p.quote_reserve >= 0 && p.dev_fees >= 0);
        let mut tokens = p.token_reserve;
        if p.graduated {
            assert_eq!(p.quote_reserve, 0);
            assert_eq!(p.token_reserve, 0);
            let pairs = t.lp.pairs_of(&p.token);
            assert!(pairs.len() >= 1);
            assert_eq!(pairs.get(0).unwrap().quote, p.quote);
            for pr in pairs.iter() {
                assert!(pr.quote_reserve > 0 && pr.token_reserve > 0);
                assert!(pr.shares >= pr.locked && pr.locked > 0);
                tokens += pr.token_reserve;
                add(&pr.quote, pr.quote_reserve + pr.dev_fees);
            }
        } else {
            assert!(p.token_reserve > 0 && p.token_reserve <= SUPPLY);
            assert!(t.lp.pairs_of(&p.token).is_empty());
        }
        assert_eq!(
            TokenClient::new(&t.env, &p.token).balance(&t.lp.address),
            tokens
        );
        add(&p.quote, p.quote_reserve + p.dev_fees);
    }
    for (a, v) in sums.iter() {
        assert_eq!(TokenClient::new(&t.env, a).balance(&t.lp.address), *v);
    }
    if !sums.iter().any(|e| e.0 == t.xlm.address) {
        assert_eq!(t.xlm.balance(&t.lp.address), 0);
    }
}

#[test]
fn launch_puts_the_whole_supply_in_a_locked_pool() {
    let t = setup();
    let token = launch(&t, 50, 1);
    let p = t.lp.pool(&token);
    assert_eq!(p.token_reserve, SUPPLY);
    assert_eq!(p.quote_reserve, 0);
    assert_eq!(p.dev, t.dev);
    assert_eq!(p.dev_fee_bps, 50);
    let tk = TokenClient::new(&t.env, &token);
    assert_eq!(tk.balance(&t.lp.address), SUPPLY);
    assert_eq!(tk.symbol(), String::from_str(&t.env, "QCAT1"));
    assert_eq!(t.lp.count(), 1);
    // starting value: $3,200, i.e. 3,200 / 0.118 = 27,118.6 XLM for the whole supply
    assert_eq!(p.virtual_reserve, 3_200 * XLM * 100_000_000_000_000 / P_XLM);
    let one_xlm = t.lp.quote_buy(&token, &XLM);
    let ideal = SUPPLY * XLM / p.virtual_reserve;
    assert!(one_xlm < ideal && one_xlm > ideal * 99 / 100);
}

#[test]
fn buy_follows_the_curve_and_pays_the_creator() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let alice = funded(&t, 2_000);
    let quoted = t.lp.quote_buy(&token, &(1_000 * XLM));
    let got = t.lp.buy(&alice, &token, &(1_000 * XLM), &quoted);
    assert_eq!(got, quoted);
    // 1,000 XLM in: creator 1% = 10, pool fee 0.3% = 3, 987 on the curve
    let net = 987 * XLM;
    let v = t.lp.pool(&token).virtual_reserve;
    assert_eq!(got, SUPPLY * net / (v + net));
    let p0 = t.lp.pool(&token);
    assert_eq!(p0.dev_fees, 10 * XLM);
    assert_eq!(t.xlm.balance(&t.dev), 0);
    assert_eq!(t.lp.claim(&token), 10 * XLM);
    assert_eq!(t.xlm.balance(&t.dev), 10 * XLM);
    assert_eq!(
        t.lp.try_claim(&token).unwrap_err().unwrap(),
        ce(Error::NothingToClaim)
    );
    assert_eq!(TokenClient::new(&t.env, &token).balance(&alice), got);
    let p = t.lp.pool(&token);
    assert_eq!(p.quote_reserve, 990 * XLM);
    assert_eq!(p.trades, 1);
    books_match(&t);
}

#[test]
fn slippage_is_enforced_both_ways() {
    let t = setup();
    let token = launch(&t, 0, 1);
    let alice = funded(&t, 100);
    let q = t.lp.quote_buy(&token, &(50 * XLM));
    assert_eq!(
        t.lp.try_buy(&alice, &token, &(50 * XLM), &(q + 1))
            .unwrap_err()
            .unwrap(),
        ce(Error::Slippage)
    );
    let got = t.lp.buy(&alice, &token, &(50 * XLM), &q);
    let qs = t.lp.quote_sell(&token, &got);
    assert_eq!(
        t.lp.try_sell(&alice, &token, &got, &(qs + 1))
            .unwrap_err()
            .unwrap(),
        ce(Error::Slippage)
    );
}

#[test]
fn round_trip_loses_only_fees() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let alice = funded(&t, 1_000);
    let got = t.lp.buy(&alice, &token, &(1_000 * XLM), &0);
    let back = t.lp.sell(&alice, &token, &got, &0);
    assert!(back < 1_000 * XLM);
    // about 2 x 1.3% in fees, never more than 3%
    assert!(back > 970 * XLM, "{}", back);
    let p = t.lp.pool(&token);
    assert_eq!(p.token_reserve, SUPPLY);
    assert!(p.quote_reserve > 0); // pool fees stay in the pool
    books_match(&t);
}

#[test]
fn many_traders_can_always_all_sell_out() {
    let t = setup();
    let a = launch(&t, 100, 1);
    let b = launch(&t, 0, 2);
    let mut seed: u64 = 7;
    let mut rnd = |m: i128| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((seed >> 33) as i128) % m
    };
    let traders: std::vec::Vec<Address> = (0..6).map(|_| funded(&t, 50_000)).collect();
    for step in 0..120 {
        let tr = &traders[(step % 6) as usize];
        let token = if rnd(2) == 0 { a.clone() } else { b.clone() };
        let tk = TokenClient::new(&t.env, &token);
        let bal = tk.balance(tr);
        if rnd(3) > 0 || bal == 0 {
            let amt = 1 + rnd(5_000 * XLM);
            if t.xlm.balance(tr) >= amt {
                t.lp.buy(tr, &token, &amt, &0);
            }
        } else {
            let amt = 1 + rnd(bal);
            let before = t.lp.pool(&token);
            let k_before = (before.virtual_reserve + before.quote_reserve) * before.token_reserve;
            t.lp.sell(tr, &token, &amt, &0);
            let after = t.lp.pool(&token);
            assert!(
                (after.virtual_reserve + after.quote_reserve) * after.token_reserve >= k_before
            );
        }
        books_match(&t);
    }
    // everybody sells everything: every sale succeeds and the books stay whole
    for tr in traders.iter() {
        for token in [a.clone(), b.clone()] {
            let bal = TokenClient::new(&t.env, &token).balance(tr);
            if bal > 0 {
                t.lp.sell(tr, &token, &bal, &0);
            }
        }
    }
    for token in [a, b] {
        let p = t.lp.pool(&token);
        assert_eq!(p.token_reserve, SUPPLY);
        assert!(p.quote_reserve >= 0);
    }
    books_match(&t);
}

#[test]
fn a_huge_buy_graduates_and_takes_only_what_reaches_the_line() {
    let t = setup();
    let token = launch(&t, 0, 1);
    let v = t.lp.pool(&token).virtual_reserve;
    let whale = funded(&t, 100_000_000);
    let want = 100_000_000 * XLM;
    let used = t.lp.quote_used(&token, &want);
    assert!(used < want);
    let q = t.lp.quote_buy(&token, &want);
    let got = t.lp.buy(&whale, &token, &want, &q);
    assert_eq!(got, q);
    // only what reaches the line was taken: 3 x virtual, plus the 0.3% pool fee inside it
    let spent = want - t.xlm.balance(&whale);
    assert_eq!(spent, used);
    assert!(spent >= GRAD_MULT * v && spent <= GRAD_MULT * v + 2);
    let p = t.lp.pool(&token);
    assert!(p.graduated);
    assert_eq!((p.quote_reserve, p.token_reserve), (0, 0));
    let pr = t.lp.pair(&token, &t.xlm.address);
    assert_eq!(pr.quote_reserve, spent);
    assert_eq!(pr.locked, pr.shares);
    // the whale can sell everything back on the pair, and the pair is never emptied
    let back = t.lp.sell(&whale, &token, &got, &0);
    assert!(back < spent);
    let pr = t.lp.pair(&token, &t.xlm.address);
    assert!(pr.quote_reserve > 0 && pr.token_reserve > 0);
    books_match(&t);
}

#[test]
fn dev_first_buy_happens_at_launch() {
    let t = setup();
    t.sac.mint(&t.dev, &(500 * XLM));
    let token = t.lp.launch(
        &t.dev,
        &String::from_str(&t.env, "Dev Buy"),
        &String::from_str(&t.env, "DEV"),
        &t.xlm.address,
        &100,
        &webp(&t.env, 3000),
        &no_info(&t.env),
        &salt(&t.env, 3),
        &(500 * XLM),
        &1,
    );
    let p = t.lp.pool(&token);
    assert_eq!(p.trades, 1);
    assert_eq!(t.lp.logo(&token).unwrap().len(), 3000);
    let bal = TokenClient::new(&t.env, &token).balance(&t.dev);
    assert_eq!(bal, SUPPLY - p.token_reserve);
    // the dev fee of their own buy is theirs to claim
    assert_eq!(p.dev_fees, 5 * XLM);
    t.lp.claim(&token);
    assert_eq!(t.xlm.balance(&t.dev), 5 * XLM);
    books_match(&t);
}

#[test]
fn dev_fee_is_capped_at_one_percent_and_fixed() {
    let t = setup();
    let r = t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Greedy"),
        &String::from_str(&t.env, "GRD"),
        &t.xlm.address,
        &101,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, 1),
        &0,
        &0,
    );
    assert_eq!(r.unwrap_err().unwrap(), ce(Error::FeeTooHigh));
    // 1% is allowed, and it stays what it was at launch
    let token = launch(&t, 100, 1);
    let alice = funded(&t, 100);
    t.lp.buy(&alice, &token, &(100 * XLM), &0);
    assert_eq!(t.lp.pool(&token).dev_fee_bps, 100);
}

#[test]
fn trades_need_the_traders_own_signature() {
    let t = setup();
    let token = launch(&t, 0, 1);
    let alice = funded(&t, 100);
    t.env.set_auths(&[]);
    assert!(t.lp.try_buy(&alice, &token, &(10 * XLM), &0).is_err());
}

#[test]
fn bad_amounts_and_unknown_tokens_are_refused() {
    let t = setup();
    let token = launch(&t, 0, 1);
    let alice = funded(&t, 100);
    assert_eq!(
        t.lp.try_buy(&alice, &token, &0, &0).unwrap_err().unwrap(),
        ce(Error::BadAmount)
    );
    assert_eq!(
        t.lp.try_sell(&alice, &token, &-5, &0).unwrap_err().unwrap(),
        ce(Error::BadAmount)
    );
    let stranger = Address::generate(&t.env);
    assert_eq!(
        t.lp.try_buy(&alice, &stranger, &XLM, &0)
            .unwrap_err()
            .unwrap(),
        ce(Error::NotFound)
    );
    // selling tokens you do not have fails in the token
    assert!(t.lp.try_sell(&alice, &token, &1_000, &0).is_err());
}

#[test]
fn salts_are_per_dev() {
    let t = setup();
    let a = launch(&t, 0, 9);
    // same creator, same salt: refused (address taken)
    assert!(t
        .lp
        .try_launch(
            &t.dev,
            &String::from_str(&t.env, "X"),
            &String::from_str(&t.env, "X"),
            &t.xlm.address,
            &0,
            &Bytes::new(&t.env),
            &no_info(&t.env),
            &salt(&t.env, 9),
            &0,
            &0
        )
        .is_err());
    // another creator with the same salt gets another address
    let other = Address::generate(&t.env);
    let b = t.lp.launch(
        &other,
        &String::from_str(&t.env, "X"),
        &String::from_str(&t.env, "X"),
        &t.xlm.address,
        &0,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, 9),
        &0,
        &0,
    );
    assert_ne!(a, b);
    let page = t.lp.pools(&0, &10);
    assert_eq!(page.len(), 2);
    assert_eq!(page.get(1).unwrap().index, 1);
    assert_eq!(t.lp.pools(&1, &10).len(), 1);
}

#[test]
fn a_logo_is_written_once_by_the_dev_only() {
    let t = setup();
    let token = launch(&t, 0, 1);
    assert_eq!(t.lp.logo(&token), None);
    let img = webp(&t.env, 4000);
    let mallory = Address::generate(&t.env);
    t.env.set_auths(&[]);
    let inv = MockAuthInvoke {
        contract: &t.lp.address,
        fn_name: "set_logo",
        args: (token.clone(), img.clone()).into_val(&t.env),
        sub_invokes: &[],
    };
    assert!(t
        .lp
        .mock_auths(&[MockAuth {
            address: &mallory,
            invoke: &inv
        }])
        .try_set_logo(&token, &img)
        .is_err());
    t.lp.mock_auths(&[MockAuth {
        address: &t.dev,
        invoke: &inv,
    }])
    .set_logo(&token, &img);
    assert_eq!(t.lp.logo(&token), Some(img.clone()));
    t.env.mock_all_auths();
    assert_eq!(
        t.lp.try_set_logo(&token, &webp(&t.env, 100))
            .unwrap_err()
            .unwrap(),
        ce(Error::LogoAlreadySet)
    );
    t.lp.bump_logo(&token);
}

#[test]
fn logos_are_checked_at_launch() {
    let t = setup();
    let big = t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Big"),
        &String::from_str(&t.env, "BIG"),
        &t.xlm.address,
        &0,
        &webp(&t.env, MAX_LOGO_BYTES as usize + 1),
        &no_info(&t.env),
        &salt(&t.env, 5),
        &0,
        &0,
    );
    assert_eq!(big.unwrap_err().unwrap(), ce(Error::LogoTooLarge));
    let svg = t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Svg"),
        &String::from_str(&t.env, "SVG"),
        &t.xlm.address,
        &0,
        &Bytes::from_slice(&t.env, b"<svg onload=alert(1)>"),
        &no_info(&t.env),
        &salt(&t.env, 6),
        &0,
        &0,
    );
    assert_eq!(svg.unwrap_err().unwrap(), ce(Error::NotImage));
    // a failed launch leaves nothing behind
    assert_eq!(t.lp.count(), 0);
}

#[test]
fn info_is_stored_once_at_launch() {
    let t = setup();
    let info = Info {
        description: String::from_str(&t.env, "A cat that survives quantum computers."),
        website: String::from_str(&t.env, "https://example.com"),
        x: String::from_str(&t.env, "https://x.com/example"),
        telegram: String::from_str(&t.env, "https://t.me/example"),
        other: String::from_str(&t.env, ""),
    };
    let token = t.lp.launch(
        &t.dev,
        &String::from_str(&t.env, "Info Cat"),
        &String::from_str(&t.env, "INFO"),
        &t.xlm.address,
        &0,
        &Bytes::new(&t.env),
        &info,
        &salt(&t.env, 7),
        &0,
        &0,
    );
    assert_eq!(t.lp.info(&token), Some(info));
    let plain = launch(&t, 0, 8);
    assert_eq!(t.lp.info(&plain), None);
    let mut long = no_info(&t.env);
    long.description = String::from_str(&t.env, &"x".repeat(281));
    let r = t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Long"),
        &String::from_str(&t.env, "LONG"),
        &t.xlm.address,
        &0,
        &Bytes::new(&t.env),
        &long,
        &salt(&t.env, 9),
        &0,
        &0,
    );
    assert_eq!(r.unwrap_err().unwrap(), ce(Error::InfoTooLong));
}

#[test]
fn only_the_dev_can_claim_and_books_stay_whole() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let alice = funded(&t, 1_000);
    let got = t.lp.buy(&alice, &token, &(500 * XLM), &0);
    t.lp.sell(&alice, &token, &(got / 2), &0);
    books_match(&t);
    let mallory = Address::generate(&t.env);
    t.env.set_auths(&[]);
    let inv = MockAuthInvoke {
        contract: &t.lp.address,
        fn_name: "claim",
        args: (token.clone(),).into_val(&t.env),
        sub_invokes: &[],
    };
    assert!(t
        .lp
        .mock_auths(&[MockAuth {
            address: &mallory,
            invoke: &inv
        }])
        .try_claim(&token)
        .is_err());
    let fees = t.lp.pool(&token).dev_fees;
    assert!(fees > 0);
    let paid =
        t.lp.mock_auths(&[MockAuth {
            address: &t.dev,
            invoke: &inv,
        }])
        .claim(&token);
    assert_eq!(paid, fees);
    assert_eq!(t.xlm.balance(&t.dev), fees);
    let p = t.lp.pool(&token);
    assert_eq!((p.dev_fees, p.dev_fees_claimed), (0, fees));
    t.env.mock_all_auths();
    books_match(&t);
    // the rest can still all sell out after a claim
    let left = TokenClient::new(&t.env, &token).balance(&alice);
    t.lp.sell(&alice, &token, &left, &0);
    books_match(&t);
}

fn try_symbol(t: &T, sym: &str, n: u8) -> Result<Address, soroban_sdk::Error> {
    t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Name"),
        &String::from_str(&t.env, sym),
        &t.xlm.address,
        &0,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, n),
        &0,
        &0,
    )
    .map(|r| r.unwrap())
    .map_err(|e| e.unwrap())
}

#[test]
fn symbols_are_plain_unique_and_never_a_real_asset() {
    let t = setup();
    for (i, bad) in [
        "",
        "cat",
        "CAT ",
        " CAT",
        "C-AT",
        "ХLM",
        "TOOLONGSYMBOL",
        "USDC",
        "XLM",
        "BTC",
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(
            try_symbol(&t, bad, 40 + i as u8).unwrap_err(),
            ce(Error::BadSymbol),
            "{bad:?}"
        );
    }
    let cat = try_symbol(&t, "CAT", 60).unwrap();
    assert_eq!(t.lp.token_of(&String::from_str(&t.env, "CAT")), Some(cat));
    assert_eq!(t.lp.token_of(&String::from_str(&t.env, "DOG")), None);
    // a second CAT, from anyone, is refused
    assert_eq!(
        try_symbol(&t, "CAT", 61).unwrap_err(),
        ce(Error::SymbolTaken)
    );
    let other = Address::generate(&t.env);
    let r = t.lp.try_launch(
        &other,
        &String::from_str(&t.env, "Cat 2"),
        &String::from_str(&t.env, "CAT"),
        &t.xlm.address,
        &0,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, 62),
        &0,
        &0,
    );
    assert_eq!(r.unwrap_err().unwrap(), ce(Error::SymbolTaken));
    assert!(try_symbol(&t, "CAT2", 63).is_ok());
}

#[test]
fn first_buy_takes_at_most_five_percent() {
    let t = setup();
    t.sac.mint(&t.dev, &(5_000 * XLM));
    let go = |amount: i128, sym: &str, n: u8| {
        t.lp.try_launch(
            &t.dev,
            &String::from_str(&t.env, "Big Dev"),
            &String::from_str(&t.env, sym),
            &t.xlm.address,
            &0,
            &Bytes::new(&t.env),
            &no_info(&t.env),
            &salt(&t.env, n),
            &amount,
            &0,
        )
    };
    // ~1,400 XLM buys about 5%: 2,000 XLM is over the cap, and nothing is left behind
    assert_eq!(
        go(2_000 * XLM, "BIG", 70).unwrap_err().unwrap(),
        ce(Error::FirstBuyTooLarge)
    );
    assert_eq!(t.lp.count(), 0);
    assert_eq!(t.lp.token_of(&String::from_str(&t.env, "BIG")), None);
    let token = go(1_300 * XLM, "BIG", 71).unwrap().unwrap();
    let held = TokenClient::new(&t.env, &token).balance(&t.dev);
    assert!(held * 10_000 <= SUPPLY * MAX_FIRST_BUY_BPS && held > SUPPLY * 4 / 100);
}

#[test]
fn every_quote_asset_starts_at_3200_dollars() {
    let t = setup();
    let mk = |q: &Address, sym: &str, n: u8| {
        t.lp.launch(
            &t.dev,
            &String::from_str(&t.env, "Q"),
            &String::from_str(&t.env, sym),
            q,
            &0,
            &Bytes::new(&t.env),
            &no_info(&t.env),
            &salt(&t.env, n),
            &0,
            &0,
        )
    };
    let a = mk(&t.usdc.address, "QUSD", 80);
    let b = mk(&t.btc.address, "QBTC", 81);
    // 3,200 USDC, and 3,200 / 95,000 BTC = 0.0336842 BTC
    assert_eq!(t.lp.pool(&a).virtual_reserve, 3_200 * XLM);
    assert_eq!(
        t.lp.pool(&b).virtual_reserve,
        3_200 * XLM * 100_000_000_000_000 / P_BTC
    );
    assert_eq!(t.lp.pool(&a).quote, t.usdc.address);
    // trades and dev fees in the pool's own asset
    let alice = Address::generate(&t.env);
    t.usdc.mint(&alice, &(100 * XLM));
    let got = t.lp.buy(&alice, &a, &(100 * XLM), &0);
    assert!(got > 0);
    assert_eq!(
        TokenClient::new(&t.env, &t.usdc.address).balance(&t.lp.address),
        100 * XLM
    );
    let back = t.lp.sell(&alice, &a, &got, &0);
    assert_eq!(
        TokenClient::new(&t.env, &t.usdc.address).balance(&alice),
        back
    );
    // an asset that is not on the list is refused
    let other = t
        .env
        .register_stellar_asset_contract_v2(Address::generate(&t.env));
    let r = t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Q"),
        &String::from_str(&t.env, "QOTH"),
        &other.address(),
        &0,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, 82),
        &0,
        &0,
    );
    assert_eq!(r.unwrap_err().unwrap(), ce(Error::QuoteNotAllowed));
}

#[test]
fn a_stale_oracle_stops_the_launch() {
    let t = setup();
    t.env
        .ledger()
        .with_mut(|l| l.timestamp += ORACLE_MAX_AGE + 1);
    let r = t.lp.try_launch(
        &t.dev,
        &String::from_str(&t.env, "Q"),
        &String::from_str(&t.env, "STALE"),
        &t.xlm.address,
        &0,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, 90),
        &0,
        &0,
    );
    assert_eq!(r.unwrap_err().unwrap(), ce(Error::OracleUnavailable));
    // a fresh price lets it through
    t.oracle.set_price(&Symbol::new(&t.env, "XLM"), &P_XLM);
    assert!(t
        .lp
        .try_launch(
            &t.dev,
            &String::from_str(&t.env, "Q"),
            &String::from_str(&t.env, "STALE"),
            &t.xlm.address,
            &0,
            &Bytes::new(&t.env),
            &no_info(&t.env),
            &salt(&t.env, 90),
            &0,
            &0
        )
        .is_ok());
}

// ---------------- graduation and the STEQ DEX ----------------

/// Buys until `token` graduates, in a few steps from a few buyers. Returns the buyers.
fn graduate_it(t: &T, token: &Address) -> std::vec::Vec<Address> {
    let v = t.lp.pool(token).virtual_reserve;
    let buyers: std::vec::Vec<Address> = (0..4).map(|_| funded(t, 40_000)).collect();
    let step = v; // about a quarter of the way each time
    let mut i = 0;
    while !t.lp.pool(token).graduated {
        let b = &buyers[i % buyers.len()];
        t.lp.buy(b, token, &core::cmp::min(step, t.xlm.balance(b)), &0);
        i += 1;
        assert!(i < 20);
    }
    buyers
}

#[test]
fn graduation_keeps_the_price_and_burns_the_rest() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let start = t.lp.pool(&token);
    let start_price = (start.virtual_reserve as f64) / (SUPPLY as f64);
    // just below the line nothing moves
    let room = start.virtual_reserve * GRAD_MULT;
    let a = funded(&t, 200_000);
    t.lp.buy(&a, &token, &(room * 99 / 100), &0);
    let before = t.lp.pool(&token);
    assert!(!before.graduated);
    assert!(t.lp.pairs_of(&token).is_empty());
    assert_eq!(
        t.lp.try_create_pair(&a, &token, &t.usdc.address, &1_000_000, &1_000_000)
            .unwrap_err()
            .unwrap(),
        ce(Error::NotGraduated)
    );
    // the buy that crosses the line
    t.lp.buy(&a, &token, &(room / 10), &0);
    let p = t.lp.pool(&token);
    assert!(p.graduated);
    let pr = t.lp.pair(&token, &t.xlm.address);
    let supply = launch_token::Client::new(&t.env, &token).total_supply();
    let burned = SUPPLY - supply;
    assert!(burned > 0);
    // the curve's last tokens: to the pair or burned; curve price == pair price
    let curve_tokens = pr.token_reserve + burned;
    let curve_price = ((p.virtual_reserve + pr.quote_reserve) as f64) / (curve_tokens as f64);
    let pair_price = (pr.quote_reserve as f64) / (pr.token_reserve as f64);
    assert!(
        (pair_price / curve_price - 1.0).abs() < 1e-9,
        "{} {}",
        pair_price,
        curve_price
    );
    // about 16 times the starting price, so about $51,200
    let x = pair_price / start_price;
    assert!(x > 15.8 && x < 16.01, "{}", x);
    // a quarter of the supply was left on the curve: 18.75% to the pair, 6.25% burned
    let pct = |n: i128| (n as f64) * 100.0 / (SUPPLY as f64);
    assert!(
        (pct(pr.token_reserve) - 18.75).abs() < 0.1,
        "{}",
        pct(pr.token_reserve)
    );
    assert!((pct(burned) - 6.25).abs() < 0.1, "{}", pct(burned));
    // nobody owns the base: it can never be taken out
    assert_eq!(pr.locked, pr.shares);
    assert_eq!(t.lp.share(&token, &t.xlm.address, &t.dev), 0);
    assert_eq!(
        t.lp.try_remove_liquidity(&t.dev, &token, &t.xlm.address, &1, &0, &0)
            .unwrap_err()
            .unwrap(),
        ce(Error::NotEnoughShares)
    );
    books_match(&t);
}

#[test]
fn the_cut_buy_keeps_the_slippage_limit() {
    let t = setup();
    let token = launch(&t, 50, 1);
    let v = t.lp.pool(&token).virtual_reserve;
    let a = funded(&t, 300_000);
    let want = 4 * v;
    // the wallet asks quote_buy for the whole amount; the cut buy still meets it
    let q = t.lp.quote_buy(&token, &want);
    assert!(t.lp.quote_used(&token, &want) < want);
    // asking for one token more than the cut buy gives fails: the limit is not scaled down
    assert_eq!(
        t.lp.try_buy(&a, &token, &want, &(q + 1))
            .unwrap_err()
            .unwrap(),
        ce(Error::Slippage)
    );
    let got = t.lp.buy(&a, &token, &want, &q);
    assert_eq!(got, q);
    assert!(t.lp.pool(&token).graduated);
    books_match(&t);
}

#[test]
fn after_graduation_trades_run_on_the_pair_and_everyone_can_sell() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let buyers = graduate_it(&t, &token);
    let pr0 = t.lp.pair(&token, &t.xlm.address);
    let curve_fees = t.lp.pool(&token).dev_fees;
    // buy and sell through the same entry points, and through swap
    let c = funded(&t, 5_000);
    let q = t.lp.quote_buy(&token, &(1_000 * XLM));
    assert_eq!(
        q,
        t.lp.quote_swap(&token, &t.xlm.address, &true, &(1_000 * XLM))
    );
    let got = t.lp.buy(&c, &token, &(1_000 * XLM), &q);
    assert_eq!(got, q);
    let k = |p: &Pair| p.quote_reserve * p.token_reserve;
    let pr1 = t.lp.pair(&token, &t.xlm.address);
    assert!(k(&pr1) > k(&pr0));
    // 1% dev fee on the pair too
    assert_eq!(pr1.dev_fees, 10 * XLM);
    let half = got / 2;
    let qs = t.lp.quote_sell(&token, &half);
    assert_eq!(
        t.lp.try_sell(&c, &token, &half, &(qs + 1))
            .unwrap_err()
            .unwrap(),
        ce(Error::Slippage)
    );
    assert_eq!(t.lp.sell(&c, &token, &half, &qs), qs);
    t.lp.swap(&c, &token, &t.xlm.address, &false, &(got - half), &0);
    // everyone who bought on the curve sells everything on the pair
    for b in buyers.iter() {
        let bal = TokenClient::new(&t.env, &token).balance(b);
        if bal > 0 {
            let before = t.lp.pair(&token, &t.xlm.address);
            t.lp.sell(b, &token, &bal, &0);
            let after = t.lp.pair(&token, &t.xlm.address);
            assert!(k(&after) >= k(&before));
        }
    }
    let pr = t.lp.pair(&token, &t.xlm.address);
    assert!(pr.quote_reserve > 0 && pr.token_reserve > 0);
    // the dev claims curve and pair fees together, in XLM
    let pair_fees = pr.dev_fees;
    assert!(pair_fees > 10 * XLM);
    assert_eq!(t.lp.claim(&token), curve_fees + pair_fees);
    assert_eq!(t.xlm.balance(&t.dev), curve_fees + pair_fees);
    assert_eq!(t.lp.pair(&token, &t.xlm.address).dev_fees, 0);
    assert_eq!(
        t.lp.try_claim(&token).unwrap_err().unwrap(),
        ce(Error::NothingToClaim)
    );
    books_match(&t);
}

#[test]
fn anyone_can_add_liquidity_and_take_out_only_their_own() {
    let t = setup();
    let token = launch(&t, 0, 1);
    let buyers = graduate_it(&t, &token);
    let tk = TokenClient::new(&t.env, &token);
    let xlm = t.xlm.address.clone();
    // alice holds tokens from the curve and adds them with XLM
    let alice = buyers[0].clone();
    t.sac.mint(&alice, &(50_000 * XLM));
    let tokens = tk.balance(&alice) / 2;
    let x0 = t.xlm.balance(&alice);
    let pr0 = t.lp.pair(&token, &xlm);
    let shares =
        t.lp.add_liquidity(&alice, &token, &xlm, &tokens, &(50_000 * XLM), &0);
    assert!(shares > 0);
    assert_eq!(t.lp.share(&token, &xlm, &alice), shares);
    let pr1 = t.lp.pair(&token, &xlm);
    assert_eq!(pr1.shares, pr0.shares + shares);
    assert_eq!(pr1.locked, pr0.locked);
    // added at the pair's ratio: the price did not move
    let price = |p: &Pair| (p.quote_reserve as f64) / (p.token_reserve as f64);
    assert!((price(&pr1) / price(&pr0) - 1.0).abs() < 1e-6);
    let put_xlm = x0 - t.xlm.balance(&alice);
    // min_shares is enforced
    assert_eq!(
        t.lp.try_add_liquidity(&alice, &token, &xlm, &1_000_000, &(1_000 * XLM), &i128::MAX)
            .unwrap_err()
            .unwrap(),
        ce(Error::Slippage)
    );
    // trading makes fees for the liquidity
    let c = funded(&t, 100_000);
    for _ in 0..10 {
        let got = t.lp.buy(&c, &token, &(5_000 * XLM), &0);
        t.lp.sell(&c, &token, &got, &0);
    }
    // bob cannot take alice's shares, alice cannot take more than hers
    let bob = funded(&t, 1);
    assert_eq!(
        t.lp.try_remove_liquidity(&bob, &token, &xlm, &1, &0, &0)
            .unwrap_err()
            .unwrap(),
        ce(Error::NotEnoughShares)
    );
    assert_eq!(
        t.lp.try_remove_liquidity(&alice, &token, &xlm, &(shares + 1), &0, &0)
            .unwrap_err()
            .unwrap(),
        ce(Error::NotEnoughShares)
    );
    let x_before = t.xlm.balance(&alice);
    let tk_before = tk.balance(&alice);
    let (got_t, got_q) = t.lp.remove_liquidity(&alice, &token, &xlm, &shares, &0, &0);
    assert_eq!(tk.balance(&alice) - tk_before, got_t);
    assert_eq!(t.xlm.balance(&alice) - x_before, got_q);
    // valued at the pair price, alice leaves with more than she put in (fees)
    let pr = t.lp.pair(&token, &xlm);
    let value_in = 2.0 * put_xlm as f64;
    let value_out = got_q as f64 + got_t as f64 * price(&pr);
    assert!(value_out > value_in, "{} {}", value_out, value_in);
    assert_eq!(t.lp.share(&token, &xlm, &alice), 0);
    // only the locked base is left, and it is still there
    assert_eq!(pr.shares, pr.locked);
    assert!(pr.quote_reserve > 0 && pr.token_reserve > 0);
    books_match(&t);
}

#[test]
fn more_pairs_can_be_opened_after_graduation() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let buyers = graduate_it(&t, &token);
    let tk = TokenClient::new(&t.env, &token);
    let usdc = t.usdc.address.clone();
    let carol = buyers[1].clone();
    t.usdc.mint(&carol, &(10_000 * XLM));
    let tokens = tk.balance(&carol) / 2;
    // not an allowed quote asset, and not the graduation pair again
    let other = t
        .env
        .register_stellar_asset_contract_v2(Address::generate(&t.env))
        .address();
    assert_eq!(
        t.lp.try_create_pair(&carol, &token, &other, &tokens, &XLM)
            .unwrap_err()
            .unwrap(),
        ce(Error::QuoteNotAllowed)
    );
    assert_eq!(
        t.lp.try_create_pair(&carol, &token, &t.xlm.address, &tokens, &XLM)
            .unwrap_err()
            .unwrap(),
        ce(Error::PairExists)
    );
    assert_eq!(
        t.lp.try_create_pair(&carol, &token, &usdc, &1, &1)
            .unwrap_err()
            .unwrap(),
        ce(Error::TooLittleLiquidity)
    );
    let mine =
        t.lp.create_pair(&carol, &token, &usdc, &tokens, &(2_000 * XLM));
    let pr = t.lp.pair(&token, &usdc);
    assert_eq!(pr.locked, MIN_LIQUIDITY);
    assert_eq!(mine, pr.shares - MIN_LIQUIDITY);
    assert_eq!(
        t.lp.try_create_pair(&carol, &token, &usdc, &tokens, &(2_000 * XLM))
            .unwrap_err()
            .unwrap(),
        ce(Error::PairExists)
    );
    let pairs = t.lp.pairs_of(&token);
    assert_eq!(pairs.len(), 2);
    assert_eq!(pairs.get(0).unwrap().quote, t.xlm.address);
    assert_eq!(pairs.get(1).unwrap().quote, usdc);
    // trade on it; the dev fee is in USDC and claimed per pair
    let d = Address::generate(&t.env);
    t.usdc.mint(&d, &(1_000 * XLM));
    let got = t.lp.swap(&d, &token, &usdc, &true, &(100 * XLM), &0);
    assert!(got > 0);
    assert_eq!(t.lp.pair(&token, &usdc).dev_fees, XLM);
    let ub = TokenClient::new(&t.env, &usdc);
    assert_eq!(t.lp.claim_pair(&token, &usdc), XLM);
    assert_eq!(ub.balance(&t.dev), XLM);
    assert_eq!(
        t.lp.try_claim_pair(&token, &usdc).unwrap_err().unwrap(),
        ce(Error::NothingToClaim)
    );
    // the opener takes out everything they own; MIN_LIQUIDITY stays locked
    t.lp.remove_liquidity(&carol, &token, &usdc, &mine, &0, &0);
    let pr = t.lp.pair(&token, &usdc);
    assert_eq!(pr.shares, MIN_LIQUIDITY);
    assert!(pr.quote_reserve > 0 && pr.token_reserve > 0);
    // the graduation pair did not change
    assert_eq!(
        t.lp.pair(&token, &t.xlm.address).locked,
        t.lp.pair(&token, &t.xlm.address).shares
    );
    books_match(&t);
}

#[test]
fn liquidity_and_claims_need_the_right_signature() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let buyers = graduate_it(&t, &token);
    let xlm = t.xlm.address.clone();
    let alice = buyers[0].clone();
    t.sac.mint(&alice, &(1_000 * XLM));
    let shares = t.lp.add_liquidity(
        &alice,
        &token,
        &xlm,
        &(TokenClient::new(&t.env, &token).balance(&alice) / 4),
        &(1_000 * XLM),
        &0,
    );
    let env = &t.env;
    let mallory = Address::generate(env);
    env.set_auths(&[]);
    // mallory signs, but alice's shares need alice
    env.mock_auths(&[MockAuth {
        address: &mallory,
        invoke: &MockAuthInvoke {
            contract: &t.lp.address,
            fn_name: "remove_liquidity",
            args: (
                alice.clone(),
                token.clone(),
                xlm.clone(),
                shares,
                0i128,
                0i128,
            )
                .into_val(env),
            sub_invokes: &[],
        },
    }]);
    assert!(t
        .lp
        .try_remove_liquidity(&alice, &token, &xlm, &shares, &0, &0)
        .is_err());
    env.mock_auths(&[MockAuth {
        address: &mallory,
        invoke: &MockAuthInvoke {
            contract: &t.lp.address,
            fn_name: "claim_pair",
            args: (token.clone(), xlm.clone()).into_val(env),
            sub_invokes: &[],
        },
    }]);
    assert!(t.lp.try_claim_pair(&token, &xlm).is_err());
    env.mock_all_auths();
    assert_eq!(t.lp.share(&token, &xlm, &alice), shares);
}

#[test]
fn every_quote_asset_graduates_the_same_way() {
    let t = setup();
    t.usdc.mint(&t.dev, &0);
    let token = t.lp.launch(
        &t.dev,
        &String::from_str(&t.env, "Dollar Cat"),
        &String::from_str(&t.env, "DCAT"),
        &t.usdc.address,
        &0,
        &Bytes::new(&t.env),
        &no_info(&t.env),
        &salt(&t.env, 9),
        &0,
        &0,
    );
    let v = t.lp.pool(&token).virtual_reserve;
    assert_eq!(v, 3_200 * XLM); // $3,200 of a $1 asset with 7 decimals
    let a = Address::generate(&t.env);
    t.usdc.mint(&a, &(20_000 * XLM));
    t.lp.buy(&a, &token, &(20_000 * XLM), &0);
    assert!(t.lp.pool(&token).graduated);
    let pr = t.lp.pair(&token, &t.usdc.address);
    // $9,600 of real USDC in the pair, locked
    assert!(pr.quote_reserve >= 9_600 * XLM && pr.quote_reserve <= 9_600 * XLM + 2);
    assert_eq!(
        TokenClient::new(&t.env, &t.usdc.address).balance(&a),
        20_000 * XLM - pr.quote_reserve
    );
    books_match(&t);
}

#[test]
fn random_trading_and_liquidity_through_graduation_keeps_the_books_whole() {
    let t = setup();
    let token = launch(&t, 70, 1);
    let tk = TokenClient::new(&t.env, &token);
    let xlm = t.xlm.address.clone();
    let mut seed: u64 = 99;
    let mut rnd = |m: i128| {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((seed >> 1) as i128) % m
    };
    let traders: std::vec::Vec<Address> = (0..6).map(|_| funded(&t, 100_000)).collect();
    let mut graduated_at = None;
    for step in 0..300 {
        let tr = &traders[(step % 6) as usize];
        let bal = tk.balance(tr);
        let p = t.lp.pool(&token);
        let action = rnd(10);
        if p.graduated && action == 0 && bal > 0 {
            let _ = t.lp.try_add_liquidity(
                tr,
                &token,
                &xlm,
                &(1 + rnd(bal)),
                &(1 + rnd(t.xlm.balance(tr) + 1)),
                &0,
            );
        } else if p.graduated && action == 1 {
            let s = t.lp.share(&token, &xlm, tr);
            if s > 0 {
                t.lp.remove_liquidity(tr, &token, &xlm, &(1 + rnd(s)), &0, &0);
            }
        } else if action < 8 || bal == 0 {
            let amt = 1 + rnd(20_000 * XLM);
            if t.xlm.balance(tr) >= amt {
                t.lp.buy(tr, &token, &amt, &0);
            }
        } else {
            t.lp.sell(tr, &token, &(1 + rnd(bal)), &0);
        }
        if graduated_at.is_none() && t.lp.pool(&token).graduated {
            graduated_at = Some(step);
        }
        books_match(&t);
    }
    assert!(graduated_at.is_some(), "never graduated");
    // everybody takes their liquidity out and sells everything
    for tr in traders.iter() {
        let s = t.lp.share(&token, &xlm, tr);
        if s > 0 {
            t.lp.remove_liquidity(tr, &token, &xlm, &s, &0, &0);
        }
        let bal = tk.balance(tr);
        if bal > 0 {
            t.lp.sell(tr, &token, &bal, &0);
        }
    }
    let pr = t.lp.pair(&token, &xlm);
    assert_eq!(pr.shares, pr.locked);
    assert!(pr.quote_reserve > 0 && pr.token_reserve > 0);
    t.lp.claim(&token);
    books_match(&t);
}

#[test]
fn the_dev_can_redirect_the_fees_once_for_good() {
    let t = setup();
    let token = launch(&t, 100, 1);
    let b = funded(&t, 50_000);
    t.lp.buy(&b, &token, &(1_000 * XLM), &0);
    let before = t.lp.pool(&token).dev_fees;
    let other = Address::generate(&t.env);
    // not to the launchpad, the dev itself or the token
    for bad in [t.lp.address.clone(), t.dev.clone(), token.clone()] {
        assert_eq!(
            t.lp.try_redirect_fees(&token, &bad).unwrap_err().unwrap(),
            ce(Error::BadRecipient)
        );
    }
    // only the dev can redirect
    let env = &t.env;
    let mallory = Address::generate(env);
    env.set_auths(&[]);
    env.mock_auths(&[MockAuth {
        address: &mallory,
        invoke: &MockAuthInvoke {
            contract: &t.lp.address,
            fn_name: "redirect_fees",
            args: (token.clone(), mallory.clone()).into_val(env),
            sub_invokes: &[],
        },
    }]);
    assert!(t.lp.try_redirect_fees(&token, &mallory).is_err());
    env.mock_all_auths();
    t.lp.redirect_fees(&token, &other);
    assert_eq!(t.lp.pool(&token).fee_to, Some(other.clone()));
    assert_eq!(t.lp.pool(&token).dev, t.dev);
    // once only: it can never be changed again, not even back to the dev
    assert_eq!(
        t.lp.try_redirect_fees(&token, &mallory)
            .unwrap_err()
            .unwrap(),
        ce(Error::FeesAlreadyRedirected)
    );
    // fees earned before and after the redirect go to the new wallet, whoever presses claim
    t.lp.buy(&b, &token, &(1_000 * XLM), &0);
    let owed = t.lp.pool(&token).dev_fees;
    assert_eq!(owed, before + 10 * XLM);
    let dev_before = t.xlm.balance(&t.dev);
    env.set_auths(&[]);
    assert_eq!(t.lp.claim(&token), owed); // no signature needed: the money can only go to `other`
    env.mock_all_auths();
    assert_eq!(t.xlm.balance(&other), owed);
    assert_eq!(t.xlm.balance(&t.dev), dev_before);
    assert_eq!(
        t.lp.try_claim(&token).unwrap_err().unwrap(),
        ce(Error::NothingToClaim)
    );
    // after graduation the pair's fees go there too, and so do other pairs' fees
    let buyers = graduate_it(&t, &token);
    let c = funded(&t, 5_000);
    t.lp.buy(&c, &token, &(1_000 * XLM), &0);
    let owed2 = t.lp.pool(&token).dev_fees + t.lp.pair(&token, &t.xlm.address).dev_fees;
    assert_eq!(t.lp.claim(&token), owed2);
    assert_eq!(t.xlm.balance(&other), owed + owed2);
    let usdc = t.usdc.address.clone();
    t.usdc.mint(&buyers[0], &(5_000 * XLM));
    let tokens = TokenClient::new(&t.env, &token).balance(&buyers[0]) / 2;
    t.lp.create_pair(&buyers[0], &token, &usdc, &tokens, &(2_000 * XLM));
    t.usdc.mint(&c, &(500 * XLM));
    t.lp.swap(&c, &token, &usdc, &true, &(100 * XLM), &0);
    env.set_auths(&[]);
    assert_eq!(t.lp.claim_pair(&token, &usdc), XLM);
    env.mock_all_auths();
    assert_eq!(TokenClient::new(&t.env, &usdc).balance(&other), XLM);
    books_match(&t);
}
