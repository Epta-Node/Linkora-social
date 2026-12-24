import http from "http";
import express from "express";
import { Keypair } from "@stellar/stellar-sdk";
import { createRouter } from "../routes";
import { AuthService } from "../auth";
import { Database, DbMessage } from "../database";
import { createConversationId } from "../utils";

class InMemoryHistoryDb {
  private seqCounter = 0;
  private readonly rows: DbMessage[] = [];

  seed(sender: string, recipient: string, ciphertextB64: string, messageIndex: number): DbMessage {
    const row: DbMessage = {
      id: `msg-${this.seqCounter + 1}`,
      conversation_id: createConversationId(sender, recipient),
      sender,
      recipient,
      ciphertext_b64: ciphertextB64,
      message_index: messageIndex,
      timestamp: 1_700_000_000 + this.seqCounter,
      created_at: new Date(1_700_000_000_000),
      seq: String(++this.seqCounter),
    };
    this.rows.push(row);
    return row;
  }

  async isConversationParticipant(conversationId: string, address: string): Promise<boolean> {
    return this.rows.some(
      (r) => r.conversation_id === conversationId && (r.sender === address || r.recipient === address)
    );
  }

  async getConversationHistory(
    conversationId: string,
    limit: number,
    cursor?: { seq?: string; createdAt?: Date; id?: string },
    order: "desc" | "asc" = "desc"
  ): Promise<DbMessage[]> {
    let filtered = this.rows.filter((r) => r.conversation_id === conversationId);
    if (cursor?.seq !== undefined) {
      const targetSeq = BigInt(cursor.seq);
      filtered = filtered.filter((r) =>
        order === "asc" ? BigInt(r.seq!) > targetSeq : BigInt(r.seq!) < targetSeq
      );
    }
    filtered.sort((a, b) =>
      order === "asc" ? Number(BigInt(a.seq!) - BigInt(b.seq!)) : Number(BigInt(b.seq!) - BigInt(a.seq!))
    );
    return filtered.slice(0, limit);
  }
}

async function startHistoryTestServer(db: InMemoryHistoryDb) {
  const authService = new AuthService(30);
  const app = express();
  app.use(express.json());
  app.use("/api", createRouter(db as unknown as Database, authService));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("GET /api/messages/conversation/:conversationId/history (#2082)", () => {
  it("pages through seeded conversations and keeps cursors stable across new inserts", async () => {
    const alice = Keypair.random();
    const bob = Keypair.random();
    const convId = createConversationId(alice.publicKey(), bob.publicKey());

    const db = new InMemoryHistoryDb();
    db.seed(alice.publicKey(), bob.publicKey(), Buffer.from("m1").toString("base64"), 0);
    db.seed(bob.publicKey(), alice.publicKey(), Buffer.from("m2").toString("base64"), 0);
    db.seed(alice.publicKey(), bob.publicKey(), Buffer.from("m3").toString("base64"), 1);
    db.seed(bob.publicKey(), alice.publicKey(), Buffer.from("m4").toString("base64"), 1);
    db.seed(alice.publicKey(), bob.publicKey(), Buffer.from("m5").toString("base64"), 2);

    const { url, close } = await startHistoryTestServer(db);
    try {
      const page1Res = await fetch(`${url}/api/messages/conversation/${convId}/history?limit=2`, {
        headers: { Authorization: AuthService.createAuthHeader(alice) },
      });
      expect(page1Res.status).toBe(200);
      const page1 = (await page1Res.json()) as {
        messages: Array<{ seq: string; id: string }>;
        has_more: boolean;
        next_cursor?: string;
      };
      expect(page1.messages.map((m) => m.seq)).toEqual(["5", "4"]);
      expect(page1.has_more).toBe(true);
      expect(page1.next_cursor).toBeTruthy();

      // Insert a brand-new message while client is paginating history.
      db.seed(bob.publicKey(), alice.publicKey(), Buffer.from("m6").toString("base64"), 2);

      const page2Res = await fetch(
        `${url}/api/messages/conversation/${convId}/history?limit=2&cursor=${encodeURIComponent(page1.next_cursor!)}`,
        { headers: { Authorization: AuthService.createAuthHeader(alice) } }
      );
      expect(page2Res.status).toBe(200);
      const page2 = (await page2Res.json()) as {
        messages: Array<{ seq: string }>;
        has_more: boolean;
        next_cursor?: string;
      };
      expect(page2.messages.map((m) => m.seq)).toEqual(["3", "2"]);
      expect(page2.has_more).toBe(true);

      const page3Res = await fetch(
        `${url}/api/messages/conversation/${convId}/history?limit=2&cursor=${encodeURIComponent(page2.next_cursor!)}`,
        { headers: { Authorization: AuthService.createAuthHeader(bob) } }
      );
      const page3 = (await page3Res.json()) as {
        messages: Array<{ seq: string }>;
        has_more: boolean;
      };
      expect(page3.messages.map((m) => m.seq)).toEqual(["1"]);
      expect(page3.has_more).toBe(false);
    } finally {
      await close();
    }
  });

  it("denies non-participants with 403 and unauthenticated callers with 401", async () => {
    const alice = Keypair.random();
    const bob = Keypair.random();
    const stranger = Keypair.random();
    const convId = createConversationId(alice.publicKey(), bob.publicKey());

    const db = new InMemoryHistoryDb();
    db.seed(alice.publicKey(), bob.publicKey(), Buffer.from("m1").toString("base64"), 0);

    const { url, close } = await startHistoryTestServer(db);
    try {
      const unauth = await fetch(`${url}/api/messages/conversation/${convId}/history`);
      expect(unauth.status).toBe(401);

      const nonParticipant = await fetch(`${url}/api/messages/conversation/${convId}/history`, {
        headers: { Authorization: AuthService.createAuthHeader(stranger) },
      });
      expect(nonParticipant.status).toBe(403);
    } finally {
      await close();
    }
  });
});
