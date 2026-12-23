# Interface: LinkoraBatchCalls

Builders for Linkora calls to put in a batch.

## Methods

### call()

```ts
call(
   method, 
   args, 
   contractId?): BatchCall
```

Any other contract call, with pre-encoded arguments.

#### Parameters

##### method

`string`

##### args

`ScVal`[]

##### contractId?

`string`

#### Returns

[`BatchCall`](BatchCall.md)

***

### createPost()

```ts
createPost(author, content): BatchCall
```

#### Parameters

##### author

`string`

##### content

`string`

#### Returns

[`BatchCall`](BatchCall.md)

***

### follow()

```ts
follow(follower, followee): BatchCall
```

#### Parameters

##### follower

`string`

##### followee

`string`

#### Returns

[`BatchCall`](BatchCall.md)

***

### likePost()

```ts
likePost(user, postId): BatchCall
```

#### Parameters

##### user

`string`

##### postId

`number` | `bigint`

#### Returns

[`BatchCall`](BatchCall.md)

***

### poolDeposit()

```ts
poolDeposit(
   depositor, 
   poolId, 
   token, 
   amount): BatchCall
```

Join a community pool by depositing into it.

#### Parameters

##### depositor

`string`

##### poolId

`string`

##### token

`string`

##### amount

`number` | `bigint`

#### Returns

[`BatchCall`](BatchCall.md)

***

### tip()

```ts
tip(
   tipper, 
   postId, 
   token, 
   amount): BatchCall
```

#### Parameters

##### tipper

`string`

##### postId

`number` | `bigint`

##### token

`string`

##### amount

`number` | `bigint`

#### Returns

[`BatchCall`](BatchCall.md)

***

### unfollow()

```ts
unfollow(follower, followee): BatchCall
```

#### Parameters

##### follower

`string`

##### followee

`string`

#### Returns

[`BatchCall`](BatchCall.md)
