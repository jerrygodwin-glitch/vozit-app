// @ts-nocheck
// Canonical Ground Truth Dividend buyer-category taxonomy (20 categories).
// buyer_category columns (data_sales, ground_truth_dividends) are plain
// text with no DB-level CHECK constraint -- this file is the single source
// of truth for which ids are valid and how to label them for reporters/
// admins. supabase/functions/_shared/buyer-categories.ts mirrors this
// exact id/label set for the Deno edge functions, which can't import this
// file directly (same split as every other shared constant in this
// pipeline -- see PRODUCT_TYPES in package-data-products/index.ts).

export const BUYER_CATEGORIES = {
  // Original categories
  AI_TRAINING: { id: 'ai_training', label: 'AI Training', description: 'Model training on real-world sensor data' },
  OSINT: { id: 'osint', label: 'OSINT / Open Source Intelligence', description: 'Intelligence analysis, event verification' },
  INSURANCE: { id: 'insurance', label: 'Insurance', description: 'Claims verification, weather/disaster events' },
  FINANCIAL_RISK: { id: 'financial_risk', label: 'Financial Risk / Due Diligence', description: 'Background investigations, risk scoring' },
  LEGAL: { id: 'legal', label: 'Legal / Litigation Support', description: 'Evidence support, timeline reconstruction' },
  GOVERNMENT_NGO: { id: 'government_ngo', label: 'Government / NGOs', description: 'Disaster response, urban planning, public safety' },
  WEATHER_CLIMATE: { id: 'weather_climate', label: 'Weather / Climate Research', description: 'Ground truth for weather model calibration' },
  ACADEMIC: { id: 'academic', label: 'Academic Research', description: 'Studies, urban analysis, environmental research' },

  // New categories — Physical AI & Robotics
  ROBOTICS: { id: 'robotics', label: 'Robotics / Autonomous Systems', description: 'Navigation training, real-world motion data for robot learning' },
  AUTONOMOUS_VEHICLES: { id: 'autonomous_vehicles', label: 'Autonomous Vehicles / Drones', description: 'Sensor fusion, path planning, navigation algorithms' },
  PHYSICAL_AI: { id: 'physical_ai', label: 'Physical AI / World Models', description: 'Training simulations of real-world physics and environments' },

  // New categories — Advertising & Consumer Behavior
  ADVERTISING: { id: 'advertising', label: 'Advertising / Ad Attribution', description: 'Verifying ad-to-store-visit conversion, geofencing campaigns' },
  RETAIL_CPG: { id: 'retail_cpg', label: 'Retail / CPG', description: 'Store traffic analysis, competitor visits, shopper patterns' },
  COMMERCIAL_REAL_ESTATE: { id: 'commercial_real_estate', label: 'Commercial Real Estate', description: 'Site selection, property valuation, foot traffic scoring' },
  HEDGE_FUNDS: { id: 'hedge_funds', label: 'Hedge Funds / Quant Finance', description: 'Alternative data for predicting retail earnings and economic activity' },
  TOURISM: { id: 'tourism', label: 'Tourism / Hospitality', description: 'Traveler patterns, destination marketing, visitor analysis' },

  // New categories — Infrastructure & Logistics
  SMART_CITY: { id: 'smart_city', label: 'Smart City / Urban Planning', description: 'Pedestrian flow, infrastructure planning, transit optimization' },
  LOGISTICS: { id: 'logistics', label: 'Logistics / Supply Chain', description: 'Route optimization, delivery patterns, last-mile analysis' },
  TELECOMMUNICATIONS: { id: 'telecom', label: 'Telecommunications', description: 'Network coverage optimization, signal planning' },
  MAPPING_GIS: { id: 'mapping_gis', label: 'Mapping / GIS', description: 'Crowdsourced map improvement, spatial data enrichment' },
} as const

export type BuyerCategoryId = (typeof BUYER_CATEGORIES)[keyof typeof BUYER_CATEGORIES]['id']

// Helper to get category label from ID (for displaying in reporter earnings)
export function getBuyerCategoryLabel(id: string): string {
  const category = Object.values(BUYER_CATEGORIES).find((c) => c.id === id)
  return category?.label ?? 'Data Sale'
}
