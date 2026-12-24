//! The part of the Soroswap router interface the vault calls to sell collateral.

use soroban_sdk::{contractclient, contracttype, Address, Env, Vec};

/// Collateral the owner sells for settlement cash, and the least cash they accept for it.
#[contracttype]
#[derive(Clone)]
pub struct Sale {
    pub asset: Address,
    pub amount: i128,
    pub min_out: i128,
}

#[allow(dead_code)]
#[contractclient(name = "RouterClient")]
pub trait Router {
    fn swap_exact_tokens_for_tokens(
        env: Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128>;
    fn router_pair_for(env: Env, token_a: Address, token_b: Address) -> Address;
}
