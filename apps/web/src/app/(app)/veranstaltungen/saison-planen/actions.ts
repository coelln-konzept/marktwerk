"use server";

import { refresh } from "next/cache";
import { getActor } from "@/server/actor";
import { EventInputError } from "@/server/services/events";
import { planSeason, type SeasonMarketSelection } from "@/server/services/season-plan";
import { requirePermission } from "@/server/session";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** "Saison planen" → "Erzeugen": the ticked dates of every market in one run (same permission as "Markt planen"). */
export async function createSeasonDates(
  season: number,
  markets: SeasonMarketSelection[],
): Promise<Result<{ ids: string[]; markets: number; skipped: number }>> {
  await requirePermission("event", "write");
  const actor = await getActor();
  try {
    const result = await planSeason(actor, { season, markets });
    refresh();
    return {
      ok: true,
      data: {
        ids: result.created.map((c) => c.id),
        markets: result.markets,
        skipped: result.skipped,
      },
    };
  } catch (error) {
    if (error instanceof EventInputError) return { ok: false, error: error.message };
    throw error;
  }
}
