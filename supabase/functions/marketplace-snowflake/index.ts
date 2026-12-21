import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { makeMarketplaceHandler } from "../_shared/marketplace-handler.ts";

Deno.serve(makeMarketplaceHandler("snowflake"));
