//! The owner's income rule and the arithmetic that applies it.

use soroban_sdk::contracttype;

const BASIS_POINTS: i128 = 10_000;

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Rule {
    pub repay_bps: u32,
    pub reserve_bps: u32,
    /// Most that one invoice may repay in total, in the settlement asset's smallest unit.
    pub max_repay: i128,
}

/// How one receipt is divided. The three parts always sum to the amount received.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Split {
    pub repaid: i128,
    pub reserved: i128,
    pub released: i128,
}

impl Rule {
    pub fn is_valid(&self) -> bool {
        let total = i128::from(self.repay_bps) + i128::from(self.reserve_bps);
        total <= BASIS_POINTS && self.max_repay >= 0
    }

    /// Divides `received` given the vault's `debt` and what this invoice has `repaid_before`.
    pub fn split(&self, received: i128, debt: i128, repaid_before: i128) -> Split {
        let cap_left = (self.max_repay - repaid_before).max(0);
        let repaid = share(received, self.repay_bps).min(cap_left).min(debt);
        let reserved = share(received, self.reserve_bps);
        Split {
            repaid,
            reserved,
            released: received - repaid - reserved,
        }
    }
}

fn share(amount: i128, bps: u32) -> i128 {
    amount * i128::from(bps) / BASIS_POINTS
}
