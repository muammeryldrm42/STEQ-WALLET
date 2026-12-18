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
        (String::from_str(&env, "STEQ Genesis"), String::from_str(&env, "STEQ"), 1u32, u32::MAX),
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
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &25_0000000);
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
        AuthorizedFunction::Contract((t.m.address.clone(), Symbol::new(&t.env, "list"), (t.seller.clone(), t.nft.address.clone(), 1u32, t.xlm.address.clone(), 5i128).into_val(&t.env)))
    );
    // the seller's single signature also covers moving the NFT into escrow
    assert_eq!(inv.sub_invocations.len(), 1);
}

#[test]
fn buy_at_a_different_price_or_token_is_refused() {
    let t = setup();
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    assert_eq!(t.m.try_buy(&t.buyer, &id, &t.xlm.address, &9), Err(Ok(ce(Error::PriceChanged))));
    let other = Address::generate(&t.env);
    assert_eq!(t.m.try_buy(&t.buyer, &id, &other, &10), Err(Ok(ce(Error::PriceChanged))));
    // the seller raises the price: a buyer who agreed to the old one is refused
    t.m.set_price(&id, &20);
    assert_eq!(t.m.try_buy(&t.buyer, &id, &t.xlm.address, &10), Err(Ok(ce(Error::PriceChanged))));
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
    assert_eq!(t.m.try_buy(&t.buyer, &id, &t.xlm.address, &10), Err(Ok(ce(Error::NotFound))));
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
    assert_eq!(t.m.try_list(&t.seller, &t.nft.address, &0, &t.xlm.address, &0), Err(Ok(ce(Error::BadPrice))));
    assert_eq!(t.m.try_list(&t.seller, &t.nft.address, &0, &t.xlm.address, &-5), Err(Ok(ce(Error::BadPrice))));
    let id = t.m.list(&t.seller, &t.nft.address, &0, &t.xlm.address, &10);
    assert_eq!(t.m.try_buy(&t.seller, &id, &t.xlm.address, &10), Err(Ok(ce(Error::OwnListing))));
}

#[test]
fn listing_someone_elses_nft_fails() {
    let t = setup();
    // token 0 belongs to the seller; the buyer cannot list it
    assert!(t.m.try_list(&t.buyer, &t.nft.address, &0, &t.xlm.address, &10).is_err());
    assert_eq!(t.nft.owner_of(&0), t.seller);
}

#[test]
fn listings_page_and_keep_order() {
    let t = setup();
    for _ in 0..3 {
        t.nft.mint(&t.seller);
    }
    let mut ids = std::vec::Vec::new();
    for tok in 0..5u32 {
        ids.push(t.m.list(&t.seller, &t.nft.address, &tok, &t.xlm.address, &(tok as i128 + 1)));
    }
    t.m.cancel(&ids[1]);
    assert_eq!(t.m.count(), 4);
    let p1 = t.m.listings(&0, &2);
    let p2 = t.m.listings(&2, &2);
    assert_eq!(p1.len(), 2);
    assert_eq!(p2.len(), 2);
    assert_eq!(p1.get(0).unwrap().token_id, 0);
    assert_eq!(p1.get(1).unwrap().token_id, 2);
    assert_eq!(p2.get(1).unwrap().token_id, 4);
    assert_eq!(t.m.listings(&10, &5).len(), 0);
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
