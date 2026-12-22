import React, { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { WebView } from "react-native-webview";

import {
  createMiniAppBridge,
  registerPendingRequest,
  type NormalizedTipSendParams,
} from "../../mini-apps/bridge";
import { BridgeError, BridgePermission } from "../../mini-apps/permissions";
import { TipConfirmSheet } from "../../mini-apps/TipConfirmSheet";
import { useInstalledApps } from "../../mini-apps/store";
import { useWallet } from "../../hooks/useWallet";
import { useSubmitTx } from "../../hooks/useSubmitTx";

const DEFAULT_XLM_TOKEN_ADDRESS = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGZXG5CHCGZXG5CHCGZXG5";

/** Convert a positive decimal display amount (<= 7 decimal places) into integer stroops. */
function amountToStroops(amount: string): string {
  const [wholePart = "0", fracPart = ""] = amount.split(".");
  const paddedFrac = fracPart.padEnd(7, "0").slice(0, 7);
  const stroops = BigInt(wholePart) * 10_000_000n + BigInt(paddedFrac);
  return stroops.toString();
}

const BRIDGE_INJECTION = `
(function() {
  if (window.LinkoraBridge) return;
  window.LinkoraBridge = {
    _callbacks: {},
    _nextId: 1,
    call: function(method, payload) {
      var self = this;
      var id = self._nextId++;
      return new Promise(function(resolve, reject) {
        self._callbacks[id] = { resolve: resolve, reject: reject };
        window.ReactNativeWebView.postMessage(JSON.stringify({id: id, method: method, payload: payload}));
      });
    },
    getVersion: function() {
      return this.call("bridge.getVersion");
    },
    tip: {
      send: function(params) {
        return window.LinkoraBridge.call("tip.send", params);
      }
    },
    _handleResponse: function(id, error, result) {
      var self = this;
      var cb = self._callbacks[id];
      if (!cb) return;
      delete self._callbacks[id];
      if (error) {
        var err = new Error(typeof error === "string" ? error : (error.message || "Bridge call failed"));
        if (error && typeof error === "object" && error.code) {
          err.code = error.code;
        }
        cb.reject(err);
      } else {
        cb.resolve(result);
      }
    }
  };
  if (!window.LinkoraSDK) {
    window.LinkoraSDK = window.LinkoraBridge;
  }
})();
true;
`;

/** Origin (scheme + host + port) of a URL, or null if it can't be parsed. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** Whether a WebView navigation request stays within the installed app's own origin. */
export function isAllowedNavigation(allowedOrigin: string | null, requestUrl: string): boolean {
  if (!allowedOrigin) return false;
  return originOf(requestUrl) === allowedOrigin;
}

export default function MiniAppHostScreen() {
  // #1551 — `entry` (and `name`) must never come from the route: a route
  // param is attacker-controlled (e.g. a `linkora://mini-app/<id>?entry=...`
  // deep link), so loading it would bind the installed app's permissions to
  // whatever page the URL happens to point at. Only `id` is taken from the
  // route; `entry`/`name` are always resolved from the installed-app record
  // below.
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const webviewRef = useRef<WebView>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { apps } = useInstalledApps();
  const { address: walletAddress } = useWallet();
  const submitTx = useSubmitTx();
  const app = useMemo(() => apps.find((a) => a.id === id), [apps, id]);
  const allowedOrigin = useMemo(() => (app ? originOf(app.entry) : null), [app]);

  const [pendingTipConfirm, setPendingTipConfirm] = useState<{
    params: NormalizedTipSendParams;
    resolve: (approved: boolean) => void;
  } | null>(null);

  const handleTipConfirm = useCallback(() => {
    setPendingTipConfirm((current) => {
      current?.resolve(true);
      return null;
    });
  }, []);

  const handleTipCancel = useCallback(() => {
    setPendingTipConfirm((current) => {
      current?.resolve(false);
      return null;
    });
  }, []);

  // #1552 / #2095 — native confirmation UI for every wallet.*, post.create,
  // and tip.send call, shown fresh at each call site (never cached from
  // install time). Dismissing/cancelling resolves false, which the bridge
  // turns into a rejected promise (UserRejected) back to the mini app.
  const requestUserApproval = useCallback(
    (method: BridgePermission, payload?: unknown): Promise<boolean> => {
      if (method === "tip.send" && payload && typeof payload === "object") {
        return new Promise((resolve) => {
          setPendingTipConfirm({
            params: payload as NormalizedTipSendParams,
            resolve,
          });
        });
      }

      return new Promise((resolve) => {
        Alert.alert(
          "Approve action?",
          `${app?.name ?? "This mini app"} wants to call:\n${method}\n\n` +
            `Arguments:\n${JSON.stringify(payload, null, 2) ?? "(none)"}\n\n` +
            `Target: ${app?.entry ?? "unknown"}`,
          [
            { text: "Deny", style: "cancel", onPress: () => resolve(false) },
            { text: "Approve", onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) }
        );
      });
    },
    [app]
  );

  const bridge = useMemo(() => {
    if (!app) return null;
    return createMiniAppBridge({
      permissions: app.permissions,
      requestUserApproval,
      handlers: {
        "wallet.getAddress": async () => walletAddress ?? null,
        "post.create": async (_payload) => {
          const requestId = Date.now().toString(36) + Math.random().toString(36).slice(2);
          const promise = registerPendingRequest(requestId);
          router.push(`/mini-app/create-post?requestId=${requestId}`);
          return promise;
        },
        "tip.send": async (payload) => {
          if (!walletAddress) {
            throw new BridgeError("MethodUnavailable", "Connect your wallet before sending a tip");
          }
          const tip = payload as NormalizedTipSendParams;
          const stroops = amountToStroops(tip.amount);
          let targetPostId = tip.postId;

          if (targetPostId === undefined) {
            const indexerUrl =
              process.env.EXPO_PUBLIC_INDEXER_URL ??
              process.env.NEXT_PUBLIC_INDEXER_URL ??
              "http://localhost:3001";
            const res = await fetch(
              `${indexerUrl}/api/posts?author=${encodeURIComponent(tip.recipient)}&limit=1`
            );
            if (!res.ok) {
              throw new BridgeError(
                "MethodUnavailable",
                `Failed to resolve recipient post (HTTP ${res.status})`
              );
            }
            const data = (await res.json()) as { posts?: Array<{ id?: number | string }> };
            targetPostId = data.posts?.[0]?.id;
            if (targetPostId === undefined) {
              throw new BridgeError(
                "MethodUnavailable",
                "Recipient has no tippable post; provide a postId"
              );
            }
          }

          const txHash = await submitTx(
            `tip:${walletAddress}:${targetPostId}:${DEFAULT_XLM_TOKEN_ADDRESS}:${stroops}`
          );
          return {
            txHash,
            recipient: tip.recipient,
            amount: tip.amount,
            asset: tip.asset,
          };
        },
      },
    });
  }, [app, router, requestUserApproval, submitTx, walletAddress]);

  const handleMessage = useCallback(
    async (event: { nativeEvent: { data: string } }) => {
      if (!bridge) return;
      let parsed: { id: number; method: string; payload?: unknown } | null = null;
      try {
        parsed = JSON.parse(event.nativeEvent.data);
        const result = await bridge.call(parsed.method, parsed.payload);
        webviewRef.current?.injectJavaScript(
          `window.LinkoraBridge._handleResponse(${parsed.id}, null, ${JSON.stringify(result)});true;`
        );
      } catch (err) {
        const msgId = parsed?.id ?? 0;
        const payload =
          err instanceof BridgeError
            ? { code: err.code, message: err.message }
            : { message: err instanceof Error ? err.message : "Bridge call failed" };
        webviewRef.current?.injectJavaScript(
          `window.LinkoraBridge._handleResponse(${msgId}, ${JSON.stringify(payload)}, null);true;`
        );
      }
    },
    [bridge]
  );

  const handleReload = useCallback(() => {
    setLoading(true);
    setError(null);
    webviewRef.current?.reload();
  }, []);

  if (!app) {
    return (
      <View style={styles.container}>
        <View style={styles.center}>
          <Text style={styles.errorTitle}>Mini app not found</Text>
          <Text style={styles.errorText}>Could not find app with id "{id}".</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <WebView
        ref={webviewRef}
        source={{ uri: app.entry }}
        style={styles.webview}
        onMessage={handleMessage}
        onLoadEnd={() => setLoading(false)}
        onError={(syntheticEvent) => {
          const { description } = syntheticEvent.nativeEvent;
          setLoading(false);
          setError(description);
        }}
        // #1551 — pin navigation to the installed app's own origin. Without
        // this, a page loaded from `app.entry` could navigate itself (or an
        // iframe/redirect within it) to a different origin while keeping the
        // privileged LinkoraBridge injected into it.
        onShouldStartLoadWithRequest={(request) => isAllowedNavigation(allowedOrigin, request.url)}
        injectedJavaScript={BRIDGE_INJECTION}
        javaScriptEnabled
        domStorageEnabled
        startInLoadingState
        renderLoading={() => (
          <View style={styles.center}>
            <ActivityIndicator color="#6366f1" />
          </View>
        )}
      />
      {error && (
        <View style={styles.errorOverlay}>
          <Text style={styles.errorTitle}>Failed to load</Text>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={handleReload}
            accessibilityRole="button"
            accessibilityLabel="Retry loading mini app"
          >
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}
      {loading && (
        <View style={styles.loadingOverlay}>
          <ActivityIndicator color="#6366f1" size="large" />
          <Text style={styles.muted}>Loading {app.name}...</Text>
        </View>
      )}
      {pendingTipConfirm && (
        <TipConfirmSheet
          visible
          appName={app.name}
          recipient={pendingTipConfirm.params.recipient}
          amount={pendingTipConfirm.params.amount}
          asset={pendingTipConfirm.params.asset}
          postId={pendingTipConfirm.params.postId}
          onConfirm={handleTipConfirm}
          onCancel={handleTipCancel}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  webview: {
    flex: 1,
    backgroundColor: "#0f172a",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  errorOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(15, 23, 42, 0.95)",
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  loadingOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
  },
  errorTitle: {
    color: "#fecaca",
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 8,
  },
  errorText: {
    color: "#fca5a5",
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
    marginBottom: 16,
  },
  muted: {
    color: "#94a3b8",
    fontSize: 13,
    marginTop: 10,
  },
  retryButton: {
    backgroundColor: "#6366f1",
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },
});
