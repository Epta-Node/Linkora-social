import { Router, Request, Response } from "express";
import { Database } from "../../db";
import { validateQuery } from "../../middleware/validate";
import { z } from "zod";
import { cursorPaginationSchema, numericIdStringSchema } from "@linkora/types/src/schemas";
import { internalError } from "@linkora/types/src/errors";

const listTipsQuerySchema = cursorPaginationSchema.extend({
  post_id: numericIdStringSchema.optional(),
  tipper: z.string().optional(),
});

export function createTipsRouter(db: Database): Router {
  const router = Router();

  router.get(
    "/",
    validateQuery(listTipsQuerySchema),
    async (req: Request, res: Response): Promise<void> => {
      const { limit, cursor, post_id, tipper } = req.query as unknown as z.infer<
        typeof listTipsQuerySchema
      >;

      try {
        const { tips, nextCursor } = await db.listTipsCursor({
          limit,
          cursor: cursor || undefined,
          post_id: post_id ? BigInt(post_id) : undefined,
          tipper: tipper || undefined,
        });

        res.json({
          tips: tips.map((t) => ({
            ...t,
            id: t.id?.toString(),
            post_id: t.post_id.toString(),
            amount: t.amount.toString(),
            fee: t.fee.toString(),
          })),
          limit,
          cursor: cursor ?? null,
          next_cursor: nextCursor,
          has_more: nextCursor !== null,
        });
      } catch {
        const err = internalError("Failed to fetch tips");
        res.status(err.statusCode).json(err.toJSON(req.context?.requestId));
      }
    }
  );

  return router;
}
