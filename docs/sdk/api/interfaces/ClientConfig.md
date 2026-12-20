# Interface: ClientConfig

Configuration for [LinkoraClient](../classes/LinkoraClient.md).

## Properties

### allowHttp?

```ts
optional allowHttp: boolean;
```

Allow insecure `http://` RPC connections (local development networks only).

Insecure HTTP is **disabled by default**. To use a local development RPC
over plaintext `http://` (e.g. `http://localhost:8000`), explicitly set
this to `true`. Non-localhost `http://` RPC URLs are always rejected
(even with this flag set) to keep sensitive transaction/XDR data from
transiting in the clear — see [ClientConfig.allowHttp](ClientConfig.md#allowhttp).

***

### contractId

```ts
contractId: string;
```

***

### healthCheck?

```ts
optional healthCheck: HealthCheckConfig & object;
```

Connection health-check options

#### Type declaration

##### autoStart?

```ts
optional autoStart: boolean;
```

***

### horizonUrl?

```ts
optional horizonUrl: string;
```

Horizon URL for account sequence fetching. If not provided, defaults based on networkPassphrase.

***

### multicallContractId?

```ts
optional multicallContractId: string;
```

Contract ID of the `LinkoraMulticall` contract, needed for [LinkoraClient.batch](../classes/LinkoraClient.md#batch).

***

### networkPassphrase?

```ts
optional networkPassphrase: string;
```

***

### retryPolicy?

```ts
optional retryPolicy: Partial<RetryPolicy>;
```

Retry policy for transient RPC and submission failures.

***

### rpcUrl

```ts
rpcUrl: string;
```

***

### timeoutMs?

```ts
optional timeoutMs: number;
```

Timeout in ms for HTTP requests (default 30 000).

***

### tokenFactoryId?

```ts
optional tokenFactoryId: string;
```

Contract ID of the token factory contract
