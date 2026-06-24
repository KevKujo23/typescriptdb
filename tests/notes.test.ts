import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { asUser, asOwner, pool, ACME, GLOBEX, ALICE, BOB, CAROL } from "./helpers";

// Committed fixtures: one note per tenant, created as the DB owner (bypassing
// RLS) so they survive across `asUser` calls, which run in a rolled-back
// transaction and therefore can't leave rows behind for another query to see.
let acmeNoteId: string;
let globexNoteId: string;

describe("notes — tenant isolation", () => {
  beforeAll(async () => {
    const acme = await asOwner(
      "insert into notes (group_id, author_id, body) values ($1, $2, $3) returning id",
      [ACME, ALICE, "Acme private note"]
    );
    const globex = await asOwner(
      "insert into notes (group_id, author_id, body) values ($1, $2, $3) returning id",
      [GLOBEX, BOB, "Globex private note"]
    );
    acmeNoteId = acme.rows[0].id;
    globexNoteId = globex.rows[0].id;
  });

  afterAll(async () => {
    await asOwner("delete from notes where id = any($1)", [[acmeNoteId, globexNoteId]]);
    await pool.end();
  });

  it("read isolation: Bob (Globex) never sees an Acme note", async () => {
    const rows = await asUser(BOB, async (q) => (await q("select group_id from notes")).rows);
    expect(rows.some((r) => r.group_id === ACME)).toBe(false);
    expect(rows.some((r) => r.group_id === GLOBEX)).toBe(true);
  });

  it("write isolation: Bob cannot insert a note into Acme", async () => {
    await expect(
      asUser(BOB, (q) => q("insert into notes (group_id, body) values ($1, $2)", [ACME, "hack"]))
    ).rejects.toThrow();
  });

  it("positive read: Alice (Acme) sees the Acme note but not the Globex note", async () => {
    const rows = await asUser(ALICE, async (q) => (await q("select id, group_id from notes")).rows);
    expect(rows.some((r) => r.id === acmeNoteId)).toBe(true);
    expect(rows.some((r) => r.id === globexNoteId)).toBe(false);
  });

  it("positive write: Alice can insert into Acme, and author_id defaults to her", async () => {
    const row = await asUser(ALICE, async (q) =>
      (
        await q(
          "insert into notes (group_id, body) values ($1, $2) returning group_id, author_id",
          [ACME, "Alice's note"]
        )
      ).rows[0]
    );
    expect(row.group_id).toBe(ACME);
    expect(row.author_id).toBe(ALICE); // filled by the column default, not supplied by the caller
  });

  it("both-tenant: Carol (Acme + Globex) sees both notes", async () => {
    const ids = await asUser(CAROL, async (q) =>
      (await q("select id from notes")).rows.map((r) => r.id)
    );
    expect(ids).toContain(acmeNoteId);
    expect(ids).toContain(globexNoteId);
  });
});
