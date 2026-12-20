# dm

## Classes

- [DecryptionError](classes/DecryptionError.md)
- [DmService](classes/DmService.md)
- [RelayAuthError](classes/RelayAuthError.md)
- [RelayClient](classes/RelayClient.md)

## Interfaces

- [ConversationMessage](interfaces/ConversationMessage.md)
- [DmKeyPair](interfaces/DmKeyPair.md)
- [GetMessagesResponse](interfaces/GetMessagesResponse.md)
- [KeyMap](interfaces/KeyMap.md)
- [KeyRotationEvent](interfaces/KeyRotationEvent.md)
- [KeyRotationOptions](interfaces/KeyRotationOptions.md)
- [KeyRotationResult](interfaces/KeyRotationResult.md)
- [OutboxItem](interfaces/OutboxItem.md)
- [RelayClientConfig](interfaces/RelayClientConfig.md)
- [RelayMessage](interfaces/RelayMessage.md)
- [RotatedOutboxItem](interfaces/RotatedOutboxItem.md)
- [SendMessageRequest](interfaces/SendMessageRequest.md)

## Type Aliases

- [ConnectionState](type-aliases/ConnectionState.md)
- [ConnectionStateCallback](type-aliases/ConnectionStateCallback.md)

## Functions

- [createConversationId](functions/createConversationId.md)
- [decryptDirectMessage](functions/decryptDirectMessage.md)
- [decryptDirectMessageWithGracePeriod](functions/decryptDirectMessageWithGracePeriod.md)
- [decryptMessage](functions/decryptMessage.md)
- [deriveConversationKey](functions/deriveConversationKey.md)
- [deriveNonce](functions/deriveNonce.md)
- [deriveSharedSecret](functions/deriveSharedSecret.md)
- [detectKeyRotation](functions/detectKeyRotation.md)
- [encryptDirectMessage](functions/encryptDirectMessage.md)
- [encryptMessage](functions/encryptMessage.md)
- [generateDmKeypair](functions/generateDmKeypair.md)
- [getConversationId](functions/getConversationId.md)
- [rotateConversationKey](functions/rotateConversationKey.md)
