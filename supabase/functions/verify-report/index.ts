// GroundStamp verification -- INERT STUB, not deployed, not called by any
// client code yet (Prompt 8, confirmed with Jerry 2026-12-18).
//
// This is scaffolding only, ahead of the real 10-check verification
// pipeline. Deliberately does NOT touch `reports.status` -- that column's
// live CHECK constraint only allows processing/published/flagged/removed,
// and writing a fake "verifying"/"verified" state with a mock score onto a
// real production table real reporters can see would be exactly the kind
// of fake-UI-in-production this project holds a hard line against. Real
// wiring (dedicated verification fields rather than overloading
// `reports.status`, a real client call-site after telemetry upload, and
// actually deploying this function) is parked until the real GroundStamp
// pipeline exists -- Jerry's own words: "ready in a couple days."
//
// POST /functions/v1/verify-report  Body: { report_id: string }
// Today: validates the body and returns a stub response. No DB writes.

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  let body: { report_id?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400 });
  }

  if (!body.report_id) {
    return new Response(JSON.stringify({ error: 'report_id is required' }), { status: 400 });
  }

  return new Response(
    JSON.stringify({
      status: 'stub',
      report_id: body.report_id,
      message: 'GroundStamp verification is not wired up yet -- this is scaffolding only. No report data was read or written.',
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
});
