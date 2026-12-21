# Class: DmService

High-level DM service that combines contract interaction, encryption, and relay communication

## Constructors

### new DmService()

```ts
new DmService(wallet, relayUrl): DmService
```

#### Parameters

##### wallet

`WalletLike`

##### relayUrl

`string`

#### Returns

[`DmService`](DmService.md)

## Methods

### connectRealTime()

```ts
connectRealTime(): void
```

#### Returns

`void`

***

### generateAndPublishKeys()

```ts
generateAndPublishKeys(): Promise<void>
```

#### Returns

`Promise`\<`void`\>

***

### getMessages()

```ts
getMessages(otherAddress): Promise<ConversationMessage & object[]>
```

#### Parameters

##### otherAddress

`string`

#### Returns

`Promise`\<[`ConversationMessage`](../interfaces/ConversationMessage.md) & `object`[]\>

***

### hasLocalKeys()

```ts
hasLocalKeys(): Promise<boolean>
```

#### Returns

`Promise`\<`boolean`\>

***

### onRealTimeEvent()

```ts
onRealTimeEvent(listener): () => boolean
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
   toAddress, 
   content, 
senderKeypair): Promise<void>
```

#### Parameters

##### toAddress

`string`

##### content

`string`

##### senderKeypair

`Keypair`

#### Returns

`Promise`\<`void`\>

***

### sendTypingStatus()

```ts
sendTypingStatus(toAddress): void
```

#### Parameters

##### toAddress

`string`

#### Returns

`void`
