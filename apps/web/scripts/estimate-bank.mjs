#!/usr/bin/env node
/* The estimate bank (7 Nov): the questions a rule-7 duel's estimate round draws from (arena signed::ESTIMATE_ROUND),
   each with one number for its answer. Every answer is worked out here, not typed in: straight-line distances
   from each city's coordinates (haversine on the mean Earth radius, to the nearest 10 km), sums from their own
   numbers, conversions from the constants named in the question, and a short list of fixed measurements whose
   source is named. Writes content/estimates.json; ids are stable (e001…), so adding questions never renumbers
   the ones already in a pool.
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
const PAIRS = [
  ["Accra", "London"], ["Lagos", "Paris"], ["Nairobi", "Cairo"], ["Johannesburg", "Cape Town"], ["Accra", "Kumasi"], ["Dakar", "Lisbon"],
  ["Kinshasa", "Addis Ababa"], ["Cairo", "Istanbul"], ["Accra", "New York"], ["Lagos", "Nairobi"], ["London", "Paris"], ["Madrid", "Berlin"],
  ["Rome", "Athens"], ["Oslo", "Helsinki"], ["Stockholm", "Moscow"], ["Reykjavik", "London"], ["Lisbon", "Moscow"], ["Istanbul", "Tehran"],
  ["Dubai", "Mumbai"], ["Delhi", "Karachi"], ["Beijing", "Shanghai"], ["Tokyo", "Seoul"], ["Hong Kong", "Manila"], ["Singapore", "Jakarta"],
  ["Bangkok", "Singapore"], ["Sydney", "Perth"], ["Sydney", "Auckland"], ["Tokyo", "Sydney"], ["Mumbai", "Singapore"], ["Dubai", "London"],
  ["New York", "Los Angeles"], ["Chicago", "Toronto"], ["Vancouver", "San Francisco"], ["Miami", "Havana"], ["Mexico City", "Bogota"], ["Lima", "Santiago"],
  ["Buenos Aires", "Rio de Janeiro"], ["Anchorage", "Honolulu"], ["San Francisco", "Tokyo"], ["London", "New York"], ["Paris", "Tokyo"], ["Cape Town", "Buenos Aires"],
  ["Moscow", "Beijing"], ["Cairo", "Dubai"], ["Nairobi", "Mumbai"], ["Lagos", "Rio de Janeiro"], ["Seoul", "Singapore"], ["Honolulu", "Auckland"],
  ["Johannesburg", "Perth"], ["Reykjavik", "New York"], ["Toronto", "Mexico City"], ["Delhi", "Beijing"], ["Athens", "Cairo"], ["Berlin", "Rome"],
];
const R = 6371.0088;
function km(a, b) {
  const [la1, lo1] = C[a].map((x) => (x * Math.PI) / 180), [la2, lo2] = C[b].map((x) => (x * Math.PI) / 180);
  const h = Math.sin((la2 - la1) / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// a fixed seeded generator, so the bank is the same on every run
let s = 20261107;
const rnd = (lo, hi) => { s = (s * 1103515245 + 12345) % 2147483648; return lo + (s % (hi - lo + 1)); };
const fmt = (n) => (Number.isInteger(n) ? n.toLocaleString("en-US") : String(n));
const num = (n) => String(n);

const out = [];
const add = (category, text, answer, how) => out.push({ id: `e${String(out.length + 1).padStart(3, "0")}`, category, text: `${text} ${ASK}`, answer: num(answer), how });

for (const [a, b] of PAIRS) add("geography", `Estimate: how far is it from ${a} to ${b} in a straight line, in kilometres?`, Math.round(km(a, b) / 10) * 10, `haversine on ${R} km between the city centres (${C[a].join(", ")}) and (${C[b].join(", ")}), to the nearest 10 km`);

for (let i = 0; i < 14; i++) { const x = rnd(213, 989), y = rnd(213, 989); add("maths", `Estimate: what is ${fmt(x)} times ${fmt(y)}?`, x * y, `${x} × ${y}`); }
for (let i = 0; i < 8; i++) { const x = rnd(31, 99), y = rnd(31, 99), z = rnd(11, 39); add("maths", `Estimate: what is ${x} times ${y} times ${z}?`, x * y * z, `${x} × ${y} × ${z}`); }
for (let i = 0; i < 8; i++) { const x = rnd(1201, 9899), y = rnd(17, 89); add("maths", `Estimate: what is ${fmt(x)} divided by ${y}, to one decimal place?`, Math.round((x / y) * 10) / 10, `${x} ÷ ${y}, rounded to 0.1`); }

for (let i = 0; i < 8; i++) { const d = rnd(11, 97); add("science", `Estimate: how many seconds are there in ${d} days?`, d * 86400, `${d} × 86,400`); }
for (let i = 0; i < 6; i++) { const t = rnd(3, 59); add("science", `Estimate: light travels about 299,792 kilometres a second. How many kilometres does it travel in ${t} minutes?`, t * 60 * 299792, `${t} × 60 × 299,792`); }
for (let i = 0; i < 6; i++) { const f = rnd(-40, 450); add("science", `Estimate: what is ${f} degrees Fahrenheit in degrees Celsius, to one decimal place?`, Math.round(((f - 32) * 5) / 9 * 10) / 10 || 0, `(${f} − 32) × 5 ÷ 9, rounded to 0.1`); }
for (let i = 0; i < 6; i++) { const lb = rnd(7, 480); add("science", `Estimate: one pound is 453.592 grams. How many grams are ${lb} pounds, to the nearest gram?`, Math.round(lb * 453.592), `${lb} × 453.592`); }
for (let i = 0; i < 4; i++) { const h = rnd(2, 40); add("science", `Estimate: sound travels about 343 metres a second in air. How far does it travel in ${h} minutes, in metres?`, h * 60 * 343, `${h} × 60 × 343`); }

// fixed measurements, each with its source
const FACTS = [
  ["geography", "Estimate: how tall is Mount Kilimanjaro, in metres?", 5895, "Tanzania National Parks"],
  ["geography", "Estimate: how tall is Aconcagua, in metres?", 6961, "Instituto Geográfico Nacional (Argentina)"],
  ["geography", "Estimate: how tall is Denali, in metres?", 6190, "USGS, 2015 survey"],
  ["geography", "Estimate: how tall is K2, in metres?", 8611, "Survey of Pakistan"],
  ["geography", "Estimate: how tall is Mount Elbrus, in metres?", 5642, "Encyclopaedia Britannica"],
  ["geography", "Estimate: how tall is Mount Fuji, in metres?", 3776, "Geospatial Information Authority of Japan"],
  ["geography", "Estimate: how tall is Ben Nevis, in metres?", 1345, "Ordnance Survey"],
  ["geography", "Estimate: how tall is Mount Kenya, in metres?", 5199, "Kenya Wildlife Service"],
  ["geography", "Estimate: how high is Angel Falls, the tallest waterfall, in metres?", 979, "Encyclopaedia Britannica"],
  ["geography", "Estimate: how deep is Lake Baikal at its deepest, in metres?", 1642, "Encyclopaedia Britannica"],
  ["geography", "Estimate: how tall is Mount Everest, in metres?", 8849, "China–Nepal joint survey, 2020"],
  ["geography", "Estimate: how tall is the Matterhorn, in metres?", 4478, "swisstopo"],
  ["science", "Estimate: how tall is the Burj Khalifa, in metres?", 828, "CTBUH"],
  ["science", "Estimate: how far is the Moon from Earth on average, in kilometres?", 384400, "NASA"],
  ["science", "Estimate: how long is Earth's equator, in kilometres?", 40075, "NASA Earth fact sheet"],
  ["science", "Estimate: how many days does Mars take to go round the Sun?", 687, "NASA Mars fact sheet"],
  ["science", "Estimate: what is Jupiter's diameter at its equator, in kilometres?", 142984, "NASA Jupiter fact sheet"],
  ["science", "Estimate: how many bones are in an adult human body?", 206, "standard anatomy"],
  ["science", "Estimate: how many teeth does an adult dog have?", 42, "standard veterinary anatomy"],
  ["science", "Estimate: at what temperature does iron melt, in degrees Celsius?", 1538, "CRC Handbook"],
  ["science", "Estimate: what is the boiling point of ethanol, in degrees Celsius, to one decimal place?", 78.4, "CRC Handbook (78.37)"],
  ["history", "Estimate: in what year was Magna Carta sealed?", 1215, "British Library"],
  ["history", "Estimate: in what year did Ghana become independent?", 1957, "6 March 1957"],
  ["history", "Estimate: in what year did the Berlin Wall fall?", 1989, "9 November 1989"],
  ["history", "Estimate: in what year did the Titanic sink?", 1912, "15 April 1912"],
  ["history", "Estimate: how many years did the Hundred Years' War actually last?", 116, "1337 to 1453"],
  ["animals", "Estimate: how many legs does a lobster have, counting its claws?", 10, "decapod: ten legs"],
  ["animals", "Estimate: how many hearts does an octopus have?", 3, "standard zoology"],
  ["animals", "Estimate: how many vertebrae are in a giraffe's neck?", 7, "standard zoology"],
];
for (const [cat, text, a, src] of FACTS) add(cat, text, a, `fixed: ${src}`);

writeFileSync(OUT, JSON.stringify({ note: "Estimate questions for a rule-7 duel's fourth round (arena signed::ESTIMATE_ROUND). Built by apps/web/scripts/estimate-bank.mjs: every answer is computed there, or a fixed measurement with its source. The closer guess wins.", questions: out }, null, 1) + "\n");
const by = out.reduce((m, q) => ((m[q.category] = (m[q.category] ?? 0) + 1), m), {});
console.log(out.length, by);
