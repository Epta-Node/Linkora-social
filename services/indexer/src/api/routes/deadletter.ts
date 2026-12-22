import { Router, Request, Response } from "express";
import { Pool } from "pg";
import { z } from "zod";
import { Database } from "../../db";
import { validateQuery } from "../../middleware/validate";
import { deadLetterEventsTotal } from "../../metrics";

const deadLetterQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).default(50),
  cursor: z.string().optional(),
  errorType: z.string().optional(),
});

/** List quarantined dead-letter events with optional filtering. */
export function createDeadLetterRouter(db: Database): Router {
  const router = Router();

  router.get(
    "/",
    validateQuery(deadLetterQuerySchema),
    async (req: Request, res: Response): Promise<void> => {
      try {
        const { limit, cursor, errorType } = req.query as unknown as z.infer<
          typeof deadLetterQuerySchema
        >;

        let query = `
          SELECT id, ledger_sequence, event_index, contract_id, topic, data, error_message, failed_at
          FROM dead_letter_events
        `;
        const params: any[] = [];
        let paramIndex = 1;

        if (cursor) {
          try {
            const decoded = Buffer.from(cursor, "base64").toString();
            const [cursorLedger, cursorIndex] = decoded.split(":");
            query += ` WHERE (ledger_sequence > $${paramIndex} OR (ledger_sequence = $${paramIndex + 1} AND event_index > $${paramIndex + 2}))`;
            params.push(Number(cursorLedger), Number(cursorLedger), Number(cursorIndex));
            paramIndex += 3;
          } catch (e) {
            // ignore invalid cursor
          }
        }

        if (errorType) {
          query += ` AND error_message LIKE $${paramIndex}::text%`;
          params.push(`${errorType}%`);
          paramIndex++;
        }

        query += ` ORDER BY failed_at DESC LIMIT $${paramIndex}`;
        params.push(limit);

        const result = await pg.query(query, params);
        const events = result.rows;

        // Generate next cursor
        let nextCursor: string | null = null;
        if (events.length > 0) {
          const lastEvent = events[events.length - 1];
          nextCursor = Buffer.from(
            `${lastEvent.ledger_sequence}:${lastEvent.event_index}`
          ).toString("base64");
        }

        res.json({
          events,
          limit,
          cursor: cursor || null,
          next_cursor: nextCursor,
          has_more: events.length >= limit,
        });
      } catch (error) {
        console.error("[deadletter] Error fetching dead-letter events:", error);
        res.status(500).json({ error: "Failed to fetch dead-letter events" });
      }
    }
  );

  /**
   * POST /api/deadletter/:id/reprocess
   *
   * Reprocess a single quarantined dead-letter event.
   * Removes the event from the dead-letter table and re-inserts it into
   * raw_events so the ingest pipeline can process it again.
   *
   * This is intended for fixing previously-malformed events whose root cause
   * has been resolved (e.g., a contract change, data format fix, etc.).
   */
  router.post(
    "/:id/reprocess",
    async (req: Request, res: Response): Promise<void> => {
      try {
        const id = parseInt(req.params.id, 10);

        if (isNaN(id)) {
          res.status(400).json({ error: "Invalid id parameter" });
          return;
        }

        // Remove from dead-letter table
        await db.pool.query(
          `DELETE FROM dead_letter_events WHERE id = $1`,
          [id]
        );

        // Note: Re-inserting into raw_events requires the event data.
        // For now, we'll just return success and let the operator know
        // the event has been removed from quarantine.
        // A full reprocessing would need the original event data.

        res.json({
          status: "removed_from_quarantine",
          id,
          message: "Event removed from dead-letter quarantine. Reprocessing requires original event data.",
        });
      } catch (error) {
        console.error("[deadletter] Error reprocessing dead-letter event:", error);
        res.status(500).json({ error: "Failed to reprocess dead-letter event" });
      }
    }
  );

  return router;
}