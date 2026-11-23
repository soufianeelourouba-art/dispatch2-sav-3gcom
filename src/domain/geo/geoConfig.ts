// Settings of the geocoding / eligibility module (prototype's config.ts, decided with the operations team).

/** Centre of Casablanca, used to bias the geocoders' results. */
export const CASABLANCA = { lat: 33.5731, lng: -7.5898 };
/** Approximate extent of Greater Casablanca (incl. Mohammedia, Bouskoura, Nouaceur). */
export const CASABLANCA_BBOX: [number, number, number, number] = [-8.0, 33.3, -7.2, 33.85];
/** Distance (m) to a zone border under which the result is "à confirmer" (nuanced verdict only). */
export const BOUNDARY_MARGIN_M = 25;
/** Geocoding precision (0-100) under which the result is "à confirmer" (nuanced verdict only). */
export const MIN_GEOCODE_SCORE = 60;
/** strict (3GCOM rule): inside a KMZ polygon = "Dans KMZ", otherwise "Hors KMZ"; no grey zone. */
export const VERDICT: 'strict' | 'nuance' = 'strict';
