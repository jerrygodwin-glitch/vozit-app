import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { makeMarketplaceHandler } from "../_shared/marketplace-handler.ts";

// Troveo has no public API -- it's a human sales/licensing process (signup
// form, tax/bank info, a signed partnership agreement, Tipalti payouts).
// Confirmed before building this; see the commit this shipped in. Listing
// here always means writing a manual_listing_tasks row for Jerry to work
// by hand -- see _shared/marketplace-connectors.ts.
Deno.serve(makeMarketplaceHandler("troveo"));
