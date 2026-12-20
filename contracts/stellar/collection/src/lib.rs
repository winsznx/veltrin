#![no_std]
//! A receiving address for one invoice. It holds whatever arrives and can only
//! hand it to the vault that deployed it.

use soroban_sdk::{contract, contractimpl, contracttype, token::TokenClient, Address, Env};

#[contracttype]
enum DataKey {
    Vault,
}

#[contract]
pub struct Collection;

#[contractimpl]
impl Collection {
    pub fn __constructor(env: Env, vault: Address) {
        env.storage().instance().set(&DataKey::Vault, &vault);
    }

    pub fn vault(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Vault).unwrap()
    }

    /// Moves the full balance of `asset` to the vault and returns the amount moved.
    pub fn sweep(env: Env, asset: Address) -> i128 {
        let vault = Self::vault(env.clone());
        vault.require_auth();

        let collection = env.current_contract_address();
        let token = TokenClient::new(&env, &asset);
        let amount = token.balance(&collection);
        if amount > 0 {
            token.transfer(&collection, &vault, &amount);
        }
        amount
    }
}

#[cfg(test)]
mod test;
