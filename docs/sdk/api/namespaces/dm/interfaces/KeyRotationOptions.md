# Interface: KeyRotationOptions

## Properties

### newKeyPair?

```ts
optional newKeyPair: DmKeyPair;
```

Optional custom new keypair (if omitted, a cryptographically secure random keypair is generated).

***

### pendingOutbox?

```ts
optional pendingOutbox: OutboxItem[];
```

Outbox items to re-encrypt under the newly derived key pair.
