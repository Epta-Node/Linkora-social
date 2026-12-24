/**
 * Bounded buffer for messages whose recipient is offline (#2079).
 *
 * The buffer is a delivery aid, not the system of record: every message is
 * already stored in PostgreSQL, so one that is evicted or lost here can still
 * be fetched over REST until retention removes it.
 */

import type { Redis } from "ioredis";

export interface QueuedMessage {
  id: string;
  conversationId: string;
  sender: string;
  recipient: string;
  ciphertextB64: string;
  messageIndex: number;
  timestamp: number;
  /** Unix ms after which the message must not be delivered. */
  expiresAt: number;
  /** Request/connection correlation ID threaded across queue and delivery (#2084). */
  traceId?: string;
}

export interface QueueEntry {
  /** Arrival order within one recipient's buffer, across conversations. */
  seq: number;
  message: QueuedMessage;
}

export interface OfflineQueue {
  /**
   * Buffer a message, evicting the oldest of the same conversation beyond the
   * cap. Resolves to the evicted message IDs, all sent by `message.sender`.
   */
  enqueue(message: QueuedMessage): Promise<string[]>;
  /** Remove and return up to `limit` unexpired messages, oldest first. */
  take(recipient: string, limit: number): Promise<QueueEntry[]>;
  /** Put back entries that were taken but not delivered, in their old position. */
  requeue(recipient: string, entries: QueueEntry[]): Promise<void>;
}

export const DEFAULT_OFFLINE_QUEUE_CAP = 100;

const SWEEP_INTERVAL_MS = 60_000;

/** Fallback for deployments without Redis. Lost on restart, not shared. */
export class InMemoryOfflineQueue implements OfflineQueue {
  private readonly queues = new Map<string, QueueEntry[]>();
  private seq = 0;
  private lastSweep = Date.now();

  constructor(private readonly cap: number = DEFAULT_OFFLINE_QUEUE_CAP) {}

  async enqueue(message: QueuedMessage): Promise<string[]> {
    this.sweep();
    const entries = this.live(message.recipient);
    entries.push({ seq: ++this.seq, message });

    const conversation = entries.filter((e) => e.message.conversationId === message.conversationId);
    const evicted = new Set(conversation.slice(0, -this.cap));
    this.queues.set(
      message.recipient,
      entries.filter((e) => !evicted.has(e))
    );
    return [...evicted].map((e) => e.message.id);
  }

  async take(recipient: string, limit: number): Promise<QueueEntry[]> {
    const entries = this.live(recipient);
    const taken = entries.splice(0, limit);
    if (entries.length > 0) this.queues.set(recipient, entries);
    else this.queues.delete(recipient);
    return taken;
  }

  async requeue(recipient: string, entries: QueueEntry[]): Promise<void> {
    const merged = [...entries, ...this.live(recipient)].sort((a, b) => a.seq - b.seq);
    if (merged.length > 0) this.queues.set(recipient, merged);
  }

  private live(recipient: string): QueueEntry[] {
    const now = Date.now();
    return (this.queues.get(recipient) ?? []).filter((e) => e.message.expiresAt > now);
  }

  /** Drop expired messages of recipients who never came back. */
  private sweep(): void {
    if (Date.now() - this.lastSweep < SWEEP_INTERVAL_MS) return;
    this.lastSweep = Date.now();
    for (const recipient of [...this.queues.keys()]) {
      const entries = this.live(recipient);
      if (entries.length > 0) this.queues.set(recipient, entries);
      else this.queues.delete(recipient);
    }
  }
}

/*
 * Redis layout, per recipient. The {recipient} hash tag keeps one recipient's
 * keys in one cluster slot.
 *
 *   dmq:{recipient}:seq        counter that orders messages
 *   dmq:{recipient}:all        ZSET seq → member, every conversation
 *   dmq:{recipient}:c:<conv>   ZSET seq → member, one conversation (for the cap)
 *   dmq:{recipient}:m:<member> message JSON, expiring exactly at its own TTL
 *
 * member is "<conversationId>:<messageId>". Each script runs atomically, so
 * replicas cannot deliver a message twice or overshoot the cap.
 */

// KEYS: seq, all, conversation. ARGV: member, json, ttlMs, cap, indexTtlMs, message prefix.
const ENQUEUE_SCRIPT = `
  local seq = redis.call("INCR", KEYS[1])
  redis.call("SET", ARGV[6] .. ARGV[1], ARGV[2], "PX", ARGV[3])
  redis.call("ZADD", KEYS[2], seq, ARGV[1])
  redis.call("ZADD", KEYS[3], seq, ARGV[1])
  for i = 1, 3 do redis.call("PEXPIRE", KEYS[i], ARGV[5]) end

  local evicted = {}
  local cap = tonumber(ARGV[4])
  if redis.call("ZCARD", KEYS[3]) > cap then
    -- Messages that already expired free up room before anything is evicted.
    for _, member in ipairs(redis.call("ZRANGE", KEYS[3], 0, -1)) do
      if redis.call("EXISTS", ARGV[6] .. member) == 0 then
        redis.call("ZREM", KEYS[2], member)
        redis.call("ZREM", KEYS[3], member)
      end
    end
    while redis.call("ZCARD", KEYS[3]) > cap do
      local member = redis.call("ZPOPMIN", KEYS[3])[1]
      redis.call("ZREM", KEYS[2], member)
      redis.call("DEL", ARGV[6] .. member)
      evicted[#evicted + 1] = member
    end
  end
  return evicted
`;

// KEYS: all. ARGV: limit, conversation prefix, message prefix.
const TAKE_SCRIPT = `
  local out = {}
  repeat
    local popped = redis.call("ZPOPMIN", KEYS[1], ARGV[1])
    for i = 1, #popped, 2 do
      local member = popped[i]
      redis.call("ZREM", ARGV[2] .. string.match(member, "^[^:]+"), member)
      local json = redis.call("GET", ARGV[3] .. member)
      if json then
        redis.call("DEL", ARGV[3] .. member)
        out[#out + 1] = popped[i + 1]
        out[#out + 1] = json
      end
    end
  until #out > 0 or #popped == 0
  return out
`;

export class RedisOfflineQueue implements OfflineQueue {
  /**
   * @param indexTtlMs Lifetime of the index keys. Must be at least the longest
   *   message TTL, so an index never disappears before its messages.
   */
  constructor(
    private readonly client: Redis,
    private readonly cap: number,
    private readonly indexTtlMs: number
  ) {}

  async enqueue(message: QueuedMessage): Promise<string[]> {
    const ttlMs = message.expiresAt - Date.now();
    if (ttlMs <= 0) return [];

    const k = this.keys(message.recipient);
    const evicted = (await this.client.eval(
      ENQUEUE_SCRIPT,
      3,
      k.seq,
      k.all,
      k.conversations + message.conversationId,
      memberOf(message),
      JSON.stringify(message),
      ttlMs,
      this.cap,
      this.indexTtlMs,
      k.messages
    )) as string[];
    return evicted.map((member) => member.slice(member.indexOf(":") + 1));
  }

  async take(recipient: string, limit: number): Promise<QueueEntry[]> {
    const k = this.keys(recipient);
    const flat = (await this.client.eval(
      TAKE_SCRIPT,
      1,
      k.all,
      limit,
      k.conversations,
      k.messages
    )) as string[];

    const entries: QueueEntry[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      entries.push({ seq: Number(flat[i]), message: JSON.parse(flat[i + 1]) });
    }
    return entries;
  }

  async requeue(recipient: string, entries: QueueEntry[]): Promise<void> {
    const k = this.keys(recipient);
    const tx = this.client.multi();
    for (const { seq, message } of entries) {
      const ttlMs = message.expiresAt - Date.now();
      if (ttlMs <= 0) continue;
      const member = memberOf(message);
      const conversationKey = k.conversations + message.conversationId;
      tx.set(k.messages + member, JSON.stringify(message), "PX", ttlMs);
      tx.zadd(k.all, seq, member);
      tx.zadd(conversationKey, seq, member);
      tx.pexpire(k.all, this.indexTtlMs);
      tx.pexpire(conversationKey, this.indexTtlMs);
    }
    const results = await tx.exec();
    const failure = results?.find(([err]) => err)?.[0];
    if (!results || failure) throw failure ?? new Error("Redis transaction aborted");
  }

  private keys(recipient: string) {
    const base = `dmq:{${recipient}}:`;
    return {
      seq: `${base}seq`,
      all: `${base}all`,
      conversations: `${base}c:`,
      messages: `${base}m:`,
    };
  }
}

function memberOf(message: QueuedMessage): string {
  return `${message.conversationId}:${message.id}`;
}
