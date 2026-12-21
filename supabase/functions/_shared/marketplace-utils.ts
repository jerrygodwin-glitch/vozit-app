import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { buyerCategoryLabel } from "./buyer-categories.ts";

// Shared across all 5 marketplace connectors + the orchestrator. Lives here
// (not src/lib/ as the original prompt suggested) because every caller of
// this code is a Deno Edge Function -- nothing in the Next.js web app has
// any reason to import it, since there's no web-facing marketplace feature.

export type Marketplace = "aws_data_exchange" | "snowflake" | "datarade" | "troveo" | "opendatabay";

export const MARKETPLACES: Marketplace[] = ["aws_data_exchange", "snowflake", "datarade", "troveo", "opendatabay"];

export type DataProductRow = {
  id: string;
  product_type: string;
  title: string;
  description: string;
  region: string;
  time_range_start: string;
  time_range_end: string;
  report_count: number;
  data_point_count: number;
  contributing_users: number;
  schema_version: string;
  sample_data_path: string | null;
  full_data_path: string | null;
  file_size_bytes: number | null;
  suggested_price: number | null;
  status: string;
  marketplace_listings: Record<string, string>;
  marketplace_tags: string[] | null;
  pricing_model: "one_time" | "subscription";
  subscription_scope: "metro" | "national" | null;
  troveo_exclusive: boolean;
  created_at: string;
  updated_at: string;
};

// Target buyer-category ids per product type (canonical ids from
// buyer-categories.ts -- NOT the old free-text label list this used to
// hold). Covers all 10 product types; the first 5 are the original
// Prompt-1 set, the last 5 are Prompt 5's additions.
const PRODUCT_TYPE_BUYER_CATEGORY_IDS: Record<string, string[]> = {
  geo_telemetry_bundle: ["osint", "insurance", "legal", "government_ngo"],
  weather_ground_truth: ["weather_climate", "insurance", "academic", "government_ngo"],
  motion_analytics: ["ai_training", "academic"],
  urban_activity: ["government_ngo", "academic", "financial_risk"],
  event_telemetry: ["osint", "legal", "financial_risk"],
  physical_ai_sensor_bundle: ["robotics", "autonomous_vehicles", "physical_ai"],
  pedestrian_mobility_dataset: ["smart_city", "logistics", "mapping_gis", "tourism"],
  environmental_ground_truth: ["weather_climate", "insurance", "government_ngo", "academic"],
  alternative_data_feed: ["hedge_funds", "financial_risk", "commercial_real_estate"],
  verified_location_intelligence: ["advertising", "retail_cpg", "tourism"],
  // Prompt 6's 6 target segments (ad attribution/geofencing, retail
  // analytics, commercial real estate, hedge funds, tourism boards, CPG
  // brands) all map onto ids already in the Prompt 5 taxonomy -- no new
  // buyer-category ids were needed.
  foot_traffic_index: ["hedge_funds", "commercial_real_estate", "financial_risk"],
  visit_pattern_report: ["retail_cpg", "commercial_real_estate", "tourism"],
  verified_audience_segment: ["advertising", "retail_cpg"],
  event_impact_analysis: ["tourism", "government_ngo", "insurance", "osint"],
};

export function buyerCategoriesFor(productType: string): string[] {
  return (PRODUCT_TYPE_BUYER_CATEGORY_IDS[productType] ?? []).map(buyerCategoryLabel);
}

const PRODUCT_TYPE_MARKETPLACE_CATEGORY: Record<string, string> = {
  geo_telemetry_bundle: "Geospatial",
  weather_ground_truth: "Weather",
  motion_analytics: "IoT/Sensor",
  urban_activity: "Urban",
  event_telemetry: "Geospatial",
  physical_ai_sensor_bundle: "IoT/Sensor",
  pedestrian_mobility_dataset: "Urban",
  environmental_ground_truth: "Weather",
  alternative_data_feed: "Economic/Alternative Data",
  verified_location_intelligence: "Geospatial",
  foot_traffic_index: "Economic/Alternative Data",
  visit_pattern_report: "Urban",
  verified_audience_segment: "Advertising/Audience",
  event_impact_analysis: "Geospatial",
};

export function formatProductForMarketplace(product: DataProductRow, marketplace: Marketplace) {
  return {
    external_title: product.title,
    external_description: product.description,
    category: PRODUCT_TYPE_MARKETPLACE_CATEGORY[product.product_type] ?? "Geospatial",
    buyer_categories: buyerCategoriesFor(product.product_type),
    tags: product.marketplace_tags ?? [],
    pricing_model: product.pricing_model,
    region: product.region,
    time_range: { start: product.time_range_start, end: product.time_range_end },
    data_point_count: product.data_point_count,
    contributing_sources: product.contributing_users,
    price_usd: calculatePricing(product, marketplace),
    schema_version: product.schema_version,
  };
}

// Coarse per-marketplace multiplier on the packaging engine's suggested_price
// -- not a real negotiated rate card, since no marketplace account (and
// therefore no real pricing agreement) exists yet for any of these five.
const MARKETPLACE_PRICE_MULTIPLIER: Record<Marketplace, number> = {
  aws_data_exchange: 1.2,
  snowflake: 1.2,
  datarade: 1.0,
  troveo: 1.5, // exclusive AI-training rights command a premium
  opendatabay: 0.9,
};

export function calculatePricing(product: DataProductRow, marketplace: Marketplace): number {
  const base = product.suggested_price ?? Math.max(25, product.data_point_count * 0.001);
  // Alternative Data Feed is a flat negotiated monthly rate ($500/metro,
  // $2,000/national) -- not a per-data-point one-time sale, so the
  // per-marketplace multiplier (meant for one-time listing price
  // variance) doesn't apply to it.
  if (product.pricing_model === "subscription") return base;
  return Math.round(base * (MARKETPLACE_PRICE_MULTIPLIER[marketplace] ?? 1) * 100) / 100;
}

export type Credentials = Record<string, string>;

export async function getMarketplaceCredentials(supabase: SupabaseClient, marketplace: Marketplace): Promise<Credentials | null> {
  const { data, error } = await supabase.rpc("get_marketplace_credentials", { p_marketplace: marketplace });
  if (error || !data) return null;
  return data as Credentials;
}

const REQUIRED_CREDENTIAL_FIELDS: Record<Marketplace, string[]> = {
  aws_data_exchange: ["access_key_id", "secret_access_key", "region", "provider_id", "s3_bucket"],
  snowflake: ["account", "user", "private_key", "provider_profile_id"],
  datarade: ["api_key", "provider_account_id"],
  troveo: ["api_key", "seller_profile_id"],
  opendatabay: ["api_key"],
};

export function validateCredentials(marketplace: Marketplace, creds: Credentials | null): { valid: boolean; missing: string[] } {
  const need = REQUIRED_CREDENTIAL_FIELDS[marketplace] ?? [];
  if (!creds) return { valid: false, missing: need };
  const missing = need.filter((k) => !creds[k]);
  return { valid: missing.length === 0, missing };
}

export async function retryWithBackoff<T>(fn: () => Promise<T>, maxAttempts = 3, baseDelayMs = 500): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** attempt));
      }
    }
  }
  throw lastErr;
}

export async function queueRetry(
  supabase: SupabaseClient,
  dataProductId: string,
  marketplace: Marketplace,
  operation: "list" | "update" | "delist",
  payload: unknown,
  error: string
) {
  await supabase.from("marketplace_retry_queue").insert({
    data_product_id: dataProductId,
    marketplace,
    operation,
    payload,
    last_error: error,
    next_retry_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
  });
}

export type ConnectorResult = { success: boolean; listingId?: string; error?: string; skipped?: string };
