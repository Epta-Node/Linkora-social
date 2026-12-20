# Class: DecryptionError

DecryptionError is thrown when message decryption fails due to invalid
authentication tag, corrupted ciphertext, or wrong key.

## Extends

- `Error`

## Constructors

### new DecryptionError()

```ts
new DecryptionError(message): DecryptionError
```

#### Parameters

##### message

`string`

#### Returns

[`DecryptionError`](DecryptionError.md)

#### Overrides

```ts
Error.constructor
```
