import * as rpc from "@stellar/stellar-sdk/rpc";
import { Buffer } from "buffer";
import {
  Contract,
  nativeToScVal,
  scValToNative,
  Transaction,
  TransactionBuilder,
  Account,
  Address,
  Keypair,
  Operation,
  xdr,
  type FeeBumpTransaction,
} from "@stellar/stellar-base";
import { GeneratedLinkoraClient } from "./generated/client.js";
import {
  Profile,
  Post,
  Pool,
  SimulationResult,
  LedgerFootprint,
  OnChainAttestation,
} from "./types.js";
import { Page, PaginationOptions, fetchPageWithCursor, paginateList } from "./pagination.js";
import {
  mapError,
  NotFoundError,
  SimulationError,
  ValidationError,
  InvalidInputError,
  NetworkError,
  LinkoraError,
  VersionMismatchError,
  ReadResult,
  TryAgainLaterError,
} from "./errors.js";
import { ClassicAccountClient, ClassicBalance } from "./classic.js";
import { ContractState } from "./state.js";
import { GovParameter } from "./generated/types.js";
import type { GovProposal } from "./generated/types.js";
import {
  ConnectionHealthMonitor,
  HealthCheckConfig,
  ConnectionStatusCallback,
  type RpcHealthResult,
} from "./health.js";
import { RetryPolicy, DEFAULT_RETRY_POLICY } from "./config.js";
import { fetchWithTimeout } from "./utils/fetch.js";
import {
  createRpcClientAdapter,
  type QueueSigner,
  type RpcClient,
  type RunOptions,
} from "./queue.js";
import { submitTransaction } from "./submit.js";
import { mapMultiOperationAuth } from "./multi-operation-auth.js";
import {
  type BatchCall,
  type LinkoraBatchCalls,
  buildBatchTransaction,
  encodeBatch,
  linkoraBatchCalls,
} from "./multicall.js";
import { buildBumpSequenceTransaction, buildFeeBumpTransaction } from "./tx-builder.js";
import { parseContractEvent, type SorobanEvent } from "./events/types.js";
import {
  ensureAddress,
  ensureAddressList,
  ensureContractAddress,
  ensureNonEmptyString,
} from "./validate.js";

const { isSimulationError, isSimulationSuccess } = rpc.Api;

const DEFAULT_NETWORK = "Test SDF Network ; September 2015";
const DEFAULT_TIMEOUT = 30;
const MAX_BYTES = 64 * 1024; // 64KB max limit for Soroban host function byte arguments

/**
 * Detect whether a hostname refers to the local machine (loopback only).
 * `localhost`, `127.0.0.0/8` and `[::1]` are considered local. Anything else
 * (including LAN addresses) is treated as remote.
 */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost") return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  return host === "::1" || host === "0:0:0:0:0:0:0:1";
}

/**
 * Resolve the effective `allowHttp` setting.
 *
 * Insecure `http://` is rejected unless explicitly opted-in. Local (loopback)
 * hosts may opt in via `allowHttp: true` (development networks). Non-loopback
 * `http://` hosts are always rejected — even when `allowHttp: true` — so that a
 * misconfigured public RPC can never transit transaction/XDR data in plaintext.
 */
function resolveAllowHttp(config: { rpcUrl: string; allowHttp?: boolean }): boolean {
  const explicit = Boolean(config.allowHttp);
  const isHttp = config.rpcUrl.startsWith("http://");
  if (!isHttp) return explicit ? true : false;

  let hostname = "";
  try {
    hostname = new URL(config.rpcUrl).hostname;
  } catch {
    hostname = config.rpcUrl;
  }

  const local = isLoopbackHost(hostname);

  if (!explicit) {
    throw new Error(
      `Refusing to use insecure HTTP RPC at "${config.rpcUrl}". ` +
        `Local development RPCs must opt in explicitly by passing allowHttp: true. ` +
        `Use an https:// RPC URL for any remote endpoint.`
    );
  }

  if (!local) {
    throw new Error(
      `Refusing to use insecure HTTP RPC at "${config.rpcUrl}". ` +
        `Plaintext HTTP is only permitted for local (loopback) development endpoints. ` +
        `Use an https:// RPC URL.`
    );
  }

  // eslint-disable-next-line no-console
  console.warn(
    `[linkora-sdk] Warning: connecting to an insecure HTTP RPC at "${config.rpcUrl}". ` +
      `This is intended for local development only and should never be used with a ` +
      `production or mainnet endpoint.`
  );

  return true;
}

function scvAddress(value: string): xdr.ScVal {
  return nativeToScVal(value, { type: "address" });
}
function scvString(value: string): xdr.ScVal {
  return nativeToScVal(value);
}
function scvU32(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: "u32" });
}
function scvU64(value: number | bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "u64" });
}
function scvSymbol(value: string): xdr.ScVal {
  return nativeToScVal(value, { type: "symbol" });
}
function scvI128(value: number | bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "i128" });
}
function scvAddressVec(value: string[]): xdr.ScVal {
  return nativeToScVal(
    value.map((addr) => Address.fromString(addr)),
    { type: "vec" }
  );
}

function ensureInteger(value: number | bigint, fieldName: string, min = 0): bigint {
  if (typeof value === "bigint") {
    if (value < BigInt(min)) {
      throw new InvalidInputError(`${fieldName} must be greater than or equal to ${min}.`);
    }
    return value;
  }

  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new InvalidInputError(`${fieldName} must be an integer.`);
  }

  if (value < min) {
    throw new InvalidInputError(`${fieldName} must be greater than or equal to ${min}.`);
  }

  return BigInt(value);
}

function ensurePositiveInteger(value: number | bigint, fieldName: string): bigint {
  return ensureInteger(value, fieldName, 1);
}

function ensureGovParameter(parameter: GovParameter): void {
  const valid = Object.values(GovParameter).includes(parameter);
  if (!valid) {
    throw new InvalidInputError(
      `parameter must be one of: ${Object.values(GovParameter).join(", ")}.`
    );
  }
}

function ensureMaxBytes(value: Uint8Array, fieldName: string, maxBytes: number = MAX_BYTES): void {
  if (value.length > maxBytes) {
    throw new ValidationError(
      `${fieldName} exceeds maximum allowed size of ${maxBytes} bytes (got ${value.length} bytes).`
    );
  }
}

/**
 * Configuration for {@link LinkoraClient}.
 *
 * @example
 * ```ts
 * import type { ClientConfig } from "linkora-sdk";
 *
 * const config: ClientConfig = {
 *   contractId: "C...YOUR_CONTRACT_ID...",
 *   rpcUrl: "https://soroban-testnet.stellar.org",
 *   networkPassphrase: "Test SDF Network ; September 2015",
 *   timeoutMs: 30_000,
 *   allowHttp: false,
 *   // tokenFactoryId: "C...TOKEN_FACTORY_ID...",
 *   // multicallContractId: "C...MULTICALL_CONTRACT_ID...",
 *   // horizonUrl: "https://horizon-testnet.stellar.org",
 *   // healthCheck: { autoStart: true },
 *   // retryPolicy: { maxAttempts: 3 },
 * };
 * ```
 */
export interface ClientConfig {
  /**
   * Soroban contract ID for the deployed Linkora contract.
   * Required. Format: Stellar contract address (`C...`).
   */
  contractId: string;

  /**
   * Soroban RPC endpoint URL used for simulations, reads, and transaction submission.
   * Required. Use an `https://` URL for remote endpoints.
   * Example: `"https://soroban-testnet.stellar.org"`.
   */
  rpcUrl: string;

  /**
   * Stellar network passphrase used to build/sign transactions.
   * Optional. Default: `"Test SDF Network ; September 2015"` (testnet).
   * Mainnet example: `"Public Global Stellar Network ; September 2015"`.
   */
  networkPassphrase?: string;

  /**
   * Contract ID of the token factory contract.
   * Optional. Default: `undefined` (token-factory operations are unavailable until set).
   * Format: Stellar contract address (`C...`).
   */
  tokenFactoryId?: string;

  /**
   * Contract ID of the `LinkoraMulticall` contract, needed for {@link LinkoraClient.batch}.
   * Optional. Default: `undefined` (batch/multicall helpers requiring it will throw if missing).
   * Format: Stellar contract address (`C...`).
   */
  multicallContractId?: string;

  /**
   * Connection health-check options.
   * Optional. Default: disabled unless configured.
   * Set `autoStart: true` to begin periodic health checks immediately after construction.
   */
  healthCheck?: HealthCheckConfig & { autoStart?: boolean };

  /**
   * Timeout in milliseconds for HTTP requests made by the client.
   * Optional. Default: `30000` (30 seconds). Must be a positive number when provided.
   */
  timeoutMs?: number;

  /**
   * Allow insecure `http://` RPC connections (local development networks only).
   *
   * Optional. Default: `false`.
   * - `false` (default): `http://` RPC URLs are rejected unless you explicitly opt in.
   * - `true`: allowed only for loopback hosts (e.g. `http://localhost:8000`).
   *
   * Non-loopback `http://` RPC URLs are always rejected, even when `allowHttp` is `true`,
   * to prevent plaintext transmission of transaction/XDR data.
   */
  allowHttp?: boolean;

  /**
   * Horizon URL for account sequence fetching.
   * Optional. Default: derived from `networkPassphrase` (testnet/public defaults in the client).
   * Example: `"https://horizon-testnet.stellar.org"`.
   */
  horizonUrl?: string;

  /**
   * Retry policy for transient RPC and submission failures.
   * Optional. Default: `DEFAULT_RETRY_POLICY` (`{ maxAttempts: 3, baseDelayMs: 500, maxDelayMs: 10000 }`),
   * merged with any provided fields.
   * Accepted values are the fields of `RetryPolicy`: `maxAttempts`, `baseDelayMs`, and `maxDelayMs`.
   */
  retryPolicy?: Partial<RetryPolicy>;
}

/** Parameters for deploying a creator token through the token factory. */
export interface DeployCreatorTokenParams {
  deployer: string;
  name: string;
  symbol: string;
  decimals: number;
  initialSupply: bigint;
}

/** Parameters for setting a profile and deploying its creator token in one call (the deployer is `user`). */
export interface SetProfileWithNewTokenParams {
  user: string;
  username: string;
  tokenParams: Omit<DeployCreatorTokenParams, "deployer">;
}

/**
 * Slippage protection options for pool withdrawals.
 *
 * - `minOut`: minimum amount the recipient must receive. The withdrawal
 *   reverts when the pool would deliver less than this.
 * - `deadline`: Unix timestamp after which the withdrawal is no longer valid.
 */
export interface PoolWithdrawOptions {
  minOut?: number | bigint;
  deadline?: number | bigint;
}

/**
 * Typed client for all Linkora social contract methods.
 *
 * Extends the auto-generated GeneratedLinkoraClient with connection management,
 * error handling, and type conversions (e.g. bigint ↔ number).
 */
export class LinkoraClient extends GeneratedLinkoraClient {
  public readonly classic: ClassicAccountClient;
  private tokenFactoryId?: string;
  private readonly _multicallContractId?: string;
  private readonly _rpcUrl: string;
  private readonly _networkPassphrase: string;
  private readonly _contractId: string;
  private readonly _healthMonitor: ConnectionHealthMonitor;
  private readonly _timeoutMs: number;
  private readonly _allowHttp: boolean;
  private readonly _horizonUrl?: string;
  private readonly _rpcServer: rpc.Server;
  private readonly _retryPolicy: RetryPolicy;
  private readonly _listeners: Map<string, Set<Function>> = new Map();

  constructor(config: ClientConfig) {
    this._retryPolicy = {
      ...DEFAULT_RETRY_POLICY,
      ...(config.retryPolicy ?? {}),
    };
    super({
      contractId: config.contractId,
      rpcUrl: config.rpcUrl,
      networkPassphrase: config.networkPassphrase || DEFAULT_NETWORK,
      allowHttp: config.allowHttp,
    });
    this._contractId = config.contractId;
    this.tokenFactoryId = config.tokenFactoryId;
    this._multicallContractId = config.multicallContractId;
    this._rpcUrl = config.rpcUrl;
    this._networkPassphrase = config.networkPassphrase || DEFAULT_NETWORK;
    this._timeoutMs = config.timeoutMs ?? 30_000;
    this._allowHttp = resolveAllowHttp({ rpcUrl: config.rpcUrl, allowHttp: config.allowHttp });
    this._horizonUrl = config.horizonUrl;

    this._rpcServer = new rpc.Server(this._rpcUrl, { allowHttp: this._allowHttp });

    this.classic = new ClassicAccountClient({
      networkPassphrase: this._networkPassphrase,
      horizonUrl: this._horizonUrl,
      timeoutMs: this._timeoutMs,
    });

    const { autoStart, ...healthCfg } = config.healthCheck ?? {};
    this._healthMonitor = new ConnectionHealthMonitor(
      this._rpcUrl,
      healthCfg,
      this._rpcServer,
      this._networkPassphrase
    );
    if (autoStart) this._healthMonitor.start();
  }

  /** Get the shared client-wide RPC server instance. */
  public get rpcServer(): rpc.Server {
    return this._rpcServer;
  }

  /** Return the client-wide RPC server handle. */
  public createRpcServer(): rpc.Server {
    return this._rpcServer;
  }

  /** Build a string-XDR {@link RpcClient} adapter for use with `TransactionQueue`. */
  createRpcClient(): RpcClient {
    return createRpcClientAdapter(
      this.createRpcServer(),
      this._networkPassphrase,
      async (accountId) => {
        const account = await this.classic.getAccount(accountId);
        return { sequence: account.sequence, ledger: account.last_modified_ledger };
      }
    );
  }

  /**
   * Convenience method to sign and submit a transaction using the TransactionQueue.
   *
   * @param xdrOrTx The transaction to submit (base64 XDR string or Transaction object).
   * @param signer The wallet signer.
   * @param opts Optional run options.
   * @returns The transaction hash.
   */
  async submitTransaction(
    xdrOrTx: string | Transaction,
    signer: QueueSigner,
    opts?: RunOptions
  ): Promise<string> {
    return submitTransaction(this, xdrOrTx, signer, opts);
  }

  /**
   * Simulate a transaction without submitting it (dry-run, issue #2025).
   * Returns the simulation result including revert reason and estimated fee.
   */
  async dryRunTransaction(
    xdrOrTx: string | Transaction
  ): Promise<SimulationResult & { estimatedFee: string; contractErrorCode?: string }> {
    const xdrString = typeof xdrOrTx === "string" ? xdrOrTx : xdrOrTx.toEnvelope().toXDR("base64");
    const server = this.createRpcServer();
    const tx = TransactionBuilder.fromXDR(xdrString, this._networkPassphrase);
    const result = await server.simulateTransaction(tx as any);
    if (isSimulationError(result)) {
      const err = (result as any).error ?? "Simulation failed";
      const m = String(err).match(/Error\(Contract,\s*#?(\d+)\)|#(\d+)/);
      const code = m ? (m[1] ?? m[2]) : undefined;
      return {
        success: false,
        resourceFee: "0",
        estimatedFee: "0",
        error: String(err),
        ...(code ? { contractErrorCode: code } : {}),
        eventLog: (result as any).events,
      };
    }
    if (!isSimulationSuccess(result)) {
      return { success: false, resourceFee: "0", estimatedFee: "0", error: "Unknown simulation error" };
    }
    const min = (result as any).minResourceFee ?? "0";
    return {
      success: true,
      resourceFee: String(min),
      estimatedFee: String(min),
      sorobanData: (result as any).transactionData
        ? (typeof (result as any).transactionData.toXDR === "function" ? (result as any).transactionData.toXDR("base64") : undefined)
        : undefined,
      eventLog: (result as any).events,
    };
  }

  /** Read current fee stats and return a recommended inclusive fee (issue #2026). */
  async estimateFee(options: { multiplier?: number; minFee?: string } = {}): Promise<import("./tx-fees.js").RecommendedFee & { stats: import("./tx-fees.js").FeeStatsLike }> {
    const { estimateSorobanFee } = await import("./tx-fees.js");
    return estimateSorobanFee(this.createRpcServer(), options);
  }

  /** Clone a signed/pending transaction as a fee-bump with a higher fee (issue #2026). */
  bumpFee(innerTx: Transaction | string, feePayer: string, fee: string): FeeBumpTransaction {
    return buildFeeBumpTransaction(innerTx, feePayer, fee, this._networkPassphrase);
  }

  /**
   * Ping the RPC endpoint once. Returns true if reachable.
   *
   * @returns A promise that resolves to true if the node responds successfully, false otherwise.
   *
   * @example
   * ```ts
   * const isHealthy = await client.healthCheck();
   * if (!isHealthy) {
   *   console.warn("RPC node is unreachable");
   * }
   * ```
   */
  healthCheck(): Promise<boolean> {
    return this._healthMonitor.healthCheck();
  }

  /** Return detailed RPC health including the configured and reported network identity. */
  getHealthResult(): Promise<RpcHealthResult> {
    return this._healthMonitor.getHealthResult();
  }

  /**
   * Register a callback for connection status changes ("connected" | "disconnected").
   * Starts the periodic health-check loop on first call if not already running.
   * Re-registering the same callback reference is a no-op, so this is safe to call
   * repeatedly with a stable callback (e.g. from a React effect on every render).
   *
   * @param callback Function invoked when the connection state transitions.
   * @returns An unsubscribe function that removes this listener.
   *
   * @example
   * ```ts
   * client.onConnectionStatusChange((status) => {
   *   if (status === "disconnected") {
   *     console.error("Lost connection to Soroban RPC!");
   *   } else {
   *     console.log("Connected to Soroban RPC.");
   *   }
   * });
   * ```
   */
  onConnectionStatusChange(callback: ConnectionStatusCallback): () => void {
    return this._healthMonitor.onConnectionStatusChange(callback);
  }

  /**
   * Stop the periodic health-check loop.
   *
   * @example
   * ```ts
   * // Clean up resources when shutting down
   * client.stopHealthChecks();
   * ```
   */
  stopHealthChecks(): void {
    this._healthMonitor.stop();
  }

  // ── Soroban simulation and transaction preparation ─────────────────────────

  /**
   * Simulate a write operation and return fee and footprint information.
   * Uses a fresh op factory each call to avoid XDR object reuse across transactions.
   *
   * @param method The contract method to invoke.
   * @param args The arguments to pass to the method, encoded as `xdr.ScVal`.
   *
   * @returns The simulation result, containing the resource fee and ledger footprint.
   *
   * @throws {SimulationError} If the simulation fails (e.g., due to a contract trap or missing authorization).
   *
   * @see {@link https://developers.stellar.org/docs/learn/smart-contract-transactions/simulate-transaction Stellar Simulation Docs}
   *
   * @example
   * ```ts
   * import { nativeToScVal } from "@stellar/stellar-sdk";
   *
   * try {
   *   const result = await client.simulate(
   *     "follow",
   *     nativeToScVal("GBFOY...", { type: "address" }),
   *     nativeToScVal("GCO23...", { type: "address" })
   *   );
   *   console.log("Estimated fee:", result.resourceFee);
   * } catch (error) {
   *   console.error("Simulation failed:", error.message);
   * }
   * ```
   */
  async simulate(method: string, ...args: Array<xdr.ScVal | Account>): Promise<SimulationResult> {
    // Issue #1356: the trailing argument may optionally be the real source
    // `Account`, so the reported footprint/soroban-data is derived from the
    // SAME pipeline the submit path uses (and therefore matches it exactly).
    const rest: unknown[] = [...args];
    let sourceAccount: Account | undefined;
    if (rest.length > 0 && rest[rest.length - 1] instanceof Account) {
      sourceAccount = rest.pop() as Account;
    }
    if (!sourceAccount) {
      const source = Keypair.random();
      sourceAccount = new Account(source.publicKey(), "0");
    }

    const scValArgs = rest as xdr.ScVal[];
    const { simulation } = await this.simulateInvocationOnContract(
      method,
      this._contractId,
      sourceAccount,
      scValArgs
    );

    // Footprint and soroban transaction data are extracted by the ONE shared
    // pipeline (issue #1356) — the same artifact the submit path signs and
    // sends, so a dry-run cannot diverge from the real submission.
    const resourceFee = isSimulationSuccess(simulation) ? simulation.minResourceFee || "0" : "0";
    const { footprint, sorobanData } = this.extractSorobanArtifacts(simulation);

    return { success: true, resourceFee, footprint, sorobanData };
  }

  /**
   * Shared footprint/soroban-data pipeline (issue #1356).
   *
   * Builds the invocation transaction ONCE, runs the simulation through the
   * RPC server, and assembles the submit-ready transaction from the
   * simulation (resource fees + soroban transaction data + auth entries).
   * Both the dry-run reporter (`simulate`) and the submission path
   * (`prepareTransaction`, whose output is what gets signed and submitted)
   * MUST use this single pipeline so a simulation cannot diverge from the
   * real submission on footprint entry count or data amount.
   */
  private async simulateInvocationOnContract(
    method: string,
    contractId: string,
    sourceAccount: Account,
    args: xdr.ScVal[]
  ): Promise<{ simulation: rpc.Api.SimulateTransactionResponse; assembled: Transaction }> {
    const server = this.createRpcServer();
    const contract = new Contract(contractId);

    const rawTx = new TransactionBuilder(sourceAccount, {
      fee: "100",
      networkPassphrase: this._networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(DEFAULT_TIMEOUT)
      .build();

    const simulation = await server.simulateTransaction(rawTx);

    if (isSimulationError(simulation)) {
      throw new SimulationError(
        `Transaction simulation failed: ${simulation.error}`,
        simulation.events,
        simulation.error
      );
    }

    if (!isSimulationSuccess(simulation) || !simulation.result) {
      throw new SimulationError("Unknown simulation error", undefined, simulation);
    }

    // assembleTransaction applies resource fees, soroban transaction data and
    // the auth entries produced by simulation (required by require_auth()).
    const assembled = rpc.assembleTransaction(rawTx, simulation).build() as Transaction;

    return { simulation, assembled };
  }

  /**
   * Shared extraction of the ledger footprint and soroban transaction data
   * from a simulation result — the single source both the dry-run report and
   * the submit path read from (issue #1356).
   */
  private extractSorobanArtifacts(simulation: rpc.Api.SimulateTransactionResponse): {
    footprint: LedgerFootprint;
    sorobanData?: string;
  } {
    let footprint: LedgerFootprint = { readOnly: [], readWrite: [] };
    let sorobanData: string | undefined;

    // transactionData is only present on a successful simulation response.
    if (isSimulationSuccess(simulation) && simulation.transactionData) {
      try {
        const built = simulation.transactionData.build();
        const fp = built.resources().footprint();
        footprint = {
          readOnly: fp.readOnly().map((e: unknown) => JSON.stringify(e)),
          readWrite: fp.readWrite().map((e: unknown) => JSON.stringify(e)),
        };
        // The assembled submit artifact carries exactly this soroban
        // transaction data, so reporting it lets callers assert parity.
        sorobanData = built.toXDR("base64");
      } catch {
        // Keep empty footprint if structure extraction fails
      }
    }

    return { footprint, sorobanData };
  }

  /**
   * Prepare a transaction for signing by simulating it with a temp keypair, then
   * building the real tx for sourceAccount with injected fees and footprint.
   * The operation is built independently for each transaction to avoid XDR state sharing.
   *
   * @param method The contract method to invoke.
   * @param sourceAccount The actual Stellar account that will sign and execute the transaction.
   * @param args The arguments to pass to the method, encoded as `xdr.ScVal`.
   *
   * @returns The prepared, unsigned `Transaction` ready for authorization.
   *
   * @throws {SimulationError} If preparing the transaction fails during simulation.
   *
   * @see {@link https://developers.stellar.org/docs/learn/fundamentals/transactions Stellar Transactions Docs}
   *
   * @example
   * ```ts
   * import { Account, nativeToScVal } from "@stellar/stellar-sdk";
   *
   * const sourceAccount = new Account("GBFOY...", "1234567890");
   * try {
   *   const tx = await client.prepareTransaction(
   *     "create_post",
   *     sourceAccount,
   *     nativeToScVal("GBFOY...", { type: "address" }),
   *     nativeToScVal("Hello World")
   *   );
   *   console.log("Prepared transaction XDR:", tx.toEnvelope().toXDR("base64"));
   * } catch (error) {
   *   console.error("Failed to prepare transaction:", error.message);
   * }
   * ```
   */
  async prepareTransaction(
    method: string,
    sourceAccount: Account,
    ...args: xdr.ScVal[]
  ): Promise<Transaction> {
    return this.prepareTransactionOnContract(method, this._contractId, sourceAccount, ...args);
  }

  /**
   * Like {@link prepareTransaction}, but builds the Soroban invocation against an
   * arbitrary contract (e.g. a SEP-41 token contract) instead of the Linkora
   * contract. Used to prepare the token `increase_allowance` pre-approval step.
   */
  private async prepareTransactionOnContract(
    method: string,
    contractId: string,
    sourceAccount: Account,
    ...args: xdr.ScVal[]
  ): Promise<Transaction> {
    // Issue #1356: route preparation through the ONE shared
    // simulate-and-assemble pipeline so the submitted transaction carries
    // exactly the footprint/soroban-data the simulation reported.
    const { assembled } = await this.simulateInvocationOnContract(
      method,
      contractId,
      sourceAccount,
      args
    );
    return assembled;
  }

  /**
   * Build a multi-operation transaction with multiple Soroban invocations.
   * Operations are freshly constructed for both the simulation and the real transaction
   * to avoid XDR object reuse across different TransactionBuilder instances.
   *
   * @param sourceAccount The Stellar account that will pay the fees and provide sequence.
   * @param ops An array of operations specifying the method names and their arguments.
   *
   * @returns The prepared, unsigned multi-operation `Transaction`.
   *
   * @throws {SimulationError} If the combined simulation of the operations fails.
   *
   * @example
   * ```ts
   * import { Account, nativeToScVal } from "@stellar/stellar-sdk";
   *
   * const sourceAccount = new Account("GBFOY...", "1234567890");
   * try {
   *   const tx = await client.buildMultiOpTx(sourceAccount, [
   *     {
   *       method: "follow",
   *       args: [
   *         nativeToScVal("GBFOY...", { type: "address" }),
   *         nativeToScVal("GCO23...", { type: "address" })
   *       ]
   *     },
   *     {
   *       method: "like_post",
   *       args: [
   *         nativeToScVal("GBFOY...", { type: "address" }),
   *         nativeToScVal(42, { type: "u32" })
   *       ]
   *     }
   *   ]);
   *   console.log("Prepared multi-op transaction hash:", tx.hash().toString("hex"));
   * } catch (error) {
   *   console.error("Failed to build multi-op transaction:", error.message);
   * }
   * ```
   */
  async buildMultiOpTx(
    sourceAccount: Account,
    ops: Array<{ method: string; args: xdr.ScVal[] }>
  ): Promise<Transaction> {
    const server = this._rpcServer;
    const contract = new Contract(this._contractId);

    const tempSource = Keypair.random();
    const tempAccount = new Account(tempSource.publicKey(), "0");
    const tempBuilder = new TransactionBuilder(tempAccount, {
      fee: "100",
      networkPassphrase: this._networkPassphrase,
    });
    for (const op of ops) {
      tempBuilder.addOperation(contract.call(op.method, ...op.args));
    }
    const tempTx = tempBuilder.setTimeout(DEFAULT_TIMEOUT).build();

    const simulationResult = await server.simulateTransaction(tempTx);

    if (isSimulationError(simulationResult)) {
      throw new SimulationError(
        `Multi-operation transaction simulation failed: ${simulationResult.error}`,
        simulationResult.events,
        simulationResult.error
      );
    }

    if (!isSimulationSuccess(simulationResult) || !simulationResult.result) {
      throw new SimulationError(
        "Unknown simulation error during multi-op transaction preparation",
        undefined,
        simulationResult
      );
    }

    // rpc.assembleTransaction only supports single-invoke transactions, so for
    // multi-op transactions apply each op's simulated auth entries manually.
    const results = Array.isArray(simulationResult.result) ? simulationResult.result : [];

    const authByOperation = mapMultiOperationAuth(results, ops);

    const realBuilder = new TransactionBuilder(sourceAccount, {
      fee: String(Number(simulationResult.minResourceFee || "0") + 100),
      networkPassphrase: this._networkPassphrase,
    });
    ops.forEach((opDef, i) => {
      const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
        new xdr.InvokeContractArgs({
          contractAddress: (
            new Contract(this._contractId) as unknown as {
              address(): { toScAddress(): xdr.ScAddress };
            }
          )
            .address()
            .toScAddress(),
          functionName: opDef.method,
          args: opDef.args,
        })
      );
      realBuilder.addOperation(
        Operation.invokeHostFunction({
          func,
          auth: authByOperation[i],
        })
      );
    });

    let readyBuilder = realBuilder.setTimeout(DEFAULT_TIMEOUT);

    const sorobanData = simulationResult.transactionData;
    if (sorobanData) {
      readyBuilder = readyBuilder.setSorobanData(sorobanData.build());
    }

    return readyBuilder.build() as Transaction;
  }

  // ── Atomic batches (multicall, Epta-Node#1767) ───────────────────────────

  /**
   * Builders for the Linkora calls a batch can contain, bound to this
   * client's contract.
   *
   * @example
   * ```ts
   * const { follow, tip } = client.calls;
   * const xdr = await client.prepareBatchTx(me, [follow(me, creator), tip(me, 7n, usdc, 50n)]);
   * ```
   */
  get calls(): LinkoraBatchCalls {
    return linkoraBatchCalls(this._contractId);
  }

  private requireMulticallId(): string {
    if (!this._multicallContractId) {
      throw new InvalidInputError(
        "multicallContractId is not configured; pass it to the LinkoraClient constructor."
      );
    }
    return this._multicallContractId;
  }

  /**
   * Run several calls as one atomic transaction via the multicall contract:
   * one signature, and if any call fails none of them take effect.
   *
   * @param caller The account that authorizes the batch (and every call in it).
   * @param calls Up to 16 calls, e.g. from {@link LinkoraClient.calls}.
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   */
  batch(caller: string, calls: BatchCall[]): string {
    const source = new Account(Keypair.random().publicKey(), "0");
    return buildBatchTransaction({
      multicallContractId: this.requireMulticallId(),
      caller,
      calls,
      source,
      networkPassphrase: this._networkPassphrase,
      timeoutSeconds: DEFAULT_TIMEOUT,
    })
      .toEnvelope()
      .toXDR("base64");
  }

  /**
   * Build a submittable, simulated batch transaction with `caller` as the
   * source account. Simulation records the authorization tree covering every
   * call, so the wallet signs once.
   *
   * @param caller The account that authorizes and pays for the batch.
   * @param calls Up to 16 calls, e.g. from {@link LinkoraClient.calls}.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareBatchTx(caller: string, calls: BatchCall[], horizonUrl?: string): Promise<string> {
    const multicallId = this.requireMulticallId();
    const args = encodeBatch(caller, calls);
    const sourceAccount = await this.getAccountForTx(caller, horizonUrl);
    const tx = await this.prepareTransactionOnContract(
      "execute",
      multicallId,
      sourceAccount,
      ...args
    );
    return tx.toEnvelope().toXDR("base64");
  }

  // TODO(#1044): Add pagination support (cursor, limit params) to event fetching methods
  // ── Override read methods with error handling ─────────────────────────────

  /**
   * Fetch a user profile by address.
   *
   * @param address The Stellar public key of the user.
   * @returns The user's Profile, or null if not found.
   *
   * @example
   * ```ts
   * const profile = await client.getProfile("GBFOY...");
   * if (profile) {
   *   console.log(`Username: ${profile.username}`);
   * } else {
   *   console.log("Profile not found.");
   * }
   * ```
   */
  async getProfile(address: string): Promise<Profile | null> {
    try {
      return await super.getProfile(address);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  }

  /**
   * Get the total number of profiles registered on the platform.
   *
   * @returns The total profile count.
   *
   * @example
   * ```ts
   * const count = await client.getProfileCount();
   * console.log(`Total users: ${count.toString()}`);
   * ```
   */
  async getProfileCount(): Promise<bigint> {
    return super.getProfileCount();
  }

  /**
   * Look up the most recent on-chain analytics attestation recorded for a
   * creator. Attestations are emitted by the contract's
   * `verify_analytics_attestation` entrypoint as `AttestationVerifiedEvent`s.
   *
   * Returns the latest matching attestation, or `null` when the account has
   * never been attested on-chain.
   *
   * @example
   * ```ts
   * const attestation = await client.getAnalyticsAttestation("GB...");
   * if (attestation) console.log(attestation.oracleName);
   * ```
   */
  async getAnalyticsAttestation(creator: string): Promise<OnChainAttestation | null> {
    const attestations = await this.getAnalyticsAttestations(creator);
    const latest = attestations[attestations.length - 1];
    return latest ?? null;
  }

  /**
   * Return every on-chain analytics attestation recorded for a creator,
   * ordered oldest to newest.
   */
  async getAnalyticsAttestations(creator: string): Promise<OnChainAttestation[]> {
    const response = await this._rpcServer.getEvents({
      startLedger: 1,
      filters: [
        {
          type: "contract",
          contractIds: [this._contractId],
        },
      ],
      limit: 200,
    });

    const results: OnChainAttestation[] = [];
    for (const raw of response.events) {
      const rawEvent: SorobanEvent = {
        ledger: raw.ledger,
        ledgerClosedAt: raw.ledgerClosedAt,
        contractId: raw.contractId ? raw.contractId.toString() : undefined,
        id: raw.id,
        topics: raw.topic.map((t) => t.toXDR("base64")),
        data: raw.value.toXDR("base64"),
        txHash: raw.txHash,
      };

      const parsed = parseContractEvent(rawEvent);
      if (!parsed || parsed.type !== "attestation_verified") continue;
      if (parsed.creator !== creator) continue;
      results.push({
        creator: parsed.creator,
        oracleName: parsed.oracle_name,
        reportHash: parsed.report_hash,
        windowStart: parsed.window_start,
        windowEnd: parsed.window_end,
        txHash: parsed.meta.txHash,
        ledger: parsed.meta.ledger,
      });
    }
    return results;
  }

  /**
   * Fetch a post by its ID.
   *
   * @param postId The ID of the post.
   * @returns The Post object, or null if it does not exist.
   *
   * @example
   * ```ts
   * const post = await client.getPost(123n);
   * if (post) {
   *   console.log(`Post content: ${post.content}`);
   * } else {
   *   console.log("Post not found.");
   * }
   * ```
   */
  async getPost(postId: number | bigint): Promise<Post | null> {
    try {
      return await super.getPost(BigInt(postId));
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  }

  /**
   * Get the total number of posts created on the platform.
   *
   * @returns The total post count.
   *
   * @example
   * ```ts
   * const count = await client.getPostCount();
   * console.log(`Total posts: ${count.toString()}`);
   * ```
   */
  async getPostCount(): Promise<bigint> {
    return super.getPostCount();
  }

  /**
   * Fetch the configured maximum post content length from the contract.
   *
   * Falls back to the Rust default `MAX_CONTENT_LEN` (280 bytes, defined in
   * `packages/contracts/contracts/linkora-contracts/src/validation.rs`) when
   * the contract has no override stored.
   *
   * @returns The max post content length in UTF-8 bytes.
   *
   * @example
   * ```ts
   * const max = await client.getMaxPostContentLen();
   * console.log(`Max post length: ${max} bytes`);
   * ```
   */
  async getMaxPostContentLen(): Promise<number> {
    const retval = await this.simulateCallOnContract(this._contractId, "get_max_post_content_len");
    if (!retval) return 280;
    return Number(scValToNative(retval));
  }

  /**
   * Get the number of likes a post has received.
   *
   * @param postId The ID of the post.
   * @returns The like count.
   *
   * @example
   * ```ts
   * const likes = await client.getLikeCount(123n);
   * console.log(`Post has ${likes.toString()} likes`);
   * ```
   */
  async getLikeCount(postId: number | bigint): Promise<bigint> {
    return super.getLikeCount(BigInt(postId));
  }

  /**
   * Execute a read function and wrap the outcome into a discriminated ReadResult<T>.
   * Callers can distinguish valid values, missing/empty data, and transport errors.
   */
  async executeReadResult<T>(fn: () => Promise<T | null>): Promise<ReadResult<T>> {
    try {
      const value = await fn();
      if (value === null) {
        return { ok: true, value: null, absent: true };
      }
      return { ok: true, value };
    } catch (error: unknown) {
      const linkoraErr = error instanceof LinkoraError ? error : mapError(error);
      if (linkoraErr instanceof NotFoundError) {
        return { ok: true, value: null, absent: true };
      }
      return { ok: false, error: linkoraErr };
    }
  }

  /**
   * Batch multiple contract read/simulation operations into a single RPC roundtrip.
   *
   * @param ops Array of contract operations specifying function method and ScVal arguments.
   * @returns Array of ScVal return values (or null for empty results).
   */
  async batchSimulate(
    ops: Array<{ contractId?: string; method: string; args: xdr.ScVal[] }>
  ): Promise<Array<xdr.ScVal | null>> {
    if (ops.length === 0) return [];

    const tempSource = Keypair.random();
    const tempAccount = new Account(tempSource.publicKey(), "0");
    const tempBuilder = new TransactionBuilder(tempAccount, {
      fee: "100",
      networkPassphrase: this._networkPassphrase,
    });

    for (const opDef of ops) {
      const targetContractId = opDef.contractId ?? this._contractId;
      const contract = new Contract(targetContractId);
      tempBuilder.addOperation(contract.call(opDef.method, ...opDef.args));
    }

    const tempTx = tempBuilder.setTimeout(DEFAULT_TIMEOUT).build();
    const simulationResult = await this._rpcServer.simulateTransaction(tempTx);

    if (isSimulationError(simulationResult)) {
      throw mapError(simulationResult.error);
    }

    if (!isSimulationSuccess(simulationResult) || !simulationResult.result) {
      return ops.map(() => null);
    }

    const results = simulationResult.result ?? [];
    return ops.map((_, i) => {
      const entry = (results as unknown as Array<{ retval?: xdr.ScVal }>)[i];
      return entry?.retval ?? null;
    });
  }

  /**
   * Read the contract version or capability marker from the connected contract.
   * Returns the version string if supported by the contract, or "unknown".
   */
  async getContractVersion(): Promise<string> {
    try {
      const retval = await this.simulateCallOnContract(this._contractId, "version");
      if (!retval) return "unknown";
      return (scValToNative(retval) as string) ?? "unknown";
    } catch {
      return "unknown";
    }
  }

  /**
   * Verify that the contract version matches the expected capability version.
   *
   * @param expectedVersion The required contract version.
   * @throws {VersionMismatchError} If the deployed contract version does not match.
   */
  async verifyContractVersion(expectedVersion: string): Promise<boolean> {
    const actualVersion = await this.getContractVersion();
    if (actualVersion !== "unknown" && actualVersion !== expectedVersion) {
      throw new VersionMismatchError(
        `Contract version mismatch: expected "${expectedVersion}", but deployed contract returned "${actualVersion}".`,
        { expected: expectedVersion, actual: actualVersion }
      );
    }
    return true;
  }

  /**
   * Fetch classic Stellar account balances (native XLM and tokens) via Horizon.
   */
  getClassicAccountBalances(address: string): Promise<ClassicBalance[]> {
    return this.classic.getAccountBalances(address);
  }

  /**
   * Fetch non-native asset trustlines for a classic account via Horizon.
   */
  getClassicAccountTrustlines(address: string): Promise<ClassicBalance[]> {
    return this.classic.getAccountTrustlines(address);
  }

  /**
   * Get the current treasury address where protocol fees are sent.
   *
   * @returns The treasury Stellar public key, or null if not set.
   */
  async getTreasury(): Promise<string | null> {
    try {
      return await super.getTreasury();
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  }

  /**
   * Fetch the global state of the contract, including version and implementation WASM hash.
   *
   * @returns The ContractState object.
   */
  async getContractState(): Promise<ContractState> {
    const retval = await this.simulateCallOnContract(this._contractId, "get_contract_state");
    if (!retval) {
      throw new Error("Failed to read contract state");
    }
    const raw: unknown = scValToNative(retval);
    if (typeof raw !== "object" || raw === null) {
      throw new Error("Contract returned an invalid contract state.");
    }
    const state = raw as Record<string, unknown>;
    const version = Number(state.version);
    const implementationHash = state.implementation_wasm_hash;
    if (
      !Number.isSafeInteger(version) ||
      (implementationHash != null && !(implementationHash instanceof Uint8Array))
    ) {
      throw new Error("Contract returned malformed contract state fields.");
    }
    return {
      version,
      implementation_wasm_hash:
        implementationHash == null ? null : Buffer.from(implementationHash as Uint8Array),
    };
  }

  /**
   * Check whether the contract is currently paused. While paused, all state-mutating
   * calls (follow, post, tip, etc.) will fail simulation.
   *
   * @returns True if the contract is paused, false otherwise.
   *
   * @example
   * ```ts
   * if (await client.isPaused()) {
   *   console.warn("Linkora is temporarily paused.");
   * }
   * ```
   */
  async isPaused(): Promise<boolean> {
    const retval = await this.simulateCallOnContract(this._contractId, "is_paused");
    if (!retval) return false;
    return Boolean(scValToNative(retval));
  }

  /**
   * Fetch a multi-sig pool by its unique ID.
   *
   * @param poolId The unique identifier of the pool.
   * @returns The Pool object, or null if not found.
   *
   * @example
   * ```ts
   * const pool = await client.getPool("my-community-pool");
   * if (pool) {
   *   console.log(`Pool balance: ${pool.balance.toString()}`);
   * }
   * ```
   */
  async getPool(poolId: string): Promise<Pool | null> {
    try {
      return await super.getPool(poolId);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  }

  // ── DM key methods ───────────────────────────────────────────────────────

  /**
   * Get the X25519 public key published by a user for encrypted direct messages.
   *
   * @param address The Stellar public key of the user.
   * @returns The 32-byte X25519 public key, or null if not set.
   *
   * @example
   * ```ts
   * const dmKey = await client.getDmKey("GBFOY...");
   * if (dmKey) {
   *   console.log("Found DM key, ready to encrypt messages.");
   * } else {
   *   console.log("User has not published a DM key.");
   * }
   * ```
   */
  async getDmKey(address: string): Promise<Uint8Array | null> {
    try {
      return await super.getDmKey(address);
    } catch (e) {
      if (e instanceof NotFoundError) return null;
      throw e;
    }
  }

  /**
   * Publish a user's X25519 public key for encrypted direct messages.
   *
   * @param user The Stellar public key of the user.
   * @param x25519PubKey The 32-byte X25519 public key.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @throws {ValidationError} If the public key is not exactly 32 bytes.
   *
   * @example
   * ```ts
   * import { box } from "tweetnacl";
   *
   * const keypair = box.keyPair();
   * const txOp = client.publishDmKey("GBFOY...", keypair.publicKey);
   * console.log("Operation XDR:", txOp);
   * ```
   */
  publishDmKey(user: string, x25519PubKey: Uint8Array): string {
    if (x25519PubKey.length !== 32) {
      throw new ValidationError("X25519 public key must be exactly 32 bytes", {
        actual: x25519PubKey.length,
        expected: 32,
      });
    }
    return super.publishDmKey(user, x25519PubKey);
  }

  /**
   * Build a publish_dm_key transaction with the caller as the proper source
   * account so it can be signed directly by a browser wallet (e.g. Freighter).
   *
   * Unlike publishDmKey(), which uses a random placeholder account, this method:
   *  1. Fetches the real account sequence from Horizon.
   *  2. Simulates the transaction to obtain accurate resource fees.
   *  3. Returns a base64-encoded XDR ready for wallet signing and RPC submission.
   *
   * @param userAddress The Stellar public key of the user.
   * @param x25519PubKey The 32-byte X25519 public key.
   * @param horizonUrl Optional Horizon URL to use. If not provided, it defaults based on the network passphrase.
   *
   * @returns The base64-encoded transaction envelope XDR.
   *
   * @throws {ValidationError} If the public key is not exactly 32 bytes.
   * @throws {NetworkError} If fetching the account sequence from Horizon fails.
   *
   * @see {@link https://developers.stellar.org/api/horizon Stellar Horizon API}
   *
   * @example
   * ```ts
   * import { box } from "tweetnacl";
   *
   * try {
   *   const keypair = box.keyPair();
   *   const txXdr = await client.prepareDmKeyTx(
   *     "GBFOY...",
   *     keypair.publicKey
   *   );
   *   console.log("Ready to sign:", txXdr);
   * } catch (error) {
   *   console.error("Failed to prepare DM key tx:", error.message);
   * }
   * ```
   */
  async prepareDmKeyTx(
    userAddress: string,
    x25519PubKey: Uint8Array,
    horizonUrl?: string
  ): Promise<string> {
    if (x25519PubKey.length !== 32) {
      throw new ValidationError("X25519 public key must be exactly 32 bytes", {
        actual: x25519PubKey.length,
        expected: 32,
      });
    }

    const sourceAccount = await this.getAccountForTx(userAddress, horizonUrl);
    const tx = await this.prepareTransaction(
      "publish_dm_key",
      sourceAccount,
      nativeToScVal(userAddress, { type: "address" }),
      nativeToScVal(Array.from(x25519PubKey), { type: "bytes" })
    );

    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Helper to fetch the latest sequence number from Horizon and return a Stellar Account.
   */
  private async getAccountForTx(userAddress: string, horizonUrl?: string): Promise<Account> {
    const effectiveHorizonUrl = horizonUrl ?? this._horizonUrl ?? this.getDefaultHorizonUrl();
    const res = await fetchWithTimeout(
      `${effectiveHorizonUrl}/accounts/${userAddress}`,
      undefined,
      this._timeoutMs
    );
    if (!res.ok) {
      throw new NetworkError(
        `Could not fetch account from Horizon (HTTP ${res.status}). ` +
          `Make sure the wallet is funded on the correct network.`
      );
    }
    const data = (await res.json()) as { sequence: string };
    return new Account(userAddress, data.sequence);
  }

  private getDefaultHorizonUrl(): string {
    if (this._networkPassphrase.includes("Test")) {
      return "https://horizon-testnet.stellar.org";
    }
    if (this._networkPassphrase === "Public Global Stellar Network ; September 2015") {
      return "https://horizon.stellar.org";
    }
    throw new ValidationError(
      `Cannot determine Horizon URL for custom network passphrase: "${this._networkPassphrase}". ` +
        `Please provide horizonUrl in ClientConfig.`,
      { networkPassphrase: this._networkPassphrase }
    );
  }

  // ── Governance convenience overrides ──────────────────────────────────────

  /**
   * Propose a change to a governance parameter.
   *
   * @param proposer The Stellar public key of the proposer.
   * @param parameter The parameter to change.
   * @param newValue The proposed new integer value.
   * @param newAddress The proposed new address, if applicable (e.g., for Treasury).
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @throws {ValidationError} If inputs are malformed.
   *
   * @example
   * ```ts
   * import { GovParameter } from "./generated/types";
   *
   * const txOp = client.govPropose(
   *   "GBFOY...",
   *   "FeeBps",
   *   500,
   *   null
   * );
   * console.log("Propose Op XDR:", txOp);
   * ```
   */
  govPropose(
    proposer: string,
    parameter: GovParameter,
    newValue: number | bigint,
    newAddress: string | null
  ): string {
    ensureAddress(proposer, "proposer");
    ensureGovParameter(parameter);
    ensureInteger(newValue, "newValue");
    if (newAddress !== null) {
      ensureAddress(newAddress, "newAddress");
    }
    return super.govPropose(proposer, parameter, BigInt(newValue), newAddress);
  }

  /**
   * Vote on an active governance proposal.
   *
   * @param voter The Stellar public key of the voter.
   * @param proposalId The ID of the proposal.
   * @param support True to support, false to reject.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.govVote("GBFOY...", 12n, true);
   * console.log("Vote Op XDR:", txOp);
   * ```
   */
  govVote(voter: string, proposalId: number | bigint, support: boolean): string {
    ensureAddress(voter, "voter");
    ensurePositiveInteger(proposalId, "proposalId");
    return super.govVote(voter, BigInt(proposalId), support);
  }

  /**
   * Execute a successful governance proposal.
   *
   * @param proposalId The ID of the proposal to execute.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.govExecute(12n);
   * console.log("Execute Op XDR:", txOp);
   * ```
   */
  govExecute(proposalId: number | bigint): string {
    ensurePositiveInteger(proposalId, "proposalId");
    return super.govExecute(BigInt(proposalId));
  }

  /**
   * Fetch a governance proposal by ID.
   *
   * @param proposalId The ID of the proposal.
   * @returns The GovProposal object.
   *
   * @example
   * ```ts
   * const proposal = await client.govGetProposal(12n);
   * console.log("Proposal parameter:", proposal.parameter);
   * ```
   */
  govGetProposal(proposalId: number | bigint): Promise<GovProposal> {
    ensurePositiveInteger(proposalId, "proposalId");
    return super.govGetProposal(BigInt(proposalId));
  }

  /**
   * Get the effective quorum required for a proposal.
   *
   * @param proposalId The ID of the proposal.
   * @returns The number of votes required for quorum.
   *
   * @example
   * ```ts
   * const quorum = await client.effectiveQuorum(12n);
   * console.log("Required quorum:", quorum);
   * ```
   */
  effectiveQuorum(proposalId: number | bigint): Promise<number> {
    ensurePositiveInteger(proposalId, "proposalId");
    return super.effectiveQuorum(BigInt(proposalId));
  }

  /**
   * Veto a governance proposal (requires pool admin authorization).
   *
   * @param signers Array of Stellar public keys of the pool admins signing.
   * @param poolId The ID of the pool whose admins are vetoing.
   * @param proposalId The ID of the proposal to veto.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.govVeto(
   *   ["GBFOY...", "GCO23..."],
   *   "moderation-pool",
   *   12n
   * );
   * console.log("Veto Op XDR:", txOp);
   * ```
   */
  govVeto(signers: string[], poolId: string, proposalId: number | bigint): string {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensurePositiveInteger(proposalId, "proposalId");
    return super.govVeto(signers, poolId, BigInt(proposalId));
  }

  // ── Override write methods with number→bigint conversions ─────────────────

  /**
   * Set or update a user's profile and link it to their creator token.
   *
   * @param user The Stellar public key of the user.
   * @param username The desired username.
   * @param creatorToken The user's creator token — a Soroban contract address (C...).
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.setProfile("GBFOY...", "alice", "CABC123...");
   * console.log("Set Profile Op XDR:", txOp);
   * ```
   */
  setProfile(user: string, username: string, creatorToken: string): string {
    ensureAddress(user, "user");
    ensureNonEmptyString(username, "username");
    ensureContractAddress(creatorToken, "creatorToken");
    return super.setProfile(user, username, creatorToken);
  }

  /**
   * Delete a user's profile.
   *
   * @param user The Stellar public key of the user.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.deleteProfile("GBFOY...");
   * console.log("Delete Profile Op XDR:", txOp);
   * ```
   */
  deleteProfile(user: string): string {
    ensureAddress(user, "user");
    return super.deleteProfile(user);
  }

  /**
   * Build a submittable commit_post transaction.
   */
  async prepareCommitPostTx(
    author: string,
    contentHash: Uint8Array,
    revealTime: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(author, "author");
    if (contentHash.length !== 32) {
      throw new Error("contentHash must be 32 bytes");
    }
    ensurePositiveInteger(revealTime, "revealTime");
    const sourceAccount = await this.getAccountForTx(author, horizonUrl);
    const tx = await this.prepareTransaction(
      "commit_post",
      sourceAccount,
      scvAddress(author),
      nativeToScVal(new Uint8Array(contentHash), { type: "bytes" }),
      scvU64(BigInt(revealTime))
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable reveal_post transaction.
   */
  async prepareRevealPostTx(
    author: string,
    postId: number | bigint,
    content: string,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(author, "author");
    ensurePositiveInteger(postId, "postId");
    ensureNonEmptyString(content, "content");
    const sourceAccount = await this.getAccountForTx(author, horizonUrl);
    const tx = await this.prepareTransaction(
      "reveal_post",
      sourceAccount,
      scvAddress(author),
      scvU64(BigInt(postId)),
      scvString(content)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Create a new post.
   *
   * @param author The Stellar public key of the author.
   * @param content The text content of the post.
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   *
   * @example
   * ```ts
   * const txOp = client.createPost("GBFOY...", "Hello, Soroban!");
   * console.log("Create Post Op XDR:", txOp);
   * ```
   */
  createPost(author: string, content: string): string {
    ensureAddress(author, "author");
    ensureNonEmptyString(content, "content");
    return super.createPost(author, content);
  }

  /**
   * Build a submittable create_post transaction with the caller as the proper source account.
   *
   * @param author The Stellar public key of the author.
   * @param content The text content of the post.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareCreatePostTx(author: string, content: string, horizonUrl?: string): Promise<string> {
    ensureAddress(author, "author");
    ensureNonEmptyString(content, "content");
    const sourceAccount = await this.getAccountForTx(author, horizonUrl);
    const tx = await this.prepareTransaction(
      "create_post",
      sourceAccount,
      scvAddress(author),
      scvString(content)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Delete an existing post.
   *
   * @param author The Stellar public key of the author.
   * @param postId The ID of the post to delete.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.deletePost("GBFOY...", 123n);
   * console.log("Delete Post Op XDR:", txOp);
   * ```
   */
  deletePost(author: string, postId: number | bigint): string {
    ensureAddress(author, "author");
    ensurePositiveInteger(postId, "postId");
    return super.deletePost(author, BigInt(postId));
  }

  /**
   * Follow another user.
   *
   * @param follower The Stellar public key of the follower.
   * @param followee The Stellar public key of the user to follow.
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   *
   * @example
   * ```ts
   * const txOp = client.follow("GBFOY...", "GCO23...");
   * console.log("Follow Op XDR:", txOp);
   * ```
   */
  follow(follower: string, followee: string): string {
    ensureAddress(follower, "follower");
    ensureAddress(followee, "followee");
    return super.follow(follower, followee);
  }

  /**
   * Build a submittable follow transaction with the caller as the proper source account.
   *
   * @param follower The Stellar public key of the follower.
   * @param followee The Stellar public key of the user to follow.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareFollowTx(follower: string, followee: string, horizonUrl?: string): Promise<string> {
    ensureAddress(follower, "follower");
    ensureAddress(followee, "followee");
    const sourceAccount = await this.getAccountForTx(follower, horizonUrl);
    const tx = await this.prepareTransaction(
      "follow",
      sourceAccount,
      scvAddress(follower),
      scvAddress(followee)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Unfollow a user.
   *
   * @param follower The Stellar public key of the follower.
   * @param followee The Stellar public key of the user to unfollow.
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   *
   * @example
   * ```ts
   * const txOp = client.unfollow("GBFOY...", "GCO23...");
   * console.log("Unfollow Op XDR:", txOp);
   * ```
   */
  unfollow(follower: string, followee: string): string {
    ensureAddress(follower, "follower");
    ensureAddress(followee, "followee");
    return super.unfollow(follower, followee);
  }

  /**
   * Build a submittable unfollow transaction with the caller as the proper source account.
   *
   * @param follower The Stellar public key of the follower.
   * @param followee The Stellar public key of the user to unfollow.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareUnfollowTx(
    follower: string,
    followee: string,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(follower, "follower");
    ensureAddress(followee, "followee");
    const sourceAccount = await this.getAccountForTx(follower, horizonUrl);
    const tx = await this.prepareTransaction(
      "unfollow",
      sourceAccount,
      scvAddress(follower),
      scvAddress(followee)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable block_user transaction with the caller as the proper
   * source account.
   *
   * @param blocker The Stellar public key of the user initiating the block.
   * @param blocked The Stellar public key of the user being blocked.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareBlockUserTx(blocker: string, blocked: string, horizonUrl?: string): Promise<string> {
    ensureAddress(blocker, "blocker");
    ensureAddress(blocked, "blocked");
    const sourceAccount = await this.getAccountForTx(blocker, horizonUrl);
    const tx = await this.prepareTransaction(
      "block_user",
      sourceAccount,
      scvAddress(blocker),
      scvAddress(blocked)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable unblock_user transaction with the caller as the proper
   * source account.
   *
   * @param blocker The Stellar public key of the user who created the block.
   * @param blocked The Stellar public key of the user being unblocked.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareUnblockUserTx(
    blocker: string,
    blocked: string,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(blocker, "blocker");
    ensureAddress(blocked, "blocked");
    const sourceAccount = await this.getAccountForTx(blocker, horizonUrl);
    const tx = await this.prepareTransaction(
      "unblock_user",
      sourceAccount,
      scvAddress(blocker),
      scvAddress(blocked)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable delete_post transaction with the author as the proper
   * source account.
   *
   * @param author The Stellar public key of the post author (and required signer).
   * @param postId The id of the post to delete.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareDeletePostTx(
    author: string,
    postId: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(author, "author");
    ensurePositiveInteger(postId, "postId");
    const sourceAccount = await this.getAccountForTx(author, horizonUrl);
    const tx = await this.prepareTransaction(
      "delete_post",
      sourceAccount,
      scvAddress(author),
      nativeToScVal(postId, { type: "u64" })
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable set_profile transaction with the caller as the proper
   * source account.
   *
   * @param user The Stellar public key of the profile owner.
   * @param username The new username.
   * @param creatorToken The SEP-41 creator token contract address.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareSetProfileTx(
    user: string,
    username: string,
    creatorToken: string,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(user, "user");
    ensureNonEmptyString(username, "username");
    ensureContractAddress(creatorToken, "creatorToken");
    const sourceAccount = await this.getAccountForTx(user, horizonUrl);
    const tx = await this.prepareTransaction(
      "set_profile",
      sourceAccount,
      scvAddress(user),
      scvString(username),
      scvAddress(creatorToken)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Block a user.
   *
   * @param blocker The Stellar public key of the user initiating the block.
   * @param blocked The Stellar public key of the user to block.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.blockUser("GBFOY...", "GCO23...");
   * console.log("Block Op XDR:", txOp);
   * ```
   */
  blockUser(blocker: string, blocked: string): string {
    ensureAddress(blocker, "blocker");
    ensureAddress(blocked, "blocked");
    return super.blockUser(blocker, blocked);
  }

  /**
   * Unblock a previously blocked user.
   *
   * @param blocker The Stellar public key of the user who initiated the block.
   * @param blocked The Stellar public key of the blocked user.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.unblockUser("GBFOY...", "GCO23...");
   * console.log("Unblock Op XDR:", txOp);
   * ```
   */
  unblockUser(blocker: string, blocked: string): string {
    ensureAddress(blocker, "blocker");
    ensureAddress(blocked, "blocked");
    return super.unblockUser(blocker, blocked);
  }

  /**
   * Like a post.
   *
   * @param user The Stellar public key of the user liking the post.
   * @param postId The ID of the post.
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   *
   * @example
   * ```ts
   * const txOp = client.likePost("GBFOY...", 123n);
   * console.log("Like Op XDR:", txOp);
   * ```
   */
  likePost(user: string, postId: number | bigint): string {
    ensureAddress(user, "user");
    ensurePositiveInteger(postId, "postId");
    return super.likePost(user, BigInt(postId));
  }

  /**
   * Build a submittable like_post transaction with the caller as the proper source account.
   *
   * @param user The Stellar public key of the user liking the post.
   * @param postId The ID of the post.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareLikePostTx(
    user: string,
    postId: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(user, "user");
    ensurePositiveInteger(postId, "postId");
    const sourceAccount = await this.getAccountForTx(user, horizonUrl);
    const tx = await this.prepareTransaction(
      "like_post",
      sourceAccount,
      nativeToScVal(user, { type: "address" }),
      nativeToScVal(postId, { type: "u64" })
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Tip the author of a post.
   *
   * @param tipper The Stellar public key of the user sending the tip.
   * @param postId The ID of the post whose author will receive the tip.
   * @param token The tip token — a Soroban contract address (C...).
   * @param amount The tip amount in stroops (or smallest decimal unit).
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   *
   * @example
   * ```ts
   * const txOp = client.tip("GBFOY...", 123n, "CABC123...", 50000000n);
   * console.log("Tip Op XDR:", txOp);
   * ```
   */
  tip(tipper: string, postId: number | bigint, token: string, amount: number | bigint): string {
    ensureAddress(tipper, "tipper");
    ensurePositiveInteger(postId, "postId");
    ensureContractAddress(token, "token");
    ensurePositiveInteger(amount, "amount");
    return super.tip(tipper, BigInt(postId), token, BigInt(amount));
  }

  /**
   * Build a submittable tip transaction with the caller as the proper source account.
   *
   * @param tipper The Stellar public key of the user sending the tip.
   * @param postId The ID of the post whose author will receive the tip.
   * @param token The tip token — a Soroban contract address (C...).
   * @param amount The tip amount in stroops.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareTipTx(
    tipper: string,
    postId: number | bigint,
    token: string,
    amount: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(tipper, "tipper");
    ensurePositiveInteger(postId, "postId");
    ensureContractAddress(token, "token");
    ensurePositiveInteger(amount, "amount");
    const sourceAccount = await this.getAccountForTx(tipper, horizonUrl);
    const tx = await this.prepareTransaction(
      "tip",
      sourceAccount,
      nativeToScVal(tipper, { type: "address" }),
      nativeToScVal(postId, { type: "u64" }),
      nativeToScVal(token, { type: "address" }),
      nativeToScVal(amount, { type: "i128" })
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Create a new multi-sig pool.
   *
   * @param admin The Stellar public key of the pool creator/initial admin.
   * @param poolId The unique identifier for the pool.
   * @param token The pool token — a Soroban contract address (C...).
   * @param initialAdmins Array of Stellar public keys of the initial admins.
   * @param threshold The required signature threshold for pool actions.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.createPool(
   *   "GBFOY...",
   *   "my-pool-1",
   *   "CABC123...",
   *   ["GBFOY...", "GCO23..."],
   *   2
   * );
   * console.log("Create Pool Op XDR:", txOp);
   * ```
   */
  createPool(
    admin: string,
    poolId: string,
    token: string,
    initialAdmins: string[],
    threshold: number | bigint
  ): string {
    ensureAddress(admin, "admin");
    ensureNonEmptyString(poolId, "poolId");
    ensureContractAddress(token, "token");
    ensureAddressList(initialAdmins, "initialAdmins");
    ensureInteger(threshold, "threshold", 1);
    return super.createPool(admin, poolId, token, initialAdmins, Number(threshold));
  }

  /**
   * Build a submittable create_pool transaction with the caller as the proper
   * source account.
   *
   * @param admin The Stellar public key of the pool creator/initial admin.
   * @param poolId The unique identifier for the pool.
   * @param token The pool token — a Soroban contract address (C...).
   * @param initialAdmins Array of Stellar public keys of the initial admins.
   * @param threshold The required signature threshold for pool actions.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareCreatePoolTx(
    admin: string,
    poolId: string,
    token: string,
    initialAdmins: string[],
    threshold: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(admin, "admin");
    ensureNonEmptyString(poolId, "poolId");
    ensureContractAddress(token, "token");
    ensureAddressList(initialAdmins, "initialAdmins");
    ensureInteger(threshold, "threshold", 1);
    const sourceAccount = await this.getAccountForTx(admin, horizonUrl);
    const tx = await this.prepareTransaction(
      "create_pool",
      sourceAccount,
      scvAddress(admin),
      scvSymbol(poolId),
      scvAddress(token),
      scvAddressVec(initialAdmins),
      scvU32(Number(threshold))
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Deposit tokens into a pool.
   *
   * @param depositor The Stellar public key of the user depositing tokens.
   * @param poolId The ID of the pool.
   * @param token The pool token — a Soroban contract address (C...).
   * @param amount The amount to deposit.
   * @returns A base64-encoded transaction XDR built with a throwaway keypair (not directly submittable).
   *
   * @example
   * ```ts
   * const txOp = client.poolDeposit("GBFOY...", "my-pool-1", "CABC123...", 1000n);
   * console.log("Deposit Op XDR:", txOp);
   * ```
   */
  poolDeposit(depositor: string, poolId: string, token: string, amount: number | bigint): string {
    ensureAddress(depositor, "depositor");
    ensureNonEmptyString(poolId, "poolId");
    ensureContractAddress(token, "token");
    ensurePositiveInteger(amount, "amount");
    return super.poolDeposit(depositor, poolId, token, BigInt(amount));
  }

  /**
   * Build a submittable pool_deposit transaction with the caller as the proper source account.
   *
   * @param depositor The Stellar public key of the user depositing tokens.
   * @param poolId The ID of the pool.
   * @param token The pool token — a Soroban contract address (C...).
   * @param amount The amount to deposit.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async preparePoolDepositTx(
    depositor: string,
    poolId: string,
    token: string,
    amount: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(depositor, "depositor");
    ensureNonEmptyString(poolId, "poolId");
    ensureContractAddress(token, "token");
    ensurePositiveInteger(amount, "amount");
    const sourceAccount = await this.getAccountForTx(depositor, horizonUrl);
    const tx = await this.prepareTransaction(
      "pool_deposit",
      sourceAccount,
      nativeToScVal(depositor, { type: "address" }),
      nativeToScVal(poolId, { type: "symbol" }),
      nativeToScVal(token, { type: "address" }),
      nativeToScVal(amount, { type: "i128" })
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable SEP-41 `increase_allowance` transaction against the
   * token contract, authorizing the pool contract to spend the depositor's
   * tokens during `pool_deposit`.
   *
   * @param depositor The Stellar public key of the token holder granting the allowance.
   * @param token The SEP-41 token — a Soroban contract address (C...).
   * @param spender The contract / account authorized to spend (the pool contract).
   * @param amount The amount to approve in stroops.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareIncreaseAllowanceTx(
    depositor: string,
    token: string,
    spender: string,
    amount: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddress(depositor, "depositor");
    ensureContractAddress(token, "token");
    ensureAddress(spender, "spender");
    ensurePositiveInteger(amount, "amount");
    const sourceAccount = await this.getAccountForTx(depositor, horizonUrl);
    const tx = await this.prepareTransactionOnContract(
      "increase_allowance",
      token,
      sourceAccount,
      scvAddress(depositor),
      scvAddress(spender),
      scvI128(amount)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Withdraw tokens from a pool (requires multi-sig authorization).
   *
   * Slippage protection (optional):
   * - `minOut`: minimum amount the recipient must receive. The withdrawal
   *   reverts when the pool would deliver less.
   * - `deadline`: Unix timestamp after which the withdrawal is no longer
   *   valid.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the withdrawal.
   * @param poolId The ID of the pool.
   * @param amount The amount to withdraw.
   * @param recipient The Stellar public key to receive the tokens.
   * @param minOutOrOptions Slippage protection. Either an options object with
   *   `minOut` and `deadline`, or the minimum received amount directly.
   * @param deadlineArg Unix timestamp after which the withdrawal is no longer
   *   valid. Only used when `minOutOrOptions` is not an options object.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.poolWithdraw(
   *   ["GBFOY...", "GCO23..."],
   *   "my-pool-1",
   *   500n,
   *   "GDX...",
   *   { minOut: 495n, deadline: 1234567890 }
   * );
   * console.log("Withdraw Op XDR:", txOp);
   * ```
   */
  poolWithdraw(
    signers: string[],
    poolId: string,
    amount: number | bigint,
    recipient: string,
    minOutOrOptions?: PoolWithdrawOptions | number | bigint | null,
    deadlineArg?: number | bigint | null
  ): string {
    const options =
      typeof minOutOrOptions === "object" && minOutOrOptions !== null
        ? minOutOrOptions
        : { minOut: minOutOrOptions ?? undefined, deadline: deadlineArg ?? undefined };
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensurePositiveInteger(amount, "amount");
    ensureAddress(recipient, "recipient");
    return super.poolWithdraw(
      signers,
      poolId,
      BigInt(amount),
      recipient,
      options.minOut == null ? null : BigInt(options.minOut),
      options.deadline == null ? null : BigInt(options.deadline)
    );
  }

  /**
   * Withdraw tokens from a pool (deprecated alias of {@link poolWithdraw}).
   *
   * @deprecated Use poolWithdraw(signers, poolId, amount, recipient, { minOut, deadline }).
   *   Pools are multisig treasuries: a withdrawal needs the admin signers and
   *   the recipient, there are no shares to burn.
   */
  withdrawFromPool(
    signers: string[],
    poolId: string,
    amount: number | bigint,
    recipient: string,
    minOutOrOptions?: PoolWithdrawOptions | number | bigint | null,
    deadlineArg?: number | bigint | null
  ): string {
    return this.poolWithdraw(signers, poolId, amount, recipient, minOutOrOptions, deadlineArg);
  }

  /**
   * Build a submittable pool_withdraw transaction with the caller as the proper
   * source account.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the withdrawal.
   * @param poolId The ID of the pool.
   * @param amount The amount to withdraw.
   * @param recipient The Stellar public key to receive the tokens.
   * @param options Optional slippage protection: minOut and deadline. A string
   *   is accepted for backwards compatibility and treated as the horizon URL.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async preparePoolWithdrawTx(
    signers: string[],
    poolId: string,
    amount: number | bigint,
    recipient: string,
    options?: PoolWithdrawOptions | string | null,
    horizonUrl?: string
  ): Promise<string> {
    const opts = typeof options === "string" ? null : options;
    const horizon = typeof options === "string" ? options : horizonUrl;
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensurePositiveInteger(amount, "amount");
    ensureAddress(recipient, "recipient");
    const sourceAccount = await this.getAccountForTx(signers[0]!, horizon);
    const tx = await this.prepareTransaction(
      "pool_withdraw",
      sourceAccount,
      scvAddressVec(signers),
      scvSymbol(poolId),
      scvI128(amount),
      scvAddress(recipient),
      opts?.minOut == null ? nativeToScVal(null) : scvI128(BigInt(opts.minOut)),
      opts?.deadline == null ? nativeToScVal(null) : scvU64(BigInt(opts.deadline))
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable add_pool_admin transaction with the first signer as the
   * proper source account.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the change.
   * @param poolId The ID of the pool.
   * @param newAdmin The Stellar public key to add as an admin.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareAddPoolAdminTx(
    signers: string[],
    poolId: string,
    newAdmin: string,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensureAddress(newAdmin, "newAdmin");
    const sourceAccount = await this.getAccountForTx(signers[0], horizonUrl);
    const tx = await this.prepareTransaction(
      "add_pool_admin",
      sourceAccount,
      scvAddressVec(signers),
      scvSymbol(poolId),
      scvAddress(newAdmin)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable remove_pool_admin transaction with the first signer as
   * the proper source account.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the change.
   * @param poolId The ID of the pool.
   * @param admin The Stellar public key of the admin to remove.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareRemovePoolAdminTx(
    signers: string[],
    poolId: string,
    admin: string,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensureAddress(admin, "admin");
    const sourceAccount = await this.getAccountForTx(signers[0], horizonUrl);
    const tx = await this.prepareTransaction(
      "remove_pool_admin",
      sourceAccount,
      scvAddressVec(signers),
      scvSymbol(poolId),
      scvAddress(admin)
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Build a submittable update_pool_threshold transaction with the first signer
   * as the proper source account.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the change.
   * @param poolId The ID of the pool.
   * @param threshold The new signing threshold.
   * @param horizonUrl Optional Horizon URL to use. Defaults based on the network passphrase.
   * @returns The base64-encoded transaction envelope XDR ready for wallet signing.
   */
  async prepareUpdatePoolThresholdTx(
    signers: string[],
    poolId: string,
    threshold: number | bigint,
    horizonUrl?: string
  ): Promise<string> {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensurePositiveInteger(threshold, "threshold");
    const sourceAccount = await this.getAccountForTx(signers[0], horizonUrl);
    const tx = await this.prepareTransaction(
      "update_pool_threshold",
      sourceAccount,
      scvAddressVec(signers),
      scvSymbol(poolId),
      nativeToScVal(Number(threshold), { type: "u32" })
    );
    return tx.toEnvelope().toXDR("base64");
  }

  /**
   * Add a new admin to a pool.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the addition.
   * @param poolId The ID of the pool.
   * @param newAdmin The Stellar public key of the new admin.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.addPoolAdmin(["GBFOY..."], "my-pool-1", "GDX...");
   * console.log("Add Admin Op XDR:", txOp);
   * ```
   */
  addPoolAdmin(signers: string[], poolId: string, newAdmin: string): string {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensureAddress(newAdmin, "newAdmin");
    return super.addPoolAdmin(signers, poolId, newAdmin);
  }

  /**
   * Remove an admin from a pool.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the removal.
   * @param poolId The ID of the pool.
   * @param admin The Stellar public key of the admin to remove.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.removePoolAdmin(["GBFOY...", "GCO23..."], "my-pool-1", "GDX...");
   * console.log("Remove Admin Op XDR:", txOp);
   * ```
   */
  removePoolAdmin(signers: string[], poolId: string, admin: string): string {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensureAddress(admin, "admin");
    return super.removePoolAdmin(signers, poolId, admin);
  }

  /**
   * Update the signature threshold required for pool actions.
   *
   * @param signers Array of Stellar public keys of the admins authorizing the change.
   * @param poolId The ID of the pool.
   * @param threshold The new signature threshold.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.updatePoolThreshold(["GBFOY...", "GCO23..."], "my-pool-1", 3n);
   * console.log("Update Threshold Op XDR:", txOp);
   * ```
   */
  updatePoolThreshold(signers: string[], poolId: string, threshold: number | bigint): string {
    ensureAddressList(signers, "signers");
    ensureNonEmptyString(poolId, "poolId");
    ensureInteger(threshold, "threshold", 1);
    return super.updatePoolThreshold(signers, poolId, Number(threshold));
  }

  /**
   * Set the protocol fee in basis points (admin only).
   *
   * @param feeBps The new fee in basis points (e.g., 100 = 1%).
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.setFee(150n); // 1.5%
   * console.log("Set Fee Op XDR:", txOp);
   * ```
   */
  setFee(feeBps: number | bigint): string {
    ensureInteger(feeBps, "feeBps", 0);
    return super.setFee(Number(feeBps));
  }

  /**
   * Set the treasury address where protocol fees are collected (admin only).
   *
   * @param treasury The Stellar public key of the new treasury.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.setTreasury("GBFOY...");
   * console.log("Set Treasury Op XDR:", txOp);
   * ```
   */
  setTreasury(treasury: string): string {
    ensureAddress(treasury, "treasury");
    return super.setTreasury(treasury);
  }

  /**
   * Set the tip cooldown window in ledgers (admin only).
   *
   * @param cooldownLedgers The number of ledgers before a user can tip again.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.setTipCooldownWindow(17280n); // Approx 1 day
   * console.log("Set Cooldown Op XDR:", txOp);
   * ```
   */
  setTipCooldownWindow(cooldownLedgers: number | bigint): string {
    ensureInteger(cooldownLedgers, "cooldownLedgers", 0);
    return super.setTipCooldownWindow(Number(cooldownLedgers));
  }

  /**
   * Build a transaction envelope for `verify_analytics_attestation`.
   *
   * @param oracleName The name of the oracle symbol.
   * @param reportCbor The CBOR-encoded report bytes.
   * @param signature The cryptographic signature of the report.
   * @param creator The Stellar public key of the creator.
   * @param windowStart The start timestamp of the window.
   * @param windowEnd The end timestamp of the window.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @example
   * ```ts
   * const txOp = client.verifyAnalyticsAttestation(
   *   "ORACLE_1",
   *   new Uint8Array([0xa1, 0x61, ...]),
   *   new Uint8Array([...]),
   *   "GBFOY...",
   *   1670000000,
   *   1670086400
   * );
   * console.log("Verify Attestation Op XDR:", txOp);
   * ```
   */
  verifyAnalyticsAttestation(
    oracleName: string,
    reportCbor: Uint8Array,
    signature: Uint8Array,
    creator: string,
    windowStart: number | bigint,
    windowEnd: number | bigint
  ): string {
    ensureNonEmptyString(oracleName, "oracleName");
    ensureMaxBytes(reportCbor, "reportCbor");
    ensureMaxBytes(signature, "signature");
    ensureAddress(creator, "creator");
    ensureInteger(windowStart, "windowStart", 0);
    ensureInteger(windowEnd, "windowEnd", 0);
    return super.verifyAnalyticsAttestation(
      oracleName,
      reportCbor,
      signature,
      creator,
      windowStart,
      windowEnd
    );
  }

  // ── Token Factory Methods ────────────────────────────────────────────────────

  /**
   * Build a transaction XDR that calls `deploy_creator_token` on the token
   * factory contract.
   *
   * Requires `tokenFactoryId` to be set in `ClientConfig`.
   *
   * @param params The token deployment parameters.
   * @returns The base64-encoded XDR of the transaction operation.
   *
   * @throws {ValidationError} If `tokenFactoryId` is not configured.
   *
   * @example
   * ```ts
   * const txOp = client.deployCreatorToken({
   *   deployer: "GBFOY...",
   *   name: "Alice Token",
   *   symbol: "ALC",
   *   decimals: 7,
   *   initialSupply: 1000000n
   * });
   * console.log("Deploy Token Op XDR:", txOp);
   * ```
   */
  deployCreatorToken(params: DeployCreatorTokenParams, sourceAccount?: Account): string {
    if (!this.tokenFactoryId) {
      throw new ValidationError(
        "tokenFactoryId must be set in ClientConfig to use deployCreatorToken",
        {
          field: "tokenFactoryId",
        }
      );
    }
    if (!sourceAccount) {
      const tempSource = Keypair.random();
      const tempAccount = new Account(tempSource.publicKey(), "0");
      return this.buildTxForSubmit(
        this.tokenFactoryId,
        tempAccount,
        "deploy_creator_token",
        scvAddress(params.deployer),
        scvString(params.name),
        scvString(params.symbol),
        scvU32(params.decimals),
        scvI128(params.initialSupply)
      );
    }
    return this.buildTxForSubmit(
      this.tokenFactoryId,
      sourceAccount,
      "deploy_creator_token",
      scvAddress(params.deployer),
      scvString(params.name),
      scvString(params.symbol),
      scvU32(params.decimals),
      scvI128(params.initialSupply)
    );
  }

  /**
   * Build two sequential transaction XDRs that together deploy a creator token
   * and set the user's profile with the new token address.
   *
   * Requires `tokenFactoryId` to be set in `ClientConfig`.
   *
   * @param params The parameters for setting the profile and deploying the token.
   * @returns A tuple of `[deployTxXdr, setProfileTxXdr]`.
   *
   * @throws {ValidationError} If `tokenFactoryId` is not configured.
   *
   * @example
   * ```ts
   * const [deployOp, profileOp] = client.setProfileWithNewToken({
   *   user: "GBFOY...",
   *   username: "alice",
   *   tokenParams: {
   *     name: "Alice Token",
   *     symbol: "ALC",
   *     decimals: 7,
   *     initialSupply: 1000000n
   *   }
   * });
   * console.log("Deploy Op:", deployOp, "Profile Op:", profileOp);
   * ```
   */
  async setProfileWithNewToken(
    params: SetProfileWithNewTokenParams,
    sourceAccount?: Account
  ): Promise<[string, string]> {
    if (!this.tokenFactoryId) {
      throw new ValidationError(
        "tokenFactoryId must be set in ClientConfig to use setProfileWithNewToken",
        {
          field: "tokenFactoryId",
        }
      );
    }

    const deployTx = this.deployCreatorToken(
      {
        deployer: params.user,
        ...params.tokenParams,
      },
      sourceAccount
    );

    const tokenAddress = await this.simulateDeployCreatorToken({
      deployer: params.user,
      ...params.tokenParams,
    });

    if (!tokenAddress) {
      throw new Error("Failed to determine the deployed creator token contract ID.");
    }

    const profileTx = this.setProfile(params.user, params.username, tokenAddress);
    return [deployTx, profileTx];
  }

  /**
   * Simulate `deploy_creator_token` to determine the token address that would
   * be created. Does not submit a transaction.
   *
   * Requires `tokenFactoryId` to be set in `ClientConfig`.
   *
   * @param params The token deployment parameters.
   * @returns The expected contract ID of the deployed token, or null if simulation fails.
   *
   * @throws {ValidationError} If `tokenFactoryId` is not configured.
   *
   * @example
   * ```ts
   * const tokenAddress = await client.simulateDeployCreatorToken({
   *   deployer: "GBFOY...",
   *   name: "Alice Token",
   *   symbol: "ALC",
   *   decimals: 7,
   *   initialSupply: 1000000n
   * });
   * console.log("Expected token address:", tokenAddress);
   * ```
   */
  async simulateDeployCreatorToken(params: DeployCreatorTokenParams): Promise<string | null> {
    if (!this.tokenFactoryId) {
      throw new ValidationError(
        "tokenFactoryId must be set in ClientConfig to use simulateDeployCreatorToken",
        { field: "tokenFactoryId" }
      );
    }
    const retval = await this.simulateCallOnContract(
      this.tokenFactoryId,
      "deploy_creator_token",
      scvAddress(params.deployer),
      scvString(params.name),
      scvString(params.symbol),
      scvU32(params.decimals),
      scvI128(params.initialSupply)
    );
    if (!retval) return null;
    const native = scValToNative(retval);
    return native == null ? null : (native as string);
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  /** Build a read-only simulation XDR using a throwaway keypair. Not suitable for submission. */
  private buildSimTx(contractId: string, method: string, ...args: xdr.ScVal[]): string {
    const contract = new Contract(contractId);
    const op = contract.call(method, ...args);

    const source = Keypair.random();
    const account = new Account(source.publicKey(), "0");
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this._networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(DEFAULT_TIMEOUT)
      .build();

    return tx.toEnvelope().toXDR("base64");
  }

  /** Build a submittable write transaction XDR using the caller's actual account. */
  private buildTxForSubmit(
    contractId: string,
    sourceAccount: Account,
    method: string,
    ...args: xdr.ScVal[]
  ): string {
    const contract = new Contract(contractId);
    const op = contract.call(method, ...args);

    const tx = new TransactionBuilder(sourceAccount, {
      fee: "100",
      networkPassphrase: this._networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(DEFAULT_TIMEOUT)
      .build();

    return tx.toEnvelope().toXDR("base64");
  }

  // ── Cursor pagination for list reads (issue #1358) ────────────────────────

  /**
   * Fetch ONE page of followers behind an opaque cursor (issue #1358).
   *
   * @param user The account whose follower list is read.
   * @param opts `cursor` from a previous page (omit for the first page) and
   * `pageSize`.
   * @returns The follower addresses plus the next opaque cursor, if any.
   *
   * @example
   * ```ts
   * let cursor: string | undefined;
   * do {
   *   const page = await client.fetchFollowersPage("GBFOY...", { cursor, pageSize: 100 });
   *   console.log(page.items);
   *   cursor = page.nextCursor;
   * } while (cursor);
   * ```
   */
  async fetchFollowersPage(
    user: string,
    opts?: { cursor?: string; pageSize?: number }
  ): Promise<Page<string>> {
    return fetchPageWithCursor<string>({
      cursor: opts?.cursor,
      pageSize: opts?.pageSize,
      fetchPage: (offset, limit) => this.getFollowers(user, offset, limit),
    });
  }

  /** Fetch ONE page of accounts `user` follows, behind an opaque cursor. */
  async fetchFollowingPage(
    user: string,
    opts?: { cursor?: string; pageSize?: number }
  ): Promise<Page<string>> {
    return fetchPageWithCursor<string>({
      cursor: opts?.cursor,
      pageSize: opts?.pageSize,
      fetchPage: (offset, limit) => this.getFollowing(user, offset, limit),
    });
  }

  /** Fetch ONE page of post IDs authored by `author`, behind an opaque cursor. */
  async fetchPostsByAuthorPage(
    author: string,
    opts?: { cursor?: string; pageSize?: number }
  ): Promise<Page<bigint>> {
    return fetchPageWithCursor<bigint>({
      cursor: opts?.cursor,
      pageSize: opts?.pageSize,
      fetchPage: (offset, limit) => this.getPostsByAuthor(author, offset, limit),
    });
  }

  /**
   * Iterate every follower of `user`, transparently walking pages behind the
   * opaque cursor (issue #1358).
   */
  async *iterateFollowers(
    user: string,
    opts?: PaginationOptions
  ): AsyncGenerator<string, void, unknown> {
    yield* paginateList<string>({
      ...opts,
      cursor: opts?.cursor,
      fetchPage: (offset, limit) => this.getFollowers(user, offset, limit),
    });
  }

  /** Iterate every account `user` follows, transparently walking pages. */
  async *iterateFollowing(
    user: string,
    opts?: PaginationOptions
  ): AsyncGenerator<string, void, unknown> {
    yield* paginateList<string>({
      ...opts,
      cursor: opts?.cursor,
      fetchPage: (offset, limit) => this.getFollowing(user, offset, limit),
    });
  }

  /** Iterate every post ID authored by `author`, transparently walking pages. */
  async *iteratePostsByAuthor(
    author: string,
    opts?: PaginationOptions
  ): AsyncGenerator<bigint, void, unknown> {
    yield* paginateList<bigint>({
      ...opts,
      cursor: opts?.cursor,
      fetchPage: (offset, limit) => this.getPostsByAuthor(author, offset, limit),
    });
  }

  // ── Fee-bump / bump-sequence support (issue #1346) ───────────────────────

  /**
   * Wrap an existing signed transaction into a fee-bump transaction so it can
   * be resubmitted with a higher fee (e.g. when stuck in the mempool).
   *
   * @param innerTx A signed `Transaction` or its base-64 XDR envelope.
   * @param feePayer The `Keypair` (or public key) of the account paying the
   * higher fee.
   * @param fee The higher fee in stroops; must exceed the inner transaction's
   * fee.
   * @returns The fee-bump transaction, ready for the fee payer's signature and
   * submission via `submitTransaction`.
   * @throws {InvalidInputError} When fee-bumping is not possible: the inner
   * transaction is unsigned, already a fee bump, malformed, or the fee is not
   * a positive stroop amount.
   *
   * @example
   * ```ts
   * const bumped = client.feeBumpTransaction(signedTxXdr, feePayerKeypair, "1000");
   * bumped.sign(feePayerKeypair);
   * await client.submitTransaction(bumped.toEnvelope().toXDR("base64"), { signer });
   * ```
   */
  feeBumpTransaction(
    innerTx: Transaction | string,
    feePayer: Keypair | string,
    fee: string
  ): FeeBumpTransaction {
    return buildFeeBumpTransaction(innerTx, feePayer, fee, this._networkPassphrase);
  }

  /**
   * Build a standalone `bump_sequence` transaction for the account, to escape
   * a stuck sequence number: submit it first, then rebuild the original
   * transaction at the new sequence.
   *
   * @param source The Stellar public key of the account whose sequence to bump.
   * @param bumpTo The sequence number to bump the account to (must exceed the
   * current sequence).
   * @param horizonUrl Optional Horizon URL for fetching the account.
   * @param fee Transaction fee in stroops (default `"100"`).
   * @returns The unsigned transaction; sign it with the source account's
   * signer and submit.
   * @throws {InvalidInputError} When `bumpTo` is not a positive integer.
   */
  async bumpSequence(
    source: string,
    bumpTo: string | number | bigint,
    horizonUrl?: string,
    fee: string = "100"
  ): Promise<Transaction> {
    ensureAddress(source, "source");
    const sourceAccount = await this.getAccountForTx(source, horizonUrl);
    return buildBumpSequenceTransaction(sourceAccount, bumpTo, this._networkPassphrase, fee);
  }

  private async simulateCallOnContract(
    contractId: string,
    method: string,
    ...args: xdr.ScVal[]
  ): Promise<xdr.ScVal | null> {
    const server = this._rpcServer;
    const contract = new Contract(contractId);
    const op = contract.call(method, ...args);

    const source = Keypair.random();
    const account = new Account(source.publicKey(), "0");
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this._networkPassphrase,
    })
      .addOperation(op)
      .setTimeout(DEFAULT_TIMEOUT)
      .build();

    const result = await server.simulateTransaction(tx);

    if (isSimulationError(result)) {
      throw mapError(result.error);
    }
    if (!isSimulationSuccess(result) || !result.result) return null;

    return result.result.retval;
  }
}
