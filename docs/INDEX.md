# Documentation Index

This is the master table of contents for all Linkora developer documentation.

## Getting Started

| Document                                      | Description                                          |
| --------------------------------------------- | ---------------------------------------------------- |
| [Getting Started Guide](./GETTING_STARTED.md) | Zero to first PR walkthrough                         |
| [Contributor Onboarding](./ONBOARDING.md)     | Fresh Ubuntu 22.04 to running stack                  |
| [Troubleshooting](./TROUBLESHOOTING.md)       | Common Rust, Soroban CLI, pnpm, and PostgreSQL fixes |

## Architecture

| Document                                        | Description                                  |
| ----------------------------------------------- | -------------------------------------------- |
| [System Architecture](./ARCHITECTURE.md)        | Component inventory, request lifecycles (incl. oracle and DM relay), error paths, consistency guarantees |
| [Monorepo Developer Guide](./MONOREPO_GUIDE.md) | pnpm workspace structure and filter commands |

## Smart Contracts

| Document                                                     | Description                                               |
| ------------------------------------------------------------ | --------------------------------------------------------- |
| [Contract API Reference](./CONTRACT_API.md)                  | Generated function/event reference, storage layout, error codes |
| [Governance Guide](./GOVERNANCE.md)                          | On-chain governance: proposals, voting, quorum, execution |
| [Contract Archival ADR](./adr/ADR-002-tombstone-archival.md) | Tombstone lifecycle, cleanup permissions, rent policy     |

## SDK

| Document                              | Description                                               |
| ------------------------------------- | --------------------------------------------------------- |
| [SDK Reference](./SDK_REFERENCE.md)   | Typed TypeScript client, transaction queue, event API     |
| [SDK Quickstart](./sdk/QUICKSTART.md) | Initialize the client and call profile, post, follow, tip |

## Backend Services

| Document                                                       | Description                                           |
| -------------------------------------------------------------- | ----------------------------------------------------- |
| [Indexer Design](./indexer/INDEXER_DESIGN.md)                  | Event indexing strategy and search API                |
| [Indexer OpenAPI Spec](./api/indexer.openapi.yaml)             | REST API schema, authentication, response definitions |
| [Indexer Migrations](../services/indexer/migrations/README.md) | Migration rules, reversibility policy, testing        |
| [Analytics Oracle Design](./analytics-oracle/ORACLE_DESIGN.md) | Oracle attestation flow, signing, and configuration   |
| [DM Relay Design](./dm-relay/DM_RELAY_DESIGN.md)               | WebSocket protocol, authentication, message delivery  |

## Frontend

| Document                                              | Description                                         |
| ----------------------------------------------------- | --------------------------------------------------- |
| [Design System](./design/README.md)                   | UI/UX specifications and brand identity             |
| [Mobile UI Spec](./design/MOBILE_SPEC.md)             | Screen inventory, components, tokens, accessibility |
| [Mobile Developer Guide](./mobile/DEVELOPER_GUIDE.md) | Expo setup, simulators, EAS builds                  |

## Mini Apps

| Document                                                        | Description                                             |
| --------------------------------------------------------------- | ------------------------------------------------------- |
| [Mini Apps Developer Guide](./mini-apps/DEVELOPER_GUIDE.md)     | Build and submit a Linkora mini app                     |
| [Mini Apps Bridge API](./mini-apps/BRIDGE_API.md)               | Bridge method reference                                 |
| [Mini Apps Bridge Versioning](./mini-apps/BRIDGE_VERSIONING.md) | Bridge version scheme, feature negotiation, deprecation |
| [Mini Apps Submission Guide](./mini-apps/SUBMISSION_GUIDE.md)   | Submission, security review, publication, revocation    |
| [Mini Apps Review Checklist](./mini-apps/REVIEW_CHECKLIST.md)   | Copyable checklist for reviewing submitted mini apps    |

## Security

| Document                                        | Description                                               |
| ----------------------------------------------- | --------------------------------------------------------- |
| [Security Policy](../SECURITY.md)               | Vulnerability disclosure guidance                         |
| [Security Audit Reference](./SECURITY_AUDIT.md) | Threat model, pre-deployment checklist, incident response |

## Release & Deployment

| Document                                     | Description                              |
| -------------------------------------------- | ---------------------------------------- |
| [Release Process](./RELEASE_PROCESS.md)      | Versioning, changelog, and release steps |
| [Deployment Guide](./DEPLOYMENT_GUIDE.md)    | Production deployment checklist          |
| [Feature Flags](./FEATURE_FLAGS.md)          | Runtime feature flag configuration       |
| [Migration: Auth v1](./MIGRATION_AUTH_V1.md) | Migrating from legacy auth to v1         |
