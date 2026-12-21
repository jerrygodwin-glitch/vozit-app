// Deno-side mirror of src/lib/buyer-categories.ts -- same 20 ids/labels.
// Edge functions can't import a Next.js source file directly (nothing in
// this pipeline can share a literal file across the two runtimes; every
// other shared constant here, e.g. PRODUCT_TYPES, is duplicated the same
// way), so this keeps the canonical id/label set available to
// package-data-products and marketplace-utils without drifting from the
// reporter/admin-facing copy. If you add a category in one file, add it
// here too.

export const BUYER_CATEGORY_LABELS: Record<string, string> = {
  ai_training: "AI Training",
  osint: "OSINT / Open Source Intelligence",
  insurance: "Insurance",
  financial_risk: "Financial Risk / Due Diligence",
  legal: "Legal / Litigation Support",
  government_ngo: "Government / NGOs",
  weather_climate: "Weather / Climate Research",
  academic: "Academic Research",
  robotics: "Robotics / Autonomous Systems",
  autonomous_vehicles: "Autonomous Vehicles / Drones",
  physical_ai: "Physical AI / World Models",
  advertising: "Advertising / Ad Attribution",
  retail_cpg: "Retail / CPG",
  commercial_real_estate: "Commercial Real Estate",
  hedge_funds: "Hedge Funds / Quant Finance",
  tourism: "Tourism / Hospitality",
  smart_city: "Smart City / Urban Planning",
  logistics: "Logistics / Supply Chain",
  telecom: "Telecommunications",
  mapping_gis: "Mapping / GIS",
};

export function buyerCategoryLabel(id: string): string {
  return BUYER_CATEGORY_LABELS[id] ?? "Data Sale";
}
