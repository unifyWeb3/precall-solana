// "Practice wallet (no install)": a throwaway devnet keypair made in this browser and kept in
// localStorage, behind the NEXT_PUBLIC_PRACTICE_WALLET=1 build flag. It implements the normal wallet
// adapter interface, so unlock, back and claim work unchanged. It signs without prompts, holds test
// money only, and refuses to connect unless our RPC reports the Solana devnet genesis hash, so it can
// never be used on mainnet.
import {
  BaseMessageSignerWalletAdapter,
  WalletConnectionError,
  WalletNotConnectedError,
  WalletReadyState,
  isVersionedTransaction,
  type WalletName,
} from "@solana/wallet-adapter-base";
import { Keypair, type PublicKey, type Transaction, type VersionedTransaction } from "@solana/web3.js";
import nacl from "tweetnacl";

export const PRACTICE_WALLET_ENABLED = process.env.NEXT_PUBLIC_PRACTICE_WALLET === "1";
export const PracticeWalletName = "Practice wallet (no install)" as WalletName<"Practice wallet (no install)">;
export const PRACTICE_LABEL = "Devnet test wallet, test money only";
export const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const STORAGE_KEY = "precall:practice-wallet:v1";

const ICON =
  "data:image/svg+xml;base64," +
  (typeof btoa === "function"
    ? btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="20" height="20" rx="4" fill="#1f6b4a"/><path d="M5 7h10v7H5z" fill="none" stroke="#fff" stroke-width="1.6"/><circle cx="12.5" cy="10.5" r="1.2" fill="#fff"/></svg>')
    : "");

function loadOrCreate(): Keypair {
  const saved = window.localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      return Keypair.fromSecretKey(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)));
    } catch {
      /* corrupt entry: replace it */
    }
  }
  const kp = Keypair.generate();
  window.localStorage.setItem(STORAGE_KEY, btoa(String.fromCharCode(...kp.secretKey)));
  return kp;
}

async function isDevnet(): Promise<boolean> {
  try {
    const r = await fetch("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getGenesisHash" }) });
    const j = await r.json();
    return j?.result === DEVNET_GENESIS;
  } catch {
    return false;
  }
}

export class PracticeWalletAdapter extends BaseMessageSignerWalletAdapter {
  name = PracticeWalletName;
  url = "https://solana.com/docs/core/accounts";
  icon = ICON;
  readonly supportedTransactionVersions = new Set(["legacy", 0] as const);
  private _kp: Keypair | null = null;
  private _connecting = false;

  get publicKey(): PublicKey | null {
    return this._kp?.publicKey ?? null;
  }
  get connecting() {
    return this._connecting;
  }
  get readyState() {
    return typeof window === "undefined" || !PRACTICE_WALLET_ENABLED ? WalletReadyState.Unsupported : WalletReadyState.Loadable;
  }

  async connect(): Promise<void> {
    if (this.connected || this._connecting) return;
    this._connecting = true;
    try {
      if (!PRACTICE_WALLET_ENABLED) throw new WalletConnectionError("The practice wallet is turned off.");
      if (!(await isDevnet())) throw new WalletConnectionError("The practice wallet works only on Solana devnet.");
      this._kp = loadOrCreate();
      this.emit("connect", this._kp.publicKey);
    } catch (e) {
      const err = e instanceof WalletConnectionError ? e : new WalletConnectionError((e as Error).message, e);
      this.emit("error", err);
      throw err;
    } finally {
      this._connecting = false;
    }
  }

  async disconnect(): Promise<void> {
    this._kp = null; // the key stays in this browser, so reconnecting returns the same test wallet
    this.emit("disconnect");
  }

  async signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T> {
    const kp = this._kp;
    if (!kp) throw new WalletNotConnectedError();
    if (isVersionedTransaction(tx)) tx.sign([kp]);
    else tx.partialSign(kp);
    return tx;
  }

  async signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> {
    return Promise.all(txs.map((t) => this.signTransaction(t)));
  }

  async signMessage(message: Uint8Array): Promise<Uint8Array> {
    const kp = this._kp;
    if (!kp) throw new WalletNotConnectedError();
    return nacl.sign.detached(message, kp.secretKey);
  }
}
