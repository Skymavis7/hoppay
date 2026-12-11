// HopPay signing-pipeline test.
// What this proves (no API key needed, no real funds):
//   1. The exact code path the browser app uses for MultiHopper prepared
//      transactions: base64 -> deserialize (v0 + legacy) -> sign ->
//      re-serialize, with signatures verifiable locally.
//   2. A live devnet broadcast — ONLY if devnet SOL can be obtained.
//      api.devnet.solana.com's RPC faucet is closed (410) as of Dec 2026;
//      devnet SOL must come from https://faucet.solana.com (web faucet).
//      If no SOL is available the broadcast test SKIPS itself and says so;
//      the local sign/verify tests still run and still prove the pipeline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Connection, Keypair, PublicKey, SystemProgram,
  Transaction, TransactionMessage, VersionedTransaction, LAMPORTS_PER_SOL,
} from '@solana/web3.js';
import { DEVNET_RPC } from '../mh-api.js';
import nacl from 'tweetnacl';

const connection = new Connection(DEVNET_RPC, 'confirmed');

function b64ToBytes(b64) {
  return Uint8Array.from(Buffer.from(b64, 'base64'));
}
function bytesToB64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

async function tryAirdrop(pubkey, lamports) {
  try {
    const sig = await connection.requestAirdrop(pubkey, lamports);
    await connection.confirmTransaction(sig, 'confirmed');
    return true;
  } catch (e) {
    console.log(`  (airdrop unavailable: ${e.message?.slice(0, 120) || e})`);
    return false;
  }
}

test('v0 tx round-trip: base64 -> deserialize -> sign -> serialize, signature verifies', async () => {
  const payer = Keypair.generate();
  const recipient = Keypair.generate().publicKey;
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: blockhash,
    instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient, lamports: 100000 })],
  }).compileToV0Message();
  const v0 = new VersionedTransaction(msg);
  // Simulate what /prepare returns: unsigned base64.
  const b64 = bytesToB64(v0.serialize());
  // Simulate what the app does: deserialize, sign with the wallet, serialize.
  const restored = VersionedTransaction.deserialize(b64ToBytes(b64));
  restored.sign([payer]);
  assert.equal(restored.signatures.length, 1);
  assert.equal(restored.signatures[0].length, 64);
  assert.ok(restored.signatures[0].some((b) => b !== 0), 'signature must be non-zero');
  // Verify the signature against the message bytes (same check the chain does).
  // web3.js 1.99 has no VersionedTransaction.verifySignatures(), so verify
  // with ed25519 directly: signature[0] signs message.serialize().
  assert.equal(
    nacl.sign.detached.verify(restored.message.serialize(), restored.signatures[0], payer.publicKey.toBytes()),
    true,
  );
  // Re-serialize -> deserialize preserves the signature.
  const again = VersionedTransaction.deserialize(restored.serialize());
  assert.deepEqual(Buffer.from(again.signatures[0]), Buffer.from(restored.signatures[0]));
});

test('legacy tx round-trip: base64 -> Transaction.from -> sign -> serialize, signature verifies', async () => {
  const payer = Keypair.generate();
  const recipient = Keypair.generate().publicKey;
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: blockhash })
    .add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient, lamports: 50000 }));
  const b64 = bytesToB64(tx.serialize({ requireAllSignatures: false }));
  const restored = Transaction.from(b64ToBytes(b64));
  restored.sign(payer);
  assert.equal(restored.verifySignatures(), true);
  const again = Transaction.from(restored.serialize());
  assert.equal(again.verifySignatures(), true);
});

test('devnet broadcast (needs faucet SOL — skips if unavailable)', async (t) => {
  const payer = Keypair.generate();
  const recipient = Keypair.generate().publicKey;
  const funded = await tryAirdrop(payer.publicKey, LAMPORTS_PER_SOL);
  if (!funded) {
    t.skip('No devnet SOL obtainable from this VM (RPC faucet closed). Fund a wallet at https://faucet.solana.com and re-run to test live broadcast.');
    return;
  }
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({
    payerKey: payer.publicKey,
    recentBlockhash: blockhash,
    instructions: [SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient, lamports: 100000 })],
  }).compileToV0Message();
  const v0 = new VersionedTransaction(msg);
  const restored = VersionedTransaction.deserialize(b64ToBytes(bytesToB64(v0.serialize())));
  restored.sign([payer]);
  const sig = await connection.sendRawTransaction(restored.serialize(), { skipPreflight: false });
  const conf = await connection.confirmTransaction(sig, 'confirmed');
  assert.equal(conf.value.err, null, `tx failed: ${JSON.stringify(conf.value.err)}`);
  assert.equal(await connection.getBalance(recipient), 100000);
});

test('devnet USDC mint exists (for the app token list)', async () => {
  const mint = new PublicKey('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
  const info = await connection.getAccountInfo(mint);
  assert.ok(info, 'devnet USDC mint account not found — remove it from the app token list');
  assert.equal(info.owner.toString(), 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
});
