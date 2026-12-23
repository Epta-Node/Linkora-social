const PAGE_SIZE = 20;
const BRIDGE_TIMEOUT_MS = 5000;
// Pool balances are integers in the asset's smallest unit. Stellar assets use
// seven decimals, which is also what the Linkora apps assume.
const ASSET_DECIMALS = 7;

const elements = Object.fromEntries(
  ["status", "empty", "pools", "more", "refresh"].map((id) => [id, document.getElementById(id)])
);

let nextCursor = null;
let shown = 0;

/** The shell injects the bridge after the page has loaded, so wait for it. */
async function waitForBridge() {
  const deadline = Date.now() + BRIDGE_TIMEOUT_MS;
  while (!window.LinkoraBridge) {
    if (Date.now() > deadline)
      throw new Error("Open this app inside Linkora to see pool statistics.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return window.LinkoraBridge;
}

/** Hosts released before bridge versioning reject bridge.getVersion itself. */
async function supportsPools(bridge) {
  try {
    const { methods } = await bridge.call("bridge.getVersion");
    return methods.includes("pools.list");
  } catch {
    return false;
  }
}

function formatBalance(balance) {
  const digits = balance.padStart(ASSET_DECIMALS + 1, "0");
  const whole = BigInt(digits.slice(0, -ASSET_DECIMALS)).toLocaleString("en-US");
  const fraction = digits.slice(-ASSET_DECIMALS).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Pool names come from the chain, so they are only ever written as text.
function renderPool(pool) {
  const stats = document.createElement("dl");
  for (const [label, value] of [
    ["Members", pool.memberCount === null ? "Unknown" : pool.memberCount.toLocaleString("en-US")],
    ["Balance", formatBalance(pool.balance)],
    ["Approvals", `${pool.threshold} of ${pool.adminCount}`],
  ]) {
    const group = document.createElement("div");
    group.append(element("dt", label), element("dd", value));
    stats.append(group);
  }

  const item = document.createElement("li");
  item.append(
    element("h2", pool.poolId),
    element("p", `Asset ${pool.asset.slice(0, 6)}…${pool.asset.slice(-6)}`, "muted asset"),
    stats
  );
  return item;
}

function setStatus(text, isError = false) {
  elements.status.textContent = text;
  elements.status.className = isError ? "error" : "muted";
}

async function load({ reset }) {
  elements.refresh.disabled = elements.more.disabled = true;
  setStatus("Loading pools…");
  try {
    const bridge = await waitForBridge();
    if (!(await supportsPools(bridge))) {
      throw new Error("Update Linkora to see pool statistics.");
    }

    const page = await bridge.call("pools.list", {
      limit: PAGE_SIZE,
      ...(reset ? {} : { cursor: nextCursor }),
    });

    if (reset) {
      elements.pools.replaceChildren();
      shown = 0;
    }
    elements.pools.append(...page.pools.map(renderPool));
    shown += page.pools.length;
    nextCursor = page.nextCursor;

    elements.empty.hidden = shown > 0;
    elements.more.hidden = !nextCursor;
    setStatus(shown === 0 ? "" : `Showing ${shown} ${shown === 1 ? "pool" : "pools"}`);
  } catch (error) {
    // Pools that are already on screen stay there; Refresh and Load more retry.
    setStatus(error instanceof Error ? error.message : String(error), true);
  } finally {
    elements.refresh.disabled = elements.more.disabled = false;
  }
}

elements.refresh.addEventListener("click", () => load({ reset: true }));
elements.more.addEventListener("click", () => load({ reset: false }));
load({ reset: true });
