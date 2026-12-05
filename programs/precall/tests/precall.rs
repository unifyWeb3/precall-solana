//! LiteSVM integration tests against the built program (target/deploy/precall.so) and real
//! pm-AMM GroupMarket accounts cloned from devnet (tests/fixtures/, see scripts/clone-fixtures.ts).
use std::path::PathBuf;

use anchor_lang::{
    prelude::{Clock, Pubkey},
    solana_program::{
        bpf_loader_upgradeable,
        instruction::{AccountMeta, Instruction},
        program_option::COption,
        program_pack::Pack,
        system_program,
    },
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token;
use base64::Engine;
use litesvm::LiteSVM;
use precall::{
    errors::PrecallError,
    instructions::{ConfigParams, PublishCallArgs},
    math::commitment,
    pm_amm_layout::{decode_group, GROUP_LEN},
    state::*,
};
use solana_account::Account;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

const PM_AMM: Pubkey = anchor_lang::prelude::pubkey!("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const DECIMALS: u8 = 6;
const KICKOFF: i64 = 1_900_000_000;
const SETTLE_DELAY: i64 = 600;
const REVEAL_WINDOW: i64 = 6 * 3600;
const POST_LOCK: i64 = 2 * 3600;
const MIN_BOND: u64 = 1_000_000;
const PENALTY_BPS: u16 = 5_000;
const CAP_BPS: u16 = 10_000;

// ---------- fixtures ----------

fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures")
}

/// Reads a `solana account --output json` file: (pubkey, owner, data).
fn load_fixture(name: &str) -> (Pubkey, Pubkey, Vec<u8>) {
    let raw = std::fs::read_to_string(fixtures_dir().join(name)).expect("fixture");
    let v: serde_json::Value = serde_json::from_str(&raw).expect("json");
    let pk: Pubkey = v["pubkey"].as_str().unwrap().parse().unwrap();
    let owner: Pubkey = v["account"]["owner"].as_str().unwrap().parse().unwrap();
    let b64 = v["account"]["data"][0].as_str().unwrap();
    let data = base64::engine::general_purpose::STANDARD.decode(b64).unwrap();
    (pk, owner, data)
}

/// Patch a cloned GroupMarket: offsets from src/pm_amm_layout.rs.
fn patch_group(data: &mut [u8], authority: &Pubkey, end_ts: i64, resolved: bool, winning: u8) {
    data[8..40].copy_from_slice(authority.as_ref());
    data[56..64].copy_from_slice(&end_ts.to_le_bytes());
    data[1089] = resolved as u8;
    data[1090] = winning;
}

// ---------- harness ----------

struct H {
    svm: LiteSVM,
    upgrade: Keypair,
    admin: Keypair,
    resolver: Keypair,
    relayer: Keypair,
    desk_kp: Keypair,
    mint: Pubkey,
    config: Pubkey,
}

fn pid() -> Pubkey {
    precall::id()
}

fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &pid()).0
}

fn ata_like(owner: &Pubkey, mint: &Pubkey) -> Pubkey {
    // Deterministic per (owner, mint) address for test token accounts.
    Pubkey::find_program_address(&[b"test-token", owner.as_ref(), mint.as_ref()], &system_program::ID).0
}

impl H {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/deploy/precall.so");
        let bytes = std::fs::read(&so).expect("build the program first: anchor build");
        svm.add_program(pid(), &bytes).unwrap();

        let upgrade = Keypair::new();
        // LiteSVM deploys with no upgrade authority; set ours in ProgramData (bincode:
        // u32 tag, u64 slot, Option<Pubkey> = 1 byte tag + 32 bytes).
        let pd = Pubkey::find_program_address(&[pid().as_ref()], &bpf_loader_upgradeable::ID).0;
        let mut acc = svm.get_account(&pd).unwrap();
        acc.data[12] = 1;
        acc.data[13..45].copy_from_slice(upgrade.pubkey().as_ref());
        svm.set_account(pd, acc).unwrap();

        let mut h = H {
            svm,
            upgrade,
            admin: Keypair::new(),
            resolver: Keypair::new(),
            relayer: Keypair::new(),
            desk_kp: Keypair::new(),
            mint: Pubkey::new_unique(),
            config: pda(&[CONFIG_SEED]),
        };
        for k in [&h.upgrade, &h.admin, &h.resolver, &h.relayer, &h.desk_kp] {
            h.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        }
        h.create_mint();
        h.set_time(KICKOFF - 86_400);
        h
    }

    fn create_mint(&mut self) {
        let mut data = vec![0u8; spl_token::state::Mint::LEN];
        spl_token::state::Mint {
            mint_authority: COption::None,
            supply: u64::MAX / 2,
            decimals: DECIMALS,
            is_initialized: true,
            freeze_authority: COption::None,
        }
        .pack_into_slice(&mut data);
        self.svm
            .set_account(
                self.mint,
                Account { lamports: 1_000_000_000, data, owner: spl_token::ID, executable: false, rent_epoch: 0 },
            )
            .unwrap();
    }

    /// Creates (or overwrites) a token account for `owner` holding `amount`.
    fn fund_token(&mut self, owner: &Pubkey, amount: u64) -> Pubkey {
        let addr = ata_like(owner, &self.mint);
        let mut data = vec![0u8; spl_token::state::Account::LEN];
        spl_token::state::Account {
            mint: self.mint,
            owner: *owner,
            amount,
            delegate: COption::None,
            state: spl_token::state::AccountState::Initialized,
            is_native: COption::None,
            delegated_amount: 0,
            close_authority: COption::None,
        }
        .pack_into_slice(&mut data);
        self.svm
            .set_account(addr, Account { lamports: 10_000_000, data, owner: spl_token::ID, executable: false, rent_epoch: 0 })
            .unwrap();
        addr
    }

    fn token_balance(&self, addr: &Pubkey) -> u64 {
        let acc = self.svm.get_account(addr).unwrap();
        spl_token::state::Account::unpack(&acc.data).unwrap().amount
    }

    fn set_time(&mut self, ts: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = ts;
        c.slot += 1;
        self.svm.set_sysvar(&c);
        self.svm.expire_blockhash();
    }

    fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<(), String> {
        let payer = signers[0].pubkey();
        let bh = self.svm.latest_blockhash();
        let msg = Message::new_with_blockhash(&[ix], Some(&payer), &bh);
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), signers).unwrap();
        let r = self.svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{:?}", e.err));
        self.svm.expire_blockhash();
        r
    }

    fn params(&self) -> ConfigParams {
        ConfigParams {
            admin: self.admin.pubkey(),
            resolver: self.resolver.pubkey(),
            relayer: self.relayer.pubkey(),
            pm_amm_program: PM_AMM,
            settlement_delay_secs: SETTLE_DELAY,
            reveal_window_secs: REVEAL_WINDOW,
            min_post_lock_trading_secs: POST_LOCK,
            min_bond: MIN_BOND,
            penalty_bps: PENALTY_BPS,
            payout_cap_bps: CAP_BPS,
        }
    }

    fn insurance(&self) -> Pubkey {
        pda(&[INSURANCE_SEED])
    }

    fn init_config_ix(&self, signer: &Pubkey) -> Instruction {
        self.init_config_ix_with(signer, self.params())
    }

    fn init_config_ix_with(&self, signer: &Pubkey, params: ConfigParams) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::InitConfig { params }.data(),
            precall::accounts::InitConfig {
                upgrade_authority: *signer,
                config: self.config,
                insurance_vault: self.insurance(),
                usdc_mint: self.mint,
                program: pid(),
                program_data: Pubkey::find_program_address(&[pid().as_ref()], &bpf_loader_upgradeable::ID).0,
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn init_config(&mut self) {
        let ix = self.init_config_ix(&self.upgrade.pubkey());
        let up = self.upgrade.insecure_clone();
        self.send(ix, &[&up]).unwrap();
    }

    fn init_desk_ix(authority: &Pubkey, config: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::InitDesk { name: *b"tactical\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0" }.data(),
            precall::accounts::InitDesk {
                authority: *authority,
                config: *config,
                desk: pda(&[DESK_SEED, authority.as_ref()]),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn desk(&self) -> Pubkey {
        pda(&[DESK_SEED, self.desk_kp.pubkey().as_ref()])
    }

    /// Installs a pm-AMM group cloned from devnet, patched to the given state.
    fn install_group(&mut self, authority: &Pubkey, end_ts: i64) -> Pubkey {
        let (_, owner, mut data) = load_fixture("group-open3.json");
        assert_eq!(owner, PM_AMM);
        patch_group(&mut data, authority, end_ts, false, 255);
        let key = Pubkey::new_unique();
        self.svm
            .set_account(key, Account { lamports: 10_000_000, data, owner: PM_AMM, executable: false, rent_epoch: 0 })
            .unwrap();
        key
    }

    fn resolve_group(&mut self, group: &Pubkey, winning: u8) {
        let mut acc = self.svm.get_account(group).unwrap();
        acc.data[1089] = 1;
        acc.data[1090] = winning;
        self.svm.set_account(*group, acc).unwrap();
    }

    fn call_pda(&self, group: &Pubkey) -> Pubkey {
        pda(&[CALL_SEED, self.desk().as_ref(), group.as_ref()])
    }

    fn vault_pda(call: &Pubkey) -> Pubkey {
        pda(&[VAULT_SEED, call.as_ref()])
    }

    fn publish_ix(&self, group: &Pubkey, args: PublishCallArgs, authority_token: Pubkey) -> Instruction {
        let call = self.call_pda(group);
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::PublishCall { args }.data(),
            precall::accounts::PublishCall {
                authority: self.desk_kp.pubkey(),
                config: self.config,
                desk: self.desk(),
                market_group: *group,
                call,
                vault: Self::vault_pda(&call),
                usdc_mint: self.mint,
                authority_token,
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn unlock_ix(&self, call: &Pubkey, payer: &Pubkey, beneficiary: &Pubkey, via_relayer: bool) -> Instruction {
        let data = if via_relayer {
            precall::instruction::UnlockFor {}.data()
        } else {
            precall::instruction::Unlock {}.data()
        };
        Instruction::new_with_bytes(
            pid(),
            &data,
            precall::accounts::UnlockCall {
                payer: *payer,
                beneficiary: *beneficiary,
                config: self.config,
                desk: self.desk(),
                call: *call,
                unlock: pda(&[UNLOCK_SEED, call.as_ref(), beneficiary.as_ref()]),
                vault: Self::vault_pda(call),
                usdc_mint: self.mint,
                payer_token: ata_like(payer, &self.mint),
                token_program: spl_token::ID,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        )
    }

    fn reveal_ix(&self, call: &Pubkey, outcome: u8, salt: [u8; 32], reasoning: [u8; 32]) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::Reveal { outcome, salt, reasoning_sha256: reasoning }.data(),
            precall::accounts::Reveal { authority: self.desk_kp.pubkey(), desk: self.desk(), call: *call }
                .to_account_metas(None),
        )
    }

    fn observe_ix(&self, call: &Pubkey, group: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::ObserveResolution {}.data(),
            precall::accounts::ObserveResolution { config: self.config, call: *call, market_group: *group }
                .to_account_metas(None),
        )
    }

    fn settle_ix(&self, call: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::Settle {}.data(),
            precall::accounts::Settle {
                config: self.config,
                desk: self.desk(),
                call: *call,
                vault: Self::vault_pda(call),
                insurance_vault: self.insurance(),
                usdc_mint: self.mint,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn claim_desk_ix(&self, call: &Pubkey, destination: Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::ClaimDesk {}.data(),
            precall::accounts::ClaimDesk {
                desk: self.desk(),
                call: *call,
                vault: Self::vault_pda(call),
                usdc_mint: self.mint,
                destination,
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn claim_unlocker_ix(&self, call: &Pubkey, beneficiary: &Pubkey, rent_receiver: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::ClaimUnlocker {}.data(),
            precall::accounts::ClaimUnlocker {
                config: self.config,
                call: *call,
                unlock: pda(&[UNLOCK_SEED, call.as_ref(), beneficiary.as_ref()]),
                rent_receiver: *rent_receiver,
                vault: Self::vault_pda(call),
                usdc_mint: self.mint,
                destination: ata_like(beneficiary, &self.mint),
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn close_call_ix(&self, call: &Pubkey) -> Instruction {
        Instruction::new_with_bytes(
            pid(),
            &precall::instruction::CloseCall {}.data(),
            precall::accounts::CloseCall {
                desk: self.desk(),
                desk_authority: self.desk_kp.pubkey(),
                call: *call,
                vault: Self::vault_pda(call),
                token_program: spl_token::ID,
            }
            .to_account_metas(None),
        )
    }

    fn call_state(&self, call: &Pubkey) -> Call {
        let acc = self.svm.get_account(call).unwrap();
        Call::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    fn desk_state(&self) -> Desk {
        let acc = self.svm.get_account(&self.desk()).unwrap();
        Desk::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }
}

fn code(e: PrecallError) -> String {
    format!("Custom({})", u32::from(e))
}

fn expect_err(r: Result<(), String>, e: PrecallError) {
    let err = r.expect_err("expected failure");
    assert!(err.contains(&code(e)), "expected {:?} ({}), got {}", e, code(e), err);
}

/// A ready world: config, desk, a published call on a fresh resolver-owned group.
struct World {
    h: H,
    group: Pubkey,
    call: Pubkey,
    salt: [u8; 32],
    reasoning: [u8; 32],
    pick: u8,
    bond: u64,
    price: u64,
    desk_token: Pubkey,
}

fn world_with(bond: u64, price: u64, pick: u8) -> World {
    let mut h = H::new();
    h.init_config();
    let desk_auth = h.desk_kp.insecure_clone();
    let ix = H::init_desk_ix(&desk_auth.pubkey(), &h.config);
    h.send(ix, &[&desk_auth]).unwrap();
    let resolver = h.resolver.pubkey();
    let group = h.install_group(&resolver, KICKOFF + POST_LOCK + 600);
    let desk_token = h.fund_token(&desk_auth.pubkey(), 100_000_000);
    let call = h.call_pda(&group);
    let salt = [42u8; 32];
    let reasoning = [7u8; 32];
    let args = PublishCallArgs {
        commitment: commitment(&call, pick, &salt, &reasoning),
        bond,
        unlock_price: price,
        lock_ts: KICKOFF,
        reveal_deadline: KICKOFF + 4 * 3600,
        gates_bitmap: ALL_GATES,
        confidence_bps: 6_000,
    };
    let ix = h.publish_ix(&group, args, desk_token);
    h.send(ix, &[&desk_auth]).unwrap();
    World { h, group, call, salt, reasoning, pick, bond, price, desk_token }
}

fn world() -> World {
    world_with(5_000_000, 1_000_000, 0)
}

fn user(w: &mut World, usdc: u64) -> Keypair {
    let k = Keypair::new();
    w.h.svm.airdrop(&k.pubkey(), 1_000_000_000).unwrap();
    w.h.fund_token(&k.pubkey(), usdc);
    k
}

fn unlock_as(w: &mut World, k: &Keypair) -> Result<(), String> {
    let ix = w.h.unlock_ix(&w.call, &k.pubkey(), &k.pubkey(), false);
    w.h.send(ix, &[k])
}

fn reveal(w: &mut World, outcome: u8) -> Result<(), String> {
    let desk = w.h.desk_kp.insecure_clone();
    let ix = w.h.reveal_ix(&w.call, outcome, w.salt, w.reasoning);
    w.h.send(ix, &[&desk])
}

fn crank(w: &mut World, ix: Instruction) -> Result<(), String> {
    let payer = w.h.admin.insecure_clone();
    w.h.send(ix, &[&payer])
}

/// Resolve the group, observe it, wait the settlement delay, settle.
fn resolve_and_settle(w: &mut World, winning: u8, at: i64) {
    w.h.set_time(at);
    let g = w.group;
    w.h.resolve_group(&g, winning);
    let ix = w.h.observe_ix(&w.call, &w.group);
    crank(w, ix).unwrap();
    w.h.set_time(at + SETTLE_DELAY);
    let ix = w.h.settle_ix(&w.call);
    crank(w, ix).unwrap();
}

// ---------- tests ----------

#[test]
fn real_devnet_fixtures_decode() {
    let (_, owner, open) = load_fixture("group-open3.json");
    assert_eq!(owner, PM_AMM);
    assert_eq!(open.len(), GROUP_LEN);
    let g = decode_group(&open).unwrap();
    assert_eq!(g.leg_count, 3);
    assert!(!g.resolved);

    let (_, _, resolved) = load_fixture("group-resolved3.json");
    let g = decode_group(&resolved).unwrap();
    assert!(g.resolved);
    assert!(g.outcome().unwrap() < 3);

    let (_, _, cancelled) = load_fixture("group-cancelled.json");
    let g = decode_group(&cancelled).unwrap();
    assert!(g.resolved);
    assert_eq!(g.outcome(), None);
}

#[test]
fn happy_path_win() {
    let mut w = world();
    let pick = w.pick;
    let u = user(&mut w, 10_000_000);
    unlock_as(&mut w, &u).unwrap();
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, pick).unwrap();
    resolve_and_settle(&mut w, pick, KICKOFF + 3 * 3600);
    assert_eq!(w.h.call_state(&w.call).result, CallResult::Win);

    let before = w.h.token_balance(&w.desk_token);
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    crank(&mut w, ix).unwrap();
    assert_eq!(w.h.token_balance(&w.desk_token) - before, w.bond + w.price);

    // Unlocker gets nothing on a win, but the Unlock account closes and returns rent.
    let ub = ata_like(&u.pubkey(), &w.h.mint);
    let before = w.h.token_balance(&ub);
    let ix = w.h.claim_unlocker_ix(&w.call, &u.pubkey(), &u.pubkey());
    crank(&mut w, ix).unwrap();
    assert_eq!(w.h.token_balance(&ub), before);

    let ix = w.h.close_call_ix(&w.call);
    crank(&mut w, ix).unwrap();
    assert!(w.h.svm.get_account(&w.call).map(|a| a.lamports == 0).unwrap_or(true));
    let d = w.h.desk_state();
    assert_eq!((d.calls, d.wins, d.losses, d.voids), (1, 1, 0, 0));
    assert_eq!(d.brier_n, 1);
    assert_eq!(d.brier_sum_bps, 1_600); // (1 - 0.6)^2
}

#[test]
fn loss_three_unlockers_odd_amounts_sum_exactly() {
    // Odd bond and odd price so the pro-rata split does not divide evenly.
    let mut w = world_with(1_000_001, 333_337, 0);
    let users: Vec<Keypair> = (0..3).map(|_| user(&mut w, 10_000_000)).collect();
    for u in &users {
        unlock_as(&mut w, u).unwrap();
    }
    let vault = H::vault_pda(&w.call);
    let pool = w.h.token_balance(&vault);
    assert_eq!(pool, w.bond + 3 * w.price);
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, 0).unwrap();
    resolve_and_settle(&mut w, 2, KICKOFF + 3 * 3600);
    assert_eq!(w.h.call_state(&w.call).result, CallResult::Loss);

    // Desk has nothing to claim on a loss with unlockers.
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    expect_err(crank(&mut w, ix), PrecallError::NothingToClaim);

    let c = w.h.call_state(&w.call);
    // penalty = floor(1_000_001 * 50%) = 500_000; remaining 500_001 / 3 = 166_667 each (< cap
    // 333_337); dust 0 + penalty 500_000 to insurance.
    assert_eq!(c.unlocker_share, 166_667);
    assert_eq!(c.insurance_paid, 500_000);
    assert_eq!(w.h.token_balance(&w.h.insurance()), 500_000);
    let mut paid = 0u64;
    for u in &users {
        let ata = ata_like(&u.pubkey(), &w.h.mint);
        let before = w.h.token_balance(&ata);
        let ix = w.h.claim_unlocker_ix(&w.call, &u.pubkey(), &u.pubkey());
        crank(&mut w, ix).unwrap();
        paid += w.h.token_balance(&ata) - before;
    }
    assert_eq!(paid, 3 * (w.price + 166_667));
    assert_eq!(paid + c.insurance_paid, pool, "refunds + insurance must sum exactly to the vault");
    assert_eq!(w.h.token_balance(&vault), 0);
    let ix = w.h.close_call_ix(&w.call);
    crank(&mut w, ix).unwrap();
    let d = w.h.desk_state();
    assert_eq!((d.losses, d.total_slashed), (1, w.bond));
}

#[test]
fn no_reveal_pays_unlockers_after_deadline() {
    let mut w = world();
    let pick = w.pick;
    let u = user(&mut w, 10_000_000);
    unlock_as(&mut w, &u).unwrap();
    // Resolution is observed while the reveal window is still open.
    w.h.set_time(KICKOFF + 2 * 3600);
    let g = w.group;
    w.h.resolve_group(&g, 0);
    let ix = w.h.observe_ix(&w.call, &w.group);
    crank(&mut w, ix).unwrap();
    w.h.set_time(KICKOFF + 2 * 3600 + SETTLE_DELAY);
    let ix = w.h.settle_ix(&w.call);
    expect_err(crank(&mut w, ix), PrecallError::RevealStillOpen);

    w.h.set_time(KICKOFF + 4 * 3600 + 1);
    expect_err(reveal(&mut w, pick), PrecallError::RevealWindowClosed);
    let ix = w.h.settle_ix(&w.call);
    crank(&mut w, ix).unwrap();
    assert_eq!(w.h.call_state(&w.call).result, CallResult::NoReveal);

    let ata = ata_like(&u.pubkey(), &w.h.mint);
    let before = w.h.token_balance(&ata);
    let ix = w.h.claim_unlocker_ix(&w.call, &u.pubkey(), &u.pubkey());
    crank(&mut w, ix).unwrap();
    // Unlock back in full, plus a bond share capped at 1x the unlock price.
    assert_eq!(w.h.token_balance(&ata) - before, w.price + w.price);
    assert_eq!(w.h.token_balance(&w.h.insurance()), w.bond - w.price);
}

#[test]
fn void_cancelled_market_makes_everyone_whole() {
    let mut w = world();
    let u = user(&mut w, 10_000_000);
    unlock_as(&mut w, &u).unwrap();
    resolve_and_settle(&mut w, 255, KICKOFF + 3 * 3600);
    let c = w.h.call_state(&w.call);
    assert_eq!(c.result, CallResult::Void);
    assert_eq!(c.resolved_outcome, CANCELLED);

    let before = w.h.token_balance(&w.desk_token);
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    crank(&mut w, ix).unwrap();
    assert_eq!(w.h.token_balance(&w.desk_token) - before, w.bond);

    let ata = ata_like(&u.pubkey(), &w.h.mint);
    let before = w.h.token_balance(&ata);
    let ix = w.h.claim_unlocker_ix(&w.call, &u.pubkey(), &u.pubkey());
    crank(&mut w, ix).unwrap();
    assert_eq!(w.h.token_balance(&ata) - before, w.price);
    let ix = w.h.close_call_ix(&w.call);
    crank(&mut w, ix).unwrap();
    let d = w.h.desk_state();
    assert_eq!((d.voids, d.brier_n), (1, 0));
}

#[test]
fn loss_with_no_unlockers_sends_whole_bond_to_insurance() {
    let mut w = world();
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, 0).unwrap();
    resolve_and_settle(&mut w, 1, KICKOFF + 3 * 3600);
    assert_eq!(w.h.token_balance(&w.h.insurance()), w.bond);
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    expect_err(crank(&mut w, ix), PrecallError::NothingToClaim);
    let ix = w.h.close_call_ix(&w.call);
    crank(&mut w, ix).unwrap();
}

/// The desk unlocks its own losing call from 5 wallets it controls and claims everything.
/// It must recover at most (bond - penalty); the insurance vault keeps at least the penalty.
fn sybil_case(bond: u64, price: u64) {
    let mut w = world_with(bond, price, 0);
    let sybils: Vec<Keypair> = (0..5).map(|_| user(&mut w, 100_000_000)).collect();
    let spent: u64 = sybils.len() as u64 * price;
    for k in &sybils {
        unlock_as(&mut w, k).unwrap();
    }
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, 0).unwrap();
    resolve_and_settle(&mut w, 2, KICKOFF + 3 * 3600);
    let mut received = 0u64;
    for k in &sybils {
        let ata = ata_like(&k.pubkey(), &w.h.mint);
        let before = w.h.token_balance(&ata);
        let ix = w.h.claim_unlocker_ix(&w.call, &k.pubkey(), &k.pubkey());
        crank(&mut w, ix).unwrap();
        received += w.h.token_balance(&ata) - before;
    }
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    expect_err(crank(&mut w, ix), PrecallError::NothingToClaim);
    let penalty = bond * u64::from(PENALTY_BPS) / 10_000;
    let recovered = received - spent; // bond recovered through the sybil wallets
    assert!(recovered <= bond - penalty, "recovered {recovered} > bond - penalty {}", bond - penalty);
    assert!(w.h.token_balance(&w.h.insurance()) >= penalty);
    assert_eq!(recovered + w.h.token_balance(&w.h.insurance()), bond);
    assert_eq!(w.h.token_balance(&H::vault_pda(&w.call)), 0);
}

#[test]
fn sybil_self_unlock_recovers_at_most_bond_minus_penalty() {
    sybil_case(5_000_000, 1_000_000); // pro rata binds: recovers exactly 2.5 of 5
    sybil_case(5_000_000, 100_000); // payout cap binds: recovers 0.5 of 5
    sybil_case(5_000_001, 3); // odd numbers, tiny price
}

#[test]
fn bad_payout_params_rejected() {
    let mut h = H::new();
    let up = h.upgrade.insecure_clone();
    let mut p = h.params();
    p.penalty_bps = MIN_PENALTY_BPS - 1;
    let ix = h.init_config_ix_with(&up.pubkey(), p);
    expect_err(h.send(ix, &[&up]), PrecallError::BadPayoutParams);
    let mut p = h.params();
    p.payout_cap_bps = MAX_PAYOUT_CAP_BPS + 1;
    let ix = h.init_config_ix_with(&up.pubkey(), p);
    expect_err(h.send(ix, &[&up]), PrecallError::BadPayoutParams);
}

#[test]
fn wrong_hash_and_reveal_window() {
    let mut w = world();
    let pick = w.pick;
    // Before kickoff
    expect_err(reveal(&mut w, pick), PrecallError::RevealWindowClosed);
    w.h.set_time(KICKOFF + 60);
    // Wrong outcome (hash mismatch)
    expect_err(reveal(&mut w, 1), PrecallError::CommitmentMismatch);
    // Wrong salt
    let desk = w.h.desk_kp.insecure_clone();
    let ix = w.h.reveal_ix(&w.call, w.pick, [0u8; 32], w.reasoning);
    expect_err(w.h.send(ix, &[&desk]), PrecallError::CommitmentMismatch);
    // Out-of-range outcome
    expect_err(reveal(&mut w, 3), PrecallError::BadOutcome);
    reveal(&mut w, pick).unwrap();
    expect_err(reveal(&mut w, pick), PrecallError::AlreadyRevealed);
}

#[test]
fn reveal_after_deadline_rejected() {
    let mut w = world();
    let pick = w.pick;
    w.h.set_time(KICKOFF + 4 * 3600 + 1);
    expect_err(reveal(&mut w, pick), PrecallError::RevealWindowClosed);
}

#[test]
fn unlock_rules() {
    let mut w = world();
    let u = user(&mut w, 10_000_000);
    unlock_as(&mut w, &u).unwrap();
    // Double unlock: the Unlock PDA already exists.
    assert!(unlock_as(&mut w, &u).is_err());
    // The desk authority cannot unlock its own call, as payer or as beneficiary.
    let desk = w.h.desk_kp.insecure_clone();
    let ix = w.h.unlock_ix(&w.call, &desk.pubkey(), &desk.pubkey(), false);
    expect_err(w.h.send(ix, &[&desk]), PrecallError::DeskCannotUnlock);
    let relayer = w.h.relayer.insecure_clone();
    w.h.fund_token(&relayer.pubkey(), 10_000_000);
    let ix = w.h.unlock_ix(&w.call, &relayer.pubkey(), &desk.pubkey(), true);
    expect_err(w.h.send(ix, &[&relayer]), PrecallError::DeskCannotUnlock);
    // Direct unlock must be for yourself.
    let other = Keypair::new();
    let ix = w.h.unlock_ix(&w.call, &u.pubkey(), &other.pubkey(), false);
    expect_err(w.h.send(ix, &[&u]), PrecallError::BeneficiaryMismatch);
    // After kickoff
    let late = user(&mut w, 10_000_000);
    w.h.set_time(KICKOFF);
    expect_err(unlock_as(&mut w, &late), PrecallError::CallLocked);
    assert_eq!(w.h.call_state(&w.call).unlock_count, 1);
}

#[test]
fn unlock_for_relayer_only_and_refunds_beneficiary() {
    let mut w = world();
    let buyer = Keypair::new();
    let b = buyer.pubkey();
    let buyer_token = w.h.fund_token(&b, 0);
    // A non-relayer cannot unlock on someone else's behalf.
    let impostor = user(&mut w, 10_000_000);
    let ix = w.h.unlock_ix(&w.call, &impostor.pubkey(), &buyer.pubkey(), true);
    expect_err(w.h.send(ix, &[&impostor]), PrecallError::NotRelayer);
    // The relayer can, and the buyer is the beneficiary.
    let relayer = w.h.relayer.insecure_clone();
    w.h.fund_token(&relayer.pubkey(), 10_000_000);
    let ix = w.h.unlock_ix(&w.call, &relayer.pubkey(), &buyer.pubkey(), true);
    w.h.send(ix, &[&relayer]).unwrap();
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, 0).unwrap();
    resolve_and_settle(&mut w, 1, KICKOFF + 3 * 3600);
    let relayer_lamports = w.h.svm.get_account(&relayer.pubkey()).unwrap().lamports;
    let ix = w.h.claim_unlocker_ix(&w.call, &buyer.pubkey(), &relayer.pubkey());
    crank(&mut w, ix).unwrap();
    assert_eq!(w.h.token_balance(&buyer_token), w.price + w.price);
    assert!(w.h.svm.get_account(&relayer.pubkey()).unwrap().lamports > relayer_lamports, "rent back to relayer");
}

#[test]
fn resolver_cannot_own_a_desk() {
    let mut h = H::new();
    h.init_config();
    let r = h.resolver.insecure_clone();
    let ix = H::init_desk_ix(&r.pubkey(), &h.config);
    expect_err(h.send(ix, &[&r]), PrecallError::ResolverCannotOwnDesk);
}

#[test]
fn only_upgrade_authority_inits_config() {
    let mut h = H::new();
    let mallory = Keypair::new();
    h.svm.airdrop(&mallory.pubkey(), 1_000_000_000).unwrap();
    let ix = h.init_config_ix(&mallory.pubkey());
    assert!(h.send(ix, &[&mallory]).is_err());
    h.init_config();
}

/// Builds config + desk and returns a publish attempt on a market with custom bytes/owner.
fn try_publish_on(mutate: impl FnOnce(&mut H, &mut Vec<u8>) -> Pubkey, args_mut: impl FnOnce(&mut PublishCallArgs)) -> Result<(), String> {
    let mut h = H::new();
    h.init_config();
    let desk = h.desk_kp.insecure_clone();
    let ix = H::init_desk_ix(&desk.pubkey(), &h.config);
    h.send(ix, &[&desk]).unwrap();
    let (_, _, mut data) = load_fixture("group-open3.json");
    let resolver = h.resolver.pubkey();
    patch_group(&mut data, &resolver, KICKOFF + POST_LOCK + 600, false, 255);
    let owner = mutate(&mut h, &mut data);
    let group = Pubkey::new_unique();
    h.svm
        .set_account(group, Account { lamports: 100_000_000, data, owner, executable: false, rent_epoch: 0 })
        .unwrap();
    let token = h.fund_token(&desk.pubkey(), 100_000_000);
    let call = h.call_pda(&group);
    let mut args = PublishCallArgs {
        commitment: commitment(&call, 0, &[1; 32], &[2; 32]),
        bond: 5_000_000,
        unlock_price: 1_000_000,
        lock_ts: KICKOFF,
        reveal_deadline: KICKOFF + 3600,
        gates_bitmap: ALL_GATES,
        confidence_bps: 5_500,
    };
    args_mut(&mut args);
    let ix = h.publish_ix(&group, args, token);
    h.send(ix, &[&desk])
}

#[test]
fn publish_market_checks() {
    // Baseline succeeds.
    try_publish_on(|_, _| PM_AMM, |_| {}).unwrap();
    // Market authority is not the resolver (e.g. the desk created it).
    expect_err(
        try_publish_on(|h, d| { d[8..40].copy_from_slice(h.desk_kp.pubkey().as_ref()); PM_AMM }, |_| {}),
        PrecallError::WrongResolutionAuthority,
    );
    // Wrong program owner.
    expect_err(try_publish_on(|_, _| system_program::ID, |_| {}), PrecallError::WrongMarketOwner);
    // Layout check: discriminator.
    expect_err(try_publish_on(|_, d| { d[0] ^= 0xff; PM_AMM }, |_| {}), PrecallError::PmAmmLayoutChanged);
    // Layout check: size.
    expect_err(try_publish_on(|_, d| { d.push(0); PM_AMM }, |_| {}), PrecallError::PmAmmLayoutChanged);
    // Not a 3-outcome market.
    expect_err(try_publish_on(|_, d| { d[64] = 2; PM_AMM }, |_| {}), PrecallError::NotThreeOutcomes);
    // Already resolved.
    expect_err(try_publish_on(|_, d| { d[1089] = 1; d[1090] = 0; PM_AMM }, |_| {}), PrecallError::MarketAlreadyResolved);
    // Market stops trading before kickoff + the post-lock window (desk positions need it).
    expect_err(
        try_publish_on(|_, d| { d[56..64].copy_from_slice(&(KICKOFF + 60).to_le_bytes()); PM_AMM }, |_| {}),
        PrecallError::MarketEndsTooEarly,
    );
}

#[test]
fn publish_arg_checks() {
    expect_err(try_publish_on(|_, _| PM_AMM, |a| a.gates_bitmap = ALL_GATES & !GATE_EVIDENCE), PrecallError::GatesNotPassed);
    expect_err(try_publish_on(|_, _| PM_AMM, |a| a.bond = MIN_BOND - 1), PrecallError::BondTooSmall);
    expect_err(try_publish_on(|_, _| PM_AMM, |a| a.lock_ts = KICKOFF - 2 * 86_400), PrecallError::LockInPast);
    expect_err(try_publish_on(|_, _| PM_AMM, |a| a.reveal_deadline = KICKOFF), PrecallError::BadRevealDeadline);
    expect_err(
        try_publish_on(|_, _| PM_AMM, |a| a.reveal_deadline = KICKOFF + REVEAL_WINDOW + 1),
        PrecallError::BadRevealDeadline,
    );
    expect_err(try_publish_on(|_, _| PM_AMM, |a| a.confidence_bps = 10_001), PrecallError::BadConfidence);
}

#[test]
fn settle_delay_and_double_claims() {
    let mut w = world();
    let pick = w.pick;
    let u = user(&mut w, 10_000_000);
    unlock_as(&mut w, &u).unwrap();
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, pick).unwrap();
    let ix = w.h.settle_ix(&w.call);
    expect_err(crank(&mut w, ix), PrecallError::ResolutionNotObserved);
    let ix = w.h.observe_ix(&w.call, &w.group);
    expect_err(crank(&mut w, ix), PrecallError::MarketNotResolved);

    w.h.set_time(KICKOFF + 3 * 3600);
    let g = w.group;
    w.h.resolve_group(&g, w.pick);
    let ix = w.h.observe_ix(&w.call, &w.group);
    crank(&mut w, ix).unwrap();
    let ix = w.h.observe_ix(&w.call, &w.group);
    expect_err(crank(&mut w, ix), PrecallError::AlreadyObserved);
    w.h.set_time(KICKOFF + 3 * 3600 + SETTLE_DELAY - 1);
    let ix = w.h.settle_ix(&w.call);
    expect_err(crank(&mut w, ix), PrecallError::SettlementDelayActive);
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    expect_err(crank(&mut w, ix), PrecallError::NotSettled);

    w.h.set_time(KICKOFF + 3 * 3600 + SETTLE_DELAY);
    let ix = w.h.settle_ix(&w.call);
    crank(&mut w, ix).unwrap();
    let ix = w.h.settle_ix(&w.call);
    expect_err(crank(&mut w, ix), PrecallError::AlreadySettled);

    // Close before claims are done is refused.
    let ix = w.h.close_call_ix(&w.call);
    expect_err(crank(&mut w, ix), PrecallError::ClaimsOutstanding);

    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    crank(&mut w, ix).unwrap();
    let ix = w.h.claim_desk_ix(&w.call, w.desk_token);
    expect_err(crank(&mut w, ix), PrecallError::AlreadyClaimed);
    let ix = w.h.claim_unlocker_ix(&w.call, &u.pubkey(), &u.pubkey());
    crank(&mut w, ix).unwrap();
    // The Unlock account is closed: a second claim cannot even load it.
    let ix = w.h.claim_unlocker_ix(&w.call, &u.pubkey(), &u.pubkey());
    assert!(crank(&mut w, ix).is_err());
}

#[test]
fn paused_blocks_publish_and_unlock() {
    let mut w = world();
    let admin = w.h.admin.insecure_clone();
    let ix = Instruction::new_with_bytes(
        pid(),
        &precall::instruction::SetPaused { paused: true }.data(),
        precall::accounts::UpdateConfig { admin: admin.pubkey(), config: w.h.config }.to_account_metas(None),
    );
    w.h.send(ix, &[&admin]).unwrap();
    let u = user(&mut w, 10_000_000);
    expect_err(unlock_as(&mut w, &u), PrecallError::Paused);
    // Non-admin cannot unpause.
    let ix = Instruction::new_with_bytes(
        pid(),
        &precall::instruction::SetPaused { paused: false }.data(),
        vec![AccountMeta::new_readonly(u.pubkey(), true), AccountMeta::new(w.h.config, false)],
    );
    expect_err(w.h.send(ix, &[&u]), PrecallError::NotAdmin);
}

// ---------- reveal backups ----------

fn backup_pda(call: &Pubkey) -> Pubkey {
    pda(&[BACKUP_SEED, call.as_ref()])
}

fn init_backup_ix(authority: &Pubkey, group: &Pubkey, nonce: [u8; 24]) -> Instruction {
    let desk = pda(&[DESK_SEED, authority.as_ref()]);
    let call = pda(&[CALL_SEED, desk.as_ref(), group.as_ref()]);
    Instruction::new_with_bytes(
        pid(),
        &precall::instruction::InitBackup { nonce }.data(),
        precall::accounts::InitBackup {
            authority: *authority,
            desk,
            market_group: *group,
            call,
            backup: backup_pda(&call),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

fn view_pda(call: &Pubkey) -> Pubkey {
    pda(&[VIEW_SEED, call.as_ref()])
}

fn init_view_ix(authority: &Pubkey, group: &Pubkey, nonce: [u8; 24]) -> Instruction {
    let desk = pda(&[DESK_SEED, authority.as_ref()]);
    let call = pda(&[CALL_SEED, desk.as_ref(), group.as_ref()]);
    Instruction::new_with_bytes(
        pid(),
        &precall::instruction::InitView { nonce }.data(),
        precall::accounts::InitView {
            authority: *authority,
            desk,
            market_group: *group,
            call,
            view: view_pda(&call),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    )
}

fn write_backup_ix(authority: &Pubkey, backup: &Pubkey, offset: u32, data: Vec<u8>) -> Instruction {
    Instruction::new_with_bytes(
        pid(),
        &precall::instruction::WriteBackup { offset, data }.data(),
        precall::accounts::WriteBackup { authority: *authority, backup: *backup }.to_account_metas(None),
    )
}

fn close_backup_ix(authority: &Pubkey, call: &Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        pid(),
        &precall::instruction::CloseBackup {}.data(),
        precall::accounts::CloseBackup { authority: *authority, backup: backup_pda(call), call: *call }.to_account_metas(None),
    )
}

const BK_NONCE: usize = 8 + 32 + 32;
const BK_CT: usize = BK_NONCE + BACKUP_NONCE_LEN;

#[test]
fn reveal_backup_write_read_and_close_after_settle() {
    let mut w = world();
    let desk = w.h.desk_kp.insecure_clone();
    let ix = init_backup_ix(&desk.pubkey(), &w.group, [9u8; 24]);
    w.h.send(ix, &[&desk]).unwrap();
    let bk = backup_pda(&w.call);

    // Fixed-size account; chunked writes land at their offsets.
    let ct: Vec<u8> = (0..BACKUP_CIPHERTEXT_LEN).map(|i| (i * 7 % 251) as u8).collect();
    for (i, chunk) in ct.chunks(900).enumerate() {
        let ix = write_backup_ix(&desk.pubkey(), &bk, (i * 900) as u32, chunk.to_vec());
        w.h.send(ix, &[&desk]).unwrap();
    }
    let acc = w.h.svm.get_account(&bk).unwrap();
    assert_eq!(acc.data.len(), RevealBackup::SPACE);
    assert_eq!(&acc.data[8..40], w.call.as_ref());
    assert_eq!(&acc.data[40..72], desk.pubkey().as_ref());
    assert_eq!(&acc.data[BK_NONCE..BK_CT], &[9u8; 24]);
    assert_eq!(&acc.data[BK_CT..BK_CT + BACKUP_CIPHERTEXT_LEN], ct.as_slice());

    // Nobody else can write; writes cannot run past the end or be empty.
    let other = Keypair::new();
    w.h.svm.airdrop(&other.pubkey(), 1_000_000_000).unwrap();
    expect_err(w.h.send(write_backup_ix(&other.pubkey(), &bk, 0, vec![1]), &[&other]), PrecallError::NotBackupAuthority);
    let end = (BACKUP_CIPHERTEXT_LEN - 1) as u32;
    expect_err(w.h.send(write_backup_ix(&desk.pubkey(), &bk, end, vec![1, 2]), &[&desk]), PrecallError::BackupOutOfRange);
    expect_err(w.h.send(write_backup_ix(&desk.pubkey(), &bk, 0, vec![]), &[&desk]), PrecallError::BackupOutOfRange);

    // Not closable while the call is open; closable (rent back to the desk) once settled.
    let call = w.call;
    expect_err(w.h.send(close_backup_ix(&desk.pubkey(), &call), &[&desk]), PrecallError::BackupCallNotSettled);
    let pick = w.pick;
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, pick).unwrap();
    resolve_and_settle(&mut w, pick, KICKOFF + 3 * 3600);
    expect_err(w.h.send(close_backup_ix(&other.pubkey(), &call), &[&other]), PrecallError::NotBackupAuthority);
    let rent = w.h.svm.get_account(&bk).unwrap().lamports;
    let before = w.h.svm.get_balance(&desk.pubkey()).unwrap();
    w.h.send(close_backup_ix(&desk.pubkey(), &call), &[&desk]).unwrap();
    assert!(w.h.svm.get_account(&bk).map(|a| a.lamports == 0).unwrap_or(true));
    assert_eq!(w.h.svm.get_balance(&desk.pubkey()).unwrap(), before + rent - 5_000);
}

#[test]
fn view_copy_separate_account_same_rules_closed_after_settle() {
    let mut w = world();
    let desk = w.h.desk_kp.insecure_clone();
    w.h.send(init_backup_ix(&desk.pubkey(), &w.group, [9u8; 24]), &[&desk]).unwrap();
    w.h.send(init_view_ix(&desk.pubkey(), &w.group, [7u8; 24]), &[&desk]).unwrap();
    let call = w.call;
    let (bk, vw) = (backup_pda(&call), view_pda(&call));
    assert_ne!(bk, vw);
    let ct: Vec<u8> = (0..BACKUP_CIPHERTEXT_LEN).map(|i| (i * 3 % 241) as u8).collect();
    for (i, chunk) in ct.chunks(900).enumerate() {
        w.h.send(write_backup_ix(&desk.pubkey(), &vw, (i * 900) as u32, chunk.to_vec()), &[&desk]).unwrap();
    }
    let acc = w.h.svm.get_account(&vw).unwrap();
    assert_eq!(&acc.data[8..40], call.as_ref());
    assert_eq!(&acc.data[BK_NONCE..BK_CT], &[7u8; 24]);
    assert_eq!(&acc.data[BK_CT..BK_CT + BACKUP_CIPHERTEXT_LEN], ct.as_slice());
    // The backup account is untouched by view writes.
    assert_eq!(&w.h.svm.get_account(&bk).unwrap().data[BK_NONCE..BK_CT], &[9u8; 24]);

    // Another desk cannot create the view account for this call.
    let intruder = Keypair::new();
    w.h.svm.airdrop(&intruder.pubkey(), 1_000_000_000).unwrap();
    let cfg = w.h.config;
    w.h.send(H::init_desk_ix(&intruder.pubkey(), &cfg), &[&intruder]).unwrap();
    let mut ix = init_view_ix(&intruder.pubkey(), &w.group, [1u8; 24]);
    ix.accounts[3].pubkey = call;
    ix.accounts[4].pubkey = vw;
    assert!(w.h.send(ix, &[&intruder]).is_err());

    // Closable (rent back) only after settle, like the backup.
    let mut close_view = close_backup_ix(&desk.pubkey(), &call);
    close_view.accounts[1].pubkey = vw;
    expect_err(w.h.send(close_view.clone(), &[&desk]), PrecallError::BackupCallNotSettled);
    let pick = w.pick;
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, pick).unwrap();
    resolve_and_settle(&mut w, pick, KICKOFF + 3 * 3600);
    w.h.send(close_view, &[&desk]).unwrap();
    w.h.send(close_backup_ix(&desk.pubkey(), &call), &[&desk]).unwrap();
    assert!(w.h.svm.get_account(&vw).map(|a| a.lamports == 0).unwrap_or(true));
    assert!(w.h.svm.get_account(&bk).map(|a| a.lamports == 0).unwrap_or(true));
}

#[test]
fn reveal_backup_only_for_own_call_and_closable_if_never_published() {
    let mut w = world();
    // Another desk cannot create the backup account for this desk's call address.
    let intruder = Keypair::new();
    w.h.svm.airdrop(&intruder.pubkey(), 1_000_000_000).unwrap();
    let cfg = w.h.config;
    w.h.send(H::init_desk_ix(&intruder.pubkey(), &cfg), &[&intruder]).unwrap();
    let mut ix = init_backup_ix(&intruder.pubkey(), &w.group, [1u8; 24]);
    ix.accounts[3].pubkey = w.call; // the victim's call PDA
    ix.accounts[4].pubkey = backup_pda(&w.call);
    let err = w.h.send(ix, &[&intruder]).expect_err("seeds must bind the call to the signer's desk");
    assert!(err.contains("Custom(2006)"), "expected ConstraintSeeds, got {err}");

    // A backup for a call that was never published (e.g. publish failed) can be closed.
    let resolver = w.h.resolver.pubkey();
    let g2 = w.h.install_group(&resolver, KICKOFF + POST_LOCK + 600);
    let d = w.h.desk_kp.insecure_clone();
    w.h.send(init_backup_ix(&d.pubkey(), &g2, [2u8; 24]), &[&d]).unwrap();
    let call2 = w.h.call_pda(&g2);
    assert!(w.h.svm.get_account(&call2).map(|a| a.data.is_empty()).unwrap_or(true));
    w.h.send(close_backup_ix(&d.pubkey(), &call2), &[&d]).unwrap();
    assert!(w.h.svm.get_account(&backup_pda(&call2)).map(|a| a.lamports == 0).unwrap_or(true));
}

fn record_pda(call: &Pubkey) -> Pubkey {
    pda(&[RECORD_SEED, call.as_ref()])
}

fn init_record_ix(authority: &Pubkey, call: &Pubkey, line_bps: [u16; 3]) -> Instruction {
    let desk = pda(&[DESK_SEED, authority.as_ref()]);
    let mut label = [0u8; 64];
    label[..11].copy_from_slice(b"Home v Away");
    let mut event_id = [0u8; 16];
    event_id[..9].copy_from_slice(b"401884718");
    Instruction::new_with_bytes(
        pid(),
        &precall::instruction::InitRecord { args: precall::instructions::RecordArgs { line_bps, label, event_id } }.data(),
        precall::accounts::InitRecord { authority: *authority, desk, call: *call, record: record_pda(call), system_program: system_program::ID }.to_account_metas(None),
    )
}

fn finalize_record_ix(call: &Pubkey) -> Instruction {
    Instruction::new_with_bytes(
        pid(),
        &precall::instruction::FinalizeRecord {}.data(),
        precall::accounts::FinalizeRecord { call: *call, record: record_pda(call) }.to_account_metas(None),
    )
}

fn read_record(w: &World) -> CallRecord {
    let acc = w.h.svm.get_account(&record_pda(&w.call)).unwrap();
    CallRecord::try_deserialize(&mut &acc.data[..]).unwrap()
}

#[test]
fn call_record_line_at_publish_then_finalized_after_settle() {
    let mut w = world();
    let desk = w.h.desk_kp.insecure_clone();
    let call = w.call;
    // Bad lines are refused.
    expect_err(w.h.send(init_record_ix(&desk.pubkey(), &call, [0, 5000, 5000]), &[&desk]), PrecallError::BadLine);
    expect_err(w.h.send(init_record_ix(&desk.pubkey(), &call, [6000, 3000, 3000]), &[&desk]), PrecallError::BadLine);
    // Another desk cannot write this call's record.
    let other = Keypair::new();
    w.h.svm.airdrop(&other.pubkey(), 1_000_000_000).unwrap();
    let cfg = w.h.config;
    w.h.send(H::init_desk_ix(&other.pubkey(), &cfg), &[&other]).unwrap();
    assert!(w.h.send(init_record_ix(&other.pubkey(), &call, [5000, 2500, 2500]), &[&other]).is_err());
    // The desk writes it while the call is open.
    w.h.send(init_record_ix(&desk.pubkey(), &call, [5120, 2610, 2270]), &[&desk]).unwrap();
    let r = read_record(&w);
    assert_eq!(r.line_bps, [5120, 2610, 2270]);
    assert_eq!(r.kickoff_ts, KICKOFF);
    assert!(!r.finalized);
    assert_eq!(r.revealed_outcome, RECORD_NONE);
    // Not finalizable before settle.
    expect_err(crank(&mut w, finalize_record_ix(&call)), PrecallError::RecordCallNotSettled);
    let pick = w.pick;
    w.h.set_time(KICKOFF + 60);
    reveal(&mut w, pick).unwrap();
    resolve_and_settle(&mut w, pick, KICKOFF + 3 * 3600);
    crank(&mut w, finalize_record_ix(&call)).unwrap();
    let r = read_record(&w);
    assert!(r.finalized);
    assert_eq!(r.revealed_outcome, pick);
    assert_eq!(r.resolved_outcome, pick);
    assert_eq!(r.result, 1); // Win
}

#[test]
fn call_record_refused_after_lock() {
    let mut w = world();
    let desk = w.h.desk_kp.insecure_clone();
    let call = w.call;
    w.h.set_time(KICKOFF);
    expect_err(w.h.send(init_record_ix(&desk.pubkey(), &call, [5000, 2500, 2500]), &[&desk]), PrecallError::RecordTooLate);
}
