//! The part of Circle's CCTP v2 interface the vault calls.

use soroban_sdk::{contractclient, Address, Bytes, BytesN, Env};

/// Stellar burns are only attested once finalized.
pub const STANDARD_FINALITY: u32 = 2000;

/// Asks Circle's forwarding service to submit the destination mint.
const FORWARD_HOOK: [u8; 32] = *b"cctp-forward\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0";

pub fn forward_hook(env: &Env) -> Bytes {
    Bytes::from_array(env, &FORWARD_HOOK)
}

/// Leaves the destination mint open to any caller, so delivery never depends on one relayer.
pub fn any_caller(env: &Env) -> BytesN<32> {
    BytesN::from_array(env, &[0; 32])
}

#[allow(dead_code)]
#[contractclient(name = "MessengerClient")]
pub trait TokenMessenger {
    fn deposit_for_burn(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
    );
    fn deposit_for_burn_with_hook(
        env: Env,
        caller: Address,
        amount: i128,
        destination_domain: u32,
        mint_recipient: BytesN<32>,
        burn_token: Address,
        destination_caller: BytesN<32>,
        max_fee: i128,
        min_finality_threshold: u32,
        hook_data: Bytes,
    );
}
