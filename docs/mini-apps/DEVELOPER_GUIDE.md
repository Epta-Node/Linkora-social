# Mini Apps Developer Guide

This guide covers how to build, test, and submit a Linkora mini app.

## Overview

Linkora mini apps are lightweight web applications embedded in the Linkora platform. They communicate with the host via the [Bridge API](./BRIDGE_API.md) and are distributed through the Linkora mini app marketplace.

## Prerequisites

- Node.js 20+
- pnpm 9+
- A Stellar testnet account
- Basic knowledge of HTML, CSS, and JavaScript or TypeScript

## Quick Start

```bash
# 1. Copy the starter template
cp -r examples/mini-apps/starter my-mini-app
cd my-mini-app
pnpm install

# 2. Start the dev server
pnpm dev
```

## Bridge API

Mini apps communicate with the Linkora host via the Bridge API. See the [Bridge API reference](./BRIDGE_API.md) for the full method list.

### Example: get the current user

```js
import { bridge } from "@linkora/mini-app-sdk";

const user = await bridge.call("getUser");
console.log(user.address); // G...
```

## Versioning

The bridge is versioned. See [Bridge Versioning](./BRIDGE_VERSIONING.md) for the version scheme, feature negotiation, and deprecation policy.

## Submitting Your App

Once your app is ready, follow the [Submission Guide](./SUBMISSION_GUIDE.md) to submit it for review. The [Review Checklist](./REVIEW_CHECKLIST.md) lists everything the review team checks.

## Example Apps

Working examples are in `examples/mini-apps/`. Each example includes a README explaining what it demonstrates.

## Getting Help

- [Telegram community](https://t.me/+13csp8G4ccRhY2Zk)
- [GitHub Issues](https://github.com/Epta-Node/Linkora-social/issues)
