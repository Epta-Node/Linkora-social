# Class: RelayClient

## Constructors

### new RelayClient()

```ts
new RelayClient(config): RelayClient
```

#### Parameters

##### config

`string` | [`RelayClientConfig`](../interfaces/RelayClientConfig.md)

#### Returns

[`RelayClient`](RelayClient.md)

## Accessors

### connectionState

#### Get Signature

```ts
get connectionState(): ConnectionState
```

Current WebSocket connection state.

##### Returns

[`ConnectionState`](../type-aliases/ConnectionState.md)

## Methods

### connectWs()

```ts
connectWs(address): void
```

Connect to the real-time WebSocket for pushes.

#### Parameters

##### address

`string`

#### Returns

`void`

***

### getLatestMessages()

```ts
getLatestMessages(conversationId, limit): Promise<ConversationMessage[]>
```

Get the latest messages for a conversation (most recent first).

#### Parameters

##### conversationId

`string`

##### limit

`number` = `50`

#### Returns

`Promise`\<[`ConversationMessage`](../interfaces/ConversationMessage.md)[]\>

***

### getMessages()

```ts
getMessages(
   conversationId, 
   limit, 
cursor?): Promise<GetMessagesResponse>
```

Retrieve messages for a conversation.
Conversation ID is deterministic based on participant addresses.

#### Parameters

##### conversationId

`string`

##### limit

`number` = `50`

##### cursor?

`string`

#### Returns

`Promise`\<[`GetMessagesResponse`](../interfaces/GetMessagesResponse.md)\>

***

### health()

```ts
health(): Promise<{
  status: string;
  timestamp: number;
}>
```

Check relay service health and connectivity.

#### Returns

`Promise`\<\{
  `status`: `string`;
  `timestamp`: `number`;
 \}\>

***

### onConnectionStateChange()

```ts
onConnectionStateChange(callback): () => void
```

Register a callback for WebSocket connection state changes.

#### Parameters

##### callback

[`ConnectionStateCallback`](../type-aliases/ConnectionStateCallback.md)

Invoked when the state transitions between
  "connected", "disconnected", and "reconnecting".

#### Returns

`Function`

Unsubscribe function.

##### Returns

`void`

***

### onMessage()

```ts
onMessage(listener): () => boolean
```

#### Parameters

##### listener

(`payload`) => `void`

#### Returns

`Function`

##### Returns

`boolean`

***

### sendMessage()

```ts
sendMessage(
   senderKeypair, 
   recipient, 
   ciphertext, 
   messageIndex, 
   retryCount, 
maxRetries): Promise<void>
```

Submit an encrypted message to the relay service.
Requires authentication via Stellar signature.

#### Parameters

##### senderKeypair

`Keypair`

##### recipient

`string`

##### ciphertext

`Uint8Array`

##### messageIndex

`number`

##### retryCount

`number` = `0`

##### maxRetries

`number` = `3`

#### Returns

`Promise`\<`void`\>

***

### sendTypingStatus()

```ts
sendTypingStatus(recipient): void
```

#### Parameters

##### recipient

`string`

#### Returns

`void`

***

### stop()

```ts
stop(): void
```

Permanently close the WebSocket connection and stop all reconnection attempts.

#### Returns

`void`
