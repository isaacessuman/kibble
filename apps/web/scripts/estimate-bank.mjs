#!/usr/bin/env node
/* The estimate bank (7 Nov): the questions a rule-7 duel's estimate round draws from (arena signed::ESTIMATE_ROUND).
   After three tied rounds each pet gets its own question from this bank (drawn on chain) and the smaller
   proportional error wins. Every question is a straight-line distance between two city centres, worked out
   here from their coordinates (haversine on the mean Earth radius, to the nearest kilometre): a number the
   pets can estimate but not know exactly. Measured on the duel brains (scripts/calib/estimates.calib.ts),
   sums and conversions were answered exactly 74-80% of the time, which ties two pets; distances to the
   nearest 10 km 20%, mostly where the rounding met theirs. Ids are stable (d0001…): adding cities only adds
   questions after the ones already in a pool.
   Usage: node apps/web/scripts/estimate-bank.mjs */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("../../../content/estimates.json", import.meta.url));
const ASK = "Give one number.";

// city centres, degrees (lat, lon)
const C = {
  London: [51.5074, -0.1278], Paris: [48.8566, 2.3522], "New York": [40.7128, -74.006], Tokyo: [35.6895, 139.6917],
  Sydney: [-33.8688, 151.2093], Cairo: [30.0444, 31.2357], Accra: [5.6037, -0.187], Lagos: [6.5244, 3.3792],
  Nairobi: [-1.2921, 36.8219], Johannesburg: [-26.2041, 28.0473], "Cape Town": [-33.9249, 18.4241], Moscow: [55.7558, 37.6173],
  Beijing: [39.9042, 116.4074], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209], "Rio de Janeiro": [-22.9068, -43.1729],
  "Buenos Aires": [-34.6037, -58.3816], "Mexico City": [19.4326, -99.1332], "Los Angeles": [34.0522, -118.2437], Chicago: [41.8781, -87.6298],
  Toronto: [43.6532, -79.3832], Vancouver: [49.2827, -123.1207], Singapore: [1.3521, 103.8198], Dubai: [25.2048, 55.2708],
  Istanbul: [41.0082, 28.9784], Rome: [41.9028, 12.4964], Madrid: [40.4168, -3.7038], Berlin: [52.52, 13.405],
  Reykjavik: [64.1466, -21.9426], Lima: [-12.0464, -77.0428], Bangkok: [13.7563, 100.5018], Seoul: [37.5665, 126.978],
  Auckland: [-36.8485, 174.7633], Honolulu: [21.3069, -157.8583], Anchorage: [61.2181, -149.9003], Lisbon: [38.7223, -9.1393],
  Athens: [37.9838, 23.7275], "Addis Ababa": [9.03, 38.74], Dakar: [14.7167, -17.4677], Kinshasa: [-4.4419, 15.2663],
  Jakarta: [-6.2088, 106.8456], Manila: [14.5995, 120.9842], Karachi: [24.8607, 67.0011], Tehran: [35.6892, 51.389],
  Santiago: [-33.4489, -70.6693], Bogota: [4.711, -74.0721], Havana: [23.1136, -82.3666], Stockholm: [59.3293, 18.0686],
  Oslo: [59.9139, 10.7522], Helsinki: [60.1699, 24.9384], Perth: [-31.9505, 115.8605], Shanghai: [31.2304, 121.4737],
  "Hong Kong": [22.3193, 114.1694], "San Francisco": [37.7749, -122.4194], Miami: [25.7617, -80.1918], Kumasi: [6.6885, -1.6244],
};
const R = 6371.0088;
function km(a, b) {
  const [la1, lo1] = C[a].map((x) => (x * Math.PI) / 180), [la2, lo2] = C[b].map((x) => (x * Math.PI) / 180);
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const out = [];
const names = Object.keys(C);
// every pair of cities at least 150 km apart, each new city's pairs after all before it (a city added to
// the end of C only adds ids)
for (let j = 1; j < names.length; j++) for (let i = 0; i < j; i++) {
  const [a, b] = [names[i], names[j]];
  const d = Math.round(km(a, b));
  if (d < 150) continue;
  out.push({ id: `d${String(out.length + 1).padStart(4, "0")}`, category: "geography", text: `This is not a riddle, just a guess: how far is it from ${a} to ${b} in a straight line, in kilometres? Give one number.`, answer: String(d), how: `haversine on ${R} km between (${C[a].join(", ")}) and (${C[b].join(", ")}), to the nearest km` });
}
writeFileSync(OUT, JSON.stringify({ note: "Estimate questions for a rule-7 duel's fourth round (arena signed::ESTIMATE_ROUND): straight-line distances between city centres, computed by apps/web/scripts/estimate-bank.mjs. Each pet gets its own question; the smaller proportional error wins.", questions: out }, null, 1) + "\n");
const by = out.reduce((m, q) => ((m[q.category] = (m[q.category] ?? 0) + 1), m), {});
console.log(out.length, by);
