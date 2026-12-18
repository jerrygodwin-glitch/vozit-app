// No PostGIS/earthdistance extension is enabled on this Supabase project
// (checked pg_extension directly), so "Nearby" can't sort by distance in SQL.
// The screen fetches a bounding-box batch and finishes the real distance
// check here.
export function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3958.8; // Earth radius in miles
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ~1 degree of latitude is ~69 miles everywhere; a degree of longitude
// shrinks toward the poles by cos(latitude), so widen the longitude box
// accordingly before the exact Haversine filter narrows it down.
export function boundingBox(lat: number, lng: number, miles: number) {
  const latDelta = miles / 69;
  const lngDelta = miles / (69 * Math.max(Math.cos((lat * Math.PI) / 180), 0.1));
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLng: lng - lngDelta,
    maxLng: lng + lngDelta,
  };
}
