use crate::{Collection, CollectionClient};
use soroban_sdk::{
    testutils::{Address as _, MockAuth, MockAuthInvoke},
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
