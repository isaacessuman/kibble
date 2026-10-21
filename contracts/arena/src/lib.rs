//! Kibble arena. Placeholder; duels, jobs and sales land on build day 7.
use near_sdk::{near, PanicOnDefault};

#[derive(PanicOnDefault)]
#[near(contract_state)]
pub struct Contract {}

#[near]
impl Contract {
    #[init]
    pub fn new() -> Self {
        Self {}
    }
}
