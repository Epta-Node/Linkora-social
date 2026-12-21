# Interface: MiniAppManifest

Manifest describing a mini-app: metadata, entry point and requested permissions.

## Properties

### description?

```ts
optional description: string;
```

***

### entryPoint

```ts
entryPoint: string;
```

***

### icon?

```ts
optional icon: string;
```

***

### name

```ts
name: string;
```

***

### permissions

```ts
permissions: ("wallet.read" | "wallet.sign" | "profile.read" | "post.create")[];
```

***

### version

```ts
version: string;
```
