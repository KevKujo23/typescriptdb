import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createUserClient } from "@/lib/supabase";

const NOTE_COLUMNS = "id, group_id, author_id, body, created_at, updated_at";

/**
 * GET /api/notes
 * Returns the notes the caller is allowed to see.
 *
 * Like the documents route, this uses the caller's session (anon key + their
 * JWT), so the `notes` RLS policies decide what comes back. There is NO tenant
 * filtering in application code — the database is the source of truth.
 */
export async function GET(req: NextRequest) {
  const supabase = createUserClient(req);

  const { data, error } = await supabase.from("notes").select(NOTE_COLUMNS);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ notes: data });
}

// POST accepts ONLY group_id + body. author_id is never taken from the client —
// it is filled by the DB default (the caller's JWT `sub`) and re-checked by the
// INSERT policy, so it cannot be spoofed.
const createNoteSchema = z.object({
  group_id: z.string().uuid(),
  body: z.string().min(1),
});

/**
 * POST /api/notes
 * Creates a note in a group the caller belongs to. RLS rejects writes to any
 * other group, so we do not (and must not) check tenancy in application code.
 */
export async function POST(req: NextRequest) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createNoteSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const supabase = createUserClient(req);
  const { data, error } = await supabase
    .from("notes")
    .insert(parsed.data) // { group_id, body } — author_id comes from the DB default
    .select(NOTE_COLUMNS)
    .single();

  if (error) {
    // An RLS WITH CHECK denial (caller not a member of the target group)
    // surfaces as Postgres 42501; map that to 403, everything else to 500.
    const status = isRlsDenial(error) ? 403 : 500;
    return NextResponse.json({ error: error.message }, { status });
  }

  return NextResponse.json({ note: data }, { status: 201 });
}

function isRlsDenial(error: { code?: string; message?: string }): boolean {
  return error.code === "42501" || /row-level security/i.test(error.message ?? "");
}
