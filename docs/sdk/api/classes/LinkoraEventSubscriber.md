# Class: LinkoraEventSubscriber

Streams typed Linkora contract events by polling RPC `getEvents` (or a WebSocket), persisting the cursor between runs.

## Constructors

### new LinkoraEventSubscriber()

```ts
new LinkoraEventSubscriber(config): LinkoraEventSubscriber
```

#### Parameters

##### config

[`LinkoraEventSubscriberConfig`](../interfaces/LinkoraEventSubscriberConfig.md)

#### Returns

[`LinkoraEventSubscriber`](LinkoraEventSubscriber.md)

## Methods

### destroy()

```ts
destroy(): Promise<void>
```

Destroy the subscriber, stop polling, clean up all resources, and reset state.
After calling destroy(), the subscriber cannot be restarted.

#### Returns

`Promise`\<`void`\>

A promise that resolves when cleanup is complete.

#### Example

```ts
await subscriber.destroy();
console.log("Subscriber destroyed and all resources cleaned up.");
```

***

### start()

```ts
start(fromCursor?): Promise<void>
```

Start fetching events from the RPC or WebSocket.

#### Parameters

##### fromCursor?

`string`

Optional cursor to start fetching from. If omitted, uses the stored cursor or startLedger.

#### Returns

`Promise`\<`void`\>

A promise that resolves once the background loop starts.

#### Example

```ts
try {
  await subscriber.start();
  console.log("Started listening for events...");
} catch (error) {
  console.error("Failed to start subscriber:", error.message);
}
```

***

### stop()

```ts
stop(): Promise<void>
```

Stop fetching events and clean up connections/timers.

#### Returns

`Promise`\<`void`\>

A promise that resolves when the internal loops and connections have completely stopped.

#### Example

```ts
// Stop on application shutdown
await subscriber.stop();
console.log("Subscriber stopped.");
```

***

### subscribe()

```ts
subscribe(handlers): () => void
```

Subscribe to specific contract events.

#### Parameters

##### handlers

[`LinkoraEventHandlers`](../type-aliases/LinkoraEventHandlers.md)

An object mapping event types to their handler functions.

#### Returns

`Function`

A function that, when called, unsubscribes the provided handlers.

##### Returns

`void`

#### Example

```ts
const unsubscribe = subscriber.subscribe({
  post_created: async (event) => {
    console.log(`New post ${event.id} by ${event.author}`);
  },
  like: (event) => {
    console.log(`User ${event.user} liked post ${event.post_id}`);
  }
});

// Later, to remove these specific handlers:
// unsubscribe();
```
