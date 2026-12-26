extern crate std;
use super::*;
use soroban_sdk::{
    testutils::{Address as _, AuthorizedFunction},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal, String, Symbol,
};

mod nft {
    soroban_sdk::contractimport!(file = "../../wasm/steq_demo_nft.wasm");
}

fn ce(e: Error) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(e as u32)
}

struct T {
    env: Env,
    m: MarketplaceClient<'static>,
    nft: nft::Client<'static>,
    xlm: TokenClient<'static>,
    seller: Address,
    buyer: Address,
}

fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths();
    let nft_id = env.register(
        nft::WASM,
        (
            String::from_str(&env, "STEQ Genesis"),
            String::from_str(&env, "STEQ"),
            1u32,
            u32::MAX,
        ),
    );
    let m_id = env.register(Marketplace, ());
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    let seller = Address::generate(&env);
    let buyer = Address::generate(&env);
    StellarAssetClient::new(&env, &sac.address()).mint(&buyer, &1_000_0000000);
    let nft = nft::Client::new(&env, &nft_id);
    nft.mint(&seller);
    nft.mint(&seller);
    T {
        m: MarketplaceClient::new(&env, &m_id),
        xlm: TokenClient::new(&env, &sac.address()),
        nft,
        seller,
        buyer,
        env,
    }
}

#[test]
fn list_escrows_and_buy_pays_seller_in_full() {
    let t = setup();
    let id =
        t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &25_0000000);
    assert_eq!(t.nft.owner_of(&0), t.m.address);
    assert_eq!(t.m.count(), 1);
    let page = t.m.listings(&0, &10);
    assert_eq!(page.len(), 1);
    assert_eq!(page.get(0).unwrap().price, 25_0000000);

    t.m.buy(&t.buyer, &id, &t.xlm.address, &25_0000000);
    assert_eq!(t.nft.owner_of(&0), t.buyer);
    assert_eq!(t.xlm.balance(&t.seller), 25_0000000);
    assert_eq!(t.xlm.balance(&t.buyer), 975_0000000);
    assert_eq!(t.xlm.balance(&t.m.address), 0);
    assert_eq!(t.m.count(), 0);
    assert_eq!(t.m.get_listing(&id), None);
    let s = t.m.stats(&t.nft.address);
    assert_eq!(s.sales, 1);
    assert_eq!(s.volume.get(t.xlm.address.clone()), Some(25_0000000));
}

#[test]
fn list_needs_the_sellers_auth_for_the_nft_transfer_too() {
    let t = setup();
    t.m.list(&t.seller, &t.nft.address, &1, &t.xlm.address, &5);
    let auths = t.env.auths();
    assert_eq!(auths.len(), 1);
    let (who, inv) = &auths[0];
    assert_eq!(who, &t.seller);
    assert_eq!(
        inv.function,
        AuthorizedFunction::Contract((
            t.m.address.clone(),
            Symbol::new(&t.env, "list"),
            (
                t.seller.clone(),
                t.nft.address.clone(),
                1u32,
                t.xlm.address.clone(),
                5i128
            )
                .into_val(&t.env)
        ))
    );
    // the seller's single signature also covers moving the NFT into escrow
    assert_eq!(inv.sub_invocations.len(), 1);
}

#[test]
fn buy_at_a_different_price_or_token_is_refused() {
    let t = setup();
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    assert_eq!(
        t.m.try_buy(&t.buyer, &id, &t.xlm.address, &9),
        Err(Ok(ce(Error::PriceChanged)))
    );
    let other = Address::generate(&t.env);
    assert_eq!(
        t.m.try_buy(&t.buyer, &id, &other, &10),
        Err(Ok(ce(Error::PriceChanged)))
    );
    // the seller raises the price: a buyer who agreed to the old one is refused
    t.m.set_price(&id, &20);
    assert_eq!(
        t.m.try_buy(&t.buyer, &id, &t.xlm.address, &10),
        Err(Ok(ce(Error::PriceChanged)))
    );
    t.m.buy(&t.buyer, &id, &t.xlm.address, &20);
    assert_eq!(t.xlm.balance(&t.seller), 20);
}

#[test]
fn cancel_returns_the_nft_and_only_the_seller_signs_it() {
    let t = setup();
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    t.m.cancel(&id);
    let auths = t.env.auths();
    assert_eq!(auths[0].0, t.seller);
    assert_eq!(t.nft.owner_of(&0), t.seller);
    assert_eq!(t.m.count(), 0);
    assert_eq!(
        t.m.try_buy(&t.buyer, &id, &t.xlm.address, &10),
        Err(Ok(ce(Error::NotFound)))
    );
}

#[test]
fn set_price_is_signed_by_the_seller() {
    let t = setup();
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    t.m.set_price(&id, &7);
    assert_eq!(t.env.auths()[0].0, t.seller);
    assert_eq!(t.m.get_listing(&id).unwrap().price, 7);
    assert_eq!(t.m.try_set_price(&id, &0), Err(Ok(ce(Error::BadPrice))));
}

#[test]
fn bad_prices_and_own_listings_are_refused() {
    let t = setup();
    assert_eq!(
        t.m.try_list(&t.seller, &t.nft.address, &0, &t.xlm.address, &0),
        Err(Ok(ce(Error::BadPrice)))
    );
    assert_eq!(
        t.m.try_list(&t.seller, &t.nft.address, &0, &t.xlm.address, &-5),
        Err(Ok(ce(Error::BadPrice)))
    );
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    assert_eq!(
        t.m.try_buy(&t.seller, &id, &t.xlm.address, &10),
        Err(Ok(ce(Error::OwnListing)))
    );
}

#[test]
fn listing_someone_elses_nft_fails() {
    let t = setup();
    // token 0 belongs to the seller; the buyer cannot list it
    assert!(t
        .m
        .try_list(&t.buyer, &t.nft.address, &0, &t.xlm.address, &10)
        .is_err());
    assert_eq!(t.nft.owner_of(&0), t.seller);
}

#[test]
fn listings_page_and_stay_dense_after_removals() {
    let t = setup();
    for _ in 0..3 {
        t.nft.mint(&t.seller);
    }
    let mut ids = std::vec::Vec::new();
    for tok in 0..5u32 {
        ids.push(t.m.list(
            &t.seller,
            &t.nft.address,
            &tok,
            &t.xlm.address,
            &(tok as i128 + 1),
        ));
    }
    t.m.cancel(&ids[1]);
    assert_eq!(t.m.count(), 4);
    let p1 = t.m.listings(&0, &2);
    let p2 = t.m.listings(&2, &2);
    assert_eq!(p1.len(), 2);
    assert_eq!(p2.len(), 2);
    // the last listing (token 4) moved into the freed position
    let toks: std::vec::Vec<u32> = p1.iter().chain(p2.iter()).map(|l| l.token_id).collect();
    assert_eq!(toks, std::vec![0, 4, 2, 3]);
    assert_eq!(t.m.listings(&10, &5).len(), 0);
    assert_eq!(t.m.count_of(&t.nft.address), 4);
}

/// A second collection anyone can deploy, standing in for spam.
fn junk(t: &T) -> nft::Client<'static> {
    let id = t.env.register(
        nft::WASM,
        (
            String::from_str(&t.env, "Junk"),
            String::from_str(&t.env, "JUNK"),
            0u32,
            u32::MAX,
        ),
    );
    nft::Client::new(&t.env, &id)
}

#[test]
fn no_cap_and_spam_cannot_hide_another_collection() {
    let t = setup();
    t.env.cost_estimate().budget().reset_unlimited();
    let spam = junk(&t);
    let spammer = Address::generate(&t.env);
    // more than the old 300 limit, across several index pages
    for i in 0..320u32 {
        spam.mint(&spammer);
        t.m.list(&spammer, &spam.address, &i, &t.xlm.address, &1);
    }
    // a real listing still goes through, and its collection index holds only it
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &25);
    assert_eq!(t.m.count(), 321);
    assert_eq!(t.m.count_of(&spam.address), 320);
    assert_eq!(t.m.count_of(&t.nft.address), 1);
    let mine = t.m.listings_of(&t.nft.address, &0, &100);
    assert_eq!(mine.len(), 1);
    assert_eq!(mine.get(0).unwrap().id, id);
    t.m.buy(&t.buyer, &id, &t.xlm.address, &25);
    assert_eq!(t.m.count_of(&t.nft.address), 0);
    assert_eq!(t.m.count(), 320);
}

#[test]
fn removals_across_pages_keep_every_listing_exactly_once() {
    let t = setup();
    t.env.cost_estimate().budget().reset_unlimited();
    let spam = junk(&t);
    let s = Address::generate(&t.env);
    let mut ids = std::vec::Vec::new();
    for i in 0..230u32 {
        spam.mint(&s);
        ids.push(t.m.list(&s, &spam.address, &i, &t.xlm.address, &(i as i128 + 1)));
    }
    // cancel from the first, middle and last pages, including the very last listing
    let gone: std::vec::Vec<u64> =
        std::vec![ids[0], ids[57], ids[99], ids[100], ids[150], ids[229], ids[228]];
    for g in &gone {
        t.m.cancel(g);
    }
    let mut seen = std::vec::Vec::new();
    let n = t.m.count();
    assert_eq!(n, 230 - gone.len() as u32);
    let mut start = 0;
    while start < n {
        for l in t.m.listings(&start, &100).iter() {
            seen.push(l.id);
        }
        start += 100;
    }
    seen.sort();
    let mut expect: std::vec::Vec<u64> =
        ids.iter().copied().filter(|i| !gone.contains(i)).collect();
    expect.sort();
    assert_eq!(seen, expect);
    // and the same through the collection index
    let mut seen2 = std::vec::Vec::new();
    let mut start = 0;
    while start < n {
        for l in t.m.listings_of(&spam.address, &start, &100).iter() {
            seen2.push(l.id);
        }
        start += 100;
    }
    seen2.sort();
    assert_eq!(seen2, expect);
    // empty the market completely; the index shrinks back to nothing
    for i in expect {
        t.m.cancel(&i);
    }
    assert_eq!(t.m.count(), 0);
    assert_eq!(t.m.listings(&0, &100).len(), 0);
}

#[test]
fn nothing_moves_without_the_right_signature() {
    let t = setup();
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    t.env.set_auths(&[]);
    assert!(t.m.try_buy(&t.buyer, &id, &t.xlm.address, &10).is_err());
    assert!(t.m.try_cancel(&id).is_err());
    assert!(t.m.try_set_price(&id, &1).is_err());
    assert_eq!(t.nft.owner_of(&0), t.m.address);
    assert_eq!(t.xlm.balance(&t.buyer), 1_000_0000000);
}
