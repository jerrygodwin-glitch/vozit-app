import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { makeMarketplaceHandler } from "../_shared/marketplace-handler.ts";

// Datarade has no public provider API (confirmed before building this --
// see the commit this shipped in). Listing here always means writing a
// manual_listing_tasks row for a human to paste into Datarade's Provider
// Studio dashboard -- see _shared/marketplace-connectors.ts.
Deno.serve(makeMarketplaceHandler("datarade"));
