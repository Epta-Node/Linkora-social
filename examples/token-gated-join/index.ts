/**
 * Example: pre-validate a token-gated pool join before sending the tx.
 *
 * Uses `checkTokenGate` to read a token balance and compare it to a gate
 * threshold. The app can show a clear shortfall message instead of failing
 * on-chain.
 */
import { LinkoraClient, checkTokenGate } from "../../packages/sdk/src/index.js";

async function main() {
  const client = new LinkoraClient({
    contractId: process.env.LINKORA_CONTRACT_ID ?? "C...",
    networkPassphrase: process.env.NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
    rpcUrl: process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org",
  });

  const owner = process.env.USER_ADDRESS ?? "G...";
  const gateTokenContractId = process.env.GATE_TOKEN_CONTRACT_ID ?? "C...";
  const threshold = BigInt(process.env.GATE_THRESHOLD ?? "10000000"); // 1 token (7 decimals)

  const gate = await checkTokenGate({
    owner,
    threshold,
    balanceOf: async (address) =>
      client.getTokenBalance({
        contract_id: gateTokenContractId,
        id: address,
      }),
  });

  if (!gate.ok) {
    console.log("Pool join blocked by token gate");
    console.log(`Balance:   ${gate.balance.toString()}`);
    console.log(`Required:  ${gate.threshold.toString()}`);
    console.log(`Shortfall: ${gate.shortfall.toString()}`);
    return;
  }

  console.log("Gate passed, safe to submit join_pool tx");
  // await submitTransaction(client, await client.joinPool({ caller: owner, pool_id: 1n }), signer);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
