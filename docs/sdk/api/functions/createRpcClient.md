# Function: createRpcClient()

```ts
function createRpcClient(
   rpcUrl, 
   networkPassphrase, 
   allowHttp): RpcClient
```

Create an RpcClient from an RPC URL and network passphrase.

This is a convenience function that returns an RpcServerAdapter,
which implements the RpcClient interface using the Stellar SDK's rpc.Server.

## Parameters

### rpcUrl

`string`

### networkPassphrase

`string`

### allowHttp

`boolean` = `false`

## Returns

[`RpcClient`](../interfaces/RpcClient.md)
