import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { makeMarketplaceHandler } from "../_shared/marketplace-handler.ts";

// No documented public provider API found for OpenDataBay (medium
// confidence -- newer platform, thinner public docs, but no evidence of
// one). Listing here always means writing a manual_listing_tasks row for
// a human to use via their dashboard -- see _shared/marketplace-connectors.ts.
Deno.serve(makeMarketplaceHandler("opendatabay"));
