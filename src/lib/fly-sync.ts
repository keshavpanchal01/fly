import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { cleanAdaptiveSchedule, mergeAdaptiveSchedules, type AdaptiveSchedule } from "@/lib/fly-srs";

type Tomb = { id: string; at: string };

type Stack = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt?: string;
};

type HistoryEntry = { milestone: number; completedAt: string };

type Card = {
  id: string;
  stackId: string;
  question: string;
  answer: string;
  creationDate: string;
  completedMilestones: number[];
  history: HistoryEntry[];
  srs?: AdaptiveSchedule;
  updatedAt?: string;
};

export type FlyPayload = {
  stacks: Stack[];
  cards: Card[];
  deletedStackIds: Tomb[];
  deletedCardIds: Tomb[];
  clearedAt: string | null;
  userTouched: boolean;
  updatedAt?: string;
};

function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  return trimmed;
}

function safeId(value: unknown): string | null {
  const id = clip(value, 80);
  if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
  return id;
}

function tombs(value: unknown, max: number): Tomb[] {
  if (!Array.isArray(value)) return [];
  const out: Tomb[] = [];
  for (const item of value.slice(0, max)) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = safeId(row.id);
    const at = clip(row.at, 40);
    if (!id || !at) continue;
    out.push({ id, at });
  }
  return out;
}

export function cleanFlyPayload(input: unknown): FlyPayload | null {
  if (!input || typeof input !== "object") return null;
  const src = input as Record<string, unknown>;
  if (!Array.isArray(src.stacks) || !Array.isArray(src.cards) || src.stacks.length > 400 || src.cards.length > 4000 || (Array.isArray(src.deletedStackIds) && src.deletedStackIds.length > 800) || (Array.isArray(src.deletedCardIds) && src.deletedCardIds.length > 8000)) return null;
  const stacks: Stack[] = [];
  for (const item of Array.isArray(src.stacks) ? src.stacks.slice(0, 400) : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = safeId(row.id);
    const name = clip(row.name, 200);
    const createdAt = clip(row.createdAt, 40);
    if (!id || !name || !createdAt) continue;
    const updatedAt = clip(row.updatedAt, 40);
    stacks.push(updatedAt ? { id, name, createdAt, updatedAt } : { id, name, createdAt });
  }
  const cards: Card[] = [];
  for (const item of Array.isArray(src.cards) ? src.cards.slice(0, 4000) : []) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = safeId(row.id);
    const stackId = safeId(row.stackId);
    const question = typeof row.question === "string" ? row.question.slice(0, 20000) : "";
    const answer = typeof row.answer === "string" ? row.answer.slice(0, 20000) : "";
    const creationDate = clip(row.creationDate, 40);
    if (!id || !stackId || !question.trim() || !answer.trim() || !creationDate) continue;
    const history: HistoryEntry[] = [];
    for (const entry of Array.isArray(row.history) ? row.history.slice(0, 200) : []) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const completedAt = clip(rec.completedAt, 40);
      if (typeof rec.milestone !== "number" || !Number.isFinite(rec.milestone) || !completedAt) continue;
      history.push({ milestone: rec.milestone, completedAt });
    }
    const milestones = Array.isArray(row.completedMilestones)
      ? row.completedMilestones
          .filter((n): n is number => typeof n === "number" && Number.isFinite(n))
          .slice(0, 100)
      : [];
    const updatedAt = clip(row.updatedAt, 40);
    const srs = row.srs == null ? null : cleanAdaptiveSchedule(row.srs);
    if (row.srs != null && !srs) return null; // never silently discard adaptive history
    cards.push({
      id,
      stackId,
      question,
      answer,
      creationDate,
      completedMilestones: milestones,
      history,
      ...(srs ? {srs} : {}),
      ...(updatedAt ? { updatedAt } : {}),
    });
  }
  const clearedAt = src.clearedAt == null ? null : clip(src.clearedAt, 40);
  const updatedAt = clip(src.updatedAt, 40);
  return {
    stacks,
    cards,
    deletedStackIds: tombs(src.deletedStackIds, 800),
    deletedCardIds: tombs(src.deletedCardIds, 8000),
    clearedAt,
    userTouched: Boolean(src.userTouched),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function stampOf(item: { updatedAt?: string; createdAt?: string; creationDate?: string }): string {
  return item.updatedAt || item.createdAt || item.creationDate || "";
}

function tombMap(list: Tomb[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const tomb of list) {
    if (!tomb?.id) continue;
    const prev = map.get(tomb.id);
    if (!prev || tomb.at > prev) map.set(tomb.id, tomb.at);
  }
  return map;
}

function mergeRows<T extends { id: string; updatedAt?: string; createdAt?: string; creationDate?: string }>(
  existing: T[],
  incoming: T[],
  tombs: Map<string, string>,
  clearedAt: string | null,
  merge?: (older: T, newer: T) => T,
): T[] {
  const map = new Map<string, T>();
  for (const item of [...existing, ...incoming]) {
    if (!item?.id) continue;
    const at = stampOf(item);
    if (clearedAt && (!at || at <= clearedAt)) continue;
    const tomb = tombs.get(item.id);
    if (tomb && (!at || at <= tomb)) continue;
    const prev = map.get(item.id);
    if (!prev) map.set(item.id,item);
    else if (at >= stampOf(prev)) map.set(item.id,merge ? merge(prev,item) : item);
    else if (merge) map.set(item.id,merge(item,prev));
  }
  return [...map.values()];
}

/** Keep both devices' cards. A later push must not erase the other device. */
export function mergeFlyPayload(existing: FlyPayload | null, incoming: FlyPayload): FlyPayload {
  if (!existing) return incoming;
  const clearedAt = [existing.clearedAt, incoming.clearedAt].filter(Boolean).sort().at(-1) ?? null;
  const stackTombs = tombMap([...(existing.deletedStackIds || []), ...(incoming.deletedStackIds || [])]);
  const cardTombs = tombMap([...(existing.deletedCardIds || []), ...(incoming.deletedCardIds || [])]);
  const stacks = mergeRows(existing.stacks, incoming.stacks, stackTombs, clearedAt);
  const alive = new Set(stacks.map((stack) => stack.id));
  const cards = mergeRows(existing.cards, incoming.cards, cardTombs, clearedAt, (older,newer)=> {
    const srs=mergeAdaptiveSchedules(older.srs,newer.srs);
    return {...newer,...(srs?{srs}:{})};
  }).filter((card) =>
    alive.has(card.stackId),
  );
  return {
    stacks,
    cards,
    deletedStackIds: [...stackTombs].map(([id, at]) => ({ id, at })),
    deletedCardIds: [...cardTombs].map(([id, at]) => ({ id, at })),
    clearedAt,
    userTouched: true,
  };
}

function readStoredPayload(raw: unknown): FlyPayload | null {
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return cleanFlyPayload(parsed);
}

export const getFlyProfile = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{ username: string }>`
      select username from fly_profiles where user_id = ${context.userId}
    `;
    return { username: rows[0]?.username ?? null };
  });

export const setFlyUsername = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((name: string) => (typeof name === "string" ? name.trim().toLowerCase() : ""))
  .handler(async ({ context, data: username }) => {
    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      return { ok: false as const, error: "use 3–20 letters, numbers, or underscores" };
    }
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const existing = await sql<{ username: string }>`
      select username from fly_profiles where user_id = ${context.userId}
    `;
    if (existing[0]) return { ok: true as const, username: existing[0].username };
    const taken = await sql<{ user_id: string }>`
      select user_id from fly_profiles where username = ${username}
    `;
    if (taken[0]) return { ok: false as const, error: "that username is taken" };
    try {
      await sql`insert into fly_profiles (user_id, username) values (${context.userId}, ${username})`;
    } catch (err) {
      const msg = String(err).toLowerCase();
      if (msg.includes("23505") || msg.includes("unique")) {
        return { ok: false as const, error: "that username is taken" };
      }
      throw err;
    }
    return { ok: true as const, username };
  });

export const pullFlyState = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<FlyPayload | null> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{ payload: unknown }>`
      select payload from fly_state where user_id = ${context.userId}
    `;
    if (!rows.length) return null;
    const payload = readStoredPayload(rows[0].payload);
    if (!payload) throw Error("Stored study data requires recovery; it has not been modified");
    return payload;
  });

export const pushFlyState = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: unknown) => input)
  .handler(async ({ context, data }) => {
    const clean = cleanFlyPayload(data);
    if (!clean || !clean.userTouched) return { ok: false as const, error: "invalid" };
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    // A compare-and-swap retry prevents distinct simultaneous device writes from
    // overwriting each other between the read and update. No schema change.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const stored = await sql<{ payload: unknown; version: string }>`
        select payload, updated_at::text as version from fly_state where user_id = ${context.userId}
      `;
      const previous = readStoredPayload(stored[0]?.payload);
      if (stored.length && !previous) return { ok: false as const, error: "stored study data requires recovery; nothing overwritten" };
      const merged = cleanFlyPayload(mergeFlyPayload(previous, clean));
      if (!merged) return { ok: false as const, error: "invalid" };
      const updatedAt = new Date().toISOString();
      merged.updatedAt = updatedAt;
      merged.userTouched = true;
      const payload = JSON.stringify(merged);
      const result = stored.length
        ? await sql`
            update fly_state set payload = ${payload}::jsonb, updated_at = now()
            where user_id = ${context.userId} and updated_at = ${stored[0].version}::timestamptz
            returning user_id
          `
        : await sql`
            insert into fly_state (user_id, payload, updated_at)
            values (${context.userId}, ${payload}::jsonb, now())
            on conflict (user_id) do nothing returning user_id
          `;
      if (result.length) return { ok: true as const, updatedAt, payload: merged };
    }
    return { ok: false as const, error: "sync busy; try again" };
  });
