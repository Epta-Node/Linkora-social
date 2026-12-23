import { useCallback, useMemo, useRef, useState } from "react";

import { useToast } from "../context/ToastContext";
import { useWallet } from "./useWallet";
import { useSubmitTx } from "./useSubmitTx";
import { impact } from "../utils/haptics";
import { isTransactionUnconfirmed, logNetworkError } from "../utils/networkErrors";
import { useNetwork } from "./useNetwork";

export type TipStatus = "idle" | "pending" | "success" | "error";

export interface TipToken {
  symbol: string;
  name: string;
  address: string;
  decimals: number;
}

export interface TipResult {
  hash: string;
  amount: number;
  token: TipToken;
  protocolFee: number;
}

interface SubmitTipOptions {
  postId: number | string;
  amount: number;
  token: TipToken;
}

export interface UseTipResult {
  status: TipStatus;
  pending: boolean;
  error: string | null;
  result: TipResult | null;
  estimateProtocolFee: (amount: number) => number;
  tip: (options: SubmitTipOptions) => Promise<boolean>;
  /** Submits the tip that failed again, with the same post, amount and token. */
  retry: () => Promise<boolean>;
  /**
   * True when the failed tip may already be on-chain. Repeating it could pay
   * twice, so callers must not offer a retry.
   */
  unconfirmed: boolean;
  reset: () => void;
}

const PROTOCOL_FEE_BPS = 100;

const TIP_FAILED_MESSAGE = "We couldn't send your tip. Please try again.";
const TIP_UNCONFIRMED_MESSAGE =
  "Your tip was sent, but we couldn't confirm it. Check your wallet activity before tipping again.";

export function useTip(): UseTipResult {
  const { address, connected } = useWallet();
  const { isOffline } = useNetwork();
  const { showPending, showSuccess, showError } = useToast();
  const submitTx = useSubmitTx();
  const [status, setStatus] = useState<TipStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TipResult | null>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const lastRequestRef = useRef<SubmitTipOptions | null>(null);

  const estimateProtocolFee = useCallback((amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) {
      return 0;
    }

    return amount * (PROTOCOL_FEE_BPS / 10_000);
  }, []);

  const reset = useCallback(() => {
    setStatus("idle");
    setError(null);
    setResult(null);
    setUnconfirmed(false);
    lastRequestRef.current = null;
  }, []);

  const tip = useCallback(
    async ({ postId, amount, token }: SubmitTipOptions): Promise<boolean> => {
      if (status === "pending") {
        return false;
      }

      lastRequestRef.current = { postId, amount, token };
      setUnconfirmed(false);

      if (isOffline) {
        const message =
          "You are offline. Tipping is unavailable until your connection is restored.";
        setStatus("error");
        setError(message);
        showError(message);
        return false;
      }

      if (!connected || !address) {
        const message = "Connect your wallet to tip this post.";
        setStatus("error");
        setError(message);
        showError(message);
        return false;
      }

      if (!Number.isFinite(amount) || amount <= 0) {
        const message = "Enter a positive, non-zero tip amount.";
        setStatus("error");
        setError(message);
        showError(message);
        return false;
      }

      setStatus("pending");
      setError(null);
      setResult(null);
      showPending();

      try {
        // #1591 — the descriptor is turned into real, simulated XDR and signed
        // by the connected wallet. The returned hash is the only source of truth
        // for success, so a tip can never report a hash the chain never saw.
        const hash = await submitTx(`tip:${address}:${postId}:${token.address}:${amount}`);
        const protocolFee = estimateProtocolFee(amount);
        setResult({ hash, amount, token, protocolFee });
        setStatus("success");
        await impact("heavy");
        showSuccess(hash);
        return true;
      } catch (err) {
        logNetworkError(err, { operation: "tip.submit", postId, amount, token: token.symbol });
        await impact("heavy");
        const mayBeOnChain = isTransactionUnconfirmed(err);
        const message = mayBeOnChain ? TIP_UNCONFIRMED_MESSAGE : TIP_FAILED_MESSAGE;
        setUnconfirmed(mayBeOnChain);
        setStatus("error");
        setError(message);
        showError(message);
        return false;
      }
    },
    [
      address,
      connected,
      estimateProtocolFee,
      isOffline,
      showError,
      showPending,
      showSuccess,
      status,
      submitTx,
    ]
  );

  const retry = useCallback(async (): Promise<boolean> => {
    if (!lastRequestRef.current || unconfirmed) return false;
    return tip(lastRequestRef.current);
  }, [tip, unconfirmed]);

  const pending = status === "pending";

  return useMemo(
    () => ({
      status,
      pending,
      error,
      result,
      estimateProtocolFee,
      tip,
      retry,
      unconfirmed,
      reset,
    }),
    [error, estimateProtocolFee, pending, reset, result, retry, status, tip, unconfirmed]
  );
}

export { PROTOCOL_FEE_BPS };
