use crate::{Collection, CollectionClient};
use soroban_sdk::{
    testutils::{storage::Instance as _, Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    Address, Env, IntoVal,
};

fn setup(env: &Env) -> (Address, Address, CollectionClient<'_>) {
    let vault = Address::generate(env);
    let asset = env
        .register_stellar_asset_contract_v2(Address::generate(env))
        .address();
    let id = env.register(Collection, (vault.clone(),));
    StellarAssetClient::new(env, &asset)
        .mock_all_auths()
        .mint(&id, &250);
    (vault, asset, CollectionClient::new(env, &id))
}

#[test]
fn sweep_moves_the_full_balance_to_the_vault() {
    let env = Env::default();
    let (vault, asset, collection) = setup(&env);

    let swept = collection
        .mock_auths(&[MockAuth {
            address: &vault,
            invoke: &MockAuthInvoke {
                contract: &collection.address,
                fn_name: "sweep",
                args: (asset.clone(),).into_val(&env),
                sub_invokes: &[],
            },
        }])
        .sweep(&asset);

    let token = TokenClient::new(&env, &asset);
    assert_eq!(swept, 250);
    assert_eq!(token.balance(&vault), 250);
    assert_eq!(token.balance(&collection.address), 0);
}

#[test]
fn only_the_vault_can_sweep() {
    let env = Env::default();
    let (_, asset, collection) = setup(&env);

    assert!(collection.try_sweep(&asset).is_err());
    assert_eq!(
        TokenClient::new(&env, &asset).balance(&collection.address),
        250
    );
}

#[test]
fn sweeping_nothing_moves_nothing() {
    let env = Env::default();
    env.mock_all_auths();
    let (vault, asset, collection) = setup(&env);
    collection.sweep(&asset);

    assert_eq!(collection.sweep(&asset), 0);
    assert_eq!(TokenClient::new(&env, &asset).balance(&vault), 250);
}

#[test]
fn a_collection_keeps_its_own_instance_alive() {
    let env = Env::default();
    env.mock_all_auths();
    let (_, asset, collection) = setup(&env);
    let ttl = || env.as_contract(&collection.address, || env.storage().instance().get_ttl());
    assert!(ttl() >= 90 * 17_280 - 1);

    env.ledger()
        .with_mut(|ledger| ledger.sequence_number += 70 * 17_280);
    collection.sweep(&asset);
    assert!(ttl() >= 90 * 17_280 - 1);
}
