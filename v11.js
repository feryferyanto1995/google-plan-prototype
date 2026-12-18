/* Google Plan v1.1: additions on top of baseline v1.0 (the Figma Make app).
   Uses the app's own components, classes and tokens only (window.__FX, exposed by build/make_app.py).
   1. Plans are grouped by area, then each day is sequenced for public transport (no back-and-forth).
   2. New plans start with a choice: your saved lists, or a published plan.
   3. Short setup: lists → trip name (suggested), number of days (default 5), travel mood.
   4. Trip dates are set on the finished plan. Days start at 9:00 AM from the city's hotel.
   5. Selecting a day zooms the map to its route; tapping a numbered pin opens a place card above it. */
(function () {
'use strict';
const h = React.createElement;
const FX = () => window.__FX;

/* ---------------- dates ---------------- */
const iso = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
const addDays = (s, n) => { const dt = new Date(`${s}T00:00:00`); dt.setDate(dt.getDate() + n); return iso(dt); };
const defaultStart = () => { const dt = new Date(); dt.setDate(dt.getDate() + 14); return iso(dt); };
// v1.16: a new plan has no dates until the traveller picks them. Day maths still needs a date, so undated plans
// run on a placeholder year that is never shown (every date label checks isUndated first).
const UNDATED = '2099-01-05';
const isUndated = (d) => typeof d === 'string' && d.startsWith('2099-');
const wkDate = (d) => new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${d}T00:00:00`));
const dayHead = (d, compact) => (isUndated(d) ? '' : compact ? ` · ${new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(new Date(`${d}T00:00:00`))}` : ` · ${wkDate(d)}`);
const dayCount = (a, b) => Math.max(1, Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 864e5) + 1);

/* ---------------- travel time (public transport) ---------------- */
function km(a, b) { const r = Math.PI / 180, dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r; const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); }
const pos = (id) => FX().h[id] || FX().y[id];
// Transit minutes between two places: the open-streetmap-mcp road route × 1.3 (the app's transit ratio),
// or, without a route, 8 min access + distance at 22 km/h.
function transitMin(a, b) {
  const leg = window.__legBetween && window.__legBetween(a, b);
  if (leg) return Math.max(3, leg.min * 1.3);
  const A = pos(a), B = pos(b); if (!A || !B) return 60;
  const d = km(A, B) * 1.25; return d < 1.2 ? d / 4.8 * 60 : 8 + d / 22 * 60;
}

/* Best visiting order for one day: start at the hotel, visit every stop once, end anywhere (return counts half).
   Exhaustive up to 7 stops, otherwise nearest-neighbour + 2-opt. */
function sequence(hotelId, ids) {
  if (ids.length < 2) return ids.slice();
  const cost = (order) => { let t = 0, prev = hotelId; for (const id of order) { t += transitMin(prev, id); prev = id; } return t + 0.5 * transitMin(prev, hotelId); };
  if (ids.length <= 7) {
    let best = null, bestC = Infinity;
    const perm = (arr, l) => { if (l === arr.length) { const c = cost(arr); if (c < bestC) { bestC = c; best = arr.slice(); } return; }
      for (let k = l; k < arr.length; k++) { [arr[l], arr[k]] = [arr[k], arr[l]]; perm(arr, l + 1); [arr[l], arr[k]] = [arr[k], arr[l]]; } };
    perm(ids.slice(), 0); return best;
  }
  const left = ids.slice(), out = []; let cur = hotelId;
  while (left.length) { left.sort((x, y) => transitMin(cur, x) - transitMin(cur, y)); cur = left.shift(); out.push(cur); }
  let improved = true;
  while (improved) { improved = false;
    for (let a = 0; a < out.length - 1; a++) for (let b = a + 1; b < out.length; b++) {
      const cand = out.slice(0, a).concat(out.slice(a, b + 1).reverse(), out.slice(b + 1));
      if (cost(cand) + 0.01 < cost(out)) { out.splice(0, out.length, ...cand); improved = true; } } }
  return out;
}

const areaOf = (id) => FX().m[id] || FX().p.get(id)?.area || FX().p.get(id)?.name || 'Nearby';
const regionOf = (id) => FX().p.get(id)?.region || 'Tokyo';
function dayTitle(ids, region) {
  if (!ids.length) return `Free day · ${region}`;
  const names = [];
  for (const id of ids) for (let part of areaOf(id).split(/\s*[\/&]\s*/)) {
    part = part.charAt(0).toUpperCase() + part.slice(1);
    if (part && !names.includes(part)) names.push(part);
  }
  return names.length > 3 ? `${names.slice(0, 2).join(', ')} & ${names[2]}` : names.join(' & ');
}
const CAP = { Relaxed: 3, Balanced: 4, Packed: 6, Maxxx: 6 };

/* Split one region's places into `n` days by area. Places start in their named area, then the two
   closest groups (average public-transport minutes between their places) merge until there are `n`
   groups, never going over the mood's stops-per-day. Groups that can't fit become unused pins
   (the farthest ones first). Days are then ordered by a chain from the hotel. */
function packRegion(ids, n, cap, hotelId) {
  // v1.13: when the lists hold more than the days can take, keep the most-visited places and leave the rest as unused pins
  const spill = [];
  if (ids.length > n * cap) {
    const pop = (id) => (BASE[id] || (FX().p.get(id)?.source === 'maps' ? 2500 : 4000));
    const keep = new Set(ids.slice().sort((a, b) => pop(b) - pop(a)).slice(0, n * cap));
    ids.forEach((id) => { if (!keep.has(id)) spill.push(id); }); ids = ids.filter((id) => keep.has(id));
  }
  const byArea = {};
  for (const id of ids) (byArea[areaOf(id)] ||= []).push(id);
  let groups = [];
  for (const list of Object.values(byArea)) for (let k = 0; k < list.length; k += cap) groups.push(list.slice(k, k + cap));
  // places mislabelled by area are still grouped by real distance: split any area whose places are far apart
  groups = groups.flatMap((g) => g.length > 1 && Math.max(...g.flatMap((a) => g.map((b) => transitMin(a, b)))) > 35 ? g.map((id) => [id]) : [g]);
  const dist = (A, B) => { let t = 0; for (const a of A) for (const b of B) t += transitMin(a, b); return t / (A.length * B.length); };
  while (groups.length > n) {
    let best = null;
    for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
      if (groups[a].length + groups[b].length > cap) continue;
      const d = dist(groups[a], groups[b]);
      if (!best || d < best.d) best = { a, b, d };
    }
    if (!best) break;                       // nothing else fits in a day at this pace
    groups[best.a] = groups[best.a].concat(groups[best.b]); groups.splice(best.b, 1);
  }
  const unused = spill.slice();
  if (groups.length > n) {                   // keep the days closest to the hotel; the rest become unused pins
    groups.sort((A, B) => dist([hotelId], A) - dist([hotelId], B) || B.length - A.length);
    groups.splice(n).forEach((g) => unused.push(...g));
  }
  while (groups.length < n && groups.some((g) => g.length > 1)) {   // spare days: split the busiest day in two
    groups.sort((A, B) => B.length - A.length);
    const g = sequence(hotelId, groups.shift()), half = Math.ceil(g.length / 2);
    groups.push(g.slice(0, half), g.slice(half));
  }
  improve(groups, unused, cap, hotelId);
  // v1.13: swap a much more popular leftover in for a little-visited stop when the detour is small
  const popOf = (id) => (BASE[id] || (FX().p.get(id)?.source === 'maps' ? 2500 : 4000));
  const pathCost = (g) => { const q = sequence(hotelId, g); let t = 0, prev = hotelId; for (const id of q) { if (prev) t += transitMin(prev, id); prev = id; } return t; };
  unused.slice().sort((a, b) => popOf(b) - popOf(a)).forEach((u) => {
    let best = null;
    groups.forEach((g, gi) => g.forEach((k, j) => {
      if (popOf(k) * 1.8 > popOf(u)) return;
      const ng = g.slice(); ng[j] = u; const delta = pathCost(ng) - pathCost(g);
      if (delta < 25 && (!best || popOf(k) < popOf(best.k) || (popOf(k) === popOf(best.k) && delta < best.delta))) best = { gi, j, k, delta };
    }));
    if (best) { groups[best.gi][best.j] = u; unused.splice(unused.indexOf(u), 1, best.k); }
  });
  const ordered = []; let cur = hotelId; const left = groups.slice();
  while (left.length) { left.sort((A, B) => dist([cur], A) - dist([cur], B)); const g = left.shift(); ordered.push(g); cur = g[g.length - 1]; }
  const days = ordered.map((g) => sequence(hotelId, g));
  while (days.length < n) days.push([]);
  return { days, unused };
}

/* Final pass: fill spare room with the nearest unused places, then move or swap single stops between
   days whenever that lowers total public-transport time (each day costed from the hotel). */
function improve(days, unused, cap, hotelId) {
  const memo = new Map();
  const dayCost = (g) => {
    if (!g.length) return 0;
    const key = g.slice().sort().join('|');
    if (!memo.has(key)) { const s = sequence(hotelId, g); let t = 0, prev = hotelId; for (const id of s) { t += transitMin(prev, id); prev = id; } memo.set(key, t + 0.5 * transitMin(prev, hotelId)); }
    return memo.get(key);
  };
  // fill: add a leftover place where it adds the least time, if that's under 30 minutes
  let added = true;
  while (added && unused.length) {
    added = false; let best = null;
    unused.forEach((id, ui) => days.forEach((g, di) => {
      if (g.length >= cap) return;
      const extra = dayCost(g.concat(id)) - dayCost(g);
      if (extra < 30 && (!best || extra < best.extra)) best = { ui, di, extra };
    }));
    if (best) { days[best.di].push(unused[best.ui]); unused.splice(best.ui, 1); added = true; }
  }
  // move / swap
  for (let iter = 0; iter < 40; iter++) {
    let gain = null;
    for (let a = 0; a < days.length; a++) for (let b = 0; b < days.length; b++) {
      if (a === b) continue;
      const A = days[a], B = days[b], base = dayCost(A) + dayCost(B);
      for (let i = 0; i < A.length; i++) {
        if (B.length < cap && A.length > 1) {            // move A[i] to B
          const nA = A.filter((_, k) => k !== i), nB = B.concat(A[i]), d = base - dayCost(nA) - dayCost(nB);
          if (d > 1 && (!gain || d > gain.d)) gain = { d, a, b, nA, nB };
        }
        if (a < b) for (let j = 0; j < B.length; j++) {  // swap A[i] and B[j]
          const nA = A.slice(), nB = B.slice(); [nA[i], nB[j]] = [B[j], A[i]];
          const d = base - dayCost(nA) - dayCost(nB);
          if (d > 1 && (!gain || d > gain.d)) gain = { d, a, b, nA, nB };
        }
      }
    }
    if (!gain) break;
    days[gain.a] = gain.nA; days[gain.b] = gain.nB;
  }
}

/* ---------- v1.13: more saved places, and Seoul ---------- */
const REGIONS = ['Tokyo', 'Kyoto', 'Seoul', 'Bali'];  // plan order: Tokyo, then Kyoto, then Seoul, then Bali
const COUNTRY_OF = { Tokyo: 'Japan', Kyoto: 'Japan', Seoul: 'South Korea', Bali: 'Indonesia' };
const NEW_DATA = {"note": "v1.13: places added to the saved lists (Tokyo/Kyoto extras move from 'nearby' into lists) and Seoul. Seoul coordinates are approximate entrances.", "extra_saved": {"tokyo-favourites": ["maps-tokyo-museum", "maps-yanaka", "maps-shibuya-sky", "maps-odaiba", "maps-hamarikyu", "maps-shinjuku", "maps-takeshita"], "kyoto-temples": ["maps-kodaiji", "maps-nijo", "maps-yasaka", "maps-okochi"], "kyoto-trips": ["maps-todaiji", "maps-pontocho", "maps-philosopher"]}, "seoul_lists": [{"id": "seoul-highlights", "name": "Seoul highlights"}, {"id": "seoul-food", "name": "Seoul food to try"}, {"id": "seoul-history", "name": "Seoul history & museums"}, {"id": "seoul-local", "name": "Seoul local favourites"}], "seoul_places": [{"id": "gyeongbokgung", "name": "Gyeongbokgung Palace", "lat": 37.5796, "lng": 126.977, "duration": 120, "list": "seoul-highlights", "area": "Jongno", "category": "Palace", "wiki": "Gyeongbokgung"}, {"id": "bukchon", "name": "Bukchon Hanok Village", "lat": 37.5826, "lng": 126.9831, "duration": 75, "list": "seoul-highlights", "area": "Bukchon", "category": "Historic neighbourhood", "wiki": "Bukchon Hanok Village"}, {"id": "changdeokgung", "name": "Changdeokgung Palace", "lat": 37.5794, "lng": 126.991, "duration": 90, "list": "seoul-highlights", "area": "Jongno", "category": "Palace", "wiki": "Changdeokgung"}, {"id": "insadong", "name": "Insadong", "lat": 37.574, "lng": 126.985, "duration": 75, "list": "seoul-highlights", "area": "Insadong", "category": "Shopping street", "wiki": "Insa-dong"}, {"id": "namsan-tower", "name": "N Seoul Tower", "lat": 37.5512, "lng": 126.9882, "duration": 90, "list": "seoul-highlights", "area": "Namsan", "category": "Viewpoint", "wiki": "N Seoul Tower"}, {"id": "ikseondong", "name": "Ikseon-dong Hanok Street", "lat": 37.5744, "lng": 126.9897, "duration": 60, "list": "seoul-highlights", "area": "Jongno", "category": "Historic street", "wiki": "Ikseon-dong"}, {"id": "ddp", "name": "Dongdaemun Design Plaza", "lat": 37.567, "lng": 127.0094, "duration": 60, "list": "seoul-highlights", "area": "Dongdaemun", "category": "Architecture", "wiki": "Dongdaemun Design Plaza"}, {"id": "lotte-tower", "name": "Lotte World Tower · Seoul Sky", "lat": 37.5126, "lng": 127.1025, "duration": 120, "list": "seoul-highlights", "area": "Jamsil", "category": "Viewpoint", "wiki": "Lotte World Tower"}, {"id": "bongeunsa", "name": "Bongeunsa Temple", "lat": 37.515, "lng": 127.0573, "duration": 60, "list": "seoul-highlights", "area": "Gangnam", "category": "Temple", "wiki": "Bongeunsa"}, {"id": "hongdae", "name": "Hongdae", "lat": 37.5563, "lng": 126.9236, "duration": 90, "list": "seoul-highlights", "area": "Hongdae", "category": "Neighbourhood", "wiki": "Hongdae"}, {"id": "gwangjang", "name": "Gwangjang Market", "lat": 37.5701, "lng": 126.9996, "duration": 75, "list": "seoul-food", "area": "Jongno", "category": "Food market", "wiki": "Gwangjang Market"}, {"id": "myeongdong", "name": "Myeongdong Night Market", "lat": 37.5636, "lng": 126.985, "duration": 75, "list": "seoul-food", "area": "Myeongdong", "category": "Street food", "wiki": "Myeong-dong"}, {"id": "namdaemun", "name": "Namdaemun Market", "lat": 37.5592, "lng": 126.9773, "duration": 60, "list": "seoul-food", "area": "Jung-gu", "category": "Food market", "wiki": "Namdaemun Market"}, {"id": "tongin", "name": "Tongin Market", "lat": 37.5809, "lng": 126.9701, "duration": 45, "list": "seoul-food", "area": "Seochon", "category": "Food market", "wiki": "Tongin Market"}, {"id": "jongmyo", "name": "Jongmyo Shrine", "lat": 37.5747, "lng": 126.994, "duration": 60, "list": "seoul-history", "area": "Jongno", "category": "Shrine", "wiki": "Jongmyo"}, {"id": "deoksugung", "name": "Deoksugung Palace", "lat": 37.566, "lng": 126.9752, "duration": 60, "list": "seoul-history", "area": "Jung-gu", "category": "Palace", "wiki": "Deoksugung"}, {"id": "gwanghwamun-square", "name": "Gwanghwamun Square", "lat": 37.5727, "lng": 126.9769, "duration": 30, "list": "seoul-history", "area": "Jongno", "category": "Square", "wiki": "Gwanghwamun Plaza"}, {"id": "namsangol", "name": "Namsangol Hanok Village", "lat": 37.5593, "lng": 126.9946, "duration": 60, "list": "seoul-history", "area": "Jung-gu", "category": "Hanok village", "wiki": "Namsangol Hanok Village"}, {"id": "national-museum", "name": "National Museum of Korea", "lat": 37.524, "lng": 126.9804, "duration": 120, "list": "seoul-history", "area": "Yongsan", "category": "Museum", "wiki": "National Museum of Korea"}, {"id": "war-memorial", "name": "War Memorial of Korea", "lat": 37.5362, "lng": 126.9772, "duration": 90, "list": "seoul-history", "area": "Yongsan", "category": "Museum", "wiki": "War Memorial of Korea"}, {"id": "leeum", "name": "Leeum Museum of Art", "lat": 37.5384, "lng": 126.999, "duration": 90, "list": "seoul-history", "area": "Itaewon", "category": "Art museum", "wiki": "Leeum Museum of Art"}, {"id": "cheonggyecheon", "name": "Cheonggyecheon Stream", "lat": 37.5693, "lng": 126.9782, "duration": 45, "list": "seoul-local", "area": "Jongno", "category": "Stream walk", "wiki": "Cheonggyecheon"}, {"id": "samcheongdong", "name": "Samcheong-dong", "lat": 37.5822, "lng": 126.9814, "duration": 60, "list": "seoul-local", "area": "Bukchon", "category": "Neighbourhood", "wiki": "Samcheong-dong"}, {"id": "naksan", "name": "Naksan Park & City Wall", "lat": 37.5806, "lng": 127.0075, "duration": 60, "list": "seoul-local", "area": "Daehangno", "category": "Viewpoint", "wiki": "Naksan Park"}, {"id": "seoul-forest", "name": "Seoul Forest", "lat": 37.5437, "lng": 127.0418, "duration": 75, "list": "seoul-local", "area": "Seongsu", "category": "Park", "wiki": "Seoul Forest"}, {"id": "seongsu", "name": "Seongsu-dong cafés", "lat": 37.5446, "lng": 127.0557, "duration": 90, "list": "seoul-local", "area": "Seongsu", "category": "Neighbourhood", "wiki": "Seongsu-dong"}, {"id": "gyeongui-forest", "name": "Gyeongui Line Forest Park", "lat": 37.5605, "lng": 126.9235, "duration": 45, "list": "seoul-local", "area": "Yeonnam", "category": "Park", "wiki": "Gyeongui Line Forest Park"}, {"id": "starfield-library", "name": "Starfield Library, COEX", "lat": 37.5101, "lng": 127.06, "duration": 45, "list": "seoul-local", "area": "Gangnam", "category": "Library", "wiki": "Starfield COEX Mall"}, {"id": "yeouido-park", "name": "Yeouido Hangang Park", "lat": 37.526, "lng": 126.9355, "duration": 75, "list": "seoul-local", "area": "Yeouido", "category": "Riverside park", "wiki": "Yeouido Hangang Park"}, {"id": "banpo-bridge", "name": "Banpo Rainbow Fountain", "lat": 37.511, "lng": 126.9958, "duration": 45, "list": "seoul-local", "area": "Banpo", "category": "Viewpoint", "wiki": "Banpo Bridge"}, {"id": "mangwon-market", "name": "Mangwon Market", "lat": 37.5565, "lng": 126.9061, "duration": 45, "list": "seoul-food", "area": "Mangwon", "category": "Market", "wiki": "Mangwon Market"}, {"id": "noryangjin", "name": "Noryangjin Fish Market", "lat": 37.5147, "lng": 126.9377, "duration": 60, "list": "seoul-food", "area": "Dongjak", "category": "Market", "wiki": "Noryangjin Fisheries Wholesale Market"}, {"id": "itaewon", "name": "Itaewon", "lat": 37.5345, "lng": 126.9946, "duration": 90, "list": "seoul-local", "area": "Itaewon", "category": "Neighbourhood", "wiki": "Itaewon"}], "seoul_hotels": [{"id": "four-seasons-seoul", "name": "Four Seasons Hotel Seoul", "area": "Gwanghwamun, Seoul", "lat": 37.5712, "lng": 126.9757, "price": "SGD 760", "rating": "4.7", "reviews": "3.1K"}, {"id": "lotte-hotel-seoul", "name": "Lotte Hotel Seoul", "area": "Myeongdong, Seoul", "lat": 37.5652, "lng": 126.9811, "price": "SGD 420", "rating": "4.5", "reviews": "12K"}, {"id": "signiel-seoul", "name": "Signiel Seoul", "area": "Jamsil, Seoul", "lat": 37.5125, "lng": 127.1025, "price": "SGD 690", "rating": "4.6", "reviews": "2.4K"}, {"id": "l7-hongdae", "name": "L7 Hongdae by Lotte", "area": "Hongdae, Seoul", "lat": 37.5557, "lng": 126.9216, "price": "SGD 190", "rating": "4.4", "reviews": "5.8K"}, {"id": "josun-palace", "name": "Josun Palace Seoul Gangnam", "area": "Gangnam, Seoul", "lat": 37.5027, "lng": 127.0383, "price": "SGD 650", "rating": "4.7", "reviews": "1.9K"}], "note_bali": "v1.25: Bali (Ubud and the south coast). Coordinates are approximate entrances.", "bali_lists": [{"id": "bali-highlights", "name": "Bali highlights"}, {"id": "bali-food", "name": "Bali food to try"}], "bali_places": [{"id": "tegallalang", "name": "Tegallalang Rice Terrace", "lat": -8.4312, "lng": 115.2793, "duration": 90, "list": "bali-highlights", "area": "Tegallalang", "category": "Rice terrace", "wiki": "Tegallalang"}, {"id": "tirta-empul", "name": "Tirta Empul Temple", "lat": -8.41436, "lng": 115.31621, "duration": 75, "list": "bali-highlights", "area": "Tampaksiring", "category": "Temple", "wiki": "Tirta Empul"}, {"id": "gunung-kawi", "name": "Gunung Kawi", "lat": -8.42296, "lng": 115.31253, "duration": 60, "list": "bali-highlights", "area": "Tampaksiring", "category": "Temple", "wiki": "Gunung Kawi"}, {"id": "monkey-forest", "name": "Sacred Monkey Forest Sanctuary", "lat": -8.51873, "lng": 115.25832, "duration": 75, "list": "bali-highlights", "area": "Ubud", "category": "Nature reserve", "wiki": "Ubud Monkey Forest"}, {"id": "ubud-palace", "name": "Ubud Palace", "lat": -8.50672, "lng": 115.26271, "duration": 45, "list": "bali-highlights", "area": "Ubud", "category": "Palace", "wiki": "Ubud Palace"}, {"id": "ubud-market", "name": "Ubud Art Market", "lat": -8.5076, "lng": 115.2631, "duration": 60, "list": "bali-highlights", "area": "Ubud", "category": "Market", "wiki": "Ubud Art Market"}, {"id": "campuhan", "name": "Campuhan Ridge Walk", "lat": -8.49902, "lng": 115.25516, "duration": 75, "list": "bali-highlights", "area": "Ubud", "category": "Hiking trail", "wiki": "Campuhan Ridge Walk"}, {"id": "tanah-lot", "name": "Tanah Lot", "lat": -8.62122, "lng": 115.08688, "duration": 90, "list": "bali-highlights", "area": "Tabanan", "category": "Temple", "wiki": "Tanah Lot"}, {"id": "echo-beach", "name": "Echo Beach", "lat": -8.65481, "lng": 115.12489, "duration": 75, "list": "bali-highlights", "area": "Canggu", "category": "Beach", "wiki": "Echo Beach, Bali"}, {"id": "uluwatu", "name": "Uluwatu Temple", "lat": -8.82937, "lng": 115.08434, "duration": 90, "list": "bali-highlights", "area": "Uluwatu", "category": "Temple", "wiki": "Uluwatu Temple"}, {"id": "padang-padang", "name": "Padang Padang Beach", "lat": -8.81122, "lng": 115.10364, "duration": 90, "list": "bali-highlights", "area": "Pecatu", "category": "Beach", "wiki": "Padang Padang Beach"}, {"id": "gwk", "name": "Garuda Wisnu Kencana Cultural Park", "lat": -8.81416, "lng": 115.16665, "duration": 90, "list": "bali-highlights", "area": "Ungasan", "category": "Park", "wiki": "Garuda Wisnu Kencana"}, {"id": "jimbaran-seafood", "name": "Jimbaran Bay seafood", "lat": -8.78089, "lng": 115.16392, "duration": 90, "list": "bali-food", "area": "Jimbaran", "category": "Food market", "wiki": "Jimbaran"}, {"id": "ibu-oka", "name": "Warung Babi Guling Ibu Oka", "lat": -8.5065, "lng": 115.2614, "duration": 45, "list": "bali-food", "area": "Ubud", "category": "Street food", "wiki": "Babi guling"}, {"id": "sindhu-market", "name": "Sindhu Night Market", "lat": -8.68527, "lng": 115.26017, "duration": 60, "list": "bali-food", "area": "Sanur", "category": "Street food", "wiki": "Sanur, Bali"}], "bali_hotels": [{"id": "four-seasons-sayan", "name": "Four Seasons Resort Bali at Sayan", "area": "Sayan, Ubud", "lat": -8.4985, "lng": 115.2425, "price": "SGD 1,150", "rating": "4.8", "reviews": "1.9K"}, {"id": "como-uma-ubud", "name": "COMO Uma Ubud", "area": "Sanggingan, Ubud", "lat": -8.49204, "lng": 115.25343, "price": "SGD 520", "rating": "4.7", "reviews": "1.2K"}, {"id": "the-legian-seminyak", "name": "The Legian Seminyak", "area": "Seminyak, Bali", "lat": -8.6866, "lng": 115.1567, "price": "SGD 640", "rating": "4.7", "reviews": "2.6K"}], "bali_nearby": [{"id": "maps-bebek-bengil", "name": "Bebek Bengil (Dirty Duck Diner)", "lat": -8.51779, "lng": 115.26368, "area": "Ubud", "category": "Food", "rating": "4.4"}, {"id": "maps-sari-organik", "name": "Sari Organik", "lat": -8.5064, "lng": 115.25322, "area": "Ubud", "category": "Food", "rating": "4.5"}, {"id": "maps-warung-bu-mi", "name": "Warung Bu Mi", "lat": -8.65111, "lng": 115.13543, "area": "Canggu", "category": "Food", "rating": "4.5"}, {"id": "maps-single-fin", "name": "Single Fin", "lat": -8.81501, "lng": 115.08892, "area": "Uluwatu", "category": "Food", "rating": "4.5"}, {"id": "maps-pak-malen", "name": "Warung Babi Guling Pak Malen", "lat": -8.683, "lng": 115.166, "area": "Seminyak", "category": "Food", "rating": "4.5"}, {"id": "maps-clear-cafe", "name": "Clear Café Ubud", "lat": -8.50929, "lng": 115.26497, "area": "Ubud", "category": "Food", "rating": "4.6"}], "note_seoul_v129": "v1.29: Seoul history & museums and Seoul local favourites lists, more food, two hotels. Coordinates checked against OpenStreetMap; hotel prices and ratings are sample data."};
const SEOUL_NEARBY = [   // nearby food for Seoul meal suggestions (sample)
  { id: 'maps-tosokchon', name: 'Tosokchon Samgyetang', lat: 37.5779, lng: 126.9714, area: 'Seochon', category: 'Food', rating: '4.4' },
  { id: 'maps-myeongdong-kyoja', name: 'Myeongdong Kyoja', lat: 37.5627, lng: 126.9855, area: 'Myeongdong', category: 'Food', rating: '4.3' },
  { id: 'maps-dakhanmari', name: 'Jinokhwa Halmae Dakhanmari', lat: 37.5703, lng: 127.0047, area: 'Dongdaemun', category: 'Food', rating: '4.3' },
  { id: 'maps-onjium', name: 'Onjium', lat: 37.5776, lng: 126.9745, area: 'Jongno', category: 'Food', rating: '4.6' },
];
let extended = false;
// Called from the app module right after its data tables (build/make_app.py): adds places to the saved lists and adds Seoul.
function extendData(fx) {
  if (extended) return; extended = true;
  const { o, i, l, c, p, m, h, y } = fx;
  Object.entries(NEW_DATA.extra_saved).forEach(([listId, ids]) => ids.forEach((id) => {
    const pl = p.get(id); if (!pl) return;
    pl.listId = listId; delete pl.source;                          // now a saved place, not a "From Maps" suggestion
    if (!o.includes(pl)) o.push(pl);
    const list = l.find((x) => x.id === listId); if (list && !list.places.includes(pl.name)) list.places.push(pl.name);
  }));
  // v1.25: Seoul (v1.13) and Bali are added the same way: saved lists, their places, nearby food, hotels
  [['Seoul', 'seoul', SEOUL_NEARBY], ['Bali', 'bali', NEW_DATA.bali_nearby]].forEach(([region, key, nearby]) => {
    const lists = NEW_DATA[`${key}_lists`].map((sl) => ({ id: sl.id, name: sl.name, places: NEW_DATA[`${key}_places`].filter((x) => x.list === sl.id).map((x) => x.name), crop: 'crop-a', region }));
    if (region === 'Seoul') l.unshift(...lists); else l.push(...lists);   // v1.29 (demo): Seoul lists first, the demo trip
    NEW_DATA[`${key}_places`].forEach((x) => {
      const pl = { id: x.id, name: x.name, region, duration: x.duration, travel: 15, listId: x.list, crop: 'crop-a', area: x.area, category: x.category };
      o.push(pl); p.set(x.id, pl); m[x.id] = x.area; h[x.id] = [x.lat, x.lng];
    });
    nearby.forEach((x) => { const pl = { id: x.id, name: x.name, region, duration: 60, travel: 8, listId: 'nearby', crop: 'crop-a', source: 'maps', area: x.area, category: x.category, rating: x.rating };
      i.push(pl); p.set(x.id, pl); h[x.id] = [x.lat, x.lng]; });
    NEW_DATA[`${key}_hotels`].forEach((x) => { c.push({ id: x.id, name: x.name, area: x.area, city: region, price: x.price, rating: x.rating, reviews: x.reviews, crop: 'crop-a' }); y[x.id] = [x.lat, x.lng]; });
  });
}

/* ---------- v1.13: city-to-city travel (sample times and fares) ---------- */
const TRANSFER_OPTIONS = {
  'Tokyo>Kyoto': [
    { id: 'nozomi', kind: 'train', name: 'Shinkansen Nozomi', from: 'Tokyo Station', to: 'Kyoto Station', dep: '08:30', min: 135, fare: '¥14,170', note: 'Every 10 min · reserved seat · fastest', best: true },
    { id: 'hikari', kind: 'train', name: 'Shinkansen Hikari', from: 'Tokyo Station', to: 'Kyoto Station', dep: '08:33', min: 162, fare: '¥13,850', note: 'Covered by the JR Pass' },
    { id: 'flight', kind: 'plane', name: 'Flight HND → ITM (Osaka Itami)', from: 'Haneda Airport', to: 'Kyoto Station', dep: '07:30', min: 230, fare: 'about ¥20,000', note: '1 hr 10 min flight, then the airport bus to Kyoto' },
    { id: 'night-bus', kind: 'bus', name: 'Overnight highway bus', from: 'Busta Shinjuku', to: 'Kyoto Station', dep: '23:10', min: 440, fare: 'about ¥6,500', note: 'Leaves the night before · saves a hotel night', overnight: true },
  ],
  'Kyoto>Seoul': [
    { id: 'kix-icn', kind: 'plane', name: 'Flight KIX → ICN (Incheon)', from: 'Kyoto Station', to: 'Seoul Station', dep: '07:15', min: 395, fare: 'about ¥30,000', note: 'Haruka to Kansai Airport · 1 hr 50 min flight · AREX Express to Seoul Station', best: true },
    { id: 'kix-gmp', kind: 'plane', name: 'Flight KIX → GMP (Gimpo)', from: 'Kyoto Station', to: 'Gimpo Airport', dep: '08:00', min: 370, fare: 'about ¥34,000', note: 'Gimpo is 25 min from central Seoul by AREX' },
  ],
  // v1.25: Bali (Denpasar, DPS). Sample times and fares.
  'Tokyo>Bali': [
    { id: 'nrt-dps', kind: 'plane', name: 'Flight NRT → DPS (Denpasar)', from: 'Narita Airport', to: 'Ngurah Rai Airport', dep: '11:00', min: 555, fare: 'about ¥75,000', note: '7 hr 40 min direct · Bali is 1 hour behind Tokyo · 30–60 min by car to Ubud or Seminyak', best: true },
    { id: 'hnd-dps', kind: 'plane', name: 'Flight HND → DPS (Denpasar)', from: 'Haneda Airport', to: 'Ngurah Rai Airport', dep: '09:30', min: 690, fare: 'about ¥62,000', note: 'One stop · cheaper · Haneda is closer to the city' },
  ],
  'Kyoto>Bali': [
    { id: 'kix-dps', kind: 'plane', name: 'Flight KIX → DPS (Denpasar)', from: 'Kyoto Station', to: 'Ngurah Rai Airport', dep: '08:00', min: 640, fare: 'about ¥70,000', note: 'Haruka to Kansai Airport · 7 hr flight · 30–60 min by car in Bali', best: true },
  ],
  'Seoul>Bali': [
    { id: 'icn-dps', kind: 'plane', name: 'Flight ICN → DPS (Denpasar)', from: 'Seoul Station', to: 'Ngurah Rai Airport', dep: '07:00', min: 610, fare: 'about ₩650,000', note: 'AREX to Incheon · 7 hr direct flight · 30–60 min by car in Bali', best: true },
  ],
  'Tokyo>Seoul': [
    { id: 'hnd-gmp', kind: 'plane', name: 'Flight HND → GMP (Gimpo)', from: 'Haneda Airport', to: 'Gimpo Airport', dep: '08:00', min: 330, fare: 'about ¥32,000', note: '2 hr 25 min flight · both airports are close to the city', best: true },
    { id: 'nrt-icn', kind: 'plane', name: 'Flight NRT → ICN (Incheon)', from: 'Narita Airport', to: 'Seoul Station', dep: '07:00', min: 430, fare: 'about ¥22,000', note: 'Cheaper flights · longer airport transfers' },
  ],
};
['Tokyo>Kyoto', 'Kyoto>Seoul', 'Tokyo>Seoul', 'Tokyo>Bali', 'Kyoto>Bali', 'Seoul>Bali'].forEach((k) => {           // the same options the other way round
  const [a, b] = k.split('>');
  TRANSFER_OPTIONS[`${b}>${a}`] = TRANSFER_OPTIONS[k].map((o) => ({ ...o, from: o.to, to: o.from,
    name: o.name.replace(/(\w+) → (\w+)( \(.*\))?/, (mm, x, z) => `${z} → ${x}`), note: o.note }));
});
const transferArrive = (opt) => (toMin(opt.dep) + opt.min) % 1440;
function dayStartAfter(opt) { const t = transferArrive(opt) + 40; return Math.max(8 * 60, Math.ceil(t / 15) * 15); }   // drop bags, then start (not before 8 AM)
function applyTransfer(day, opt) {
  const start = Math.min(18 * 60, dayStartAfter(opt));
  return { ...day, transfer: { ...day.transfer, choice: opt.id }, startTime: `${String(Math.floor(start / 60)).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}` };
}
const DAY_END = { Relaxed: 19 * 60, Balanced: 20 * 60, Packed: 21 * 60 };
function addTransfers(days, cap, unused, mood, trim) {
  const { L, F } = FX();
  for (let k = 1; k < days.length; k++) {
    const a = dayRegion(days[k - 1]), b = dayRegion(days[k]);
    if (a === b || !TRANSFER_OPTIONS[`${a}>${b}`]) continue;
    const opts = TRANSFER_OPTIONS[`${a}>${b}`]; const best = opts.find((o) => o.best) || opts[0];
    days[k] = L(applyTransfer({ ...days[k], transfer: { from: a, to: b, choice: best.id } }, best));
    if (!trim) continue;
    // a travel day has less time: move what doesn't fit to another day in the same city, or to unused pins
    const limit = DAY_END[mood] || DAY_END.Balanced;
    while (days[k].stops.length > 1 && timeline(days[k]).end > limit) {
      const last = days[k].stops[days[k].stops.length - 1];
      days[k] = L({ ...days[k], stops: days[k].stops.slice(0, -1) });
      const j = days.findIndex((d, n) => n !== k && dayRegion(d) === b && d.stops.length < cap && !d.transfer);
      if (j >= 0) days[j] = F(days[j], last.placeId).day; else unused.push(last.placeId);
    }
  }
}
function TransferCard({ day, dayIndex, draft, setDraft }) {
  const [open, setOpen] = React.useState(false);
  if (!day || !day.transfer) return null;
  const opts = TRANSFER_OPTIONS[`${day.transfer.from}>${day.transfer.to}`] || []; if (!opts.length) return null;
  const opt = opts.find((o) => o.id === day.transfer.choice) || opts[0];
  const arrive = transferArrive(opt);
  const pick = (o) => {
    const { L } = FX();
    setDraft({ ...draft, days: draft.days.map((d, k) => (k === dayIndex ? L(applyTransfer(d, o)) : d)) });
    setOpen(false); toast(`Day ${dayIndex + 1} now starts at ${fmtTime(dayStartAfter(o))} after the ${o.kind === 'plane' ? 'flight' : o.kind === 'bus' ? 'bus' : 'train'}`);
  };
  const ic = (k) => SVGI(k === 'plane' ? '<path d="M21 15.5v-2l-8-5V3.8a1.5 1.5 0 0 0-3 0v4.7l-8 5v2l8-2.5v4.7L8 19v1.5l3.5-1 3.5 1V19l-2-1.3V13Z"/>'
    : k === 'bus' ? '<rect x="5" y="3.5" width="14" height="14" rx="2.5"/><path d="M5 11h14M8 17.5v2M16 17.5v2"/><circle cx="8.5" cy="14" r=".8"/><circle cx="15.5" cy="14" r=".8"/>'
    : '<path d="M4 15.5C4 10 8 6 14 6h4a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M4 12h16M8 20l-1.5 1.5M16 20l1.5 1.5M14 6v6"/>', 20);
  const end = timeline(day).end; const late = end > 21 * 60;
  return h('div', { className: 'gp-transfer' },
    h('div', { className: 'gp-transfer-head' }, h('span', { className: `gp-transfer-ic k-${opt.kind}` }, ic(opt.kind)),
      h('div', null, h('b', null, `Travel day · ${day.transfer.from} → ${day.transfer.to}`), h('small', null, opt.name)),
      h('span', { className: 'gp-transfer-acts' },
        draft.bookings && draft.bookings[`day-${dayIndex}`] ? h('span', { className: 'gp-transfer-booked' }, SVGI(TICK, 14), 'Booked')
          : h('button', { type: 'button', className: 'action-button soft gp-transfer-book', onClick: () => openBooking(`day-${dayIndex}`) }, 'Book'),
        !draft.locked && h('button', { type: 'button', className: 'action-button text gp-transfer-change', 'aria-expanded': open, onClick: () => setOpen(!open) }, open ? 'Done' : 'Change'))),
    h('div', { className: 'gp-transfer-route' },
      h('span', null, h('b', null, opt.overnight ? `${fmtTime(toMin(opt.dep))} (night before)` : fmtTime(toMin(opt.dep))), h('small', null, opt.from)),
      h('i', { 'aria-hidden': 'true' }, h('small', null, durText(opt.min))),
      h('span', null, h('b', null, fmtTime(arrive)), h('small', null, opt.to))),
    h('small', { className: 'gp-transfer-note' }, `${opt.fare} · ${opt.note}`),
    h('div', { className: 'gp-transfer-start' }, SVGI('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 14), `Your day in ${day.transfer.to} starts at ${fmtTime(toMin(day.startTime))}`, late && h('em', null, ` · ends around ${fmtTime(end)}, consider moving a stop`)),
    open && h('div', { className: 'gp-transfer-opts', role: 'radiogroup', 'aria-label': `Ways to get from ${day.transfer.from} to ${day.transfer.to}` }, opts.map((o) =>
      h('button', { key: o.id, type: 'button', role: 'radio', 'aria-checked': o.id === opt.id, className: `gp-transfer-opt ${o.id === opt.id ? 'on' : ''}`, onClick: () => pick(o) },
        h('span', { className: `gp-transfer-ic k-${o.kind}` }, ic(o.kind)),
        h('span', null, h('b', null, o.name, o.best && h('em', { className: 'gp-best' }, 'Fastest')), h('small', null, `${durText(o.min)} · ${o.fare} · arrive ${fmtTime(transferArrive(o))}`), h('small', null, o.note))))),
    h('small', { className: 'gp-sim-line' }, h('span', { className: 'gp-sim' }, 'Sample'), ' times and fares. Check the operator before you book.'));
}
// saved-list thumbnails: Seoul and Bali lists show a photo (the Figma map crops are of Japan)
function ListThumb({ list }) {
  if (list && (list.region === 'Seoul' || list.region === 'Bali')) { const first = NEW_DATA[`${list.region.toLowerCase()}_places`].find((x) => x.list === list.id && photoSrc(x.id)); if (first) return h(Thumb, { id: first.id, crop: list.crop }); }
  return h(FX().S, { crop: list ? list.crop : 'crop-a' });
}

const modeFor = (region) => (region === 'Bali' ? 'car' : 'transit');   // v1.25: Bali has no public transport in this prototype; people get around by car
const NO_HOTEL = (region) => ({ id: '', name: '', area: '', city: region });
function hotelFor(region, preferred) {
  const { c, d, u } = FX();
  if (!preferred) return NO_HOTEL(region);          // the traveller hasn't told us where they stay: don't guess
  if (preferred.city === region) return preferred;
  return region === 'Kyoto' ? u : region === 'Tokyo' ? (c.find((x) => x.city === 'Tokyo') || d) : (c.find((x) => x.city === region) || NO_HOTEL(region));
}

/* Replaces the app's z(): builds the plan object the rest of the app already understands. */
function generate(details, listIds, planId, opts = {}) {
  const { o, D, L } = FX();
  const n = details.days || (details.startDate && details.endDate ? dayCount(details.startDate, details.endDate) : 5);
  const startDate = details.startDate || UNDATED;
  const cap = CAP[details.mood] || 4;
  let dayIds = [], unusedPlaceIds = [];
  if (opts.fixedDays) {                         // a published plan: keep its days, re-sequence each one
    dayIds = opts.fixedDays.map((ids) => ({ region: regionOf(ids[0]), ids: sequence(hotelFor(regionOf(ids[0]), null).id, ids) }));
  } else {
    const ids = o.filter((pl) => listIds.includes(pl.listId)).map((pl) => pl.id);
    const regions = REGIONS.filter((r) => ids.some((id) => regionOf(id) === r));
    const counts = regions.map((r) => ids.filter((id) => regionOf(id) === r).length);
    let alloc;
    if (regions.length <= 1) alloc = [n];
    else if (n < regions.length) alloc = [n, 0];
    else {                                     // days per city in proportion to places, at least one each
      const total = counts.reduce((a, b) => a + b, 0);
      alloc = counts.map((c) => Math.max(1, Math.floor(n * c / total)));
      while (alloc.reduce((a, b) => a + b, 0) < n) { const k = counts.map((c, i) => c / alloc[i]).reduce((m, v, i, arr) => (v > arr[m] ? i : m), 0); alloc[k]++; }
      while (alloc.reduce((a, b) => a + b, 0) > n) { const k = alloc.indexOf(Math.max(...alloc)); alloc[k]--; }
    }
    regions.forEach((r, i) => {
      const rIds = ids.filter((id) => regionOf(id) === r);
      if (!alloc[i]) { unusedPlaceIds.push(...rIds); return; }
      const hotel = hotelFor(r, details.leaveHotel);
      const res = packRegion(rIds, alloc[i], cap, hotel.id);
      res.days.forEach((d) => dayIds.push({ region: r, ids: d }));
      unusedPlaceIds.push(...res.unused);
    });
  }
  const days = dayIds.map((dd, k) => {
    const hotel = hotelFor(dd.region, details.leaveHotel);
    return L({ date: addDays(startDate, k), title: dayTitle(dd.ids, dd.region), startHotel: hotel, startLocation: hotel.name,
      startTime: '09:00', dayMode: modeFor(dd.region), stops: dd.ids.map((id) => D(id, modeFor(dd.region))) });
  });
  addTransfers(days, cap, unusedPlaceIds, details.mood, !opts.fixedDays);
  const tokyo = hotelFor('Tokyo', details.leaveHotel);
  return { id: planId, name: details.name, startDate, endDate: addDays(startDate, days.length - 1), mood: details.mood === 'Maxxx' ? 'Packed' : details.mood,
    leaveHotel: tokyo, leaveFrom: tokyo.name, leaveAt: '09:00', selectedListIds: listIds, days, unusedPlaceIds, source: opts.source || 'saved' };
}

/* ---------------- published plans (sample data: creators, counts and dates are made up) ---------------- */
const CREATORS = {   // sample creators; avatars are the supplied profile pictures (site/avatars)
  aiko: { name: 'Aiko Mori', handle: '@aikotravels', followers: 48200, initials: 'AM', color: '#C5221F', avatar: 'avatars/profile-7.jpg',
    bio: 'Seasonal Japan, one garden at a time.', been: { Japan: ['Tokyo', 'Kyoto', 'Nara', 'Hokkaido'], Taiwan: ['Taipei'], 'South Korea': ['Seoul'], Italy: ['Rome', 'Florence'] } },
  kenji: { name: 'Kenji Tanaka', handle: '@slowjapan', followers: 21900, initials: 'KT', color: '#188038', avatar: 'avatars/profile-4.jpg',
    bio: 'Fewer stops, longer stays.', been: { Japan: ['Kyoto', 'Mt Fuji', 'Kanazawa', 'Hakone'], Portugal: ['Lisbon', 'Porto'], Norway: ['Bergen'] } },
  mei: { name: 'Mei Lin', handle: '@meieats', followers: 96400, initials: 'ML', color: '#E37400', avatar: 'avatars/profile-2.jpg',
    bio: 'Night markets and the stalls locals queue for.', been: { 'South Korea': ['Seoul', 'Busan'], Taiwan: ['Taipei', 'Tainan'], Thailand: ['Bangkok', 'Chiang Mai'], Japan: ['Osaka'] } },
  hana: { name: 'Hana & Joon', handle: '@seoulsteps', followers: 33100, initials: 'HJ', color: '#9334E6', avatar: 'avatars/profile-6.jpg',
    bio: 'Two Seoulites showing friends around.', been: { 'South Korea': ['Seoul', 'Gyeongju', 'Jeju'], Japan: ['Tokyo', 'Fukuoka'], Vietnam: ['Hanoi'] } },
  wayan: { name: 'Wayan Putra', handle: '@islandwayan', followers: 15700, initials: 'WP', color: '#00ABC0', avatar: 'avatars/profile-1.jpg',
    bio: 'Born in Ubud. Boats, beaches and back roads.', been: { Indonesia: ['Bali', 'Lombok', 'Komodo'], Australia: ['Perth'], Singapore: ['Singapore'] } },
  ingrid: { name: 'Ingrid Berg', handle: '@fjordlines', followers: 27400, initials: 'IB', color: '#1A73E8', avatar: 'avatars/profile-3.jpg',
    bio: 'Ferries, waterfalls and very long summer days.', been: { Norway: ['Geiranger', 'Bergen', 'Lofoten', 'Tromsø'], Iceland: ['Reykjavík'], Japan: ['Tokyo', 'Kyoto'] } },
  okada: { name: 'The Okadas', handle: '@okadafamily', followers: 41800, initials: 'OF', color: '#E8710A', avatar: 'avatars/profile-5.jpg',
    bio: 'Travelling with a six-year-old: naps included.', been: { Japan: ['Tokyo', 'Osaka', 'Okinawa'], Singapore: ['Singapore'], Australia: ['Sydney', 'Melbourne'] } },
  sora: { name: 'Sora Hayashi', handle: '@sorahikes', followers: 18300, initials: 'SH', color: '#188038', avatar: 'avatars/profile-8.jpg',
    bio: 'Trails, huts and early starts.', been: { Japan: ['Japan Alps', 'Mt Fuji', 'Yakushima'], Nepal: ['Pokhara'], Switzerland: ['Zermatt', 'Grindelwald'] } },
  nina: { name: 'Nina & Theo', handle: '@twoandaway', followers: 57600, initials: 'NT', color: '#D93025', avatar: 'avatars/profile-9.jpg',
    bio: 'Slow mornings, sunsets, one bag each.', been: { Japan: ['Tokyo', 'Kyoto'], Indonesia: ['Bali'], Greece: ['Santorini', 'Athens'], France: ['Paris', 'Nice'], Norway: ['Geiranger'] } },
  daniel: { name: 'Daniel Lim', handle: '@danieleats', followers: 88900, initials: 'DL', color: '#E37400', avatar: 'avatars/profile-10.jpg',
    bio: 'I plan trips around lunch.', been: { Japan: ['Tokyo', 'Osaka', 'Fukuoka'], Singapore: ['Singapore'], Malaysia: ['Penang', 'Kuala Lumpur'], 'South Korea': ['Seoul'] } },
  me: { name: 'You', handle: '@freddy.travels', followers: 0, initials: 'Y', color: '#1A73E8', me: true, avatar: 'avatars/freddy.jpg',
    bio: 'I love to travel and explore new cultures, one city at a time.', been: { Japan: ['Tokyo', 'Kyoto'] } },
  editorial: { name: 'Google Plans Editorial', handle: '@googleplans', followers: 210000, initials: 'G', color: '#00897B',
    bio: 'Classic routes, checked every season.', been: { Japan: ['Tokyo', 'Kyoto', 'Osaka', 'Hiroshima'], 'South Korea': ['Seoul', 'Busan'], France: ['Paris'], Italy: ['Rome'] } },
};
const PUBLISHED = [
  { id: 'pub-autumn', title: 'Autumn leaves in Tokyo & Kyoto', creator: 'aiko', country: 'Japan', cities: ['Tokyo', 'Kyoto'], cover: 'covers/tokyo-autumn.jpg', mood: 'Balanced',
    tags: ['Autumn', 'Gardens', 'Temples'], likes: 18400, saves: 9200, published: '2026-09-02', updated: '2026-11-05',
    days: [['ueno', 'sensoji', 'skytree'], ['maps-shinjuku', 'meiji', 'shibuya'], ['kiyomizu', 'maps-kodaiji', 'gion'], ['arashiyama', 'tenryuji', 'kinkakuji', 'ryoanji'], ['fushimi', 'ginkakuji', 'maps-philosopher']] },
  { id: 'pub-golden', title: 'Golden route: Tokyo → Kyoto', creator: 'editorial', country: 'Japan', cities: ['Tokyo', 'Kyoto'], cover: 'photos/sensoji.jpg', mood: 'Balanced',
    tags: ['Classic', 'First trip'], likes: 26100, saves: 21900, published: '2026-03-14', updated: '2026-10-28',
    days: [['sensoji', 'skytree', 'ueno', 'ameyoko'], ['meiji', 'maps-takeshita', 'shibuya', 'ichiran'], ['tsukiji', 'maps-hamarikyu', 'teamlab'],
      ['fushimi', 'kiyomizu', 'gion', 'nishiki'], ['arashiyama', 'tenryuji', 'ryoanji', 'kinkakuji']] },
  { id: 'pub-tokyo', title: 'Tokyo for first-timers', creator: 'aiko', country: 'Japan', cities: ['Tokyo'], cover: 'photos/shibuya.jpg', mood: 'Balanced',
    tags: ['City', 'Culture'], likes: 12900, saves: 12400, published: '2026-05-21', updated: '2026-09-30',
    days: [['sensoji', 'skytree', 'ueno'], ['meiji', 'maps-takeshita', 'shibuya', 'ichiran'], ['tsukiji', 'teamlab', 'maps-odaiba']] },
  { id: 'pub-kyoto', title: 'Slow Kyoto, two days', creator: 'kenji', country: 'Japan', cities: ['Kyoto'], cover: 'photos/kiyomizu.jpg', mood: 'Relaxed',
    tags: ['Temples', 'Slow travel'], likes: 8800, saves: 8100, published: '2026-07-11', updated: '2026-11-02',
    days: [['kiyomizu', 'maps-kodaiji', 'gion'], ['arashiyama', 'tenryuji', 'kinkakuji']] },
  { id: 'pub-food', title: 'Eat your way through Tokyo', creator: 'daniel', country: 'Japan', cities: ['Tokyo'], cover: 'photos/tsukiji.jpg', mood: 'Packed',
    tags: ['Food', 'Markets'], likes: 15300, saves: 5300, published: '2026-10-19', updated: '2026-10-19',
    days: [['tsukiji', 'maps-tempura-kondo', 'maps-ginza-six', 'ameyoko', 'omoide'], ['maps-afuri', 'ichiran', 'maps-fuglen', 'maps-uobei']] },
  { id: 'pub-kids', title: 'Tokyo with kids', creator: 'okada', country: 'Japan', cities: ['Tokyo'], cover: 'photos/teamlab.jpg', mood: 'Relaxed',
    tags: ['Family', 'Rainy-day ideas'], likes: 10400, saves: 11900, published: '2026-08-03', updated: '2026-11-08',
    days: [['ueno', 'maps-tokyo-museum', 'ameyoko'], ['teamlab', 'maps-odaiba'], ['skytree', 'sensoji', 'maps-sumida']] },
  { id: 'pub-romantic', title: 'Kyoto evenings & Tokyo nights', creator: 'nina', country: 'Japan', cities: ['Kyoto', 'Tokyo'], cover: 'photos/arashiyama.jpg', mood: 'Relaxed',
    tags: ['Couples', 'Evenings'], likes: 16800, saves: 7900, published: '2026-10-25', updated: '2026-11-09',
    days: [['arashiyama', 'tenryuji', 'maps-pontocho'], ['kiyomizu', 'maps-yasaka', 'gion'], ['maps-shibuya-sky', 'shibuya', 'omoide']] },
  // v1.29 (demo): a first-time user has published nothing yet (the two sample plans by you are gone)
  // Previews only: this prototype has map data for Tokyo, Kyoto, Seoul and Bali
  { id: 'pub-fuji', title: 'Fuji & cherry blossoms weekend', creator: 'kenji', country: 'Japan', cities: ['Mt Fuji'], cover: 'covers/fuji-chureito-spring.jpg', mood: 'Relaxed',
    tags: ['Spring', 'Cherry blossoms'], likes: 22700, saves: 14600, published: '2026-02-10', updated: '2026-04-02', preview: true,
    previewDays: [['Chureito Pagoda', 'Arakurayama Sengen Park', 'Lake Kawaguchiko'], ['Oishi Park', 'Fuji-Q Highland', 'Oshino Hakkai']] },
  { id: 'pub-alps', title: 'Japan Alps hiking: Kamikochi', creator: 'sora', country: 'Japan', cities: ['Japan Alps'], cover: 'covers/japan-alps-kamikochi.jpg', mood: 'Packed',
    tags: ['Hiking', 'Summer'], likes: 6900, saves: 4100, published: '2026-06-01', updated: '2026-08-21', preview: true,
    previewDays: [['Kappa Bridge', 'Taisho Pond', 'Myojin Pond'], ['Tokusawa', 'Yokoo', 'Karasawa Hut']] },
  { id: 'pub-seoul', title: 'Seoul palaces in spring', creator: 'hana', country: 'South Korea', cities: ['Seoul'], cover: 'covers/seoul-palace-spring.jpg', mood: 'Balanced',
    tags: ['Spring', 'History'], likes: 11200, saves: 7400, published: '2026-03-03', updated: '2026-10-12',
    days: [['gyeongbokgung', 'bukchon', 'insadong'], ['changdeokgung', 'ikseondong', 'namsan-tower']] },
  { id: 'pub-seoul-food', title: 'Seoul street food crawl', creator: 'mei', country: 'South Korea', cities: ['Seoul'], cover: 'covers/seoul-market.jpg', mood: 'Packed',
    tags: ['Food', 'Night markets'], likes: 19800, saves: 10200, published: '2026-08-15', updated: '2026-11-07',
    days: [['tongin', 'gwangjang', 'ddp', 'myeongdong']] },
  // v1.24: more Seoul plans (usable: built from the bundled Seoul places)
  { id: 'pub-seoul-weekend', title: 'Seoul weekend: hanok, markets & Hongdae', creator: 'daniel', country: 'South Korea', cities: ['Seoul'], cover: 'photos/bukchon.jpg', mood: 'Balanced',
    tags: ['Weekend', 'Markets', 'Nightlife'], likes: 9400, saves: 6800, published: '2026-09-18', updated: '2026-11-10',
    days: [['gyeongbokgung', 'tongin', 'bukchon', 'ikseondong'], ['namdaemun', 'namsan-tower', 'myeongdong'], ['changdeokgung', 'insadong', 'hongdae']] },
  // 5-day Seoul example in Explore
  { id: 'pub-seoul-5days', title: 'Seoul in 5 days: palaces, markets & views', creator: 'hana', country: 'South Korea', cities: ['Seoul'], cover: 'photos/gyeongbokgung.jpg', mood: 'Balanced',
    tags: ['First time', 'History', 'Food'], likes: 21400, saves: 15800, published: '2026-07-04', updated: '2026-11-14',
    days: [['gyeongbokgung', 'bukchon', 'insadong'], ['changdeokgung', 'ikseondong', 'gwangjang'], ['namdaemun', 'namsan-tower', 'myeongdong'], ['ddp', 'bongeunsa', 'lotte-tower'], ['tongin', 'hongdae']] },
  { id: 'pub-seoul-gangnam', title: 'Gangnam & Jamsil: towers and temples', creator: 'hana', country: 'South Korea', cities: ['Seoul'], cover: 'photos/lotte-tower.jpg', mood: 'Relaxed',
    tags: ['Views', 'Modern Seoul'], likes: 7100, saves: 4300, published: '2026-10-08', updated: '2026-11-12',
    days: [['bongeunsa', 'lotte-tower'], ['ddp', 'gwangjang']] },
  { id: 'pub-bali', title: 'Nusa Penida day trip from Bali', creator: 'wayan', country: 'Indonesia', cities: ['Bali'], cover: 'covers/bali-nusa-penida.jpg', mood: 'Packed',
    tags: ['Beaches', 'Viewpoints'], likes: 31500, saves: 17800, published: '2026-04-18', updated: '2026-09-09', preview: true,
    previewDays: [['Kelingking Beach', 'Broken Beach', 'Angel’s Billabong', 'Crystal Bay']] },
  // v1.24: more Bali plans (usable since v1.25); covers from Wikimedia Commons
  { id: 'pub-bali-ubud', title: 'Ubud rice terraces & water temples', creator: 'wayan', country: 'Indonesia', cities: ['Bali'], cover: 'covers/bali-ubud-terraces.jpg', mood: 'Relaxed',
    tags: ['Rice terraces', 'Temples'], likes: 24300, saves: 15100, published: '2026-06-22', updated: '2026-10-30',
    coverCredit: ['Philip Nalangan', 'CC BY 4.0', 'https://commons.wikimedia.org/wiki/File:Tegallalang_Rice_Terraces_Bali.jpg'],
    days: [['tegallalang', 'tirta-empul', 'gunung-kawi'], ['monkey-forest', 'ubud-palace', 'ubud-market', 'campuhan']] },
  { id: 'pub-bali-south', title: 'Bali sunsets: Tanah Lot to Uluwatu', creator: 'nina', country: 'Indonesia', cities: ['Bali'], cover: 'covers/bali-uluwatu.jpg', mood: 'Balanced',
    tags: ['Sunsets', 'Beaches', 'Couples'], likes: 13700, saves: 8600, published: '2026-07-30', updated: '2026-11-04',
    coverCredit: ['Jakub Hałun', 'CC BY-SA 4.0', 'https://commons.wikimedia.org/wiki/File:Luhur_Uluwatu_Temple,_Bali,_20220826_0953_1016.jpg'],
    days: [['echo-beach', 'tanah-lot'], ['gwk', 'padang-padang', 'uluwatu', 'jimbaran-seafood']] },
  { id: 'pub-norway', title: 'Norway fjords by ferry', creator: 'ingrid', country: 'Norway', cities: ['Geiranger'], cover: 'covers/norway-geiranger.jpg', mood: 'Relaxed',
    tags: ['Nature', 'Ferries'], likes: 9600, saves: 6300, published: '2026-05-30', updated: '2026-07-14', preview: true,
    previewDays: [['Geirangerfjord ferry', 'Seven Sisters waterfall', 'Ørnesvingen viewpoint'], ['Dalsnibba Skywalk', 'Flydalsjuvet']] },
];

/* ---------------- small UI helpers built from the app's own components ---------------- */
const Icon = (name, size) => h(FX().x, { name, size });
const Minus = () => h('svg', { className: 'icon', viewBox: '0 0 24 24', width: 21, height: 21, 'aria-hidden': 'true' }, h('path', { d: 'M5 12h14' }));
function toast(msg) {
  const host = document.querySelector('.web-app'); if (!host) return;
  const el = document.createElement('div'); el.className = 'map-snackbar'; el.setAttribute('role', 'status'); el.innerHTML = `<span></span>`;
  el.firstChild.textContent = msg; host.appendChild(el); setTimeout(() => el.remove(), 3000);
}

/* New plan: choose how to start */
function Start({ onOwn, onPublished, onBack, onClose }) {
  const { k: Panel, b: Header } = FX();
  return h(Panel, null,
    h(Header, { title: 'New plan', onBack, onClose }), h(CoachTour, { id: 'start' }),
    h('div', { className: 'panel-scroll' },
      h('div', { className: 'panel-intro' }, h('div', { className: 'title' }, 'How do you want to start?'), h('p', null, 'You’ll get a full day-by-day plan straight away. Dates, hotels and start times can be changed after.')),
      h('div', { className: 'gp-option-list' },
        [[onOwn, 'saved', 'Plan from my saved lists', 'Pick your lists, the number of days and your pace', 'blue'],
          [onPublished, 'people', 'Start from a published plan', 'Use a plan other travellers made, then adjust it', 'green']].map(([fn, icon, t, sub, tone]) =>
          h('button', { key: t, type: 'button', className: `gp-option gp-tone-${tone}`, onClick: fn },
            h('span', { className: 'gp-option-icon' }, icon === 'people' ? IconPeople(20) : Icon(icon, 20)),
            h('span', { className: 'gp-draft-copy' }, h('b', null, t), h('small', null, sub)),
            h('span', { className: 'gp-option-chev', 'aria-hidden': 'true' }, '›'))))));
}

/* Published plans: pick a country and city, sort, then open a plan to preview and use it */
const DAY_COLORS = ['#D93025', '#E37400', '#188038', '#9334E6', '#C5221F', '#00ABC0', '#E8710A'];   // the app's day colours (P)
const shortDate = (d) => new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${d}T00:00:00`));
const HEART = '<path d="M12 20s-7-4.4-9.2-8.5C1.3 8.6 3 5 6.4 5c2 0 3.4 1.1 4.1 2.3h3C14.2 6.1 15.6 5 17.6 5 21 5 22.7 8.6 21.2 11.5 19 15.6 12 20 12 20Z"/>';
const SVGI = (d, s = 14) => h('svg', { className: 'icon', viewBox: '0 0 24 24', width: s, height: s, 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: d } });
/* v1.5 · popularity, shares and the creator's totals (all sample data) */
const shares = (pl) => Math.round(pl.saves * (0.22 + hash(pl.id) * 0.18));
const plansBy = (id) => PUBLISHED.filter((pl) => pl.creator === id);
function creatorTotals(id) {
  const ps = plansBy(id);
  return { plans: ps.length, likes: ps.reduce((a, pl) => a + pl.likes, 0), saves: ps.reduce((a, pl) => a + pl.saves, 0), shares: ps.reduce((a, pl) => a + shares(pl), 0) };
}
// Countries and cities ranked by how often their plans are saved
function ranked(plans, key) {
  const m = new Map();
  plans.forEach((pl) => (key === 'country' ? [pl.country] : pl.cities).forEach((k) => {
    const r = m.get(k) || { name: k, saves: 0, plans: 0 }; r.saves += pl.saves; r.plans += 1; m.set(k, r);
  }));
  return [...m.values()].sort((a, b) => b.saves - a.saves);
}
// Places creators have been to, for the "More" list (no plans yet)
function travelled(country) {
  const m = new Map();
  Object.entries(CREATORS).forEach(([id, c]) => Object.entries(c.been).forEach(([co, cities]) => {
    if (country && co !== country) return;
    (country ? cities : [co]).forEach((k) => { const r = m.get(k) || { name: k, saves: 0, plans: 0, travellers: [] }; if (!r.travellers.includes(id)) r.travellers.push(id); m.set(k, r); });
  }));
  return m;
}
function withTravelled(rankedList, country) {
  const known = new Set(rankedList.map((x) => x.name));
  const t = travelled(country);
  rankedList.forEach((x) => { x.travellers = t.get(x.name)?.travellers || []; });
  const extra = [...t.values()].filter((x) => !known.has(x.name)).sort((a, b) => b.travellers.length - a.travellers.length || a.name.localeCompare(b.name));
  return [...rankedList, ...extra];
}
const PIN = '<path d="M12 21s-6.5-6-6.5-11A6.5 6.5 0 0 1 18.5 10c0 5-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>';
const ROUTE = '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>';
const SHARE = '<path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6"/>';
const BOOKMARK = '<path d="M7 4h10v16l-5-3-5 3Z"/>';

function Avatar({ id, size = 30 }) {
  const c = CREATORS[id];
  return h('span', { className: 'gp-avatar', style: { background: c.color, width: size, height: size, fontSize: Math.round(size * 0.36) } },
    c.avatar ? h('img', { src: c.avatar, alt: '' }) : c.me ? h('svg', { viewBox: '0 0 24 24', width: '62%', height: '62%', 'aria-hidden': 'true', fill: 'currentColor' },
      h('circle', { cx: 12, cy: 8, r: 4.2 }), h('path', { d: 'M3.5 21c.8-4.4 4.3-7 8.5-7s7.7 2.6 8.5 7Z' })) : c.initials);
}
function CreatorRow({ id, follow, onFollow, onOpen }) {
  const c = CREATORS[id];
  const body = [h(Avatar, { key: 'a', id }),
    h('span', { key: 'c', className: 'gp-creator-copy' }, h('b', null, c.name), h('small', null, `${c.handle} · ${fmtCount(c.followers + (follow ? 1 : 0))} followers`))];
  return h('div', { className: 'gp-creator' },
    onOpen ? h('button', { type: 'button', className: 'gp-creator-link', 'aria-label': `See ${c.name}'s profile`, onClick: (e) => { e.stopPropagation(); onOpen(id); } },
      ...body, h('span', { className: 'gp-creator-chev', 'aria-hidden': 'true' }, '›')) : body,
    onFollow && h('button', { type: 'button', className: `action-button ${follow ? 'outline' : 'soft'} gp-follow`, onClick: (e) => { e.stopPropagation(); onFollow(); } }, follow ? 'Following' : 'Follow'));
}
function Stats({ pl }) {
  return h('span', { className: 'gp-stats' }, h('span', null, SVGI(HEART), fmtCount(pl.likes)), h('span', null, SVGI(BOOKMARK), fmtCount(pl.saves)),
    h('span', null, SVGI(SHARE), fmtCount(shares(pl))), h('span', null, `Updated ${shortDate(pl.updated)}`));
}
/* ---------- v1.17 · social: follow creators, like / save / share plans (Figma "Like", "Save", "Share mini") ---------- */
const SOCIAL = { follows: new Set(), liked: new Set(), saved: new Set(), shared: new Map() };   // v1.29 (demo): a first-time user follows no one yet
const socialSubs = new Set();
const socialBump = () => socialSubs.forEach((f) => f());
function useSocial() { const [, bump] = React.useState(0); React.useEffect(() => { const f = () => bump((x) => x + 1); socialSubs.add(f); return () => socialSubs.delete(f); }, []); }
const followsObj = () => Object.fromEntries([...SOCIAL.follows].map((id) => [id, true]));
function toggleFollowGlobal(id) { if (SOCIAL.follows.has(id)) SOCIAL.follows.delete(id); else SOCIAL.follows.add(id); toast(SOCIAL.follows.has(id) ? `Following ${CREATORS[id].name}` : `Unfollowed ${CREATORS[id].name}`); socialBump(); }
const planViews = (pl) => Math.round((pl.saves * 7.5 + 900 * hash(`pv:${pl.id}`)) / 10) * 10;
const planLink = (pl) => `https://example.com/plans/${pl.id}`;
function sharePlan(pl) {
  SOCIAL.shared.set(pl.id, (SOCIAL.shared.get(pl.id) || 0) + 1); socialBump();
  const url = planLink(pl);
  try { navigator.clipboard && navigator.clipboard.writeText(url); } catch (e) { /* clipboard blocked */ }
  toast(`Link to "${pl.title}" copied`);
}
function countShare(pl) { SOCIAL.shared.set(pl.id, (SOCIAL.shared.get(pl.id) || 0) + 1); socialBump(); }
let planShareRoot = null;
function openPlanShare(pl) {
  if (!planShareRoot) { const el = document.createElement('div'); el.id = 'gp-plan-share'; document.body.appendChild(el); planShareRoot = ReactDOM.createRoot(el); }
  planShareRoot.render(pl ? h(PlanShareSheet, { key: `${pl.id}-${Date.now()}`, pl, onClose: () => openPlanShare(null) }) : null);
}
function PlanShareSheet({ pl, onClose }) {
  useSocial();
  const [sent, setSent] = React.useState({});
  const [copied, setCopied] = React.useState(false);
  const [q, setQ] = React.useState('');
  React.useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const people = [...SOCIAL.follows].filter((id) => id !== pl.creator && (!q.trim() || CREATORS[id].name.toLowerCase().includes(q.trim().toLowerCase())));
  const send = (id) => { setSent((x) => ({ ...x, [id]: true })); countShare(pl); toast(`Sent "${pl.title}" to ${CREATORS[id].name}`); };
  const copy = () => { try { navigator.clipboard && navigator.clipboard.writeText(planLink(pl)); } catch (e) { /* clipboard blocked */ } if (!copied) countShare(pl); setCopied(true); toast('Link copied'); };
  const c = CREATORS[pl.creator];
  return h('div', { className: 'gp-modal', role: 'presentation', onClick: onClose },
    h('div', { className: 'gp-share gp-plan-share', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Share ${pl.title}`, onClick: (e) => e.stopPropagation() },
      h('div', { className: 'gp-gf-top' }, h('b', null, 'Share plan'), h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Close', onClick: onClose }, Icon('close', 20))),
      h('div', { className: 'gp-ps-plan' }, h('img', { src: pl.cover, alt: '' }),
        h('span', null, h('b', null, pl.title), h('small', null, `${c ? c.name : 'You'} · ${pl.cities.join(' & ')}`))),
      h('div', { className: 'list-label' }, `SEND TO PEOPLE YOU FOLLOW · ${[...SOCIAL.follows].filter((id) => id !== pl.creator).length}`),
      SOCIAL.follows.size > 3 && h('input', { className: 'gp-more-search', type: 'search', placeholder: 'Search people you follow', value: q, onChange: (e) => setQ(e.target.value), 'aria-label': 'Search people you follow' }),
      people.length ? h('div', { className: 'gp-ps-people' }, people.map((id) => h('div', { key: id, className: 'gp-ps-person' },
        h(Avatar, { id, size: 36 }), h('span', null, h('b', null, CREATORS[id].name), h('small', null, CREATORS[id].handle)),
        h('button', { type: 'button', className: `gp-todo-btn ${sent[id] ? 'quiet gp-ps-sent' : ''}`, disabled: !!sent[id], onClick: () => send(id) }, sent[id] ? h(React.Fragment, null, SVGI(TICK, 14), 'Sent') : 'Send'))))
        : h('small', { className: 'gp-ps-empty' }, SOCIAL.follows.size ? 'No one matches that name.' : 'Follow creators in Explore to send plans to them.'),
      h('div', { className: 'list-label' }, 'OR COPY THE LINK'),
      h('div', { className: 'gp-ps-link' }, h('span', { className: 'gp-link-icon' }, SVGI('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 18)),
        h('input', { type: 'text', readOnly: true, value: planLink(pl), 'aria-label': 'Plan link', onFocus: (e) => e.target.select() }),
        h('button', { type: 'button', className: 'action-button soft', onClick: copy }, copied ? 'Copied' : 'Copy link')),
      h('small', { className: 'gp-share-note' }, 'Prototype: people are sample creators and nothing is sent.')));
}
// Figma "Like": outline → burst → filled
function LikeIcon({ on, pop }) {
  return h('svg', { className: `gp-ic-like ${on ? 'on' : ''} ${pop ? 'pop' : ''}`, viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true', overflow: 'visible' },
    h('g', { transform: 'translate(2 2.8)' },
    h('path', { className: 'gp-like-out', d: 'M14.5 0.9C17.08 0.9 19.1 2.92 19.1 5.5C19.1 7.09 18.39 8.61 16.96 10.36C15.52 12.13 13.44 14.02 10.85 16.37L10 17.13L9.16 16.36C6.56 14.01 4.48 12.12 3.04 10.36C1.61 8.61 0.9 7.09 0.9 5.5C0.9 2.92 2.92 0.9 5.5 0.9C6.97 0.9 8.39 1.59 9.31 2.67C9.49 2.87 9.74 2.99 10 2.99C10.26 2.99 10.51 2.87 10.69 2.67C11.61 1.59 13.03 0.9 14.5 0.9Z', fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    h('path', { className: 'gp-like-fill', d: 'M10 18.35L8.55 17.03C3.4 12.36 0 9.28 0 5.5C0 2.42 2.42 0 5.5 0C7.24 0 8.91 0.81 10 2.09C11.09 0.81 12.76 0 14.5 0C17.58 0 20 2.42 20 5.5C20 9.28 16.6 12.36 11.45 17.04L10 18.35Z' })),
    [[12, 0.5], [21.5, 4], [23.5, 13], [0.5, 13], [2.5, 4], [12, 23.5]].map(([cx, cy], k) => h('circle', { key: k, className: 'gp-like-spark', cx, cy, r: k % 2 ? 0.9 : 1.25, style: { '--dx': `${(cx - 12) * 0.35}px`, '--dy': `${(cy - 12) * 0.35}px` } })));
}
// Figma "Save": outline → filled teal
function SaveIcon({ on }) {
  return h('svg', { className: `gp-ic-save ${on ? 'on' : ''}`, viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true' },
    h('g', { transform: 'translate(5 3)' },
    h('path', { className: 'gp-save-out', d: 'M2 0.9H12C12.6 0.9 13.1 1.4 13.1 2V16.63L7.35 14.17C7.16 14.09 6.94 14.08 6.73 14.14L6.65 14.17L0.9 16.63V2C0.9 1.4 1.4 0.9 2 0.9Z', fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    h('path', { className: 'gp-save-fill', d: 'M12 0H2C0.9 0 0 0.9 0 2V18L7 15L14 18V2C14 0.9 13.1 0 12 0Z' })));
}
// Figma "Share mini": the arrow launches out of the tray and returns
function ShareMiniIcon({ go, shared }) {
  return h('svg', { className: `gp-ic-share ${go ? 'launch' : ''} ${shared ? 'shared' : ''}`, viewBox: '0 0 24 24', width: 24, height: 24, 'aria-hidden': 'true', fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
    h('g', { transform: 'translate(2.1 14.2)' }, h('path', { d: 'M0.9 0.9V6.9H18.9V0.9' })),
    h('g', { transform: 'translate(6.1 1.2)' }, h('path', { className: 'gp-share-arrow', d: 'M5.9 13.9V0.9M10.9 5.9L5.9 0.9L0.9 5.9' })));
}
function SocialActions({ pl, size }) {
  useSocial();
  const [pop, setPop] = React.useState(0);
  const [go, setGo] = React.useState(0);
  const liked = SOCIAL.liked.has(pl.id); const saved = SOCIAL.saved.has(pl.id);
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const like = () => { if (liked) SOCIAL.liked.delete(pl.id); else { SOCIAL.liked.add(pl.id); setPop((x) => x + 1); } socialBump(); };
  const save = () => { if (saved) SOCIAL.saved.delete(pl.id); else SOCIAL.saved.add(pl.id); toast(saved ? 'Removed from your saved plans' : `Saved "${pl.title}"`); socialBump(); };
  const share = () => { setGo((x) => x + 1); setTimeout(() => openPlanShare(pl), 420); };
  const n = (base, extra) => fmtCount(base + extra);
  return h('div', { className: `gp-social ${size === 'lg' ? 'lg' : ''}`, onClick: (e) => e.stopPropagation() },
    h('button', { type: 'button', className: `gp-act like ${liked ? 'on' : ''}`, 'aria-pressed': liked, 'aria-label': liked ? 'Unlike' : 'Like', onClick: stop(like) },
      h(LikeIcon, { key: `l${pop}`, on: liked, pop: pop > 0 && liked }), h('span', null, n(pl.likes, liked ? 1 : 0))),
    pl.creator !== 'me' && h('button', { type: 'button', className: `gp-act save ${saved ? 'on' : ''}`, 'aria-pressed': saved, 'aria-label': saved ? 'Remove from saved' : 'Save', onClick: stop(save) },
      h(SaveIcon, { on: saved }), h('span', null, n(pl.saves, saved ? 1 : 0))),
    h('button', { type: 'button', className: 'gp-act share', 'aria-label': 'Share', onClick: stop(share) },
      h(ShareMiniIcon, { key: `s${go}`, go: go > 0, shared: SOCIAL.shared.has(pl.id) }), h('span', null, n(shares(pl), SOCIAL.shared.get(pl.id) || 0))));
}
const ViewsPill = ({ pl }) => h('span', { className: 'gp-views-pill', title: 'Views this month (simulated)' }, SVGI(EYE, 15), `${fmtCount(planViews(pl))} views`);
// "Multi-city" tag plus one tag per city
function CityTags({ pl }) {
  const multi = pl.cities.length > 1;
  return h('div', { className: 'gp-city-tags' },
    multi && h('span', { className: 'chip gp-multi' }, SVGI(ROUTE, 13), `Multi-city · ${pl.cities.length} cities`),
    pl.cities.map((c) => h('span', { key: c, className: 'chip' }, SVGI(PIN, 12), c)));
}
// Popular options as chips; "More" opens a searchable list of the rest
function PopularFilter({ label, items, value, onChange, all, top = 3 }) {
  const [more, setMore] = React.useState(false);
  const [q, setQ] = React.useState('');
  const shown = items.slice(0, top);
  const picked = value && !shown.some((x) => x.name === value) ? items.find((x) => x.name === value) : null;
  const rest = items.slice(top).filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase()));
  const chip = (x) => h('button', { type: 'button', key: x.name, className: value === x.name ? 'active' : '', 'aria-pressed': value === x.name,
    onClick: () => { onChange(x.name); setMore(false); setQ(''); } }, x.name);
  return h(React.Fragment, null,
    h('div', { className: 'list-label' }, label),
    h('div', { className: 'jump-bar gp-filter' },
      all && h('button', { type: 'button', className: value === null ? 'active' : '', 'aria-pressed': value === null, onClick: () => onChange(null) }, all),
      shown.map(chip), picked && chip(picked),
      items.length > top && h('button', { type: 'button', className: `gp-more ${more ? 'open' : ''}`, 'aria-expanded': more, onClick: () => setMore(!more) },
        more ? 'Less' : `More (${items.length - top})`, h('span', { 'aria-hidden': 'true' }, more ? ' ▴' : ' ▾'))),
    more && h('div', { className: 'gp-more-panel' },
      items.length - top > 5 && h('input', { className: 'gp-more-search', type: 'search', placeholder: `Search ${label.toLowerCase()}`, value: q, onChange: (e) => setQ(e.target.value), 'aria-label': `Search ${label.toLowerCase()}` }),
      rest.length ? rest.map((x) => h('button', { type: 'button', key: x.name, className: `gp-more-row ${value === x.name ? 'active' : ''}`, onClick: () => { onChange(x.name); setMore(false); setQ(''); } },
        h('span', null, x.name), h('small', null, x.plans ? `${x.plans} ${x.plans === 1 ? 'plan' : 'plans'} · ${fmtCount(x.saves)} saves` : `No plans yet · ${x.travellers.length} ${x.travellers.length === 1 ? 'creator has' : 'creators have'} been`))) : h('small', { className: 'gp-more-empty' }, 'No matches')));
}
function PlanCard({ pl, follows, onOpen, onCreator }) {
  const n = (pl.preview ? pl.previewDays : pl.days).length;
  return h('div', { className: 'existing-plan', role: 'button', tabIndex: 0, onClick: () => onOpen(pl.id), onKeyDown: (e) => e.key === 'Enter' && onOpen(pl.id) },
    h('div', { className: 'existing-plan-map' }, h('img', { src: pl.cover, alt: '' }), h('span', null, `${n} ${n === 1 ? 'day' : 'days'}`), h(ViewsPill, { pl })),
    h('div', { className: 'existing-plan-copy' },
      h('div', null, h('b', null, pl.title)),
      h('small', null, `${pl.country} · ${pl.mood}${pl.preview ? ' · Preview' : ''}`),
      h(CityTags, { pl }),
      onCreator && h(CreatorRow, { id: pl.creator, follow: follows[pl.creator], onOpen: onCreator }),
      h('div', { className: 'gp-card-foot' }, h(SocialActions, { pl }), h('span', { className: 'gp-view-pill', 'aria-hidden': 'true' }, 'View'))));
}
function Profile({ id, follow, onFollow, onBack, onClose, onOpenPlan, follows }) {
  const { k: Panel, b: Header } = FX();
  const c = CREATORS[id]; const t = creatorTotals(id);
  const countries = Object.entries(c.been);
  const planCities = new Set(plansBy(id).flatMap((pl) => pl.cities));
  const stat = (n, l, icon) => h('div', { className: 'gp-profile-stat' }, h('b', null, icon && SVGI(icon, 13), fmtCount(n)), h('small', null, l));
  return h(Panel, { wide: true },
    h(Header, { title: c.name, step: c.handle, onBack, onClose }),
    h('div', { className: 'panel-scroll' },
      h('div', { className: 'gp-profile-head' }, h(Avatar, { id, size: 72 }),
        h('div', null, h('b', null, c.name), h('small', null, c.handle), h('p', null, c.bio)),
        h('button', { type: 'button', className: `action-button ${follow ? 'outline' : 'soft'} gp-follow`, onClick: onFollow }, follow ? 'Following' : 'Follow')),
      h('div', { className: 'gp-profile-stats' },
        stat(c.followers + (follow ? 1 : 0), 'Followers'), stat(t.likes, 'Likes', HEART), stat(t.saves, 'Saves', BOOKMARK), stat(t.shares, 'Shares', SHARE)),
      h('div', { className: 'gp-pub-count' }, h('span', null, `Totals across ${t.plans} published ${t.plans === 1 ? 'plan' : 'plans'}`), h('span', { className: 'gp-sim' }, 'Sample data')),
      h('div', { className: 'list-label' }, `WHERE THEY'VE TRAVELLED · ${countries.length} COUNTRIES`),
      h('div', { className: 'gp-been' }, countries.map(([country, cities]) => h('div', { key: country, className: 'gp-been-row' },
        h('b', null, SVGI(PIN, 14), country),
        h('div', { className: 'gp-city-tags' }, cities.map((ct) => h('span', { key: ct, className: `chip ${planCities.has(ct) ? 'gp-has-plan' : ''}`, title: planCities.has(ct) ? 'Has a published plan' : undefined }, ct)))))),
      h('small', { className: 'gp-been-note' }, 'Highlighted cities have a published plan.'),
      h('div', { className: 'list-label' }, `PLANS BY ${c.name.toUpperCase()}`),
      h('div', { className: 'plans-list' }, plansBy(id).sort((a, b) => b.saves - a.saves).map((pl) => h(PlanCard, { key: pl.id, pl, follows, onOpen: onOpenPlan })))));
}
/* ---------- v1.19 · gallery beside a creator's plan: each day's caption, then its places as a photo grid ---------- */
const GALLERY_ICON = '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><circle cx="9" cy="9" r="1.8"/><path d="M20.5 15.5l-5-5L5 20.5"/>';
const wideScreen = () => window.innerWidth >= 1100;
function galleryDays(pl) {
  const { p } = FX();
  if (pl.preview) return pl.previewDays.map((names, k) => ({ k, city: pl.cities[0], names, items: [] }));
  return pl.days.map((ids, k) => ({ k, city: p.get(ids[0])?.region, names: ids.map((id) => p.get(id)?.name || id),
    items: ids.map((id) => ({ id, src: photoSrc(id), pl: p.get(id) || {} })).filter((x) => x.src) }));
}
function Lightbox({ items, index, onClose, onMove }) {
  const it = items[index]; const info = INFO[it.id] || {}; const ph = info.photo || {};
  React.useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') onMove(1); if (e.key === 'ArrowLeft') onMove(-1); };
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k);
  }, [index]);
  return ReactDOM.createPortal(h('div', { className: 'gp-lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': it.pl.name, onClick: onClose },
    h('button', { type: 'button', className: 'gp-lb-close', 'aria-label': 'Close photo', onClick: onClose }, Icon('close', 22)),
    items.length > 1 && h('button', { type: 'button', className: 'gp-lb-nav prev', 'aria-label': 'Previous photo', onClick: (e) => { e.stopPropagation(); onMove(-1); } }, SVGI('<path d="M15 5l-7 7 7 7"/>', 26)),
    h('figure', { onClick: (e) => e.stopPropagation() },
      h('img', { src: it.src, alt: it.pl.name }),
      h('figcaption', null, h('b', null, it.pl.name), h('small', null, [it.day, info.desc].filter(Boolean).join(' · ')),
        ph.artist && h('small', { className: 'gp-lb-credit' }, ph.sample ? `${ph.sample}. Photo: ` : 'Photo: ', ph.source ? h('a', { href: ph.source, target: '_blank', rel: 'noopener noreferrer' }, ph.artist) : ph.artist, ph.license ? ` · ${ph.license}` : ''),
        h('span', { className: 'gp-lb-count' }, `${index + 1} / ${items.length}`))),
    items.length > 1 && h('button', { type: 'button', className: 'gp-lb-nav next', 'aria-label': 'Next photo', onClick: (e) => { e.stopPropagation(); onMove(1); } }, SVGI('<path d="M9 5l7 7-7 7"/>', 26))), document.body);
}
function PlanGallery({ pl, onClose }) {
  const days = galleryDays(pl);
  const by = pl.creator === 'me' ? 'you' : (CREATORS[pl.creator] || {}).name || 'the creator';
  const own = (pl.gallery || []).map((g) => ({ id: g.id, src: g.src, pl: { name: `Photo from ${by}` }, day: pl.title }));
  const all = [...own, ...days.flatMap((d) => d.items.map((it) => ({ ...it, day: `Day ${d.k + 1}${d.city ? ` · ${d.city}` : ''}` })))];
  const [lb, setLb] = React.useState(-1);
  const c = CREATORS[pl.creator];
  React.useEffect(() => { const k = (e) => e.key === 'Escape' && lb < 0 && !wideScreen() && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [lb]);
  let n = own.length - 1;
  return h('section', { className: 'gp-gallery', 'aria-label': `Gallery for ${pl.title}` },
    h('header', { className: 'gp-gallery-head' },
      h('div', null, h('b', null, 'What you’ll see'), h('small', null, all.length ? `${all.length} photos · ${days.length} ${days.length === 1 ? 'day' : 'days'} · ${pl.cities.join(' & ')}` : `${days.length} ${days.length === 1 ? 'day' : 'days'} · ${pl.cities.join(' & ')}`)),
      h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Hide gallery', title: 'Hide gallery', onClick: onClose }, Icon('close', 20))),
    h('div', { className: 'gp-gallery-scroll' },
      pl.preview && h('div', { className: 'gp-gallery-hero' }, h('img', { src: pl.cover, alt: '' }),
        h('span', null, h('b', null, pl.title), c && h('small', null, `Cover by ${c.name}`))),
      own.length > 0 && h('div', { className: 'gp-gallery-day' },
        h('div', { className: 'gp-gallery-cap' }, h('i', { className: 'gp-cap-me' }, SVGI(GALLERY_ICON, 14)),
          h('div', null, h('b', null, `From ${by}`), h('small', null, `${own.length} ${own.length === 1 ? 'photo' : 'photos'} added to this plan`))),
        h('div', { className: `gp-gallery-grid n${Math.min(own.length, 5)}` }, own.map((it, k) => h('button', { key: it.id, type: 'button', className: 'gp-gallery-tile', onClick: () => setLb(k), 'aria-label': `Open photo ${k + 1} from ${by}` },
          h('img', { src: it.src, alt: '' }))))),
      days.map((d) => h('div', { key: d.k, className: 'gp-gallery-day' },
        h('div', { className: 'gp-gallery-cap' },
          h('i', { style: { background: DAY_COLORS[d.k % DAY_COLORS.length] } }, d.k + 1),
          h('div', null, h('b', null, `Day ${d.k + 1}`, d.city && h('span', null, ` · ${d.city}`)), h('small', null, d.names.join(' → ')))),
        d.items.length ? h('div', { className: `gp-gallery-grid n${Math.min(d.items.length, 5)}` }, d.items.map((it) => { n += 1; const at = n;
          return h('button', { key: it.id, type: 'button', className: 'gp-gallery-tile', onClick: () => setLb(at), 'aria-label': `Open photo of ${it.pl.name}` },
            h('img', { src: it.src, alt: '', loading: 'lazy' }),
            h('span', null, h('b', null, it.pl.name), (it.pl.category || it.pl.duration) && h('small', null, [it.pl.category, it.pl.duration && (it.pl.category ? `${it.pl.duration} min` : `${it.pl.duration} min visit`)].filter(Boolean).join(' · ')))); }))
          : h('small', { className: 'gp-gallery-none' }, 'Photos for these places aren’t in this prototype yet.'))),
      h('small', { className: 'gp-gallery-note' }, 'Photos from Wikimedia Commons. Open one to see who took it.')),
    lb >= 0 && all[lb] && h(Lightbox, { items: all, index: lb, onClose: () => setLb(-1), onMove: (dx) => setLb((i) => (i + dx + all.length) % all.length) }));
}
const EXPLORE = {};
function Published({ onBack, onClose, onUse, initial, embedded, onPush }) {
  useSocial();
  const { k: Panel, b: Header, v: Button, p } = FX();
  const countries = withTravelled(ranked(PUBLISHED, 'country'), null);
  // Explore remembers its filters while the page is open, so Back from a plan returns to the same list
  const keep = embedded ? EXPLORE : {};
  const [country, setCountryS] = React.useState(keep.country || countries[0].name);
  const [city, setCityS] = React.useState(keep.city || null);
  const [sort, setSortS] = React.useState(keep.sort || 'Popular');
  const setCountry = (v) => { keep.country = v; setCountryS(v); };
  const setCity = (v) => { keep.city = v; setCityS(v); };
  const setSort = (v) => { keep.sort = v; setSortS(v); };
  const [stack, setStack] = React.useState(initial || []);          // [{plan}|{creator}] so Back returns where you came from
  const follows = followsObj();
  const toggleFollow = toggleFollowGlobal;
  const [who, setWhoS] = React.useState(keep.who || 'Everyone');
  const setWho = (v) => { keep.who = v; setWhoS(v); };
  const [gallery, setGallery] = React.useState(wideScreen);      // open beside the plan on wide screens
  const push = (v) => (embedded && onPush ? onPush(v) : setStack((s) => [...s, v]));
  const pop = () => (initial && stack.length <= 1 ? onBack() : setStack((s) => s.slice(0, -1)));
  const top = stack[stack.length - 1];
  React.useEffect(() => { const el = document.querySelector('.panel-scroll'); el && (el.scrollTop = 0); }, [stack.length]);
  if (top && top.creator) return h(Profile, { id: top.creator, follow: follows[top.creator], follows, onFollow: () => toggleFollow(top.creator), onBack: pop, onClose, onOpenPlan: (pid) => push({ plan: pid }) });
  if (top && top.plan) {
    const pl = PUBLISHED.find((x) => x.id === top.plan);
    const days = pl.preview ? pl.previewDays : pl.days.map((d) => d.map((id) => p.get(id)?.name));
    const dayCity = (k) => (!pl.preview && pl.cities.length > 1 ? p.get(pl.days[k][0])?.region : null);
    const others = pl.creator !== 'me';
    return h(React.Fragment, null, h(Panel, { wide: true },
      h(Header, { title: pl.title, step: `${pl.cities.join(' & ')} · ${pl.country}`, onBack: pop, onClose }),
      h('div', { className: 'panel-scroll with-footer' },
        h('div', { className: 'gp-pub-hero' }, h('img', { src: pl.cover, alt: '' }), h('span', null, `${days.length} ${days.length === 1 ? 'day' : 'days'}`)),
        others ? h(CreatorRow, { id: pl.creator, follow: follows[pl.creator], onFollow: () => toggleFollow(pl.creator), onOpen: (cid) => push({ creator: cid }) })
          : h(CreatorRow, { id: pl.creator }),          // your own plan: no Follow, no link to your own profile
        h('div', { className: 'gp-pub-social' }, h(ViewsPill, { pl }), h('span', { className: 'gp-pub-updated' }, `Updated ${pl.updatedAt ? fmtStamp(pl.updatedAt) : shortDate(pl.updated)}`, ' ', h('span', { className: 'gp-sim' }, 'Sample data')), h(SharePill, { onClick: () => openPlanShare(pl) })),
        h('div', { className: 'gp-pub-acts' }, h(SocialActions, { pl, size: 'lg' }),
          h('button', { type: 'button', className: `gp-gallery-pill ${gallery ? 'on' : ''}`, 'aria-pressed': gallery, onClick: () => setGallery(!gallery) }, SVGI(GALLERY_ICON, 16), gallery ? 'Hide gallery' : 'Gallery')),
        h(CityTags, { pl }),
        pl.cities.length > 1 && h('small', { className: 'gp-multi-note' }, `This plan covers ${pl.cities.length} cities: ${pl.cities.join(' and ')}. Allow time for the train between them.`),
        h('div', { className: 'gp-pub-tags' }, [pl.mood, ...pl.tags].map((t) => h('span', { key: t, className: 'chip' }, t))),
        h('div', { className: 'list-label' }, 'ITINERARY'),
        days.map((d, k) => h('div', { key: k, className: 'gp-pub-day' }, h('i', { style: { background: DAY_COLORS[k % DAY_COLORS.length] } }, k + 1),
          h('div', null, h('b', null, `Day ${k + 1}`, dayCity(k) && h('span', { className: 'gp-day-city' }, dayCity(k))), h('small', null, d.join(' → '))))),
        pl.preview && h('div', { className: 'plan-note' }, h('div', null, h('b', null, 'Preview only in this prototype'),
          h('small', null, 'Map data and routes are bundled for Tokyo, Kyoto, Seoul and Bali. Plans for other places can be browsed but not used yet.'))),
        pl.coverCredit && h('small', { className: 'gp-cover-credit' }, 'Cover photo: ', h('a', { href: pl.coverCredit[2], target: '_blank', rel: 'noopener noreferrer' }, pl.coverCredit[0]), ` · ${pl.coverCredit[1]}`)),
      h('div', { className: 'panel-footer' }, h(Button, { full: true, disabled: !!pl.preview, onClick: () =>
        onUse(generate({ name: pl.title, mood: pl.mood, days: pl.days.length }, [], `plan-${Date.now()}`, { fixedDays: pl.days, source: 'published' })) },
        pl.preview ? 'Preview only' : 'Use this plan'))),
      gallery && h(PlanGallery, { key: pl.id, pl, onClose: () => setGallery(false) }));
  }
  const pool = embedded ? PUBLISHED.filter((pl) => pl.creator !== 'me' && (who === 'Everyone' || SOCIAL.follows.has(pl.creator))) : PUBLISHED;
  const inCountry = pool.filter((pl) => pl.country === country);
  const cities = withTravelled(ranked(inCountry, 'city'), country);
  const place = city ? cities.find((x) => x.name === city) : countries.find((x) => x.name === country);
  const list = inCountry.filter((pl) => !city || pl.cities.includes(city))
    .sort((a, b) => sort === 'Popular' ? b.saves - a.saves : sort === 'Last updated' ? b.updated.localeCompare(a.updated) : b.published.localeCompare(a.published));
  const body = [
      embedded ? h('div', { key: 'who', className: 'jump-bar gp-filter gp-who', role: 'group', 'aria-label': 'Whose plans' }, ['Everyone', 'Following'].map((w) =>
        h('button', { key: w, type: 'button', className: who === w ? 'active' : '', 'aria-pressed': who === w, onClick: () => setWho(w) }, w === 'Following' ? `Following · ${SOCIAL.follows.size}` : w)))
        : h('div', { key: 'intro', className: 'panel-intro' }, h('div', { className: 'title' }, 'Where are you going?'), h('p', null, 'Popular places first. Use More to find others.')),
      h(PopularFilter, { label: 'POPULAR COUNTRIES', items: countries, value: country, top: 3, onChange: (c) => { setCountry(c); setCity(null); } }),
      h(PopularFilter, { key: country, label: `POPULAR CITIES IN ${country.toUpperCase()}`, items: cities, value: city, all: 'All cities', top: 3, onChange: setCity }),
      h('div', { className: 'location-tabs gp-sort', role: 'tablist', 'aria-label': 'Sort plans' }, ['Popular', 'Last updated', 'Recent'].map((t) =>
        h('button', { type: 'button', key: t, role: 'tab', 'aria-selected': sort === t, className: sort === t ? 'active' : '', onClick: () => setSort(t) }, t))),
      h('div', { className: 'gp-pub-count' }, h('span', null, `${list.length} ${list.length === 1 ? 'plan' : 'plans'}`), h('span', { className: 'gp-sim' }, 'Sample data')),
      h('div', { className: 'plans-list' }, list.length ? list.map((pl) => h(PlanCard, { key: pl.id, pl, follows, onOpen: (id) => push({ plan: id }), onCreator: (cid) => push({ creator: cid }) }))
        : h('div', { className: 'empty-unused gp-empty-pub' }, h('b', null, `No published plans for ${city || country} yet`),
          h('p', null, place && place.travellers.length ? 'These creators have been there. Their profiles show where else they went.' : 'Try another place.'),
          place && place.travellers.map((cid) => h(CreatorRow, { key: cid, id: cid, follow: follows[cid], onOpen: (x) => push({ creator: x }) }))))];
  if (embedded) return h(React.Fragment, null, ...body);
  return h(Panel, { wide: true }, h(Header, { title: 'Published plans', step: 'Made by travellers', onBack, onClose }), h('div', { className: 'panel-scroll' }, ...body));
}


/* v1.15 · Who changed what: a collaborator's avatar beside each place they added (on the stop) or removed (in Unused pins) */
const EDITS = new Map();                    // plan id -> Map(placeId -> { pid, action: 'added' | 'removed', at: Date })
const editsOf = (id) => { if (!EDITS.has(id)) EDITS.set(id, new Map()); return EDITS.get(id); };
let curPlanId = null;                       // the plan on screen, for rows that don't know their plan (Unused pins)
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtStamp(d) {
  const hr = d.getHours() % 12 || 12; const mn = String(d.getMinutes()).padStart(2, '0');
  return `${hr}:${mn} ${d.getHours() < 12 ? 'AM' : 'PM'} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
const editText = (e) => `${personOf(e.pid).name} ${e.action} on ${fmtStamp(e.at)}`;
function EditMark({ planId, placeId, action }) {
  useShares();
  const e = EDITS.get(planId || curPlanId)?.get(placeId);
  if (!e || (action && e.action !== action)) return null;
  const text = editText(e);
  return h('span', { className: `gp-edit-mark ${e.action}`, tabIndex: 0, role: 'img', 'aria-label': text, 'data-tip': text, onClick: (ev) => ev.stopPropagation() },
    h(MiniAvatar, { pid: e.pid, size: 20, title: '' }));
}

/* v1.8 · Plan together: share a draft with travel companions (sample contacts, nothing is sent) */
const CONTACTS = {
  maya: { name: 'Maya Chen', email: 'maya@example.com', initials: 'MC', color: '#9334E6' },
  jun: { name: 'Jun Park', email: 'jun@example.com', initials: 'JP', color: '#188038' },
  priya: { name: 'Priya Shah', email: 'priya@example.com', initials: 'PS', color: '#E37400' },
  leo: { name: 'Leo Martins', email: 'leo@example.com', initials: 'LM', color: '#C5221F' },
};
const SHARES = new Map();                   // plan id -> { people: [{ id, role }], link: 'off' | 'view' | 'edit', activity: [] }
const shareSubs = new Set();
const shareOf = (id) => SHARES.get(id) || { people: [], link: 'off', activity: [] };
function setShare(id, next) { SHARES.set(id, next); shareSubs.forEach((f) => f()); }
function useShares() { const [, bump] = React.useState(0); React.useEffect(() => { const f = () => bump((x) => x + 1); shareSubs.add(f); return () => shareSubs.delete(f); }, []); }
let openShareFor = null;
let seeded = false;
// The sample "Japan in 7 Days" draft is already shared with two travel companions
function seedShares() {
  const pl = window.__INITIAL_PLAN; if (seeded || !pl) return; seeded = true;
  const at = (hr, mn) => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(hr, mn, 0, 0); return d; };
  const activity = [];
  const di = pl.days.findIndex((d) => d.stops.some((st) => st.placeId === 'nishiki'));
  if (di >= 0) { const t = at(10, 0); editsOf(pl.id).set('nishiki', { pid: 'maya', action: 'added', at: t }); activity.push({ who: 'Maya', text: `added Nishiki Market to Day ${di + 1}`, when: fmtStamp(t) }); }
  const gone = pl.unusedPlaceIds.find((id) => FX().p.get(id));
  if (gone) { const t = at(9, 42); editsOf(pl.id).set(gone, { pid: 'maya', action: 'removed', at: t }); activity.push({ who: 'Maya', text: `removed ${FX().p.get(gone).name}`, when: fmtStamp(t) }); }
  SHARES.set(pl.id, { people: [{ id: 'maya', role: 'edit' }, { id: 'jun', role: 'view' }], link: 'off', activity });
}                    // set by openShare, read by ShareHost
function openShare(plan) { openShareFor = plan; shareSubs.forEach((f) => f()); }
const personOf = (pid) => CONTACTS[pid] || { name: pid, email: pid, initials: pid.slice(0, 2).toUpperCase(), color: '#5F6368' };
function MiniAvatar({ pid, size = 26, title }) {
  const c = personOf(pid);
  return h('span', { className: 'gp-mini-avatar', title: title === undefined ? c.name : title || undefined, style: { background: c.color, width: size, height: size, fontSize: Math.round(size * 0.38) } }, c.initials);
}
function AvatarStack({ planId, size = 24 }) {
  const sh = shareOf(planId); if (!sh.people.length) return null;
  return h('span', { className: 'gp-avatar-stack' }, h(Avatar, { id: 'me', size }), sh.people.slice(0, 3).map((x) => h(MiniAvatar, { key: x.id, pid: x.id, size })));
}
const sharedText = (planId) => {
  const sh = shareOf(planId); const n = sh.people.length;
  if (!n) return sh.link !== 'off' ? `Anyone with the link can ${sh.link}` : '';
  const names = sh.people.map((x) => personOf(x.id).name.split(' ')[0]);
  return `Shared with ${names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(' and ')}`;
};
function ShareDialog({ plan, onClose }) {
  useShares();
  const sh = shareOf(plan.id);
  const [q, setQ] = React.useState('');
  const [role, setRole] = React.useState('edit');
  const [copied, setCopied] = React.useState(false);
  const inputRef = React.useRef(null);
  React.useEffect(() => { inputRef.current && inputRef.current.focus(); const k = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const has = new Set(sh.people.map((x) => x.id));
  const term = q.trim().toLowerCase();
  const matches = Object.entries(CONTACTS).filter(([id, c]) => !has.has(id) && (!term || c.name.toLowerCase().includes(term) || c.email.includes(term)));
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.trim()) && !has.has(q.trim().toLowerCase());
  const add = (pid) => {
    setShare(plan.id, { ...sh, people: [...sh.people, { id: pid, role }], activity: [{ who: 'You', text: `invited ${personOf(pid).name} (can ${role})`, when: 'Just now' }, ...sh.activity] });
    setQ('');
  };
  const setRoleFor = (pid, r) => setShare(plan.id, { ...sh, people: r === 'remove' ? sh.people.filter((x) => x.id !== pid) : sh.people.map((x) => (x.id === pid ? { ...x, role: r } : x)) });
  const copy = () => { const link = `https://example.com/plans/${plan.id}`; try { navigator.clipboard && navigator.clipboard.writeText(link); } catch (e) { /* clipboard blocked */ } setCopied(true); setTimeout(() => setCopied(false), 1800); };
  return ReactDOM.createPortal(h('div', { className: 'gp-modal', role: 'presentation', onClick: onClose },
    h('div', { className: 'gp-share', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Share ${plan.name}`, onClick: (e) => e.stopPropagation() },
      h('div', { className: 'gp-share-title' }, h('b', null, `Share “${plan.name}”`), h('small', null, 'Plan together. People you add can see this draft, and editors can change it.')),
      h('div', { className: 'gp-share-add' },
        h('input', { ref: inputRef, type: 'text', value: q, placeholder: 'Add people by name or email', 'aria-label': 'Add people by name or email', onChange: (e) => setQ(e.target.value),
          onKeyDown: (e) => { if (e.key === 'Enter') { if (validEmail) add(q.trim().toLowerCase()); else if (matches[0] && term) add(matches[0][0]); } } }),
        h('select', { value: role, 'aria-label': 'Access for new people', onChange: (e) => setRole(e.target.value) }, h('option', { value: 'edit' }, 'Can edit'), h('option', { value: 'view' }, 'Can view'))),
      (term || !sh.people.length) && (matches.length || validEmail) && h('div', { className: 'gp-share-suggest' },
        !term && h('small', null, 'Suggested'),
        validEmail && h('button', { type: 'button', onClick: () => add(q.trim().toLowerCase()) }, h(MiniAvatar, { pid: q.trim().toLowerCase() }), h('span', null, h('b', null, q.trim()), h('small', null, 'Invite by email'))),
        matches.slice(0, 4).map(([id, c]) => h('button', { key: id, type: 'button', onClick: () => add(id) }, h(MiniAvatar, { pid: id }), h('span', null, h('b', null, c.name), h('small', null, c.email))))),
      h('div', { className: 'list-label' }, 'PEOPLE WITH ACCESS'),
      h('div', { className: 'gp-share-person' }, h(Avatar, { id: 'me', size: 32 }), h('span', null, h('b', null, 'You'), h('small', null, 'Trip planner')), h('em', null, 'Owner')),
      sh.people.map((x) => h('div', { key: x.id, className: 'gp-share-person' }, h(MiniAvatar, { pid: x.id, size: 32 }),
        h('span', null, h('b', null, personOf(x.id).name), h('small', null, personOf(x.id).email)),
        h('select', { value: x.role, 'aria-label': `Access for ${personOf(x.id).name}`, onChange: (e) => setRoleFor(x.id, e.target.value) },
          h('option', { value: 'edit' }, 'Can edit'), h('option', { value: 'view' }, 'Can view'), h('option', { value: 'remove' }, 'Remove')))),
      sh.activity.length > 0 && h('div', { className: 'list-label' }, 'RECENT CHANGES'),
      sh.activity.slice(0, 3).map((a, k) => h('div', { key: k, className: 'gp-share-change' }, h(MiniAvatar, { pid: Object.keys(CONTACTS).find((id) => CONTACTS[id].name.startsWith(a.who)) || 'me', size: 24 }),
        h('span', null, h('b', null, a.who), ` ${a.text}`, h('small', null, a.when)))),
      (() => { const ed = sh.people.find((x) => x.role === 'edit'); const d = live.draft;
        return ed && d && d.id === plan.id && !d.locked && h('button', { type: 'button', className: 'gp-sim-edit', onClick: () => simulateEdit(d, live.setDraft, ed.id) },
          `Preview an edit by ${personOf(ed.id).name.split(' ')[0]}`, h('span', { className: 'gp-sim' }, 'Simulated')); })(),
      h('div', { className: 'list-label' }, 'GENERAL ACCESS'),
      h('div', { className: 'gp-share-person' }, h('span', { className: 'gp-link-icon' }, SVGI('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 18)),
        h('span', null, h('b', null, sh.link === 'off' ? 'Only people added' : 'Anyone with the link'), h('small', null, sh.link === 'off' ? 'The link won’t open for anyone else' : `Can ${sh.link} without signing in to the plan`)),
        h('select', { value: sh.link, 'aria-label': 'General access', onChange: (e) => setShare(plan.id, { ...sh, link: e.target.value }) },
          h('option', { value: 'off' }, 'Restricted'), h('option', { value: 'view' }, 'Can view'), h('option', { value: 'edit' }, 'Can edit'))),
      h('div', { className: 'gp-share-foot' },
        h('button', { type: 'button', className: 'action-button outline', onClick: copy }, SVGI('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 16), copied ? 'Link copied' : 'Copy link'),
        h('button', { type: 'button', className: 'action-button soft', onClick: onClose }, 'Done')),
      h('small', { className: 'gp-share-note' }, 'Prototype: contacts are sample people and no invitations are sent.'))), document.body);
}
// One dialog for the whole app, opened from a draft row or the plan
function ShareHost() { useShares(); return openShareFor ? h(ShareDialog, { plan: openShareFor, onClose: () => openShare(null) }) : null; }
// v1.15: a sample collaborator edits the plan (opened from the Share dialog)
function simulateEdit(draft, setDraft, pid) {
  const { p, F, L } = FX();
  const who = personOf(pid).name; const sh = shareOf(draft.id);
  const log = (placeId, action, text) => { editsOf(draft.id).set(placeId, { pid, action, at: new Date() });
    setShare(draft.id, { ...sh, activity: [{ who: who.split(' ')[0], text, when: fmtStamp(new Date()) }, ...sh.activity] }); };
  const marks = editsOf(draft.id);
  const add = draft.unusedPlaceIds.find((id) => p.get(id) && !marks.has(id)) || draft.unusedPlaceIds.find((id) => p.get(id));
  if (add) {
    const pl = p.get(add);
    // the day in the same city with the fewest stops
    let best = -1;
    draft.days.forEach((d, k) => { const r = d.stops[0] && p.get(d.stops[0].placeId)?.region;
      if ((r === pl.region || !d.stops.length) && (best < 0 || d.stops.length < draft.days[best].stops.length)) best = k; });
    if (best < 0) best = 0;
    const fit = bestDayFor(draft, add); if (fit) best = fit.dayIndex;   // v1.30: same pick as the unused-pin suggestion
    const day = F ? F(draft.days[best], add).day : L({ ...draft.days[best], stops: [...draft.days[best].stops, FX().D(add)] });
    setDraft({ ...draft, days: draft.days.map((d, k) => (k === best ? day : d)), unusedPlaceIds: draft.unusedPlaceIds.filter((x) => x !== add) });
    log(add, 'added', `added ${pl.name} to Day ${best + 1}`); toast(`${who} added ${pl.name} to Day ${best + 1} (simulated)`);
    return;
  }
  let di = 0; draft.days.forEach((d, k) => { if (d.stops.length > draft.days[di].stops.length) di = k; });
  const st = draft.days[di].stops[draft.days[di].stops.length - 1]; if (!st) return;
  const name = p.get(st.placeId)?.name || 'a stop';
  setDraft(removeStop(draft, di, draft.days[di].stops.length - 1));
  log(st.placeId, 'removed', `removed ${name} from Day ${di + 1}`); toast(`${who} removed ${name} (simulated)`);
}

/* v1.30 · Plan activity: who added or removed what, in a tray at the bottom of a shared plan (collapsed by default) */
const whoPid = (who) => (who === 'You' ? 'me' : Object.keys(CONTACTS).find((id) => CONTACTS[id].name.startsWith(who)) || who.toLowerCase());
const trayOpen = new Map();                 // plan id -> expanded?
const traySeen = new Map();                 // plan id -> activity count when last expanded
function ActivityTray({ draft }) {
  useShares();
  const [, bump] = React.useState(0);
  if (!draft) return null;
  const sh = shareOf(draft.id); const acts = sh.activity || [];
  const open = !!trayOpen.get(draft.id);
  const fresh = Math.max(0, acts.length - (traySeen.get(draft.id) || 0));
  const toggle = () => { trayOpen.set(draft.id, !open); traySeen.set(draft.id, acts.length); bump((x) => x + 1); };
  const av = (a, size) => (whoPid(a.who) === 'me' ? h(Avatar, { id: 'me', size }) : h(MiniAvatar, { pid: whoPid(a.who), size, title: '' }));
  const ed = sh.people.find((x) => x.role === 'edit');
  const last = acts[0];
  return h('section', { className: `gp-activity${open ? ' open' : ''}`, 'aria-label': 'Plan activity' },
    h('button', { type: 'button', className: 'gp-activity-bar', 'aria-expanded': open, onClick: toggle },
      h('span', { className: 'gp-activity-ic' }, SVGI('<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>', 18)),
      h('span', { className: 'gp-activity-sum' },
        h('b', null, 'Activity', fresh > 0 && !open ? h('i', { className: 'gp-activity-new' }, `${fresh} new`) : null),
        h('small', null, last ? `${last.who} ${last.text}` : sh.people.length ? `Shared with ${sh.people.length} ${sh.people.length === 1 ? 'person' : 'people'} · no changes yet` : 'No changes yet')),
      h(AvatarStack, { planId: draft.id, size: 22 }),
      h('span', { className: 'gp-activity-chev', 'aria-hidden': 'true' }, SVGI('<path d="m6 15 6-6 6 6"/>', 20))),
    open && h('div', { className: 'gp-activity-body' },
      acts.length ? h('ol', { className: 'gp-activity-list' }, acts.map((a, k) => h('li', { key: k }, av(a, 26),
        h('span', null, h('b', null, a.who), ` ${a.text}`, h('small', null, a.when)))))
        : h('p', { className: 'gp-activity-empty' }, sh.people.length ? 'When someone adds or removes a place, it shows here.' : 'Share this plan to plan together. When someone adds or removes a place, it shows here.'),
      !sh.people.length && h('button', { type: 'button', className: 'action-button outline gp-activity-share', onClick: () => openShare(draft) }, 'Share plan'),
      ed && !draft.locked && h('button', { type: 'button', className: 'gp-sim-edit', onClick: () => simulateEdit(draft, live.setDraft, ed.id) },
        `Preview an edit by ${personOf(ed.id).name.split(' ')[0]}`, h('span', { className: 'gp-sim' }, 'Simulated'))));
}

/* v1.9 · Coachmarks: a short guided tour per screen, shown once (remembered in this browser) */
const COACH_SEEN = new Set();
const coachKey = (id) => `gp-coach-${id}`;
function coachSeen(id) { if (COACH_SEEN.has(id)) return true; try { return localStorage.getItem(coachKey(id)) === '1'; } catch (e) { return false; } }
function markCoach(id) { COACH_SEEN.add(id); try { localStorage.setItem(coachKey(id), '1'); } catch (e) { /* storage blocked */ } }
function resetCoach(id) { COACH_SEEN.delete(id); try { localStorage.removeItem(coachKey(id)); } catch (e) { /* storage blocked */ } }
const COACH_STEPS = {
  list: [
    { sel: '.gp-new-plan', title: 'Start a new plan', body: 'Turn your saved lists, or a plan someone published, into a day-by-day route.' },
    { sel: '.gp-status-filter', title: 'Drafts and published', body: 'Every plan of yours is here. Filter to see only drafts or only the ones you’ve published.' },
    { sel: '.gp-draft-row', title: 'Draft or Published', body: 'The label shows where each plan stands. Open a plan to edit it right on the plan page.' },
    { sel: '.gp-draft-row .gp-kebab', title: 'More options', body: 'Share a draft to plan together, publish it with your own banner, or publish an update to a plan you edited.' },
    { sel: '.gp-home-tabs button:nth-child(2)', title: 'Explore', body: 'Plans curated by other travellers. Like, save and share them, or follow their creators.' },
    { sel: '.gp-home-tabs button:nth-child(3)', title: 'My Published', body: 'Your public profile, who you follow, and the plans other travellers can see.' },
  ],
  explore: [
    { sel: '.gp-who', title: 'Everyone or Following', body: 'See every creator’s plans, or only plans from people you follow.' },
    { sel: '.plans-list .existing-plan .gp-views-pill', title: 'How popular it is', body: 'Views this month. Open the plan to see each day.' },
    { sel: '.plans-list .existing-plan .gp-social', title: 'Like, save, share', body: 'Tap the heart to like, the bookmark to save it for later, and share to copy a link.' },
    { sel: '.plans-list .existing-plan .gp-creator', title: 'The creator', body: 'Open their profile to see where else they’ve been and follow them.' },
  ],
  published: [
    { sel: '.gp-profile-head', title: 'Your public profile', body: 'This is what travellers see when they open your name on a published plan.' },
    { sel: '.gp-profile-stats', title: 'How your plans are doing', body: 'Followers and who you follow, plus likes, saves and shares across your published plans.' },
    { sel: '.gp-stat-following', title: 'Following', body: 'Tap to see the creators you follow. Open one to see their plans, or unfollow.' },
    { sel: '.gp-mine .existing-plan', title: 'Your published plans', body: 'Each card shows the banner you picked. Open one to see its public page.' },
    { sel: '.gp-home-tabs button:nth-child(1)', title: 'Change a plan', body: 'Go to List and use ⋮ to edit, change the banner or unpublish.' },
  ],
  start: [
    { sel: '.gp-tone-blue', title: 'From your saved lists', body: 'Pick lists you already made in Maps. We group places by area and order each day for you.' },
    { sel: '.gp-tone-green', title: 'From a published plan', body: 'Use a plan other travellers made, then change it to suit you.' },
  ],
  plan: [
    { sel: '.gp-lock-pill', title: 'Lock when it’s ready', body: 'Tap Unlocked to lock the plan so nothing changes by accident. Tap Locked to edit again.' },
    { sel: '.gp-share-pill', title: 'Plan together', body: 'Share this draft. Editors can add places and change days with you; their avatar marks what they changed.' },
    { sel: '.gp-todo', title: 'What’s left', body: 'Dates, hotels and travel between cities. Find flights or trains and tick them off as you book.' },
    { sel: '.overview-day-card .gp-start-row', title: 'Where each day starts', body: 'Tap to set your hotel and start time. Travel times update straight away.' },
    { sel: '.overview-day-card .gp-meals', title: 'Meal gaps', body: 'When a day has no food stop at lunch or dinner time, nearby places appear here. Add puts them at the right time.' },
    { sel: '.jump-bar:not(.gp-filter)', title: 'Jump to a day', body: 'Pick a day to scroll to it. The map zooms to that day’s route and photo pins.' },
  ],
};
function CoachTour({ id, delay = 700 }) {
  const steps = COACH_STEPS[id];
  const [i, setI] = React.useState(-1);
  const [, bump] = React.useState(0);
  const live = () => steps.filter((st) => document.querySelector(st.sel));
  // v1.28 update: tours no longer start on their own; they open only from "Show tips".
  React.useEffect(() => {
    const restart = (e) => { if (e.detail === id) { resetCoach(id); setI(0); } };
    window.addEventListener('gp-coach', restart); return () => window.removeEventListener('gp-coach', restart);
  }, []);
  const list = i >= 0 ? live() : [];
  const step = list[i];
  const el = step && document.querySelector(step.sel);
  React.useEffect(() => {
    if (!el) return undefined;
    const rr = el.getBoundingClientRect();
    if (rr.top < 80 || rr.bottom > window.innerHeight - 200) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
    const re = () => bump((x) => x + 1);
    const t = setTimeout(re, 60);
    window.addEventListener('resize', re); document.addEventListener('scroll', re, true);
    return () => { clearTimeout(t); window.removeEventListener('resize', re); document.removeEventListener('scroll', re, true); };
  }, [i, step && step.sel]);
  if (!step || !el) return null;
  const end = () => { markCoach(id); setI(-1); };
  const r = el.getBoundingClientRect(); const pad = 6;
  const below = r.bottom + 190 < window.innerHeight;
  const left = Math.max(12, Math.min(r.left + r.width / 2 - 150, window.innerWidth - 312));
  const arrowX = Math.max(18, Math.min(r.left + r.width / 2 - left, 282));
  return ReactDOM.createPortal(h('div', { className: 'gp-coach-layer' },
    h('div', { className: 'gp-coach-spot', style: { top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 } }),
    h('div', { className: `gp-coach ${below ? 'below' : 'above'}`, role: 'dialog', 'aria-live': 'polite', 'aria-label': step.title,
      style: { left, top: below ? r.bottom + pad + 12 : undefined, bottom: below ? undefined : window.innerHeight - r.top + pad + 12, '--arrow-x': `${arrowX}px` } },
      h('b', null, step.title), h('p', null, step.body),
      h('div', { className: 'gp-coach-foot' },
        h('span', null, `${i + 1} of ${list.length}`),
        h('button', { type: 'button', className: 'gp-coach-skip', onClick: end }, 'Skip'),
        h('button', { type: 'button', className: 'gp-coach-next', onClick: () => (i + 1 < list.length ? setI(i + 1) : end()) }, i + 1 < list.length ? 'Next' : 'Got it')))), document.body);
}
const TIP = '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4M12 17h.01"/>';
const replayTips = (id) => window.dispatchEvent(new CustomEvent('gp-coach', { detail: id }));

/* v1.10 · Landmark photo in place of the map square (falls back to the square when there is no photo) */
function Thumb({ id, crop }) {
  const src = photoSrc(id);
  if (!src) return h(FX().S, { crop });
  return h('span', { className: 'map-crop gp-thumb' }, h('img', { src, alt: '', loading: 'lazy', draggable: false }));
}

/* v1.10 · Directions: draw the leg on the main map with a moving dot, from start to end */
if (window.L && L.Map && !window.__mainMapHook) {
  window.__mainMapHook = true;
  L.Map.addInitHook(function () { if (!window.__mainMap) { window.__mainMap = this;
    // mobile: at phone width the vector layer can finish loading tiles without repainting, leaving the map blank, so repaint on each tile load
    if (innerWidth <= 560) this.on('layeradd', (e) => { const gl = e.layer.getMaplibreMap && e.layer.getMaplibreMap();
      if (gl && !gl.__gpRepaint) { gl.__gpRepaint = true; gl.on('data', () => gl.triggerRepaint()); } }); } });
}
function legPath(draft, dayIndex, stopIndex) {
  const { h: coords, y: hotelCoords } = FX();
  const day = draft.days[dayIndex]; const stop = day && day.stops[stopIndex]; if (!stop) return null;
  const fromId = stopIndex ? day.stops[stopIndex - 1].placeId : (day.startHotel && day.startHotel.id) || '';
  const A = stopIndex ? coords[fromId] : hotelCoords[fromId]; const B = coords[stop.placeId];
  if (!A || !B) return null;
  const r = window.__legBetween && window.__legBetween(fromId, stop.placeId);
  const pts = r && r.g && r.g.length > 1 ? r.g : [A, B];
  return { pts, color: DAY_COLORS[dayIndex % DAY_COLORS.length] };
}
function animateLeg(map, path, done) {
  const layers = []; let raf = 0; let timer = 0;
  const add = (l) => { l.addTo(map); layers.push(l); return l; };
  const ll = path.pts.map((p) => L.latLng(p[0], p[1]));
  const dist = [0]; for (let k = 1; k < ll.length; k++) dist.push(dist[k - 1] + map.distance(ll[k - 1], ll[k]));
  const total = dist[dist.length - 1] || 1;
  add(L.polyline(ll, { color: path.color, weight: 5, opacity: 0.18, interactive: false }));
  const casing = add(L.polyline([ll[0]], { color: '#fff', weight: 10, opacity: 1, interactive: false, lineCap: 'round' }));
  const line = add(L.polyline([ll[0]], { color: path.color, weight: 6, opacity: 1, interactive: false, lineCap: 'round' }));
  add(L.circleMarker(ll[0], { radius: 6, color: '#fff', weight: 3, fillColor: '#5F6368', fillOpacity: 1, interactive: false }));
  const dot = add(L.circleMarker(ll[0], { radius: 8, color: '#fff', weight: 3, fillColor: path.color, fillOpacity: 1, interactive: false, className: 'gp-dir-dot' }));
  const at = (d) => {                                  // the path cut at distance d
    let k = 1; while (k < ll.length - 1 && dist[k] < d) k++;
    const seg = dist[k] - dist[k - 1] || 1; const t = Math.min(1, Math.max(0, (d - dist[k - 1]) / seg));
    const p = L.latLng(ll[k - 1].lat + (ll[k].lat - ll[k - 1].lat) * t, ll[k - 1].lng + (ll[k].lng - ll[k - 1].lng) * t);
    return { pts: [...ll.slice(0, k), p], p };
  };
  const finish = () => { if (dead) return; try { casing.setLatLngs(ll); line.setLatLngs(ll); dot.setLatLng(ll[ll.length - 1]); dot.getElement() && dot.getElement().classList.add('gp-dir-arrived'); } catch (e) { /* map gone */ } done && done(); };
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dead = false;
  if (reduce) finish();
  else {
    const dur = Math.min(2400, Math.max(1200, total / 4)); let t0 = 0;
    const step = (ts) => {
      if (dead) return;
      try {
        if (!t0) t0 = ts; const x = Math.min(1, (ts - t0) / dur); const e = x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
        const c = at(total * e); casing.setLatLngs(c.pts); line.setLatLngs(c.pts); dot.setLatLng(c.p);
        if (x < 1) raf = requestAnimationFrame(step); else finish();
      } catch (err) { finish(); }
    };
    timer = setTimeout(() => { raf = requestAnimationFrame(step); setTimeout(() => { if (!dead && !t0) finish(); }, dur + 1500); }, 120);
  }
  return () => { dead = true; cancelAnimationFrame(raf); clearTimeout(timer); layers.forEach((l) => { try { map.removeLayer(l); } catch (e) { /* gone */ } }); };
}
/* ======================= v1.12 · Directions, as in Google Maps =======================
   Mode tabs with times · From / To with swap · Leave now / Depart at / Arrive by · Options
   Send to phone · Copy link · route options (transit with line badges) · Details timeline
   Map: selected route in line colours, alternatives faded with time callouts, animated draw.
   Transit is routed over data/transit.json (OSM station positions; lines, times and fares are sample data). */
const DirIcon = ({ size = 20 }) => h('svg', { className: 'icon gp-dir-icon', viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' },
  h('path', { d: 'M12 2.4c.45 0 .9.17 1.24.51l7.85 7.85a1.75 1.75 0 0 1 0 2.48l-7.85 7.85a1.75 1.75 0 0 1-2.48 0l-7.85-7.85a1.75 1.75 0 0 1 0-2.48l7.85-7.85c.34-.34.79-.51 1.24-.51Z', fill: 'currentColor', stroke: 'none' }),
  h('path', { d: 'M8.6 15v-2.4c0-.9.7-1.6 1.6-1.6h4.6M13 8.9l2.1 2.1-2.1 2.1', fill: 'none', stroke: 'var(--gp-dir-ink, #0B7A72)', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' }));

const MODE_INFO = {
  best: { label: 'Best travel modes', short: 'Best', icon: (s) => h(DirIcon, { size: s }) },
  car: { label: 'Driving', short: 'Car', icon: (s) => Icon('car', s) },
  motorbike: { label: 'Motorbike', short: 'Motorbike', icon: (s) => Icon('motorbike', s) },
  transit: { label: 'Public transport', short: 'Transit', icon: (s) => Icon('transit', s) },
  walk: { label: 'Walking', short: 'Walk', icon: (s) => Icon('walk', s) },
  cycling: { label: 'Cycling', short: 'Cycling', icon: (s) => Icon('cycling', s) },
};
const MODE_ORDER = ['best', 'car', 'motorbike', 'transit', 'walk', 'cycling'];
const kmBetween = (a, b) => { const R = 6371, r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(x)); };
const durText = (m) => { m = Math.max(1, Math.round(m)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`; };
const durShort = (m) => { m = Math.max(1, Math.round(m)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60}m`; };
const distText = (km) => (km < 1 ? `${Math.round(km * 1000 / 10) * 10} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`);
const yen = (n) => `¥${n.toLocaleString('en')}`;
const KRW_OPS = new Set(['Seoul Metro', 'AREX']);
const money = (o) => (o.rides && o.rides.some((r) => KRW_OPS.has(r.line.operator)) ? `₩${o.fare.toLocaleString('en')}` : yen(o.fare));

// ---------- places ----------
function placeOf(id) {
  const { h: coords, y: hotelCoords, p, c: hotels } = FX();
  if (!id) return null;
  if (coords[id]) return { id, name: p.get(id)?.name || id, pos: coords[id] };
  if (hotelCoords[id]) return { id, name: (hotels || []).find((x) => x.id === id)?.name || 'Your hotel', pos: hotelCoords[id], hotel: true };
  return null;
}
function legEnds(draft, dayIndex, stopIndex) {
  const day = draft.days[dayIndex]; const stop = day && day.stops[stopIndex]; if (!stop) return null;
  const fromId = stopIndex ? day.stops[stopIndex - 1].placeId : (day.startHotel && day.startHotel.id) || '';
  const tl = timeline(day);
  const depart = stopIndex ? tl.rows[stopIndex - 1].leave : toMin(day.startTime || '09:00');
  return { day, stop, from: placeOf(fromId), to: placeOf(stop.placeId), depart };
}

// ---------- transit router (Dijkstra over stations, up to 2 transfers) ----------
function fareFor(op, km) {
  const band = (steps) => { for (const [lim, f] of steps) if (km <= lim) return f; return steps[steps.length - 1][1]; };
  switch (op) {
    case 'Tokyo Metro': return band([[6, 180], [11, 210], [19, 260], [99, 300]]);
    case 'Toei': return band([[4, 180], [9, 230], [15, 280], [99, 330]]);
    case 'JR East': return band([[3, 150], [6, 170], [10, 210], [99, 260]]);
    case 'Yurikamome': return band([[2, 190], [4, 260], [99, 330]]);
    case 'Kyoto City Bus': return 230;
    case 'Kyoto Municipal Subway': return band([[3, 220], [7, 260], [99, 290]]);
    case 'Keihan': case 'Hankyu': return band([[3, 170], [7, 230], [99, 280]]);
    case 'Keifuku (Randen)': return 250;
    case 'JR West': return band([[3, 150], [10, 190], [20, 240], [999, 720]]);
    case 'Kintetsu': return band([[10, 260], [999, 760]]);
    case 'Seoul Metro': return 1550 + Math.max(0, Math.ceil((km - 10) / 5)) * 100;
    case 'AREX': return band([[10, 1550], [999, 4450]]);
    default: return band([[4, 140], [8, 170], [99, 200]]);
  }
}
let STATION_LIST = null, BY_LINE = null, XFER = null;
const pathKm = (pts) => { let d = 0; for (let k = 1; k < pts.length; k++) d += kmBetween(pts[k - 1], pts[k]); return d; };
function transitData() {
  const T = window.__TRANSIT; if (!T) return null;
  if (!STATION_LIST) {
    STATION_LIST = Object.entries(T.stations).map(([id, s]) => ({ id, ...s, pos: [s.lat, s.lng] }));
    // v1.29: each line knows its own stations (the router no longer scans every station for every line)
    BY_LINE = {}; STATION_LIST.forEach((s) => s.lines.forEach((l) => (BY_LINE[l] = BY_LINE[l] || []).push(s)));
    // lines with a station order and track shapes (Seoul): distance along the track to each station
    Object.values(T.lines).forEach((ln) => { if (ln.seq && ln.geo && !ln.cum) { ln.cum = [0]; ln.geo.forEach((g) => ln.cum.push(ln.cum[ln.cum.length - 1] + pathKm(g))); } });
    XFER = new Map(STATION_LIST.map((s) => [s.id, STATION_LIST.filter((o) => o.id !== s.id && Math.abs(o.lat - s.lat) < 0.005 && kmBetween(s.pos, o.pos) <= 0.45).map((o) => ({ s: o, km: kmBetween(s.pos, o.pos) }))]));
  }
  return { T, S: STATION_LIST, BY_LINE, XFER };
}
// v1.29: a ride along a line with a known station order follows the track; returns the shape, track km and stops
function rideAlong(line, fromId, toId) {
  if (!line.seq) return null;
  const at = (id) => line.seq.reduce((a, x, k) => (x === id ? [...a, k] : a), []);
  let best = null;
  at(fromId).forEach((i) => at(toId).forEach((j) => { if (i !== j && (!best || Math.abs(j - i) < Math.abs(best[1] - best[0]))) best = [i, j]; }));
  if (!best) return null;
  const [i, j] = best; const lo = Math.min(i, j), hi = Math.max(i, j);
  let pts = []; for (let k = lo; k < hi; k++) pts = pts.concat(k > lo ? line.geo[k].slice(1) : line.geo[k]);
  if (i > j) pts = pts.reverse();
  return { pts, km: line.cum[hi] - line.cum[lo], stops: hi - lo };
}
// v1.29: real walking paths (data/walks.json, OSRM foot profile over OpenStreetMap), matched to their ends within 40 m
let WALKS = null; const WALK_CACHE = new Map();
fetch('data/walks.json?v=1.29.1').then((r) => r.json()).then((j) => { WALKS = j.w; WALK_CACHE.clear(); }).catch(() => {});
function walkPath(a, b) {
  if (!WALKS || !a || !b) return null;
  const key = `${a[0].toFixed(5)},${a[1].toFixed(5)}>${b[0].toFixed(5)},${b[1].toFixed(5)}`;
  if (WALK_CACHE.has(key)) return WALK_CACHE.get(key);
  let best = null, bd = 0.04;
  for (const w of WALKS) {
    if (Math.abs(w[0] - a[0]) < 0.001 && Math.abs(w[2] - b[0]) < 0.001) { const d = Math.max(kmBetween(a, [w[0], w[1]]), kmBetween(b, [w[2], w[3]])); if (d < bd) { bd = d; best = { pts: [a, ...w[6], b], m: w[4], st: w[7] || null }; } }
    if (Math.abs(w[2] - a[0]) < 0.001 && Math.abs(w[0] - b[0]) < 0.001) { const d = Math.max(kmBetween(a, [w[2], w[3]]), kmBetween(b, [w[0], w[1]])); if (d < bd) { bd = d; best = { pts: [a, ...w[6].slice().reverse(), b], m: w[4], st: w[7] ? w[7].slice().reverse() : null }; } }
  }
  WALK_CACHE.set(key, best); return best;
}
// a tiny binary heap for the router's queue
function Heap() { const a = []; return {
  get size() { return a.length; },
  push(x) { a.push(x); let i = a.length - 1; while (i) { const p = (i - 1) >> 1; if (a[p].cost <= a[i].cost) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } },
  pop() { const top = a[0]; const last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].cost < a[m].cost) m = l; if (r < a.length && a[r].cost < a[m].cost) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; } }; }
const WALK_KMH = 4.8, DETOUR = 1.3;
const walkMin = (km) => km * DETOUR / WALK_KMH * 60;
function rideMinutes(line, km) { const stops = Math.max(1, Math.round(km * 1.2 / line.spacing)); return { min: km * 1.22 / line.speed * 60 + stops * 0.45, stops }; }
function headsign(line, a, b) {
  if (line.loop) { const c = line.loop.c; const cr = (a[0] - c[0]) * (b[1] - c[1]) - (a[1] - c[1]) * (b[0] - c[0]); return cr > 0 ? line.loop.cw : line.loop.ccw; }   // cr > 0 = clockwise on a north-up map
  const v = [b[0] - a[0], b[1] - a[1]];
  const score = (t) => (t[1] - a[0]) * v[0] + (t[2] - a[1]) * v[1];
  const t = line.termini.slice().sort((x, y) => score(y) - score(x))[0];
  return t ? t[0] : '';
}
function routeTransit(A, B, opts = {}) {
  const D = transitData(); if (!D) return [];
  const { T, S, BY_LINE: BL, XFER: XF } = D;
  const banned = opts.banned || new Set(); const prefer = opts.prefer || {}; const pref = opts.route || 'best';
  const kindOK = (k) => !Object.values(prefer).some(Boolean) || prefer[k === 'monorail' || k === 'tram' ? 'train' : k];
  const walkW = pref === 'walk' ? 1.8 : 1; const xferPen = pref === 'fewer' ? 14 : 5;
  const near = (p, km) => S.map((s) => ({ s, d: kmBetween(p, s.pos) })).filter((x) => x.d <= km).sort((a, b) => a.d - b.d).slice(0, 6);
  const starts = near(A, 1.5); const ends = new Map(near(B, 1.5).map((x) => [x.s.id, x.d]));
  if (!starts.length || !ends.size) return [];
  // state key: station|line(last ride)|rides
  const best = new Map(); const Q = Heap();
  const push = (cost, st, line, rides, prev, seg) => { const k = `${st}|${line}|${rides}`; if (best.has(k) && best.get(k).cost <= cost) return; const node = { cost, st, line, rides, prev, seg, k }; best.set(k, node); Q.push(node); };
  starts.forEach(({ s, d }) => push(walkMin(d) * walkW, s.id, '', 0, null, { type: 'walk', from: 'A', to: s.id, km: d }));
  let goal = null; let guard = 0;
  while (Q.size && guard++ < 6000) {                         // hard cap: never block the page
    const cur = Q.pop();
    if (cur.cost > 240) break;
    if (best.get(cur.k) !== cur) continue;
    if (cur.st === 'B') { goal = cur; break; }
    const st = T.stations[cur.st];
    if (cur.rides > 0 && ends.has(cur.st)) push(cur.cost + walkMin(ends.get(cur.st)) * walkW, 'B', cur.line, cur.rides, cur, { type: 'walk', from: cur.st, to: 'B', km: ends.get(cur.st) });
    if (cur.rides >= 3) continue;
    for (const lid of st.lines) {
      if (lid === cur.line || banned.has(lid)) continue;
      const line = T.lines[lid]; if (!kindOK(line.kind)) continue;
      for (const s2 of BL[lid] || []) {
        if (s2.id === cur.st) continue;
        const along = line.seq && rideAlong(line, cur.st, s2.id);
        const km = along ? along.km : kmBetween([st.lat, st.lng], s2.pos); const r = rideMinutes(line, km);
        if (along) r.stops = along.stops;
        push(cur.cost + line.headway / 2 + r.min + (cur.rides ? xferPen : 0), s2.id, lid, cur.rides + 1, cur, { type: 'ride', line: lid, from: cur.st, to: s2.id, km, min: r.min, stops: r.stops });
      }
    }
    if (cur.line && !cur.line.endsWith('~')) for (const { s: s2, km } of XF.get(cur.st) || []) {   // one short walking transfer after a ride
      push(cur.cost + walkMin(km) * walkW + 2, s2.id, cur.line + '~', cur.rides, cur, { type: 'walk', from: cur.st, to: s2.id, km, transfer: true });
    }
  }
  if (!goal) return [];
  const segs = []; for (let n = goal; n && n.seg; n = n.prev) segs.unshift(n.seg);
  return [segs];
}
function transitOptions(A, B, prefs) {
  const out = []; const seen = new Set();
  const add = (segs) => { if (!segs) return; const key = segs.filter((s) => s.type === 'ride').map((s) => s.line).join('>'); if (!key || seen.has(key)) return; seen.add(key); out.push(segs); };
  const first = routeTransit(A, B, prefs)[0]; add(first);
  if (first) {
    const rideLines = first.filter((s) => s.type === 'ride').map((s) => s.line);
    rideLines.forEach((l) => add(routeTransit(A, B, { ...prefs, banned: new Set([l]) })[0]));
    if (rideLines.length > 1) add(routeTransit(A, B, { ...prefs, banned: new Set(rideLines) })[0]);
  }
  return out;
}
// timings, fares and labels for one option
function schedule(segs, A, B, departMin) {
  const { T } = transitData();
  let t = departMin; const out = []; let fare = 0; let walkTotal = 0; let prevOp = null; let opKm = 0;
  const posOf = (id) => (id === 'A' ? A : id === 'B' ? B : [T.stations[id].lat, T.stations[id].lng]);
  const nameOf = (id) => (id === 'A' || id === 'B' ? null : T.stations[id].name);
  segs.forEach((s, i) => {
    if (s.type === 'walk') {
      const a = posOf(s.from), b = posOf(s.to); const wp = walkPath(a, b);
      const m = Math.max(1, Math.round(wp ? wp.m / 1000 / WALK_KMH * 60 : walkMin(s.km))); walkTotal += m;
      out.push({ ...s, km: wp ? wp.m / 1000 : s.km, start: t, end: t + m, min: m, a, b, pts: wp ? wp.pts : [a, b], fromName: nameOf(s.from), toName: nameOf(s.to) }); t += m; return;
    }
    const line = T.lines[s.line]; const off = Math.round(hash(s.line + s.from) * line.headway);
    const dep = Math.ceil((t - off) / line.headway) * line.headway + off; const ride = Math.max(2, Math.round(s.min));
    const along = rideAlong(line, s.from, s.to);
    out.push({ ...s, line, lineId: s.line, start: dep, wait: dep - t, end: dep + ride, min: ride, a: posOf(s.from), b: posOf(s.to), pts: along ? along.pts : [posOf(s.from), posOf(s.to)], fromName: nameOf(s.from), toName: nameOf(s.to),
      headsign: headsign(line, posOf(s.from), posOf(s.to)) });
    if (line.operator === prevOp && line.operator !== 'Kyoto City Bus') { opKm += s.km; } else { if (prevOp) fare += fareFor(prevOp, opKm); prevOp = line.operator; opKm = s.km; }
    t = dep + ride;
  });
  if (prevOp) fare += fareFor(prevOp, opKm);
  const rides = out.filter((s) => s.type === 'ride');
  return { segs: out, start: departMin, end: t, total: t - departMin, fare, walk: walkTotal, firstRide: rides[0], rides };
}
function bestTransitMinutes(A, B) {
  const opts = transitOptions(A, B, {}); if (!opts.length) return null;
  return Math.min(...opts.map((o) => schedule(o, A, B, 9 * 60).total));
}
const TRANSIT_CACHE = new Map();
window.__transitMinutes = (fromId, toId) => {
  const k = `${fromId}>${toId}`; if (TRANSIT_CACHE.has(k)) return TRANSIT_CACHE.get(k);
  let m = null;
  try { const a = placeOf(fromId), b = placeOf(toId); if (a && b) { const walkOnly = walkMin(kmBetween(a.pos, b.pos)); const t = bestTransitMinutes(a.pos, b.pos); m = Math.round(Math.min(t || Infinity, walkOnly < 25 ? walkOnly : Infinity)); if (!Number.isFinite(m)) m = null; } } catch (e) { m = null; }
  TRANSIT_CACHE.set(k, m); return m;
};

// ---------- road options (car, motorbike, walk, cycling) from the MCP route ----------
function roadLeg(fromId, toId) {
  const r = window.__legBetween && window.__legBetween(fromId, toId); if (!r) return null;
  const st = r.st || []; const g = r.g;
  const named = st.filter((x) => x[0]).slice().sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]);
  return { km: r.km, carMin: r.min, g, st, via: named };
}
const bearing = (a, b) => { const r = Math.PI / 180; const y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r); return (Math.atan2(y, x) / r + 360) % 360; };
const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
function roadSteps(leg, toName) {
  const g = leg.g; if (!g || g.length < 2) return [];
  const cum = [0]; for (let k = 1; k < g.length; k++) cum.push(cum[k - 1] + kmBetween(g[k - 1], g[k]) * 1000);
  const total = cum[cum.length - 1] || 1; const stTotal = leg.st.reduce((a, s) => a + s[1], 0) || total; const scale = total / stTotal;
  const idxAt = (m) => { let k = cum.findIndex((c) => c >= m); return k < 0 ? g.length - 1 : k; };
  const out = []; let at = 0;
  leg.st.forEach(([name, m], i) => {
    const startIdx = idxAt(at * scale); const k = Math.min(g.length - 2, startIdx);
    const name2 = name || 'the road';
    if (i === 0) out.push({ text: `Head ${COMPASS[Math.round(bearing(g[k], g[k + 1]) / 45) % 8]}${name ? ` on ${name}` : ''}`, m });
    else {
      const k0 = Math.max(0, k - 1); const before = bearing(g[k0], g[k]); const after = bearing(g[k], g[Math.min(g.length - 1, k + 2)]);
      const turn = ((after - before + 540) % 360) - 180;
      const verb = Math.abs(turn) < 25 ? 'Continue onto' : Math.abs(turn) < 60 ? (turn > 0 ? 'Slight right onto' : 'Slight left onto') : Math.abs(turn) < 150 ? (turn > 0 ? 'Turn right onto' : 'Turn left onto') : 'Make a U-turn onto';
      out.push({ text: `${verb} ${name2}`, m, turn: Math.abs(turn) < 25 ? 'straight' : turn > 0 ? 'right' : 'left' });
    }
    at += m;
  });
  out.push({ text: `Arrive at ${toName}`, m: 0, arrive: true });
  return out;
}

// ---------- map drawing ----------
const mapState = { layers: [], stop: null };
function clearDirMap() { const map = window.__mainMap; mapState.stop && mapState.stop(); mapState.stop = null; mapState.layers.forEach((l) => { try { map && map.removeLayer(l); } catch (e) { /* gone */ } }); mapState.layers = []; }
function drawDirections({ selected, alternatives, onPick, fitNow, animate: anim }) {
  const map = window.__mainMap; if (!map) return;
  clearDirMap();
  const add = (l) => { l.addTo(map); mapState.layers.push(l); return l; };
  const all = [];
  alternatives.forEach((alt) => {
    const pts = alt.pts; if (pts.length < 2) return; all.push(...pts);
    add(L.polyline(pts, { color: '#fff', weight: 8, opacity: 0.9, interactive: false, className: 'gp-dirl' }));
    const pl = add(L.polyline(pts, { color: '#A8B4F8', weight: 5, opacity: 1, className: 'gp-alt-route gp-dirl' }));
    pl.on('click', () => onPick(alt.index));
    const mid = pts[Math.floor(pts.length / 2)];
    const m = add(L.marker(mid, { icon: L.divIcon({ className: 'gp-callout-wrap gp-dirm', html: `<span class="gp-callout">${alt.icon}${alt.label}</span>`, iconSize: null }), keyboard: false, zIndexOffset: 500 }));
    m.on('click', () => onPick(alt.index));
  });
  // selected route: casing, then each segment in its own style
  const segs = selected.segs.filter((s) => s.pts.length > 1); segs.forEach((s) => all.push(...s.pts));
  const lines = segs.map((s) => {
    if (s.walk) return { casing: null, line: add(L.polyline([s.pts[0]], { color: '#1A73E8', weight: 4, opacity: 0.9, dashArray: '1 8', lineCap: 'round', interactive: false, className: 'gp-dirl' })), pts: s.pts };
    const casing = add(L.polyline([s.pts[0]], { color: '#fff', weight: 10, opacity: 1, lineCap: 'round', interactive: false, className: 'gp-dirl' }));
    const line = add(L.polyline([s.pts[0]], { color: s.color, weight: 6, opacity: 1, lineCap: 'round', interactive: false, className: 'gp-dirl' })); return { casing, line, pts: s.pts };
  });
  selected.stations.forEach((p) => add(L.circleMarker(p, { radius: 5, color: '#3C4043', weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false, className: 'gp-dirl' })));
  if (selected.label) {
    const midSeg = segs[Math.floor(segs.length / 2)] || segs[0];
    if (midSeg) add(L.marker(midSeg.pts[Math.floor(midSeg.pts.length / 2)], { icon: L.divIcon({ className: 'gp-callout-wrap gp-dirm', html: `<span class="gp-callout on">${selected.icon}${selected.label}</span>`, iconSize: null }), keyboard: false, zIndexOffset: 900 }));
  }
  const A = selected.from, B = selected.to;
  if (A) add(L.circleMarker(A, { radius: 7, color: '#202124', weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false, className: 'gp-dirl' }));
  if (B) add(L.marker(B, { icon: L.divIcon({ className: 'gp-dest-pin gp-dirm', html: '<span></span>', iconSize: [26, 34], iconAnchor: [13, 32] }), keyboard: false, zIndexOffset: 1000 }));
  const dot = add(L.circleMarker(A || all[0], { radius: 7, color: '#fff', weight: 3, fillColor: '#1A73E8', fillOpacity: anim ? 1 : 0, opacity: anim ? 1 : 0, interactive: false, className: 'gp-dir-dot gp-dirl' }));
  const routeBounds = all.length ? L.latLngBounds(all) : null;
  const fit = () => {
    try {
      const panel = document.querySelector('.side-panel'); const box = map.getContainer().getBoundingClientRect();
      const left = Math.max(48, (panel ? panel.getBoundingClientRect().right - box.left : 0) + 48); const size = map.getSize();
      if (size.x > left + 120 && size.y > 220) map.fitBounds(routeBounds, { paddingTopLeft: [left, 80], paddingBottomRight: [70, 80], maxZoom: 16, animate: false });
    } catch (e) { /* keep the current view */ }
  };
  // the app may move the map just after Directions opens: fit again if the route has drifted out of view or become tiny
  const offView = () => { try {   // the visible map is the part right of the side panel
    const panel = document.querySelector('.side-panel'); const box = map.getContainer().getBoundingClientRect(); const size = map.getSize();
    const left = Math.min(size.x - 40, Math.max(0, (panel ? panel.getBoundingClientRect().right - box.left : 0) + 24));
    const v = L.latLngBounds(map.containerPointToLatLng([left, 24]), map.containerPointToLatLng([size.x - 24, size.y - 24])); if (!v.contains(routeBounds)) return true; const z = map.getBoundsZoom(routeBounds); return map.getZoom() < z - 2; } catch (e) { return false; } };
  const refits = [];
  if (fitNow === 'ifNeeded' && routeBounds) { if (offView()) fit(); }   // v1.29: switching modes keeps the view unless the route doesn't fit (no tile re-render)
  else if (fitNow && routeBounds) { fit(); [700, 1600, 3000].forEach((ms) => refits.push(setTimeout(() => { if (offView()) fit(); }, ms))); }
  // animate: reveal each segment in order with a moving dot
  const lens = lines.map((l) => { let d = 0; for (let k = 1; k < l.pts.length; k++) d += kmBetween(l.pts[k - 1], l.pts[k]); return d; });
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  const cut = (pts, f) => { if (f >= 1) return pts; let need = f * pts.reduce((a, p, k) => (k ? a + kmBetween(pts[k - 1], p) : 0), 0); const out = [pts[0]];
    for (let k = 1; k < pts.length; k++) { const d = kmBetween(pts[k - 1], pts[k]); if (need >= d) { out.push(pts[k]); need -= d; } else { const t = d ? need / d : 0; out.push([pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * t, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * t]); break; } } return out; };
  const paint = (prog) => {
    let left = prog * total;
    lines.forEach((l, i) => { const f = Math.max(0, Math.min(1, left / (lens[i] || 1))); const pts = f > 0 ? cut(l.pts, f) : [l.pts[0]]; l.line.setLatLngs(pts); l.casing && l.casing.setLatLngs(pts); if (f > 0 && f < 1) dot.setLatLng(pts[pts.length - 1]); left -= lens[i]; });
    if (prog >= 1) { dot.setStyle({ opacity: 0, fillOpacity: 0 }); }
  };
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!anim || reduce) { paint(1); mapState.stop = () => refits.forEach(clearTimeout); return; }
  let raf = 0, t0 = 0, dead = false; const dur = Math.min(2600, 1200 + segs.length * 300);
  const step = (ts) => { if (dead) return; try { if (!t0) t0 = ts; const x = Math.min(1, (ts - t0) / dur); paint(x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2); if (x < 1) raf = requestAnimationFrame(step); } catch (e) { paint(1); } };
  const timer = setTimeout(() => { raf = requestAnimationFrame(step); setTimeout(() => { if (!dead && !t0) paint(1); }, dur + 1200); }, 150);
  mapState.stop = () => { dead = true; cancelAnimationFrame(raf); clearTimeout(timer); refits.forEach(clearTimeout); };
}

// ---------- the panel ----------
const LINE_ICON = { train: 'transit', subway: 'transit', monorail: 'transit', tram: 'transit', bus: 'transit' };
function LineBadge({ line }) {
  return h('span', { className: `gp-line-badge kind-${line.kind}`, style: { background: line.color, color: line.text } }, line.kind === 'bus' ? SVGI('<rect x="5" y="3.5" width="14" height="14" rx="2.5"/><path d="M5 11h14M8 17.5v2M16 17.5v2"/><circle cx="8.5" cy="14" r=".8"/><circle cx="15.5" cy="14" r=".8"/>', 12) : null, line.name);
}
function BadgeRow({ sch }) {
  const parts = [];
  sch.segs.forEach((s, i) => {
    if (i) parts.push(h('span', { key: `c${i}`, className: 'gp-chev', 'aria-hidden': 'true' }, '›'));
    parts.push(s.type === 'walk' ? h('span', { key: i, className: 'gp-walk-mark', title: `Walk ${s.min} min` }, Icon('walk', 14)) : h(LineBadge, { key: i, line: s.line }));
  });
  return h('div', { className: 'gp-badges' }, parts);
}
const icsFor = (title, startMin, endMin, dateISO, where) => {
  const d = (dateISO || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  const t = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}${String(m % 60).padStart(2, '0')}00`;
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Google Plan prototype//EN\r\nBEGIN:VEVENT\r\nUID:${Date.now()}@google-plan-prototype\r\nDTSTART:${d}T${t(startMin)}\r\nDTEND:${d}T${t(endMin)}\r\nSUMMARY:${title}\r\nLOCATION:${where}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
};
function MapsDirections(props) {
  const ends = legEnds(props.draft, props.dayIndex, props.stopIndex);
  React.useEffect(() => () => clearDirMap(), []);
  if (!ends || !ends.to) return h(FX().k, { wide: true }, h(FX().b, { title: 'Directions', onBack: props.onBack, onClose: props.onClose }), h('div', { className: 'panel-scroll' }, Oops(() => {}, 'Directions aren’t available for this stop.')));
  return h(DirectionsInner, { ...props, ends, key: `${props.dayIndex}-${props.stopIndex}` });
}
function DirectionsInner({ ends, onMode, onBack, onClose }) {
  const initialMode = ends && ends.stop.mode ? ends.stop.mode : 'transit';
  const [mode, setMode] = React.useState(initialMode);
  const [swap, setSwap] = React.useState(false);
  const [sel, setSel] = React.useState(0);
  const [view, setView] = React.useState('list');
  const [when, setWhen] = React.useState({ kind: 'depart', time: ends ? ends.depart : 540 });
  const [whenOpen, setWhenOpen] = React.useState(false);
  const [optsOpen, setOptsOpen] = React.useState(false);
  const [prefs, setPrefs] = React.useState({ route: 'best', prefer: {} });
  const [anim, setAnim] = React.useState(0);
  const from = swap ? ends.to : ends.from; const to = swap ? ends.from : ends.to;
  const nowMin = (() => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); })();
  const baseTime = when.kind === 'now' ? nowMin : when.time;

  // compute every mode once per trip (v1.29: memoised, so switching modes, routes or menus never re-runs the router)
  const fromId = from && from.id; const prefsKey = JSON.stringify(prefs);
  const road = React.useMemo(() => (from && to ? roadLeg(from.id, to.id) : null), [fromId, to.id]);
  const foot = React.useMemo(() => (from && to ? walkPath(from.pos, to.pos) : null), [fromId, to.id]);   // real walking path, where we have one
  const straightKm = from && to ? kmBetween(from.pos, to.pos) : 0;
  const roadKm = road ? road.km : straightKm * 1.35;
  const footKm = foot ? foot.m / 1000 : roadKm;
  const carMin = road ? road.carMin : roadKm / 25 * 60;
  const rawTransit = React.useMemo(() => (from && to ? transitOptions(from.pos, to.pos, prefs) : []), [fromId, to.id, prefsKey]);
  const transit = React.useMemo(() => {
    const out = rawTransit.map((raw) => {
      let o = schedule(raw, from.pos, to.pos, baseTime);
      if (when.kind === 'arrive') for (let k = 0; k < 3 && o.end > when.time; k++) o = schedule(raw, from.pos, to.pos, o.start - (o.end - when.time) - 1);
      return o;
    });
    out.sort((a, b) => (prefs.route === 'fewer' ? a.rides.length - b.rides.length : 0) || (prefs.route === 'walk' ? a.walk - b.walk : 0) || a.end - b.end);
    return out;
  }, [rawTransit, baseTime, when.kind, when.time]);
  const modeMin = { car: carMin, motorbike: carMin * 0.9, transit: transit.length ? Math.min(...transit.map((t) => t.total)) : null, walk: footKm / WALK_KMH * 60, cycling: footKm / 15 * 60 };
  const bestMode = modeMin.transit && modeMin.walk > 25 ? 'transit' : modeMin.walk <= 25 ? 'walk' : 'car';
  modeMin.best = modeMin[bestMode];

  const onFoot = (m) => (m === 'walk' || m === 'cycling') && foot;   // walking and cycling follow the walking path
  const footVia = foot && foot.st ? foot.st.filter((x) => x[0]).slice().sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]) : [];
  const roadOption = (m) => (onFoot(m) ? { kind: m, min: modeMin[m], km: footKm, via: footVia, steps: roadSteps({ g: foot.pts, st: foot.st || [] }, to.name) }
    : { kind: m, min: modeMin[m], km: roadKm, via: road ? road.via : [], steps: road ? roadSteps(road, to.name) : [] });
  const options = mode === 'transit' ? transit : mode === 'best' ? [] : [roadOption(mode)];
  const selIndex = Math.min(sel, Math.max(0, options.length - 1));
  const picked = options[selIndex];

  // map: selected + alternatives
  const mapKey = `${from && from.id}|${to.id}|${mode}|${selIndex}|${baseTime}|${when.kind}|${JSON.stringify(prefs)}|${anim}`;
  const drawn = React.useRef(-1);   // v1.29: the route draws itself in only when Directions opens and on Replay; switching modes redraws at once
  React.useEffect(() => {
    if (!from) { clearDirMap(); return undefined; }
    const animate = drawn.current !== anim; const first = drawn.current < 0; drawn.current = anim;
    const t = setTimeout(() => {
      try {
        const ICONS = { transit: '<rect x="6" y="3" width="12" height="13" rx="3"/><path d="M6 10h12M9 19l-2 2M15 19l2 2"/><circle cx="9" cy="13" r=".9"/><circle cx="15" cy="13" r=".9"/>',
          walk: '<circle cx="13" cy="4.5" r="1.8"/><path d="M10 21l2-6 3 3v3M9.5 11l2.5-3 3 3 2 1M12 8l-1.5 6"/>', cycling: '<circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9l2 7"/>',
          car: '<path d="M5 15l1.5-5A2 2 0 0 1 8.4 8.5h7.2a2 2 0 0 1 1.9 1.5L19 15v3H5Z"/><circle cx="8" cy="15.5" r="1"/><circle cx="16" cy="15.5" r="1"/>' };
        const iconHTML = (m) => `<svg class="gp-callout-ic" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[m] || ICONS.car}</svg>`;
        let selected; const alternatives = [];
        if (mode === 'transit' && picked) {
          const segs = picked.segs.map((s) => ({ pts: s.pts || [s.a, s.b], walk: s.type === 'walk', color: s.line ? s.line.color : '#1A73E8' }));
          selected = { segs, stations: picked.rides.flatMap((r) => [r.a, r.b]), from: from.pos, to: to.pos, label: durText(picked.total), icon: iconHTML('transit') };
          transit.forEach((o, i) => { if (i !== selIndex) alternatives.push({ index: i, pts: o.segs.flatMap((s) => s.pts || [s.a, s.b]), label: durText(o.total), icon: iconHTML('transit') }); });
        } else {
          const m = mode === 'best' ? bestMode : mode;
          const pts = onFoot(m) ? foot.pts : road && road.g && road.g.length > 1 ? road.g : [from.pos, to.pos];
          selected = { segs: [{ pts, walk: m === 'walk', color: m === 'cycling' ? '#188038' : '#1A73E8' }], stations: [], from: from.pos, to: to.pos, label: durText(modeMin[m] || 1), icon: iconHTML(m) };
        }
        drawDirections({ selected, alternatives, onPick: (i) => { setSel(i); }, fitNow: first || animate ? true : 'ifNeeded', animate });
      } catch (e) { console.warn('[Google Plan] directions map', e); }
    }, first ? 200 : 0);
    return () => clearTimeout(t);
  }, [mapKey]);

  const { k: Panel } = FX();
  const setModeAndPlan = (m) => { setMode(m); setSel(0); setView('list'); if (m !== 'best' && onMode && !swap) { try { onMode(m); } catch (e) { /* plan unchanged */ } } };
  const link = from ? `https://www.google.com/maps/dir/?api=1&origin=${from.pos[0]},${from.pos[1]}&destination=${to.pos[0]},${to.pos[1]}&travelmode=${({ car: 'driving', motorbike: 'two-wheeler', transit: 'transit', walk: 'walking', cycling: 'bicycling', best: 'transit' })[mode]}` : '';
  const copyLink = () => { try { navigator.clipboard && navigator.clipboard.writeText(link); } catch (e) { /* blocked */ } toast('Link copied'); };
  const sendToPhone = () => toast('Sent to your phone (prototype: nothing is sent)');
  const whenLabel = when.kind === 'now' ? 'Leave now' : `${when.kind === 'depart' ? 'Depart at' : 'Arrive by'} ${fmtTime(when.time)}`;

  // ---------------- details view ----------------
  if (view === 'details' && picked) {
    const isTransit = mode === 'transit';
    const start = isTransit ? picked.start : baseTime; const end = isTransit ? picked.end : baseTime + Math.round(picked.min);
    const ics = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(icsFor(`${from.name} → ${to.name}`, start, end, isUndated(ends.day.date) ? iso(new Date()) : ends.day.date, to.name));
    return h(Panel, { wide: true },
      h('div', { className: 'gp-dd-head' },
        h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Back to routes', onClick: () => setView('list') }, Icon('back', 21)),
        h('div', null, h('small', null, `from ${from.name}`), h('small', null, `to ${to.name}`))),
      h('div', { className: 'panel-scroll gp-dd' },
        h('div', { className: 'gp-dd-sum' },
          h('div', null, h('b', null, `${fmtTime(start)} - ${fmtTime(end)}`), h('div', { className: 'gp-dd-dur' }, `(${durText(end - start)})`)),
          h('div', { className: 'gp-dd-actions' },
            h('button', { type: 'button', className: 'icon-button quiet', title: 'Send to your phone', 'aria-label': 'Send to your phone', onClick: sendToPhone }, SVGI('<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2M3 9l3 3-3 3"/>', 20)),
            h('button', { type: 'button', className: 'icon-button quiet', title: 'Share', 'aria-label': 'Share', onClick: () => (navigator.share ? navigator.share({ title: `${from.name} to ${to.name}`, url: link }).catch(() => {}) : copyLink()) }, SVGI('<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>', 20)),
            h('button', { type: 'button', className: 'icon-button quiet', title: 'Print', 'aria-label': 'Print', onClick: () => window.print() }, SVGI('<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>', 20)))),
        isTransit ? h(BadgeRow, { sch: picked }) : h('div', { className: 'gp-dd-via' }, `via ${picked.via.join(' and ') || 'local roads'}`),
        isTransit ? h('div', { className: 'gp-dd-meta' }, picked.firstRide && `${fmtTime(picked.firstRide.start)} from ${picked.firstRide.fromName}`, h('br'), `${money(picked)}`, h('span', { className: 'gp-meta-walk' }, Icon('walk', 13), ` ${picked.walk} min`))
          : h('div', { className: 'gp-dd-meta' }, distText(picked.km)),
        h('a', { className: 'gp-cal', href: ics, download: 'directions.ics' }, SVGI('<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>', 20), 'Add to Calendar'),
        isTransit ? h('div', { className: 'gp-tl' }, (() => {
          // stops along the way, merged when you arrive and leave from the same place (as Maps: "5:32 PM / 5:39 PM")
          const items = [{ node: true, name: from.name, arr: picked.start }];
          picked.segs.forEach((sg, i) => {
            const last = items[items.length - 1];
            if (sg.type === 'ride' && last.node) { last.dep = sg.start; last.wait = sg.wait; }
            items.push({ seg: sg });
            items.push({ node: true, name: sg.toName || to.name, arr: sg.end, end: i === picked.segs.length - 1 });
          });
          return items.map((it, i) => it.node
            ? h('div', { key: i, className: `gp-tl-row place ${it.end ? 'end' : ''}` },
              h('time', null, fmtTime(it.arr), it.dep && it.dep !== it.arr ? h(React.Fragment, null, h('br'), fmtTime(it.dep)) : null),
              h('i', { className: `gp-tl-node ${it.end ? 'end' : ''}` }), h('div', null, h('b', null, it.name)))
            : it.seg.type === 'walk'
              ? h('div', { key: i, className: 'gp-tl-row seg walk' }, h('time', null), h('i', { className: 'gp-tl-rail walk' }),
                h('div', null, h('span', { className: 'gp-tl-mode' }, Icon('walk', 15)), h('b', null, 'Walk'), h('small', null, `About ${it.seg.min} min, ${distText(it.seg.km * DETOUR)}`)))
              : h('div', { key: i, className: 'gp-tl-row seg ride' }, h('time', null, h('span', { className: 'gp-tl-kind', style: { color: it.seg.line.color } }, Icon('transit', 15))),
                h('i', { className: 'gp-tl-rail', style: { background: it.seg.line.color } }),
                h('div', null, h('div', { className: 'gp-tl-line' }, h(LineBadge, { line: it.seg.line }), h('span', null, it.seg.headsign)),
                  h('small', null, `${it.seg.min} min (${it.seg.stops} ${it.seg.stops === 1 ? 'stop' : 'stops'}) · Every ${it.seg.line.headway} min · ${it.seg.line.operator}`))));
        })()
        ) : h('ol', { className: 'gp-steps' }, picked.steps.map((st, i) => h('li', { key: i, className: st.arrive ? 'arrive' : '' },
          h('span', { className: `gp-turn ${st.turn || ''}`, 'aria-hidden': 'true' }, st.arrive ? '◎' : st.turn === 'left' ? '↰' : st.turn === 'right' ? '↱' : '↑'),
          h('div', null, h('b', null, st.text), st.m > 0 && h('small', null, distText(st.m / 1000)))))),
        isTransit && h('div', { className: 'gp-dd-cost' }, `Cost: ${money(picked)}`),
        isTransit && h('div', { className: 'gp-dd-tickets' }, h('b', null, 'Tickets and information'),
          [...new Set(picked.rides.map((r) => r.line.operator))].map((op) => h('span', { key: op }, op))),
        h('small', { className: 'gp-dd-note' }, isTransit ? 'Sample transit data: stations are real (OpenStreetMap); lines, departures and fares are simulated.' : onFoot(mode) ? 'Walking path from OpenStreetMap (OSRM foot profile). Turns are worked out from the path shape.' : 'Route from open-streetmap-mcp (OSRM). Turns are worked out from the route shape.')));
  }

  // ---------------- list view ----------------
  const tab = (m) => h('button', { key: m, type: 'button', role: 'tab', 'aria-selected': mode === m, className: `gp-mode-tab ${mode === m ? 'on' : ''}`, title: MODE_INFO[m].label, onClick: () => setModeAndPlan(m) },
    h('span', { className: 'gp-mode-ic' }, MODE_INFO[m].icon(20)), h('small', null, modeMin[m] ? durShort(modeMin[m]) : '—'));
  const transitRow = (o, i, compact) => h('div', { key: i, className: `gp-route ${i === selIndex && mode === 'transit' ? 'on' : ''}`, role: 'button', tabIndex: 0,
    onClick: () => { if (mode !== 'transit') setModeAndPlan('transit'); setSel(i); }, onKeyDown: (e) => e.key === 'Enter' && setSel(i) },
    h('span', { className: 'gp-route-ic' }, Icon('transit', 20)),
    h('div', { className: 'gp-route-main' },
      h('div', { className: 'gp-route-top' }, h('b', null, `${fmtTime(o.start)}—${fmtTime(o.end)}`), h('b', { className: 'gp-route-dur' }, durText(o.total))),
      h(BadgeRow, { sch: o }),
      !compact && i === selIndex && mode === 'transit' && h('div', { className: 'gp-route-more' },
        o.firstRide && h('small', null, `${fmtTime(o.firstRide.start)} from ${o.firstRide.fromName}`),
        h('small', null, `${money(o)}`, h('span', { className: 'gp-meta-walk' }, Icon('walk', 13), ` ${o.walk} min`)),
        h('button', { type: 'button', className: 'gp-details-link', onClick: (e) => { e.stopPropagation(); setView('details'); } }, 'Details'))));
  const roadRow = (m, i) => { const o = roadOption(m); return h('div', { key: m, className: `gp-route ${mode === m ? 'on' : ''}`, role: 'button', tabIndex: 0, onClick: () => setModeAndPlan(m) },
    h('span', { className: 'gp-route-ic' }, MODE_INFO[m].icon(20)),
    h('div', { className: 'gp-route-main' },
      h('div', { className: 'gp-route-top' }, h('b', null, `via ${o.via.join(' and ') || 'local roads'}`), h('b', { className: 'gp-route-dur' }, durText(o.min))),
      h('small', null, `${distText(o.km)}${m === 'car' ? ' · Fastest route' : ''}`),
      mode === m && h('button', { type: 'button', className: 'gp-details-link', onClick: (e) => { e.stopPropagation(); setView('details'); } }, 'Details'))); };

  return h(Panel, { wide: true },
    h('div', { className: 'gp-dir-top' },
      h('div', { className: 'gp-mode-tabs', role: 'tablist', 'aria-label': 'Travel mode' }, MODE_ORDER.map(tab)),
      h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Close directions', title: 'Close directions', onClick: onBack }, Icon('close', 21))),
    h('div', { className: 'gp-dir-fields' },
      h('div', { className: 'gp-dir-dots', 'aria-hidden': 'true' }, h('i', { className: 'o' }), h('i', { className: 'd' }), h('i', { className: 'd' }), h('i', { className: 'd' }), h('span', { className: 'pin' })),
      h('div', { className: 'gp-dir-inputs' },
        h('input', { type: 'text', readOnly: true, value: from ? from.name : '', placeholder: 'Add your hotel to start here', 'aria-label': 'Starting point' }),
        h('input', { type: 'text', readOnly: true, value: to.name, 'aria-label': 'Destination' })),
      h('button', { type: 'button', className: 'icon-button quiet gp-swap', 'aria-label': 'Reverse starting point and destination', title: 'Reverse starting point and destination', onClick: () => { setSwap(!swap); setSel(0); } },
        SVGI('<path d="M8 4v15M4.5 7.5 8 4l3.5 3.5M16 20V5M12.5 16.5 16 20l3.5-3.5"/>', 20))),
    h('div', { className: 'gp-dir-when' },
      h('div', { className: 'gp-when-wrap' },
        h('button', { type: 'button', className: 'gp-when', 'aria-expanded': whenOpen, onClick: () => setWhenOpen(!whenOpen) }, SVGI('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', 18), whenLabel, h('span', { 'aria-hidden': 'true' }, ' ▾')),
        whenOpen && h('div', { className: 'gp-menu gp-when-menu', role: 'menu' },
          [['now', 'Leave now'], ['depart', 'Depart at'], ['arrive', 'Arrive by']].map(([k, l]) => h('button', { key: k, type: 'button', role: 'menuitemradio', 'aria-checked': when.kind === k, onClick: () => { setWhen({ ...when, kind: k }); setWhenOpen(false); } }, l)))),
      when.kind !== 'now' && h('input', { type: 'time', className: 'gp-when-time', value: `${String(Math.floor(when.time / 60)).padStart(2, '0')}:${String(when.time % 60).padStart(2, '0')}`, 'aria-label': 'Time', onChange: (e) => { const [a, b] = e.target.value.split(':').map(Number); if (Number.isFinite(a)) setWhen({ ...when, time: a * 60 + (b || 0) }); } }),
      h('button', { type: 'button', className: 'gp-opts-btn', 'aria-expanded': optsOpen, onClick: () => setOptsOpen(!optsOpen) }, 'Options')),
    optsOpen && h('div', { className: 'gp-opts' },
      h('div', null, h('b', null, 'Routes'), [['best', 'Best route'], ['fewer', 'Fewer transfers'], ['walk', 'Less walking']].map(([k, l]) =>
        h('label', { key: k }, h('input', { type: 'radio', name: 'gp-route-pref', checked: prefs.route === k, onChange: () => setPrefs({ ...prefs, route: k }) }), ' ', l))),
      h('div', null, h('b', null, 'Prefer'), [['bus', 'Bus'], ['subway', 'Subway'], ['train', 'Train / tram']].map(([k, l]) =>
        h('label', { key: k }, h('input', { type: 'checkbox', checked: !!prefs.prefer[k], onChange: (e) => setPrefs({ ...prefs, prefer: { ...prefs.prefer, [k]: e.target.checked } }) }), ' ', l)))),
    h('div', { className: 'gp-dir-share' },
      h('button', { type: 'button', onClick: sendToPhone }, SVGI('<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18h2M3 9l3 3-3 3"/>', 18), 'Send directions to your phone'),
      h('button', { type: 'button', onClick: copyLink, disabled: !from }, SVGI('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 18), 'Copy link')),
    h('div', { className: 'panel-scroll gp-routes' },
      !from ? h('div', { className: 'gp-dir-empty' }, h('b', null, 'Add where you’re staying'), h('p', null, 'This is the first stop of the day. Add your hotel in the plan to get directions from it.'))
        : mode === 'best' ? h(React.Fragment, null,
          transit.slice(0, 2).map((o, i) => transitRow(o, i, true)),
          ['car', 'walk', 'cycling'].map((m, i) => roadRow(m, i)))
          : mode === 'transit' ? (transit.length ? h(React.Fragment, null,
            modeMin.walk <= 20 && modeMin.walk <= modeMin.transit && h('button', { type: 'button', className: 'gp-walk-faster', onClick: () => setModeAndPlan('walk') },
              h('span', { className: 'gp-route-ic' }, Icon('walk', 20)), h('span', null, h('b', null, `Walk ${durText(modeMin.walk)}`), h('small', null, `${distText(footKm)} · quicker than public transport`))),
            transit.map((o, i) => transitRow(o, i, false)))
            : h('div', { className: 'gp-dir-empty' }, h('b', null, 'No public transport found'), h('p', null, 'There’s no sample transit data for this trip. Try walking or driving.')))
            : roadRow(mode, 0),
      mode !== 'best' && from && h('button', { type: 'button', className: 'gp-tips-link', onClick: () => setAnim((x) => x + 1) }, SVGI('<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/>', 15), 'Replay route on map'),
      h('small', { className: 'gp-dd-note' }, mode === 'transit' || mode === 'best' ? 'Sample transit data: stations are real (OpenStreetMap); lines, departures and fares are simulated.' : onFoot(mode) ? 'Walking path from OpenStreetMap (OSRM foot profile).' : 'Road route from open-streetmap-mcp.')));
}
function DirWrap({ Comp, ...props }) { return h(MapsDirections, props); }

/* ---------- v1.14 · edit stops right on the plan (no separate Edit day page) ---------- */
function moveStop(draft, fd, fi, td, ti) {
  const { L } = FX();
  const days = draft.days.map((d) => ({ ...d, stops: d.stops.slice() }));
  const [stop] = days[fd].stops.splice(fi, 1); if (!stop) return draft;
  if (fd === td && ti > fi) ti -= 1;
  days[td].stops.splice(Math.max(0, Math.min(ti, days[td].stops.length)), 0, stop);
  return { ...draft, days: days.map((d, k) => (k === fd || k === td ? L(d) : d)) };
}
function removeStop(draft, di, si) {
  const { L, p } = FX();
  const stop = draft.days[di].stops[si]; if (!stop) return draft;
  const pl = p.get(stop.placeId) || {};
  if (EDITS.get(draft.id)?.delete(stop.placeId)) shareSubs.forEach((f) => f());
  return { ...draft, days: draft.days.map((d, k) => (k === di ? L({ ...d, stops: d.stops.filter((_, j) => j !== si) }) : d)),
    unusedPlaceIds: pl.source === 'maps' || draft.unusedPlaceIds.includes(stop.placeId) ? draft.unusedPlaceIds : [...draft.unusedPlaceIds, stop.placeId] };
}
const DRAG = { from: null };
function StopActions({ draft, setDraft, dayIndex, stopIndex }) {
  const [menu, setMenu] = React.useState(false);
  const ref = React.useRef(null);
  const locked = !!draft.locked;
  const day = draft.days[dayIndex]; const stop = day && day.stops[stopIndex]; const name = stop ? (FX().p.get(stop.placeId)?.name || 'this stop') : '';
  React.useEffect(() => { const row = ref.current && ref.current.closest('.overview-stop'); if (row) row.draggable = !locked; }, [locked]);
  React.useEffect(() => { if (!menu) return; const close = () => setMenu(false); setTimeout(() => document.addEventListener('click', close, { once: true })); return () => document.removeEventListener('click', close); }, [menu]);
  if (!stop || locked) return h('span', { ref, className: 'gp-stop-actions' });
  const act = (fn, msg) => (e) => { e.stopPropagation(); setMenu(false); setDraft(fn(draft)); msg && toast(msg); };
  const n = day.stops.length;
  return h('span', { ref, className: 'gp-stop-actions', onClick: (e) => e.stopPropagation() },
    h('span', { className: 'gp-drag', title: 'Drag to reorder or move to another day', 'aria-hidden': 'true' }, SVGI('<circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/>', 16)),
    h('button', { type: 'button', className: 'gp-kebab small', 'aria-label': `Edit ${name}`, 'aria-expanded': menu, onClick: (e) => { e.stopPropagation(); setMenu(!menu); } }, Icon('more', 18)),
    menu && h('div', { className: 'gp-menu gp-stop-menu', role: 'menu' },
      stopIndex > 0 && h('button', { type: 'button', role: 'menuitem', onClick: act((d) => moveStop(d, dayIndex, stopIndex, dayIndex, stopIndex - 1)) }, 'Move up'),
      stopIndex < n - 1 && h('button', { type: 'button', role: 'menuitem', onClick: act((d) => moveStop(d, dayIndex, stopIndex, dayIndex, stopIndex + 2)) }, 'Move down'),
      draft.days.map((d, k) => k !== dayIndex && h('button', { key: k, type: 'button', role: 'menuitem', onClick: act((dr) => moveStop(dr, dayIndex, stopIndex, k, dr.days[k].stops.length), `Moved ${name} to Day ${k + 1}`) }, `Move to Day ${k + 1}`)),
      h('button', { type: 'button', role: 'menuitem', className: 'danger', onClick: act((d) => removeStop(d, dayIndex, stopIndex), `Removed ${name}. It's in Unused pins`) }, 'Remove from plan')));
}
// one set of drag-and-drop listeners for the whole plan: drop on a stop to place it there, or on a day card to add it at the end
function DragHost({ draft, setDraft }) {
  const live = React.useRef(draft); live.current = draft;
  const setRef = React.useRef(setDraft); setRef.current = setDraft;
  React.useEffect(() => {
    const where = (el) => {
      const card = el.closest && el.closest('[data-jump-index]'); if (!card) return null;
      const di = Number(card.getAttribute('data-jump-index')); if (!Number.isFinite(di) || di >= live.current.days.length) return null;
      const row = el.closest('.overview-stop'); const rows = [...card.querySelectorAll('.overview-stop')];
      return { di, si: row ? rows.indexOf(row) : -1, row, card };
    };
    const clear = () => document.querySelectorAll('.gp-drop-before, .gp-drop-after, .gp-drop-day, .gp-dragging').forEach((x) => x.classList.remove('gp-drop-before', 'gp-drop-after', 'gp-drop-day', 'gp-dragging'));
    const start = (e) => { if (live.current.locked) return; const w = where(e.target); if (!w || !w.row) return; DRAG.from = { di: w.di, si: w.si }; w.row.classList.add('gp-dragging');
      try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', `${w.di}:${w.si}`); } catch (err) { /* old browsers */ } };
    const over = (e) => { if (!DRAG.from) return; const w = where(e.target); if (!w) return; e.preventDefault(); clear();
      if (w.row) { const r = w.row.getBoundingClientRect(); w.row.classList.add(e.clientY < r.top + r.height / 2 ? 'gp-drop-before' : 'gp-drop-after'); } else w.card.classList.add('gp-drop-day'); };
    const drop = (e) => { if (!DRAG.from) return; const w = where(e.target); clear(); const f = DRAG.from; DRAG.from = null; if (!w) return; e.preventDefault();
      let ti = live.current.days[w.di].stops.length;
      if (w.row) { const r = w.row.getBoundingClientRect(); ti = w.si + (e.clientY < r.top + r.height / 2 ? 0 : 1); }
      if (f.di === w.di && (ti === f.si || ti === f.si + 1)) return;
      const name = FX().p.get(live.current.days[f.di].stops[f.si]?.placeId)?.name || 'Stop';
      setRef.current(moveStop(live.current, f.di, f.si, w.di, ti)); toast(f.di === w.di ? `Moved ${name}` : `Moved ${name} to Day ${w.di + 1}`); };
    const end = () => { DRAG.from = null; clear(); };
    document.addEventListener('dragstart', start); document.addEventListener('dragover', over); document.addEventListener('drop', drop); document.addEventListener('dragend', end);
    return () => { document.removeEventListener('dragstart', start); document.removeEventListener('dragover', over); document.removeEventListener('drop', drop); document.removeEventListener('dragend', end); };
  }, []);
  return null;
}

/* v1.15 · Publish with your own banner: upload a picture (or pick one of the plan's photos), see the card, then publish */
const UPLOAD = '<path d="M12 16V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/>';
function shrinkImage(file) {
  // keep uploads light: scale to at most 1600px wide and re-encode as JPEG
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / img.naturalWidth); const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      try { resolve(c.toDataURL('image/jpeg', 0.86)); } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    img.src = url;
  });
}
/* v1.26 · "Add photos to the gallery", shared by the Publish and Publish update dialogs (up to 12, shown first in the plan's gallery) */
function GalleryPicker({ gallery, setGallery, setErr, setBusy }) {
  const ref = React.useRef(null);
  const ok = (f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type) && f.size <= 20 * 1024 * 1024;
  const take = (files) => { setErr(''); const list = [...files].filter(ok).slice(0, Math.max(0, 12 - gallery.length));
    if (files.length && !list.length) { setErr(gallery.length >= 12 ? 'The gallery holds up to 12 of your photos.' : 'Use JPG, PNG or WebP pictures under 20 MB.'); return; }
    setBusy(true); Promise.all(list.map(shrinkImage)).then((us) => setGallery((g) => [...g, ...us.map((src, k) => ({ id: `mine-${Date.now()}-${k}`, src }))]))
      .catch(() => setErr('One of those pictures couldn’t be opened.')).finally(() => setBusy(false)); };
  return h(React.Fragment, null,
    h('div', { className: 'list-label' }, `ADD PHOTOS TO THE GALLERY · ${gallery.length}`),
    h('div', { className: 'gp-banner-opts gp-gal-opts' },
      h('button', { type: 'button', className: 'gp-banner-upload', disabled: gallery.length >= 12, onClick: () => ref.current && ref.current.click() }, SVGI('<path d="M12 5v14M5 12h14"/>', 20), h('span', null, 'Add')),
      gallery.map((g) => h('span', { key: g.id, className: 'gp-gal-thumb' }, h('img', { src: g.src, alt: '' }),
        h('button', { type: 'button', 'aria-label': 'Remove photo', onClick: () => setGallery((x) => x.filter((y) => y.id !== g.id)) }, Icon('close', 14))))),
    h('input', { ref, type: 'file', multiple: true, accept: 'image/jpeg,image/png,image/webp,image/gif', hidden: true, onChange: (e) => { take(e.target.files); e.target.value = ''; } }));
}
function PublishDialog({ plan, pub, onClose, onDone }) {
  const { p } = FX();
  const ids = plan ? [...new Set(plan.days.flatMap((d) => d.stops.map((st) => st.placeId)))] : [...new Set(pub.days.flat())];
  const photos = ids.map(photoSrc).filter(Boolean).slice(0, 7);
  const [uploaded, setUploaded] = React.useState(pub && pub.coverUploaded ? pub.cover : null);
  const [cover, setCover] = React.useState(pub ? pub.cover : photos[0] || 'assets/japan-map-cover.png');
  const [title, setTitle] = React.useState(plan ? plan.name : pub.title);
  const [gallery, setGallery] = React.useState(pub && pub.gallery ? pub.gallery : []);
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [over, setOver] = React.useState(false);
  const fileRef = React.useRef(null);
  React.useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const take = (file) => {
    setErr('');
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) { setErr('Use a JPG, PNG or WebP picture.'); return; }
    if (file.size > 20 * 1024 * 1024) { setErr('That picture is over 20 MB. Try a smaller one.'); return; }
    setBusy(true);
    shrinkImage(file).then((url) => { setUploaded(url); setCover(url); }).catch(() => setErr('That picture couldn’t be opened. Try another one.')).finally(() => setBusy(false));
  };
  const cities = plan ? [...new Set(ids.map((id) => p.get(id)?.region).filter(Boolean))] : pub.cities;
  const nDays = plan ? plan.days.length : pub.days.length;
  const tile = (src, label, k) => h('button', { key: k, type: 'button', className: `gp-banner-opt ${cover === src ? 'active' : ''}`, 'aria-pressed': cover === src, 'aria-label': label, onClick: () => setCover(src) },
    h('img', { src, alt: '' }), cover === src && h('span', { className: 'gp-banner-tick' }, Icon('check', 14)));
  return ReactDOM.createPortal(h('div', { className: 'gp-modal', role: 'presentation', onClick: onClose },
    h('div', { className: 'gp-share gp-publish', role: 'dialog', 'aria-modal': 'true', 'aria-label': plan ? `Publish ${title}` : 'Change banner', onClick: (e) => e.stopPropagation() },
      h('div', { className: 'gp-share-title' }, h('b', null, plan ? 'Publish plan' : 'Publish update'),
        h('small', null, plan ? 'Other travellers will see this card. Pick a banner picture that shows what the trip is about, and add your own photos to the gallery.' : 'Update the banner and the gallery photos travellers see on its public page.')),
      h('div', { className: `gp-banner-preview ${over ? 'over' : ''}`,
        onDragOver: (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); setOver(true); } },
        onDragLeave: () => setOver(false),
        onDrop: (e) => { if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); } },
        h('img', { src: cover, alt: '' }),
        h('span', { className: 'gp-banner-days' }, `${nDays} ${nDays === 1 ? 'day' : 'days'}`),
        h('div', { className: 'gp-banner-copy' }, h('b', null, title || 'Untitled plan'), h('small', null, cities.join(' · '))),
        busy && h('span', { className: 'gp-banner-busy' }, 'Preparing picture…'),
        over && h('span', { className: 'gp-banner-busy' }, 'Drop to use this picture')),
      h('div', { className: 'list-label' }, 'BANNER'),
      h('div', { className: 'gp-banner-opts' },
        h('button', { type: 'button', className: 'gp-banner-upload', onClick: () => fileRef.current && fileRef.current.click() }, SVGI(UPLOAD, 20), h('span', null, uploaded ? 'Replace' : 'Upload')),
        uploaded && tile(uploaded, 'Your uploaded picture', 'up'),
        photos.filter((x) => x !== uploaded).map((src, k) => tile(src, `Photo ${k + 1} from this plan`, src))),
      h('input', { ref: fileRef, type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', hidden: true, onChange: (e) => { take(e.target.files[0]); e.target.value = ''; } }),
      err ? h('small', { className: 'gp-banner-err', role: 'alert' }, err) : h('small', { className: 'gp-banner-hint' }, 'JPG, PNG or WebP. Landscape pictures fit best. You can also drop a picture on the preview.'),
      h(GalleryPicker, { gallery, setGallery, setErr, setBusy }),
      h('small', { className: 'gp-banner-hint' }, 'Optional. Your photos appear first in the plan’s gallery, under “From you”. Up to 12.'),
      plan && h('label', { className: 'gp-publish-title' }, h('span', null, 'Title'), h('input', { type: 'text', value: title, maxLength: 60, onChange: (e) => setTitle(e.target.value) })),
      h('div', { className: 'gp-share-foot end' },
        h('button', { type: 'button', className: 'action-button outline', onClick: onClose }, 'Cancel'),
        h('button', { type: 'button', className: 'action-button soft', disabled: busy || !title.trim(), onClick: () => onDone(cover, title.trim(), cover === uploaded, gallery) }, plan ? 'Publish' : 'Publish update')),
      h('small', { className: 'gp-share-note' }, 'Prototype: pictures stay in this browser tab and aren’t uploaded anywhere.'))), document.body);
}

/* v1.6 · Plans home in the Google Maps "Saved" style: List (drafts) and Published (your profile) */
let homeTab = 'List';                       // remembered while the page is open
const publishedDrafts = new Map();          // draft id -> published plan made from it this session
const todayISO = () => new Date().toISOString().slice(0, 10);
function draftToPublished(d) {
  const { p } = FX();
  const ids = d.days.map((day) => day.stops.map((st) => st.placeId));
  const cities = [...new Set(ids.flat().map((id) => p.get(id)?.region).filter(Boolean))];
  const coverId = ids.flat().find((id) => photoSrc(id));
  return { id: `pub-${d.id}`, title: d.name, creator: 'me', country: COUNTRY_OF[cities[0]] || 'Japan', cities: cities.length ? cities : ['Tokyo'], cover: coverId ? photoSrc(coverId) : 'assets/japan-map-cover.png',
    mood: d.mood === 'Maxxx' ? 'Packed' : d.mood || 'Balanced', tags: ['New'], likes: 0, saves: 0, published: todayISO(), updated: todayISO(), days: ids, draftId: d.id,
    sig: sigOf(d), updatedAt: new Date() };
}
// v1.17: what a published plan looks like, to tell when the plan behind it has unpublished edits
const sigOf = (d) => JSON.stringify([d.name, d.days.map((day) => day.stops.map((st) => st.placeId))]);
const hasEdits = (plan, pub) => !!(plan && pub && pub.sig && sigOf(plan) !== pub.sig);
const pubStamp = (pub) => (pub.updatedAt ? fmtStamp(pub.updatedAt) : shortDate(pub.updated));
function updatePublished(plan, extra = {}) {
  const pub = publishedDrafts.get(plan.id); if (!pub) return;
  const fresh = draftToPublished(plan);
  Object.assign(pub, { title: plan.name, days: fresh.days, cities: fresh.cities, country: fresh.country, sig: fresh.sig, updatedAt: new Date(), updated: todayISO() }, extra);
  delete pub.pending;
  toast(`Published plan updated · ${fmtStamp(pub.updatedAt)}`); socialBump(); shareSubs.forEach((f) => f());
}
/* v1.21 · publish an update to a published plan: review changes, change the banner, add gallery photos, or save to draft */
const isEdited = (plan, pub) => !!pub && (hasEdits(plan, pub) || !!pub.pending);
// v1.22: leaving a published plan you changed keeps the edits as its draft, so the List shows Published + Edited and Publish update
function keepOnBack(draft) {
  const pub = draft && publishedDrafts.get(draft.id);
  if (!pub || !hasEdits(draft, pub)) return false;
  setTimeout(() => toast('Edits kept. Use ⋮ › Publish update when you’re ready'), 50);
  return true;
}
function changeSummary(plan, pub) {
  if (!plan) return 'Banner or gallery photos changed';
  const before = new Set(pub.days.flat()); const after = new Set(plan.days.flatMap((d) => d.stops.map((st) => st.placeId)));
  const added = [...after].filter((x) => !before.has(x)).length; const removed = [...before].filter((x) => !after.has(x)).length;
  const parts = [];
  if (added) parts.push(`${added} ${added === 1 ? 'place' : 'places'} added`);
  if (removed) parts.push(`${removed} ${removed === 1 ? 'place' : 'places'} removed`);
  if (!parts.length && hasEdits(plan, pub)) parts.push(plan.name !== pub.title ? 'Title changed' : 'Order of stops changed');
  return parts.length ? parts.join(' · ') : 'No itinerary changes';
}
let openUpdateFor = null; const updateSubs = new Set();
function openUpdate(plan, pub) { openUpdateFor = plan ? { plan, pub } : null; updateSubs.forEach((f) => f()); }
function UpdateHost() {
  const [, bump] = React.useState(0);
  React.useEffect(() => { const f = () => bump((x) => x + 1); updateSubs.add(f); return () => updateSubs.delete(f); }, []);
  return openUpdateFor ? h(UpdateDialog, { key: openUpdateFor.pub.id, ...openUpdateFor, onClose: () => openUpdate(null) }) : null;
}
function UpdateDialog({ plan, pub, onClose }) {
  const pend = pub.pending || {};
  const ids = [...new Set(plan.days.flatMap((d) => d.stops.map((st) => st.placeId)))];
  const photos = ids.map(photoSrc).filter(Boolean).slice(0, 7);
  const [cover, setCover] = React.useState(pend.cover || pub.cover);
  const [uploaded, setUploaded] = React.useState(pend.uploaded || (pub.coverUploaded ? pub.cover : null));
  const [gallery, setGallery] = React.useState(pend.gallery || pub.gallery || []);
  const [err, setErr] = React.useState(''); const [busy, setBusy] = React.useState(false);
  const bannerRef = React.useRef(null);
  React.useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const ok = (f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type) && f.size <= 20 * 1024 * 1024;
  const takeBanner = (f) => { setErr(''); if (!f) return; if (!ok(f)) { setErr('Use a JPG, PNG or WebP picture under 20 MB.'); return; }
    setBusy(true); shrinkImage(f).then((u) => { setUploaded(u); setCover(u); }).catch(() => setErr('That picture couldn’t be opened.')).finally(() => setBusy(false)); };
  const draft = () => { pub.pending = { cover, uploaded, gallery }; toast('Saved to draft. Publish the update when you’re ready'); socialBump(); shareSubs.forEach((f) => f()); onClose(); };
  const publish = () => { updatePublished(plan, { cover, coverUploaded: cover === uploaded, gallery }); onClose(); };
  const tile = (src, label, k) => h('button', { key: k, type: 'button', className: `gp-banner-opt ${cover === src ? 'active' : ''}`, 'aria-pressed': cover === src, 'aria-label': label, onClick: () => setCover(src) },
    h('img', { src, alt: '' }), cover === src && h('span', { className: 'gp-banner-tick' }, Icon('check', 14)));
  return ReactDOM.createPortal(h('div', { className: 'gp-modal', role: 'presentation', onClick: onClose },
    h('div', { className: 'gp-share gp-publish gp-update', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Publish update to ${pub.title}`, onClick: (e) => e.stopPropagation() },
      h('div', { className: 'gp-gf-top' }, h('b', null, 'Publish update'), h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Close', onClick: onClose }, Icon('close', 20))),
      h('small', { className: 'gp-update-sub' }, `Travellers see the version from ${pubStamp(pub)} until you publish.`),
      h('div', { className: 'gp-update-change' }, SVGI('<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="M13.5 6.5l4 4"/>', 16), h('span', null, h('b', null, 'Itinerary'), h('small', null, changeSummary(plan, pub)))),
      h('div', { className: 'gp-banner-preview' }, h('img', { src: cover, alt: '' }),
        h('span', { className: 'gp-banner-days' }, `${plan.days.length} days`),
        h('div', { className: 'gp-banner-copy' }, h('b', null, plan.name), h('small', null, pub.cities.join(' · '))),
        busy && h('span', { className: 'gp-banner-busy' }, 'Preparing pictures…')),
      h('div', { className: 'list-label' }, 'CHANGE BANNER'),
      h('div', { className: 'gp-banner-opts' },
        h('button', { type: 'button', className: 'gp-banner-upload', onClick: () => bannerRef.current && bannerRef.current.click() }, SVGI(UPLOAD, 20), h('span', null, uploaded ? 'Replace' : 'Upload')),
        uploaded && tile(uploaded, 'Your uploaded banner', 'up'),
        [pub.cover, ...photos].filter((x, k, a) => x && x !== uploaded && a.indexOf(x) === k).map((src, k) => tile(src, k === 0 ? 'Current banner' : `Photo ${k} from this plan`, src))),
      h('input', { ref: bannerRef, type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', hidden: true, onChange: (e) => { takeBanner(e.target.files[0]); e.target.value = ''; } }),
      h(GalleryPicker, { gallery, setGallery, setErr, setBusy }),
      err ? h('small', { className: 'gp-banner-err', role: 'alert' }, err) : h('small', { className: 'gp-banner-hint' }, 'Your photos appear first in the plan’s gallery, under “From you”. Up to 12.'),
      h('div', { className: 'gp-share-foot end' },
        h('button', { type: 'button', className: 'action-button outline', disabled: busy, onClick: draft }, 'Save to draft'),
        h('button', { type: 'button', className: 'action-button soft', disabled: busy, onClick: publish }, 'Publish update')),
      h('small', { className: 'gp-share-note' }, 'Prototype: pictures stay in this browser tab and aren’t uploaded anywhere.'))), document.body);
}
const LIST_ICON = '<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>';
// v1.14: one row for every plan of yours, labelled Draft or Published
function PlanRow({ plan, pub, onView, onOpenPub, onPublish, onUnpublish, onBanner, onUpdate, onEdit }) {
  useShares();
  const edits = isEdited(plan, pub);
  const [menu, setMenu] = React.useState(false);
  const id = plan ? plan.id : pub.id; const name = plan ? plan.name : pub.title;
  const isPub = !!pub;
  const nDays = plan ? plan.days.length : pub.days.length;
  const places = plan ? plan.days.reduce((a, d) => a + d.stops.length, 0) : pub.days.reduce((a, d) => a + d.length, 0);
  const shared = plan && !isPub ? sharedText(plan.id) : '';
  const open = () => (plan ? onView(plan.id) : onOpenPub(pub.id));
  React.useEffect(() => { if (!menu) return; const close = () => setMenu(false); setTimeout(() => document.addEventListener('click', close, { once: true })); return () => document.removeEventListener('click', close); }, [menu]);
  return h('div', { className: 'gp-draft-row' },
    h('button', { type: 'button', className: 'gp-draft-main', onClick: open },
      isPub && pub.cover ? h('span', { className: 'gp-draft-icon gp-row-cover' }, h('img', { src: pub.cover, alt: '' })) : h('span', { className: 'gp-draft-icon' }, SVGI(LIST_ICON, 20)),
      h('span', { className: 'gp-draft-copy' },
        h('span', { className: 'gp-row-title' }, h('b', null, name), h('em', { className: `gp-status ${isPub ? 'pub' : 'draft'}` }, isPub ? 'Published' : 'Draft'),
          edits && h('em', { className: 'gp-status edited' }, 'Edited')),
        h('small', null, `${nDays} ${nDays === 1 ? 'day' : 'days'} · ${places} places${isPub ? ` · ${fmtCount(pub.likes)} likes · ${fmtCount(pub.saves)} saves` : ''}`),
        isPub && h('small', { className: `gp-pub-stamp ${edits ? 'edits' : ''}` }, edits ? `Edits not published · live version from ${pubStamp(pub)}` : `Last updated ${pubStamp(pub)}`),
        shared && h('small', { className: 'gp-shared-line' }, SVGI(SHARE, 12), shared)),
      !isPub && plan && h(AvatarStack, { planId: plan.id, size: 22 })),
    h('button', { type: 'button', className: 'gp-kebab', 'aria-label': `More options for ${name}`, 'aria-expanded': menu, onClick: (e) => { e.stopPropagation(); setMenu(!menu); } }, Icon('more', 20)),
    menu && h('div', { className: 'gp-menu', role: 'menu' },
      !isPub && h('button', { type: 'button', role: 'menuitem', onClick: () => onView(plan.id) }, 'Open plan'),
      isPub && h('button', { type: 'button', role: 'menuitem', onClick: () => onOpenPub(pub.id) }, 'View public page'),
      isPub && h('button', { type: 'button', role: 'menuitem', onClick: () => onEdit(pub, plan) }, 'Edit plan'),
      isPub && h('button', { type: 'button', role: 'menuitem', onClick: () => (plan ? openUpdate(plan, pub) : onBanner(pub)) }, edits ? 'Publish update' : 'Update banner & photos'),
      !isPub && h('button', { type: 'button', role: 'menuitem', onClick: () => openShare(plan) }, 'Share to plan together'),
      !isPub && h('button', { type: 'button', role: 'menuitem', onClick: () => onPublish(plan) }, 'Publish plan'),
    ));
}
function PlansHome({ plans, saved, onNew, onView, onClose, onUse }) {
  seedShares();
  React.useEffect(() => { openShared(onUse); }, []);
  const { k: Panel, b: Header } = FX();
  const [tab, setTabState] = React.useState(homeTab);
  const [, bump] = React.useState(0);
  useSocial();
  const [stack, setStack] = React.useState(null);          // a published plan or creator opened from here
  const [showFollowing, setShowFollowing] = React.useState(false);   // hooks stay above the early return below
  const setOpenPub = (id) => setStack(id ? [{ plan: id }] : null);
  const setTab = (t) => { homeTab = t; setTabState(t); };
  const [filter, setFilter] = React.useState('All');
  const [publishing, setPublishing] = React.useState(null);   // { plan } to publish, or { pub } to change its banner
  const publish = (d, cover, title, uploaded, gallery) => {
    const pl = { ...draftToPublished(d), title: title || d.name, cover: cover || draftToPublished(d).cover, coverUploaded: !!uploaded, gallery: gallery || [] };
    publishedDrafts.set(d.id, pl); PUBLISHED.push(pl);
    toast(`Published "${pl.title}". It now shows as Published`); bump((x) => x + 1);
  };
  const confirmPublish = (cover, title, uploaded, gallery) => {
    const j = publishing; setPublishing(null);
    if (j.plan) publish(j.plan, cover, title, uploaded, gallery);
    else { Object.assign(j.pub, { cover, title: title || j.pub.title, coverUploaded: !!uploaded, gallery: gallery || [], updated: todayISO(), updatedAt: new Date() });
      toast(`Published plan updated · ${fmtStamp(j.pub.updatedAt)}`); socialBump(); bump((x) => x + 1); }
  };
  // v1.26: edit a published plan. Plans published before this session get an editable copy, linked so Publish update replaces the live version.
  const editPub = (pb, plan) => {
    if (plan) { onView(plan.id); return; }
    const d = generate({ name: pb.title, mood: pb.mood, days: pb.days.length }, [], `plan-${pb.id}-${Date.now()}`, { fixedDays: pb.days, source: 'published' });
    pb.draftId = d.id; pb.sig = sigOf(d); publishedDrafts.set(d.id, pb);
    onUse(d);
  };
  const unpublish = (d) => {
    const pl = publishedDrafts.get(d.id); publishedDrafts.delete(d.id);
    const k = PUBLISHED.indexOf(pl); if (k >= 0) PUBLISHED.splice(k, 1);
    toast(`"${d.name}" is a draft again`); bump((x) => x + 1);
  };
  if (stack) return h(Published, { initial: stack, onBack: () => setStack(null), onClose, onUse });
  const following = [...SOCIAL.follows];
  const drafts = plans.filter((pl) => !publishedDrafts.has(pl.id));
  const mine = plansBy('me').sort((a, b) => b.published.localeCompare(a.published));
  const me = CREATORS.me; const t = creatorTotals('me');
  const stat = (n, l, icon) => h('div', { className: 'gp-profile-stat' }, h('b', null, icon && SVGI(icon, 13), fmtCount(n)), h('small', null, l));
  return h(Panel, null,
    h(ShareHost), h(UpdateHost), h(CoachTour, { key: tab, id: tab === 'List' ? 'list' : tab === 'Explore' ? 'explore' : 'published' }),
    publishing && h(PublishDialog, { ...publishing, onClose: () => setPublishing(null), onDone: confirmPublish }),
    h(Header, { title: h('span', { className: 'gp-brand' }, h('img', { src: 'assets/plan-logo-77.png', alt: '', width: 28, height: 28 }), 'Google Plan'), onClose, hideBrand: true }),
    h('div', { className: 'location-tabs gp-home-tabs', role: 'tablist', 'aria-label': 'Your plans' }, ['List', 'Explore', 'My Published'].map((x) =>
      h('button', { type: 'button', key: x, role: 'tab', 'aria-selected': tab === x, className: tab === x ? 'active' : '', onClick: () => setTab(x) }, x))),
    h('div', { className: 'panel-scroll gp-home' },
      saved && tab === 'List' && h('div', { className: 'success-banner' }, Icon('check', 17), ' Plan saved to Google Plans'),
      tab === 'List' ? h(React.Fragment, null,
        h('button', { type: 'button', className: 'gp-new-plan', onClick: onNew }, Icon('plus', 18), 'New plan'),
        h('div', { className: 'jump-bar gp-filter gp-status-filter', role: 'group', 'aria-label': 'Show plans' }, ['All', 'Drafts', 'Published'].map((f) =>
          h('button', { key: f, type: 'button', className: filter === f ? 'active' : '', 'aria-pressed': filter === f, onClick: () => setFilter(f) }, f))),
        (() => {
          // drafts first, then everything you've published (newest first); a published plan made from a draft keeps its editable plan
          const rows = [
            ...drafts.map((pl) => ({ key: pl.id, plan: pl })),
            ...mine.map((pb) => ({ key: pb.id, pub: pb, plan: pb.draftId ? plans.find((x) => x.id === pb.draftId) : null })),
          ].filter((r) => filter === 'All' || (filter === 'Drafts' ? !r.pub : !!r.pub));
          return rows.length ? rows.map((r) => h(PlanRow, { key: r.key, plan: r.plan, pub: r.pub, onView, onOpenPub: setOpenPub, onPublish: (pl) => setPublishing({ plan: pl }), onUnpublish: unpublish, onBanner: (pb) => setPublishing({ pub: pb }), onEdit: editPub, onUpdate: (pl) => { updatePublished(pl); bump((x) => x + 1); } }))
            : h('div', { className: 'empty-unused' }, h('b', null, filter === 'Published' ? 'Nothing published yet' : filter === 'Drafts' ? 'No drafts' : 'No plans yet'),
              h('p', null, filter === 'Published' ? 'Publish a plan from its ⋮ menu to share it with other travellers.' : filter === 'Drafts' ? 'Plans you create are saved here until you publish them.' : 'Tap New plan to turn places you’ve saved in Maps into a day-by-day trip.'));
        })(),
        h('button', { type: 'button', className: 'gp-tips-link', onClick: () => replayTips('list') }, SVGI(TIP, 15), 'Show tips'))
      : tab === 'Explore' ? h(React.Fragment, null,
        h('div', { className: 'gp-explore-intro' }, h('b', null, 'Plans from travellers'), h('small', null, 'Curated by creators. Like, save or share a plan, or use it as your own.')),
        h(Published, { embedded: true, onPush: (v) => setStack([v]), onBack: () => {}, onClose, onUse }),
        h('button', { type: 'button', className: 'gp-tips-link', onClick: () => replayTips('explore') }, SVGI(TIP, 15), 'Show tips'))
      : h(React.Fragment, null,
        h('div', { className: 'gp-profile-head' }, h(Avatar, { id: 'me', size: 64 }),
          h('div', null, h('b', null, 'Freddy Chia'), h('small', null, me.handle), h('p', null, me.bio))),
        h('div', { className: 'gp-profile-stats gp-five' }, stat(me.followers, 'Followers'), h('button', { type: 'button', className: `gp-profile-stat gp-stat-following ${showFollowing ? 'on' : ''}`, 'aria-expanded': showFollowing, onClick: () => setShowFollowing(!showFollowing) },
          h('b', null, fmtCount(following.length)), h('small', null, 'Following')), stat(t.likes, 'Likes', HEART), stat(t.saves, 'Saves', BOOKMARK), stat(t.shares, 'Shares', SHARE)),
        t.plans ? h('div', { className: 'gp-pub-count' }, h('span', null, `Totals across ${t.plans} published ${t.plans === 1 ? 'plan' : 'plans'}`), h('span', { className: 'gp-sim' }, 'Sample data')) : null,
        showFollowing && h('div', { className: 'list-label gp-following-label' }, `FOLLOWING · ${following.length}`, h('button', { type: 'button', className: 'gp-todo-link', onClick: () => setShowFollowing(false) }, 'Hide')),
        !showFollowing ? null : following.length ? h('div', { className: 'gp-following' }, following.map((cid) => h(CreatorRow, { key: cid, id: cid, follow: true, onFollow: () => toggleFollowGlobal(cid), onOpen: (x) => setStack([{ creator: x }]) })))
          : h('div', { className: 'empty-unused' }, h('b', null, 'Not following anyone yet'), h('p', null, 'Follow creators in Explore to keep up with their plans.'),
            h('button', { type: 'button', className: 'action-button soft', onClick: () => setTab('Explore') }, 'Go to Explore')),
        h('div', { className: 'list-label' }, 'YOUR PUBLISHED PLANS'),
        mine.length ? h('div', { className: 'plans-list gp-mine' }, mine.map((pl) => h(PlanCard, { key: pl.id, pl, follows: {}, onOpen: setOpenPub })))
          : h('div', { className: 'empty-unused' }, h('b', null, 'Nothing published yet'), h('p', null, 'Make a plan in List, then publish it from its ⋮ menu so other travellers can use it.')),
        h('button', { type: 'button', className: 'gp-tips-link', onClick: () => replayTips('published') }, SVGI(TIP, 15), 'Show tips'))));
}

/* Step 2, shortened: suggested name, number of days, travel mood */
function suggestName(lists, n) {
  const { o } = FX();
  const regions = REGIONS.filter((r) => o.some((pl) => lists.includes(pl.listId) && pl.region === r));
  return `${regions.length ? regions.join(' & ') : 'My trip'} in ${n} days`;
}
function Details({ lists, onBack, onCreate, onClose }) {
  const { k: Panel, b: Header, v: Button } = FX();
  const [n, setN] = React.useState(5);
  const [name, setName] = React.useState(() => suggestName(lists, 5));
  const [edited, setEdited] = React.useState(false);
  const [mood, setMood] = React.useState('Balanced');
  const changeDays = (v) => { const nn = Math.min(14, Math.max(1, v)); setN(nn); if (!edited) setName(suggestName(lists, nn)); };
  return h(Panel, { wide: true },
    h(Header, { title: 'Trip details', step: 'Step 2 of 2', onBack, onClose }),
    h('div', { className: 'panel-progress complete' }, h('i'), h('i')),
    h('div', { className: 'panel-scroll with-footer details-scroll' },
      h('div', { className: 'panel-intro' }, h('div', { className: 'title' }, 'Make it yours'), h('p', null, 'Three quick choices. You can fine-tune everything in your plan.')),
      h('label', { className: 'field' }, h('span', null, 'Trip name'),
        h('div', null, h('input', { type: 'text', value: name, onChange: (e) => { setName(e.target.value); setEdited(true); }, 'aria-describedby': 'gp-name-hint' })),
        !edited && h('small', { id: 'gp-name-hint', style: { color: 'var(--ink-secondary)', fontWeight: 400 } }, 'Suggested from your lists. Tap to edit.')),
      h('div', { className: 'field' }, h('span', { id: 'gp-days-label' }, 'Number of days'),
        h('div', { role: 'group', 'aria-labelledby': 'gp-days-label', style: { display: 'flex', alignItems: 'center', gap: 'var(--space-3)', justifyContent: 'space-between' } },
          h('button', { type: 'button', className: 'icon-button', 'aria-label': 'One day fewer', disabled: n <= 1, onClick: () => changeDays(n - 1) }, h(Minus)),
          h('b', { 'aria-live': 'polite', style: { fontSize: '16px', fontWeight: 600 } }, `${n} ${n === 1 ? 'day' : 'days'}`),
          h('button', { type: 'button', className: 'icon-button', 'aria-label': 'One day more', disabled: n >= 14, onClick: () => changeDays(n + 1) }, Icon('plus')))),
      h('fieldset', { className: 'mood-field' }, h('legend', null, 'Travel mood'), h('p', null, 'How full should each day feel?'),
        h('div', null, ['Relaxed', 'Balanced', 'Packed'].map((m) => h('button', { type: 'button', key: m, className: mood === m ? 'selected' : '', 'aria-pressed': mood === m, onClick: () => setMood(m) }, h('b', null, m))))),
      h('div', { className: 'plan-note' }, h('div', null, h('b', null, 'Each day starts at 9:00 AM from your hotel'),
        h('small', null, `We group places by area and order each day for ${FX().o.some((pl) => lists.includes(pl.listId) && modeFor(pl.region) === 'car') ? 'getting around (by car in Bali)' : 'public transport'}. Your plan then lists what’s left: dates, hotels and travel between cities.`)))),
    h('div', { className: 'panel-footer' }, h(Button, { full: true, onClick: () => {
      onCreate({ name: name.trim() || suggestName(lists, n), days: n, startDate: UNDATED, endDate: addDays(UNDATED, n - 1), mood, leaveAt: '09:00' });
    } }, h('img', { className: 'gp-gem-icon', src: 'assets/new-google-icon.svg', alt: '', width: 20, height: 20 }), ' Create travel plan')));
}

/* Trip dates on the finished plan */
const withDates = (draft, v) => ({ ...draft, startDate: v, endDate: addDays(v, draft.days.length - 1), days: draft.days.map((d, k) => ({ ...d, date: addDays(v, k) })) });
/* v1.27 · "Your plan is ready" banner, from Figma Google - Asset 84:262 (desktop) and 84:290 (mobile).
   Task complete logo, summary chips with Material icons, tonal "Set dates" that opens the dates item in Still to do. */
const MI = { tune: 'M7.25833 13.8562C7.16389 13.7604 7.11667 13.6417 7.11667 13.5V10.75C7.11667 10.6083 7.16489 10.4896 7.26133 10.3937C7.35767 10.2979 7.47711 10.25 7.61967 10.25C7.76211 10.25 7.88056 10.2979 7.975 10.3937C8.06944 10.4896 8.11667 10.6083 8.11667 10.75V11.6333H13.5C13.6417 11.6333 13.7604 11.6816 13.8563 11.778C13.9521 11.8743 14 11.9938 14 12.1363C14 12.2788 13.9521 12.3972 13.8563 12.4917C13.7604 12.5861 13.6417 12.6333 13.5 12.6333H8.11667V13.5C8.11667 13.6417 8.06844 13.7604 7.972 13.8562C7.87567 13.9521 7.75622 14 7.61367 14C7.47122 14 7.35278 13.9521 7.25833 13.8562ZM2.5 12.6333C2.35833 12.6333 2.23961 12.5851 2.14383 12.4887C2.04794 12.3923 2 12.2729 2 12.1303C2 11.9879 2.04794 11.8694 2.14383 11.775C2.23961 11.6806 2.35833 11.6333 2.5 11.6333H5.61667C5.75833 11.6333 5.87711 11.6816 5.973 11.778C6.06878 11.8743 6.11667 11.9938 6.11667 12.1363C6.11667 12.2788 6.06878 12.3972 5.973 12.4917C5.87711 12.5861 5.75833 12.6333 5.61667 12.6333H2.5ZM5.25833 9.72283C5.16389 9.62706 5.11667 9.50833 5.11667 9.36667V8.5H2.5C2.35833 8.5 2.23961 8.45178 2.14383 8.35533C2.04794 8.259 2 8.13956 2 7.997C2 7.85456 2.04794 7.73611 2.14383 7.64167C2.23961 7.54722 2.35833 7.5 2.5 7.5H5.11667V6.6C5.11667 6.45833 5.16489 6.33956 5.26133 6.24367C5.35767 6.14789 5.47711 6.1 5.61967 6.1C5.76211 6.1 5.88056 6.14789 5.975 6.24367C6.06944 6.33956 6.11667 6.45833 6.11667 6.6V9.36667C6.11667 9.50833 6.06844 9.62706 5.972 9.72283C5.87567 9.81872 5.75622 9.86667 5.61367 9.86667C5.47122 9.86667 5.35278 9.81872 5.25833 9.72283ZM7.61667 8.5C7.475 8.5 7.35628 8.45178 7.2605 8.35533C7.16461 8.259 7.11667 8.13956 7.11667 7.997C7.11667 7.85456 7.16461 7.73611 7.2605 7.64167C7.35628 7.54722 7.475 7.5 7.61667 7.5H13.5C13.6417 7.5 13.7604 7.54822 13.8563 7.64467C13.9521 7.741 14 7.86044 14 8.003C14 8.14544 13.9521 8.26389 13.8563 8.35833C13.7604 8.45278 13.6417 8.5 13.5 8.5H7.61667ZM10.025 5.60617C9.93056 5.51039 9.88333 5.39167 9.88333 5.25V2.5C9.88333 2.35833 9.93156 2.23956 10.028 2.14367C10.1243 2.04789 10.2438 2 10.3863 2C10.5288 2 10.6472 2.04789 10.7417 2.14367C10.8361 2.23956 10.8833 2.35833 10.8833 2.5V3.36667H13.5C13.6417 3.36667 13.7604 3.41489 13.8563 3.51133C13.9521 3.60767 14 3.72711 14 3.86967C14 4.01211 13.9521 4.13056 13.8563 4.225C13.7604 4.31944 13.6417 4.36667 13.5 4.36667H10.8833V5.25C10.8833 5.39167 10.8351 5.51039 10.7387 5.60617C10.6423 5.70206 10.5229 5.75 10.3803 5.75C10.2379 5.75 10.1194 5.70206 10.025 5.60617ZM2.5 4.36667C2.35833 4.36667 2.23961 4.31844 2.14383 4.222C2.04794 4.12567 2 4.00622 2 3.86367C2 3.72122 2.04794 3.60278 2.14383 3.50833C2.23961 3.41389 2.35833 3.36667 2.5 3.36667H8.38333C8.525 3.36667 8.64378 3.41489 8.73967 3.51133C8.83544 3.60767 8.88333 3.72711 8.88333 3.86967C8.88333 4.01211 8.83544 4.13056 8.73967 4.225C8.64378 4.31944 8.525 4.36667 8.38333 4.36667H2.5Z', event: 'M8.8 11.8637C8.48889 11.5504 8.33333 11.1671 8.33333 10.7137C8.33333 10.2601 8.48989 9.87778 8.803 9.56667C9.11622 9.25556 9.49956 9.1 9.953 9.1C10.4066 9.1 10.7889 9.25656 11.1 9.56967C11.4111 9.88289 11.5667 10.2662 11.5667 10.7197C11.5667 11.1732 11.4101 11.5556 11.097 11.8667C10.7838 12.1778 10.4004 12.3333 9.947 12.3333C9.49344 12.3333 9.11111 12.1768 8.8 11.8637ZM3 14.6667C2.73333 14.6667 2.5 14.5667 2.3 14.3667C2.1 14.1667 2 13.9333 2 13.6667V3.33333C2 3.06667 2.1 2.83333 2.3 2.63333C2.5 2.43333 2.73333 2.33333 3 2.33333H4.08333V1.86667C4.08333 1.71556 4.13333 1.58889 4.23333 1.48667C4.33333 1.38444 4.46122 1.33333 4.617 1.33333C4.77278 1.33333 4.90333 1.38444 5.00867 1.48667C5.114 1.58889 5.16667 1.71556 5.16667 1.86667V2.33333H10.8333V1.86667C10.8333 1.71556 10.8833 1.58889 10.9833 1.48667C11.0833 1.38444 11.2112 1.33333 11.367 1.33333C11.5228 1.33333 11.6533 1.38444 11.7587 1.48667C11.864 1.58889 11.9167 1.71556 11.9167 1.86667V2.33333H13C13.2667 2.33333 13.5 2.43333 13.7 2.63333C13.9 2.83333 14 3.06667 14 3.33333V13.6667C14 13.9333 13.9 14.1667 13.7 14.3667C13.5 14.5667 13.2667 14.6667 13 14.6667H3ZM3 13.6667H13V6.5H3V13.6667ZM3 5.5H13V3.33333H3V5.5Z', place: 'M8 13.35C9.47778 12.0056 10.5694 10.7861 11.275 9.69167C11.9806 8.59722 12.3333 7.63333 12.3333 6.8C12.3333 5.48889 11.9139 4.41667 11.075 3.58333C10.2361 2.75 9.21111 2.33333 8 2.33333C6.78889 2.33333 5.76389 2.75 4.925 3.58333C4.08611 4.41667 3.66667 5.48889 3.66667 6.8C3.66667 7.63333 4.02778 8.59722 4.75 9.69167C5.47222 10.7861 6.55556 12.0056 8 13.35ZM7.64167 14.275C7.525 14.2361 7.42222 14.1722 7.33333 14.0833C6.86667 13.6611 6.36111 13.175 5.81667 12.625C5.27222 12.075 4.76667 11.4833 4.3 10.85C3.83333 10.2167 3.44444 9.55556 3.13333 8.86667C2.82222 8.17778 2.66667 7.48889 2.66667 6.8C2.66667 5.13333 3.20278 3.80556 4.275 2.81667C5.34722 1.82778 6.58889 1.33333 8 1.33333C9.41111 1.33333 10.6528 1.82778 11.725 2.81667C12.7972 3.80556 13.3333 5.13333 13.3333 6.8C13.3333 7.48889 13.1778 8.17778 12.8667 8.86667C12.5556 9.55556 12.1667 10.2167 11.7 10.85C11.2333 11.4833 10.7278 12.075 10.1833 12.625C9.63889 13.175 9.13333 13.6611 8.66667 14.0833C8.57778 14.1722 8.475 14.2361 8.35833 14.275C8.24167 14.3139 8.12222 14.3333 8 14.3333C7.87778 14.3333 7.75833 14.3139 7.64167 14.275ZM8.825 7.49167C9.05278 7.26389 9.16667 6.98889 9.16667 6.66667C9.16667 6.34444 9.05278 6.06944 8.825 5.84167C8.59722 5.61389 8.32222 5.5 8 5.5C7.67778 5.5 7.40278 5.61389 7.175 5.84167C6.94722 6.06944 6.83333 6.34444 6.83333 6.66667C6.83333 6.98889 6.94722 7.26389 7.175 7.49167C7.40278 7.71944 7.67778 7.83333 8 7.83333C8.32222 7.83333 8.59722 7.71944 8.825 7.49167Z', bookmark: 'M8 12L4.73333 13.4C4.4 13.5444 4.08333 13.518 3.78333 13.3207C3.48333 13.1234 3.33333 12.8443 3.33333 12.4833V2.91667C3.33333 2.65 3.43333 2.41667 3.63333 2.21667C3.83333 2.01667 4.06667 1.91667 4.33333 1.91667H11.6667C11.9333 1.91667 12.1667 2.01667 12.3667 2.21667C12.5667 2.41667 12.6667 2.65 12.6667 2.91667V12.4833C12.6667 12.8443 12.5167 13.1234 12.2167 13.3207C11.9167 13.518 11.6 13.5444 11.2667 13.4L8 12ZM8 10.9333L11.6667 12.4833V2.91667H4.33333V12.4833L8 10.9333ZM8 2.91667H4.33333H11.6667H8Z' };
const mIcon = (k, size) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', className: 'gp-mi' }, h('path', { d: MI[k], fill: 'currentColor' }));
function ReadyBanner({ draft, label }) {
  const dated = !isUndated(draft.startDate);
  const places = draft.days.reduce((a, d) => a + d.stops.length, 0);
  const n = draft.days.length; const unused = (draft.unusedPlaceIds || []).length;
  const chip = (icon, text) => h('span', { className: 'gp-ready-chip' }, mIcon(icon, 16), text);
  return h('div', { className: 'gp-ready' },
    h('div', { className: 'gp-ready-lead' },
      h('img', { className: 'gp-ready-logo', src: 'assets/task-complete.svg', alt: '', width: 44, height: 44 }),
      h('div', { className: 'gp-ready-text' },
        h('b', null, /READY/i.test(label || '') ? 'Your plan is ready' : 'Your plan'),
        h('div', { className: 'gp-ready-chips' },
          chip('tune', draft.mood === 'Maxxx' ? 'Packed' : draft.mood || 'Balanced'),
          chip('event', dated ? `${wkDate(draft.startDate)} – ${wkDate(draft.endDate)}` : `${n} ${n === 1 ? 'day' : 'days'}`),
          chip('place', `${places} ${places === 1 ? 'place' : 'places'}`),
          chip('bookmark', `${unused} unused ${unused === 1 ? 'pin' : 'pins'}`)))),
    !draft.locked && h('button', { type: 'button', className: 'gp-ready-btn', onClick: () => window.dispatchEvent(new CustomEvent('gp-set-dates')) },
      h('svg', { width: 18, height: 18, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, h('path', { d: MI.event, fill: 'currentColor' })), dated ? 'Change dates' : 'Set dates'));
}
function TripDates({ draft, setDraft }) {
  const n = draft.days.length; const none = isUndated(draft.startDate);
  const set = (v) => { if (!v) return; setDraft(withDates(draft, v)); toast(`Dates set: ${wkDate(v)} – ${wkDate(addDays(v, n - 1))}`); };
  if (none) return null;
  return h('div', { className: 'field-row', style: { margin: 'var(--space-4) 0 0' } },
    h('label', { className: 'field', style: { marginBottom: 0 } }, h('span', null, 'Start date'),
      h('div', null, Icon('calendar', 18), h('input', { type: 'date', className: 'gp-start-date', value: none ? '' : draft.startDate, min: iso(new Date()), disabled: !!draft.locked, 'aria-label': 'Start date', onChange: (e) => set(e.target.value) }))),
    h('div', { className: 'field', style: { marginBottom: 0 } }, h('span', null, 'End date'),
      h('div', { 'aria-live': 'polite' }, Icon('calendar', 18), h('span', { style: { fontWeight: 400, fontSize: '13px' } },
        none ? 'Not set' : wkDate(draft.endDate), ` · ${n} ${n === 1 ? 'day' : 'days'}`))));
}

/* ---------------- v1.2: activity (simulated), things to check, photo pins, day summary ---------------- */
const fmtTime = (m) => { m = ((Math.round(m) % 1440) + 1440) % 1440; const hh = Math.floor(m / 60); return `${hh % 12 || 12}:${String(m % 60).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`; };
const toMin = (t) => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
const fmtCount = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.0', '')}k` : String(Math.round(n)));
const dayLabel = (d) => new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${d}T00:00:00`));
function hash(s) { let x = 2166136261; for (const ch of s) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619); } return (x >>> 0) / 4294967295; }

// Typical hours [open, close] in decimal hours, entry type and notes. Typical values: the UI always says to check before going.
const HOURS = {
  sensoji: [6.5, 17], meiji: [6.67, 16.17], teamlab: [9, 22], skytree: [10, 21], ueno: [5, 23], tsukiji: [7, 14], omoide: [17, 24],
  ameyoko: [10, 20], kinkakuji: [9, 17], kiyomizu: [6, 18], ryoanji: [8, 17], ginkakuji: [8.5, 17], tenryuji: [8.5, 17], nishiki: [10, 18],
  'maps-tokyo-museum': [9.5, 17], 'maps-shibuya-sky': [10, 22.5], 'maps-hamarikyu': [9, 17], 'maps-shinjuku': [9, 16], 'maps-kodaiji': [9, 17.5],
  'maps-nijo': [8.75, 16], 'maps-todaiji': [7.5, 17.5], 'maps-okochi': [9, 17],
};
const RESERVE = {
  teamlab: ['Timed tickets. Slots sell out, so book before you go.', 'https://www.teamlab.art/e/planets/'],
  skytree: ['Booking ahead skips the ticket queue.', 'https://www.tokyo-skytree.jp/en/ticket/'],
  'maps-shibuya-sky': ['Timed tickets. Sunset slots sell out early.', 'https://www.shibuya-scramble-square.com/sky/'],
  'maps-tempura-kondo': ['Reservation recommended.', null],
};
const NOTES = {
  meiji: 'Opening hours follow sunrise and sunset, so they change through the year.',
  tsukiji: 'Many shops close on Sundays, public holidays and some Wednesdays.',
  nishiki: 'Some shops close on Wednesdays or Sundays.',
  omoide: 'Most bars open in the evening.',
  ichiran: 'Expect a queue at lunch and dinner.',
  'maps-sushi-dai': 'Long queues. Arrive early.',
  gion: 'Some private lanes ban photography, and fines may apply.',
  arashiyama: 'Busiest from 10 AM. Arrive early for a quieter walk.',
};
const CLOSED = { tsukiji: [0], nishiki: [3], 'maps-tokyo-museum': [1] };   // weekdays (0 = Sunday)
const HOLIDAYS_JP = { '2026-11-03': 'Culture Day', '2026-11-23': 'Labour Thanksgiving Day', '2026-12-31': 'New Year’s Eve', '2027-01-01': 'New Year’s Day',
  '2027-01-02': 'New Year holidays', '2027-01-03': 'New Year holidays', '2027-01-11': 'Coming of Age Day', '2027-02-11': 'National Foundation Day',
  '2027-02-23': 'Emperor’s Birthday', '2027-03-21': 'Vernal Equinox Day', '2027-04-29': 'Showa Day', '2027-05-03': 'Constitution Day',
  '2027-05-04': 'Greenery Day', '2027-05-05': 'Children’s Day' };
const HOLIDAYS_KR = { '2026-12-25': 'Christmas Day', '2027-01-01': 'New Year’s Day', '2027-02-06': 'Seollal holidays', '2027-02-07': 'Seollal', '2027-02-08': 'Seollal holidays',
  '2027-03-01': 'Independence Movement Day', '2027-05-05': 'Children’s Day', '2027-05-13': 'Buddha’s Birthday' };
const HOLIDAYS_ID = { '2026-12-25': 'Christmas Day', '2027-01-01': 'New Year’s Day' };   // v1.25: Bali (only fixed-date holidays)
const holidayOf = (date, region) => ({ 'South Korea': HOLIDAYS_KR, Indonesia: HOLIDAYS_ID }[COUNTRY_OF[region]] || HOLIDAYS_JP)[date];
const AUTUMN_KYOTO = new Set(['kiyomizu', 'kinkakuji', 'ginkakuji', 'tenryuji', 'arashiyama', 'fushimi', 'ryoanji', 'maps-kodaiji', 'maps-okochi', 'maps-philosopher']);

// Simulated weekly views per place (base popularity), used for the eye count.
const BASE = { sensoji: 30000, meiji: 18000, shibuya: 90000, teamlab: 7000, skytree: 12000, ueno: 40000, tsukiji: 15000, omoide: 6000, ichiran: 2500,
  ameyoko: 50000, fushimi: 25000, kinkakuji: 15000, kiyomizu: 20000, ryoanji: 4000, ginkakuji: 6000, arashiyama: 20000, tenryuji: 8000, nara: 30000,
  gion: 15000, nishiki: 20000,
  // v1.13 additions (sample daily visitors)
  'maps-tokyo-museum': 6000, 'maps-yanaka': 5000, 'maps-shibuya-sky': 4500, 'maps-odaiba': 9000, 'maps-hamarikyu': 3500, 'maps-shinjuku': 9000, 'maps-takeshita': 30000,
  'maps-kodaiji': 3500, 'maps-nijo': 8000, 'maps-yasaka': 12000, 'maps-okochi': 1500, 'maps-todaiji': 9000, 'maps-pontocho': 9000, 'maps-philosopher': 6000,
  gyeongbokgung: 25000, bukchon: 15000, changdeokgung: 8000, insadong: 20000, 'namsan-tower': 12000, ikseondong: 9000, ddp: 15000, 'lotte-tower': 8000,
  bongeunsa: 5000, hongdae: 40000, gwangjang: 30000, myeongdong: 50000, namdaemun: 20000, tongin: 4000 };
// Simulated hourly busyness 6 AM–10 PM, by kind of place.
function profile(id) {
  const pl = FX().p.get(id) || {}; const cat = (pl.category || (META[id] || [])[1] || '').toLowerCase();
  if (id === 'omoide' || cat.includes('bar') || cat.includes('alley')) return [0, 0, 0, 0, 1, 2, 2, 2, 2, 2, 3, 6, 9, 10, 9, 7, 4];
  if (cat.includes('market') || id === 'tsukiji') return [2, 5, 8, 10, 9, 8, 6, 4, 3, 2, 1, 1, 0, 0, 0, 0, 0];
  if (cat.includes('food') || cat.includes('ramen') || cat.includes('restaurant')) return [0, 1, 2, 3, 5, 9, 10, 7, 4, 3, 5, 8, 9, 7, 4, 2, 1];
  if (cat.includes('caf')) return [1, 3, 5, 7, 8, 9, 9, 10, 9, 7, 5, 3, 2, 1, 0, 0, 0];
  if (cat.includes('tower') || cat.includes('museum') || cat.includes('deck') || id === 'teamlab') return [0, 0, 0, 2, 4, 6, 7, 8, 9, 9, 10, 10, 9, 7, 5, 3, 1];
  if (id === 'shibuya' || cat.includes('landmark')) return [1, 2, 3, 4, 5, 6, 7, 7, 7, 8, 9, 10, 10, 9, 8, 6, 4];
  return [1, 3, 5, 7, 9, 10, 10, 9, 8, 6, 4, 2, 1, 0, 0, 0, 0];   // temples, shrines, parks, streets
}
// Busyness in Google Maps' style ("Usually busy around 12 PM"), from the simulated hourly profile.
const BUSY = ['Less busy', 'Busy', 'Very busy'];
function busyLevel(id, minutes, date) {
  const pr = profile(id), k = Math.max(0, Math.min(16, Math.floor(minutes / 60) - 6));
  const base = BASE[id] || 4000;
  let v = pr[k] * (base >= 25000 ? 1 : base >= 10000 ? 0.85 : 0.7);          // more popular places get busier
  if (date && !isUndated(date)) { const wd = new Date(`${date}T00:00:00`).getDay(); v *= wd === 0 || wd === 6 || holidayOf(date, regionOf(id)) ? 1.15 : 0.95; }
  return v >= 9 ? 2 : v >= 6 ? 1 : 0;
}
const hourLabel = (minutes) => { const hh = Math.floor(minutes / 60) % 24; return `${hh % 12 || 12} ${hh >= 12 ? 'PM' : 'AM'}`; };
function busyAt(id, minutes, date) { return BUSY[busyLevel(id, minutes, date)]; }
const busyText = (id, minutes, date) => `Usually ${busyAt(id, minutes, date).toLowerCase()} around ${hourLabel(minutes)}`;

/* Things to check: uncertainty about hours, closures, holidays, bookings and crowds. */
function warningsFor(id, date, arrive, leave) {
  const out = []; const pl = FX().p.get(id) || {};
  const hol = holidayOf(date, regionOf(id));
  if (hol) out.push({ kind: 'holiday', text: `${hol} (public holiday). Hours may differ and it may be busier.` });
  const wd = isUndated(date) ? -1 : new Date(`${date}T00:00:00`).getDay();
  if ((CLOSED[id] || []).includes(wd)) out.push({ kind: 'closed', text: `${pl.name} may be closed or partly closed on ${new Intl.DateTimeFormat('en', { weekday: 'long' }).format(new Date(`${date}T00:00:00`))}s.` });
  const hrs = HOURS[id];
  if (hrs && arrive != null) {
    if (arrive < hrs[0] * 60) out.push({ kind: 'hours', text: `Usually opens at ${fmtTime(hrs[0] * 60)}. You arrive at ${fmtTime(arrive)}.` });
    else if (hrs[1] < 24 && leave > hrs[1] * 60) out.push({ kind: 'hours', text: `Usually closes at ${fmtTime(hrs[1] * 60)}. Your visit runs to ${fmtTime(leave)}.` });
  }
  if (RESERVE[id]) out.push({ kind: 'reserve', text: RESERVE[id][0], link: RESERVE[id][1] });
  if (NOTES[id]) out.push({ kind: 'note', text: NOTES[id] });
  const md = date.slice(5);
  if (AUTUMN_KYOTO.has(id) && md >= '11-10' && md <= '12-07') out.push({ kind: 'crowd', text: 'Autumn leaves season. Expect crowds and longer queues.' });
  return out;
}

/* Arrival and leaving times for each stop of a day (same maths as the app's L()). */
function timeline(day) {
  const { p } = FX(); let t = toMin(day.startTime || '09:00'); const rows = [];
  for (const s of day.stops) { t += s.travelMinutes; const arrive = t; t += (p.get(s.placeId)?.duration || 60); rows.push({ stop: s, arrive, leave: t }); }
  let end = t;
  const last = day.stops[day.stops.length - 1];
  if (last && day.startHotel && day.startHotel.id && window.__legBetween) { const back = window.__legBetween(last.placeId, day.startHotel.id); if (back) end = t + Math.round(back.min * 1.3); }
  return { rows, end };
}
function dayStats(day) {
  const tl = timeline(day);
  const items = tl.rows.map((r) => ({ ...r, level: busyLevel(r.stop.placeId, r.arrive, day.date), busy: busyText(r.stop.placeId, r.arrive, day.date),
    views: views(r.stop.placeId), warnings: warningsFor(r.stop.placeId, day.date, r.arrive, r.leave) }));
  const counts = [0, 0, 0]; items.forEach((r) => counts[r.level]++);
  const travel = day.stops.reduce((a, s) => a + s.travelMinutes, 0);
  const busiest = items.slice().sort((a, b) => b.level - a.level || b.views - a.views)[0];
  return { items, counts, travel, busiest, end: tl.end };
}

const photoSrc = (id) => (INFO[id] && INFO[id].photo ? `photos/${id}.jpg` : null);
// Simulated "people viewed this place this week" (shown with an eye icon). Stable per place.
function views(id) { const v = (BASE[id] || 4000) * 0.55 * (0.8 + 0.4 * hash(`views:${id}`)); return Math.round(v / 100) * 100; }
const EYE = '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/>';
function photoPinHTML(point) {
  const pl = FX().p.get(point.id) || {}; const src = photoSrc(point.id);
  const inner = src ? `<img src="${src}" alt="">` : `<span class="map-crop japan-crop ${pl.crop || 'crop-a'}"></span>`;
  return `<button type="button" class="gp-photo-pin-box" style="--pin-color:${point.color}" aria-label="${esc(pl.name || '')}, stop ${point.order}. About ${fmtCount(views(point.id))} views this week (simulated)">` +
    `<span class="gp-photo-pin-img">${inner}</span><span class="gp-eye" aria-hidden="true">${svg(EYE, 11)}${fmtCount(views(point.id))}</span></button>`;
}

const IconWarn = (s = 16) => h('svg', { className: 'icon', viewBox: '0 0 24 24', width: s, height: s, 'aria-hidden': 'true' }, h('path', { d: 'M12 4 2.5 20h19ZM12 10v4M12 17h.01' }));
const IconPeople = (s = 16) => h('svg', { className: 'icon', viewBox: '0 0 24 24', width: s, height: s, 'aria-hidden': 'true' },
  h('circle', { cx: 9, cy: 8, r: 3 }), h('path', { d: 'M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6' }));
function WarnList({ items }) {
  return h('ul', { className: 'gp-warn-list' }, items.map((w, k) => h('li', { key: k },
    w.place && h('b', null, `${w.place}: `), w.text, w.link && h(React.Fragment, null, ' ', h('a', { href: w.link, target: '_blank', rel: 'noopener' }, 'Book on the official site')))));
}

/* v1.4 · Where the day starts: shown on the plan, edited in place (no separate page). */
const LOCK = '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>';
const UNLOCK = '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.7-1.5"/>';
const dayRegion = (d) => (d.stops[0] ? regionOf(d.stops[0].placeId) : (d.startHotel && d.startHotel.city) || 'Tokyo');
function StartRow({ draft, setDraft, dayIndex }) {
  const { I: HotelPicker, C: TimeField, v: Button, L, T, M } = FX();
  const day = draft.days[dayIndex]; const city = dayRegion(day);
  const has = !!(day.startHotel && day.startHotel.id);
  const [open, setOpen] = React.useState(false);
  const [hotel, setHotel] = React.useState(has ? day.startHotel : null);
  const [time, setTime] = React.useState(day.startTime || '09:00');
  const sameCity = draft.days.filter((d) => dayRegion(d) === city).length;
  const [all, setAll] = React.useState(true);
  React.useEffect(() => { setHotel(has ? day.startHotel : null); setTime(day.startTime || '09:00'); }, [day.startHotel && day.startHotel.id, day.startTime, open]);
  const rowRef = React.useRef(null);
  React.useEffect(() => {
    const f = (e) => { if (e.detail !== dayIndex) return; setOpen(true);
      setTimeout(() => { const el = document.querySelector(`[data-jump-index="${dayIndex}"] .gp-start-edit`); el && el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 60); };
    window.addEventListener('gp-open-start', f); return () => window.removeEventListener('gp-open-start', f);
  }, [dayIndex]);
  const save = () => {
    const days = draft.days.map((d, k) => (k === dayIndex || (all && dayRegion(d) === city))
      ? L({ ...d, startHotel: hotel || NO_HOTEL(city), startLocation: hotel ? hotel.name : '', startTime: time }) : d);
    setDraft({ ...draft, days }); setOpen(false);
    toast(hotel ? `${all && sameCity > 1 ? `All ${city} days` : `Day ${dayIndex + 1}`} now start${all && sameCity > 1 ? '' : 's'} from ${hotel.name}` : 'Start time updated');
  };
  if (!open) {
    return h('button', { type: 'button', className: `overview-start gp-start-row ${has ? '' : 'gp-start-missing'}`, disabled: !!draft.locked,
      'aria-expanded': false, onClick: () => setOpen(true) },
      Icon('pin', 15),
      has ? h('span', null, ' From ', h('b', null, day.startHotel.name), ` · ${T(M(day.startTime))}`)
        : h('span', null, h('b', null, 'Add where you’re staying'), ` · each day starts at ${T(M(day.startTime || '09:00'))}`),
      !draft.locked && h('span', { className: 'gp-start-cta' }, has ? 'Edit' : 'Add'));
  }
  return h('div', { className: 'gp-start-edit', role: 'group', 'aria-label': `Where Day ${dayIndex + 1} starts` },
    h(HotelPicker, { label: 'Starting location', selected: hotel, onSelect: setHotel }),
    h(TimeField, { label: 'Starting time', value: time, onChange: setTime }),
    sameCity > 1 && h('label', { className: 'gp-check' }, h('input', { type: 'checkbox', checked: all, onChange: (e) => setAll(e.target.checked) }),
      ` Use for all ${sameCity} ${city} days`),
    h('div', { className: 'gp-start-actions' },
      h(Button, { variant: 'outline', onClick: () => setOpen(false) }, 'Cancel'),
      h(Button, { onClick: save }, 'Save')));
}

/* ---------- v1.16 · one-line plan bar: padlock (Figma "Padlock v2") + who's planning + Share (Figma "Share v2") ---------- */
const live = { draft: null, setDraft: null };      // the plan on screen, for dialogs opened outside its tree
function Padlock({ locked }) {
  return h('svg', { className: `gp-padlock ${locked ? 'is-locked' : 'is-open'}`, viewBox: '0 0 18 18', width: 18, height: 18, 'aria-hidden': 'true' },
    h('path', { className: 'gp-shackle', d: 'M5.25 9V6C5.25 3.93 6.93 2.25 9 2.25C11.07 2.25 12.75 3.93 12.75 6V9', fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    h('g', { className: 'gp-lock-base' }, h('rect', { className: 'gp-lock-body', x: 3.75, y: 8.25, width: 10.5, height: 7.5, rx: 1.875 }), h('circle', { className: 'gp-keyhole', cx: 9, cy: 12, r: 1.125 })));
}
function SharePill({ onClick }) {
  const [go, setGo] = React.useState(0);
  return h('button', { type: 'button', className: `gp-share-pill ${go ? 'launch' : ''}`, key: go, onClick: () => { setGo((x) => x + 1); setTimeout(onClick, 260); } },
    h('svg', { viewBox: '0 0 18 18', width: 18, height: 18, 'aria-hidden': 'true', fill: 'none', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
      h('path', { d: 'M2 11V16H16V11' }), h('path', { className: 'gp-share-arrow', d: 'M9 11V1M13 5L9 1L5 5' })),
    'Share');
}
function PlanBar({ draft, setDraft }) {
  useShares();
  const locked = !!draft.locked;
  live.draft = draft; live.setDraft = setDraft; curPlanId = draft.id;
  React.useEffect(() => {
    const host = document.querySelector('.web-app'); host && host.classList.toggle('gp-locked', locked);
    return () => host && host.classList.remove('gp-locked');
  }, [locked]);
  const pub = publishedDrafts.has(draft.id);
  const sh = shareOf(draft.id); const n = sh.people.length;
  const names = sh.people.map((x) => personOf(x.id).name.split(' ')[0]);
  const who = n ? `With ${names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(' and ')}` : pub ? 'Published plan' : 'Only you';
  const toggle = () => { setDraft({ ...draft, locked: !locked }); toast(locked ? 'Unlocked. You can edit again' : 'Locked. Editing is off'); };
  return h('div', { className: `gp-planbar ${locked ? 'is-locked' : ''}` },
    h('button', { type: 'button', role: 'switch', 'aria-checked': locked, 'aria-label': locked ? 'Locked. Unlock to edit' : 'Unlocked. Lock to stop changes', className: `gp-lock-pill ${locked ? 'on' : ''}`, onClick: toggle },
      h(Padlock, { locked }), h('span', null, locked ? 'Locked' : 'Unlocked')),
    h('span', { className: 'gp-planbar-who' }, who),
    !pub && n > 0 && h('button', { type: 'button', className: 'gp-planbar-people', 'aria-label': `${who}. Manage sharing`, onClick: () => openShare(draft) }, h(AvatarStack, { planId: draft.id, size: 26 })),
    !pub && h(SharePill, { onClick: () => openShare(draft) }));
}

/* v1.17 · editing your own published plan: edits stay a draft until you update the live version */
function PubSync({ draft }) {
  useSocial(); useShares();
  const pub = publishedDrafts.get(draft.id); if (!pub) return null;
  const edits = isEdited(draft, pub);
  return h('div', { className: `gp-pubsync ${edits ? 'edits' : ''}`, role: 'status' }, h(UpdateHost),
    h('span', { className: 'gp-pubsync-ic' }, SVGI(edits ? '<path d="M4 20h4L19 9l-4-4L4 16Z"/><path d="M13.5 6.5l4 4"/>' : TICK, 16)),
    h('span', { className: 'gp-pubsync-copy' }, h('b', null, 'Published', edits && h('em', { className: 'gp-status edited' }, 'Edited')),
      h('small', null, edits ? `Travellers still see the version from ${pubStamp(pub)}.` : `Last updated ${pubStamp(pub)}`)),
    edits && h('button', { type: 'button', className: 'gp-todo-btn gp-pubsync-btn', onClick: () => openUpdate(draft, pub) }, 'Publish update'));
}

/* ---------- v1.16 · what's left before the trip: dates, hotels, getting between places ---------- */
const CITY_AIRPORTS = {
  Tokyo: [{ code: 'HND', name: 'Tokyo Haneda', tz: 9, note: '30 min to central Tokyo' }, { code: 'NRT', name: 'Tokyo Narita', tz: 9, note: '60–75 min to central Tokyo' }],
  Kyoto: [{ code: 'KIX', name: 'Osaka Kansai', tz: 9, note: '75 min to Kyoto on the Haruka express' }],
  Bali: [{ code: 'DPS', name: 'Bali Denpasar (Ngurah Rai)', tz: 8, note: '30–60 min by car to Seminyak or Ubud' }],
  Seoul: [{ code: 'ICN', name: 'Seoul Incheon', tz: 9, note: '45–60 min to Seoul Station on AREX' }, { code: 'GMP', name: 'Seoul Gimpo', tz: 9, note: '25 min to Seoul Station' }],
};
const DEST_CARRIERS = { Japan: [['NH', 'ANA', '#1A3D8F'], ['JL', 'Japan Airlines', '#C8102E']], 'South Korea': [['KE', 'Korean Air', '#00A3E0'], ['OZ', 'Asiana Airlines', '#9B1B30']], Indonesia: [['GA', 'Garuda Indonesia', '#00577F'], ['ID', 'Batik Air', '#B5121B']] };
// home airports: minutes to Tokyo / Osaka / Seoul / Bali, time zone in November, home carrier and low-cost carrier (sample schedules)
const ORIGINS = [
  { code: 'SIN', city: 'Singapore', tz: 8, min: [400, 390, 385, 165], air: ['SQ', 'Singapore Airlines', '#F2A900'], lcc: ['TR', 'Scoot', '#FFD400'], via: 'TPE' },
  { code: 'KUL', city: 'Kuala Lumpur', tz: 8, min: [410, 400, 395, 175], air: ['MH', 'Malaysia Airlines', '#0A4595'], lcc: ['D7', 'AirAsia X', '#E4002B'], via: 'TPE' },
  { code: 'HKG', city: 'Hong Kong', tz: 8, min: [260, 250, 215, 295], air: ['CX', 'Cathay Pacific', '#006564'], lcc: ['UO', 'HK Express', '#6C2C91'], via: 'TPE' },
  { code: 'TPE', city: 'Taipei', tz: 8, min: [190, 165, 150, 330], air: ['BR', 'EVA Air', '#00704A'], lcc: ['IT', 'Tigerair Taiwan', '#F47920'], via: 'OKA' },
  { code: 'BKK', city: 'Bangkok', tz: 7, min: [360, 345, 330, 250], air: ['TG', 'Thai Airways', '#5C2D91'], lcc: ['XJ', 'Thai AirAsia X', '#E4002B'], via: 'TPE' },
  { code: 'MNL', city: 'Manila', tz: 8, min: [260, 245, 240, 245], air: ['PR', 'Philippine Airlines', '#00338D'], lcc: ['5J', 'Cebu Pacific', '#F8B500'], via: 'TPE' },
  { code: 'SYD', city: 'Sydney', tz: 11, min: [600, 590, 625, 380], air: ['QF', 'Qantas', '#E40000'], lcc: ['JQ', 'Jetstar', '#FF5115'], via: 'MNL' },
  { code: 'LHR', city: 'London', tz: 0, min: [830, 850, 800, 1020], air: ['BA', 'British Airways', '#075AAA'], via: 'HKG' },
  { code: 'CDG', city: 'Paris', tz: 1, min: [820, 830, 790, 1030], air: ['AF', 'Air France', '#002157'], via: 'HKG' },
  { code: 'LAX', city: 'Los Angeles', tz: -8, min: [690, 720, 790, 1150], air: ['UA', 'United', '#005DAA'], lcc: ['ZG', 'ZIPAIR', '#1E2B37'], via: 'HNL' },
  { code: 'JFK', city: 'New York', tz: -5, min: [840, 870, 880, 1290], air: ['DL', 'Delta', '#C01933'], via: 'SEA' },
];
const cityIdx = (city) => (city === 'Bali' ? 3 : city === 'Seoul' ? 2 : city === 'Kyoto' ? 1 : 0);
const hashOf = (str) => [...str].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7);
const lightBg = (hex) => { const v = parseInt(hex.slice(1), 16); return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) > 170; };
const usd = (n) => `US$${Math.round(n).toLocaleString('en')}`;
function flightOptions(origin, airport, outbound) {
  const city = Object.keys(CITY_AIRPORTS).find((c) => CITY_AIRPORTS[c].includes(airport));
  const base = origin.min[cityIdx(city)] + (airport.code === 'NRT' || airport.code === 'GMP' ? 10 : 0);
  const country = COUNTRY_OF[city] || 'Japan';
  const [d1, d2] = DEST_CARRIERS[country];
  const from = outbound ? origin : airport; const to = outbound ? airport : origin;
  const fare = 120 + base * 1.05; const seed = hashOf(origin.code + airport.code + (outbound ? 'o' : 'r'));
  const deps = outbound ? ['08:45', '10:20', '23:55', '01:30', '13:05'] : ['10:30', '17:15', '22:40', '06:50', '12:20'];
  const rows = [
    { car: origin.air, dep: deps[0], min: base, price: fare },
    { car: d1, dep: deps[1], min: base + 5, price: fare * 1.08 },
    { car: d2, dep: deps[2], min: base - 10, price: fare * 0.97 },
    origin.lcc && base < 720 ? { car: origin.lcc, dep: deps[3], min: base + 15, price: fare * 0.56, lcc: true } : null,
    { car: d1, dep: deps[4], min: base + 165, price: fare * 0.79, via: origin.via },
  ].filter(Boolean);
  return rows.map((r, k) => {
    const dm = toMin(r.dep); const arr = dm + r.min + (to.tz - from.tz) * 60;
    return { ...r, id: `${r.car[0]}${k}`, no: `${r.car[0]} ${100 + ((seed >> (k * 3)) % 800)}`, from: from.code, to: to.code, arr, plusDays: Math.floor(arr / 1440), price: Math.round(r.price / 5) * 5 };
  });
}
const rank = (opts, sort) => opts.slice().sort(sort === 'Cheapest' ? (a, b) => a.price - b.price : (a, b) => (a.price / 4 + a.min) - (b.price / 4 + b.min));
function tripLegs(draft) {
  const cities = draft.days.map(dayRegion);
  const legs = [];
  if (CITY_AIRPORTS[cities[0]]) legs.push({ key: 'arrive', kind: 'arrive', to: cities[0], date: addDays(draft.startDate, -1), dayIndex: 0 });
  draft.days.forEach((d, k) => { if (d.transfer) legs.push({ key: `day-${k}`, kind: 'transfer', from: d.transfer.from, to: d.transfer.to, date: d.date, dayIndex: k }); });
  const last = cities[cities.length - 1];
  if (CITY_AIRPORTS[last]) legs.push({ key: 'home', kind: 'home', from: last, date: addDays(draft.endDate, 1), dayIndex: draft.days.length - 1 });
  return legs;
}
const bookingOf = (draft, key) => (draft.bookings || {})[key];
let openBookingFor = null;                       // leg key, read by BookingHost
const bookingSubs = new Set();
function openBooking(key) { openBookingFor = key; bookingSubs.forEach((f) => f()); }
const PLANE = '<path d="M21 15.5v-2l-8-5V3.8a1.5 1.5 0 0 0-3 0v4.7l-8 5v2l8-2.5v4.7L8 19v1.5l3.5-1 3.5 1V19l-2-1.3V13Z"/>';
const TRAIN = '<path d="M4 15.5C4 10 8 6 14 6h4a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M4 12h16M8 20l-1.5 1.5M16 20l1.5 1.5M14 6v6"/>';
const BUS = '<rect x="5" y="3.5" width="14" height="14" rx="2.5"/><path d="M5 11h14M8 17.5v2M16 17.5v2"/><circle cx="8.5" cy="14" r=".8"/><circle cx="15.5" cy="14" r=".8"/>';
const BED = '<path d="M3 18V6M3 14h18v4M21 14v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="10.5" r="1.8"/>';
const CAL = '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>';
const TICK = '<path d="M5 12.5l4.2 4.2L19 7"/>';
const kindIcon = (k) => (k === 'plane' ? PLANE : k === 'bus' ? BUS : TRAIN);
function legSummary(draft, leg) {
  const b = bookingOf(draft, leg.key);
  if (b) return { done: true, line: `${b.label} · ${b.when}` };
  if (leg.kind === 'transfer') {
    const opts = TRANSFER_OPTIONS[`${leg.from}>${leg.to}`] || []; const o = opts.find((x) => x.id === draft.days[leg.dayIndex].transfer.choice) || opts[0];
    return { done: false, icon: o ? o.kind : 'train', line: o ? `${o.name.replace(/ \(.*\)/, '')} · ${durText(o.min)} · ${o.fare}` : 'Pick how to travel' };
  }
  const home = ORIGINS.find((o) => o.code === draft.homeAirport);
  if (!home) return { done: false, icon: 'plane', line: 'Tell us where you fly from to see flights' };
  const opts = flightOptions(home, CITY_AIRPORTS[leg.kind === 'arrive' ? leg.to : leg.from][0], leg.kind === 'arrive');
  return { done: false, icon: 'plane', line: `${opts.length} flights from ${usd(Math.min(...opts.map((o) => o.price)))} · ${leg.kind === 'arrive' ? `${home.code} → ${leg.to}` : `${leg.from} → ${home.code}`}` };
}
// v1.28 update: the trip recap sits under the checklist, after the last day
function Checklist(props) { return h(React.Fragment, null, h(ChecklistBody, props), h(TripRecapButton, { draft: props.draft })); }
function ChecklistBody({ draft, setDraft }) {
  useShares();
  const [, bump] = React.useState(0);
  React.useEffect(() => { const f = () => bump((x) => x + 1); bookingSubs.add(f); return () => bookingSubs.delete(f); }, []);
  const [dateOpen, setDateOpen] = React.useState(false);
  const [collapsed, setCollapsed] = React.useState(false);
  const dateRow = React.useRef(null);
  React.useEffect(() => {   // v1.27: "Set dates" in the plan-ready banner jumps here with the date picker open
    const f = () => { setCollapsed(false); setDateOpen(true);
      setTimeout(() => { const el = dateRow.current; if (!el) return; el.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'center' });
        el.classList.remove('gp-flash'); void el.offsetWidth; el.classList.add('gp-flash'); }, 60); };
    window.addEventListener('gp-set-dates', f); return () => window.removeEventListener('gp-set-dates', f);
  }, []);
  const locked = !!draft.locked;
  const dated = !isUndated(draft.startDate);
  const cities = [...new Set(draft.days.map(dayRegion))];
  const cityHotel = cities.map((c) => ({ city: c, ok: draft.days.filter((d) => dayRegion(d) === c).every((d) => d.startHotel && d.startHotel.id),
    first: draft.days.findIndex((d) => dayRegion(d) === c && !(d.startHotel && d.startHotel.id)) }));
  const legs = tripLegs(draft);
  const legsDone = legs.filter((l) => bookingOf(draft, l.key)).length;
  const items = [dated, cityHotel.every((x) => x.ok), legs.length === legsDone];
  const left = items.filter((x) => !x).length;
  const n = draft.days.length;
  const setDates = (v) => { if (!v) return; setDraft(withDates(draft, v)); setDateOpen(false); toast(`Dates set: ${wkDate(v)} – ${wkDate(addDays(v, n - 1))}`); };
  const addHotel = (di) => window.dispatchEvent(new CustomEvent('gp-open-start', { detail: di }));
  const mark = (ok) => h('span', { className: `gp-todo-mark ${ok ? 'ok' : ''}`, 'aria-label': ok ? 'Done' : 'To do' }, ok ? SVGI(TICK, 14) : null);
  if (!left && collapsed) return h('button', { type: 'button', className: 'gp-todo gp-todo-done', onClick: () => setCollapsed(false) }, mark(true), h('b', null, 'Ready to go'), h('small', null, 'Dates, hotels and travel are sorted'));
  return h('section', { className: 'gp-todo', 'aria-label': 'Still to do for this trip' },
    h('div', { className: 'gp-todo-head' },
      h('b', null, left ? 'Still to do' : 'Ready to go'),
      h('span', { className: 'gp-todo-meter', 'aria-hidden': 'true' }, items.map((ok, k) => h('i', { key: k, className: ok ? 'ok' : '' }))),
      h('small', null, left ? `${3 - left} of 3 done` : 'All done'),
      !left && h('button', { type: 'button', className: 'gp-todo-link', onClick: () => setCollapsed(true) }, 'Hide')),
    // 1. dates
    h('div', { ref: dateRow, className: `gp-todo-row ${dated ? 'ok' : ''}` }, mark(dated),
      h('span', { className: 'gp-todo-ic' }, SVGI(CAL, 18)),
      h('div', { className: 'gp-todo-copy' }, h('b', null, 'Travel dates'),
        h('small', null, dated ? `${wkDate(draft.startDate)} – ${wkDate(draft.endDate)} · ${n} days` : `Not set. Dates bring in opening days, holidays and fares.`),
        dateOpen && !locked && h('label', { className: 'gp-todo-date' }, h('span', null, 'First day'),
          h('input', { type: 'date', autoFocus: true, min: iso(new Date()), value: dated ? draft.startDate : '', onChange: (e) => setDates(e.target.value) }),
          h('small', null, `${n} days, so you’re back after day ${n}.`))),
      !locked && h('button', { type: 'button', className: `gp-todo-btn ${dated ? 'quiet' : ''}`, 'aria-expanded': dateOpen, onClick: () => setDateOpen(!dateOpen) }, dateOpen ? 'Cancel' : dated ? 'Change' : 'Add dates')),
    // 2. hotels
    h('div', { className: `gp-todo-row ${items[1] ? 'ok' : ''}` }, mark(items[1]),
      h('span', { className: 'gp-todo-ic' }, SVGI(BED, 18)),
      h('div', { className: 'gp-todo-copy' }, h('b', null, 'Hotels'),
        h('span', { className: 'gp-todo-cities' }, cityHotel.map((x) => h('span', { key: x.city, className: x.ok ? 'ok' : '' }, x.ok ? SVGI(TICK, 12) : null, x.city))),
        !items[1] && h('small', null, 'Each day starts from your hotel, so travel times are rough until you add it.')),
      !locked && !items[1] && h('button', { type: 'button', className: 'gp-todo-btn', onClick: () => addHotel(cityHotel.find((x) => !x.ok).first) }, `Add ${cityHotel.find((x) => !x.ok).city} hotel`)),
    // 3. getting there and between cities
    h('div', { className: `gp-todo-row gp-todo-travel ${items[2] ? 'ok' : ''}` }, mark(items[2]),
      h('span', { className: 'gp-todo-ic' }, SVGI(PLANE, 18)),
      h('div', { className: 'gp-todo-copy' }, h('b', null, 'Flights and trains'),
        h('small', null, legs.length ? `${legsDone} of ${legs.length} booked` : 'Nothing to book'),
        h('div', { className: 'gp-legs' }, legs.map((leg) => {
          const sm = legSummary(draft, leg);
          const title = leg.kind === 'arrive' ? `Getting to ${leg.to}` : leg.kind === 'home' ? `Getting home from ${leg.from}` : `${leg.from} → ${leg.to}`;
          const when = leg.kind === 'transfer' ? `Day ${leg.dayIndex + 1}${dayHead(leg.date, 1)}` : dated ? wkDate(leg.date) : leg.kind === 'arrive' ? 'Before day 1' : `After day ${n}`;
          return h('div', { key: leg.key, className: `gp-leg ${sm.done ? 'ok' : ''}` },
            h('span', { className: 'gp-leg-ic' }, SVGI(sm.done ? TICK : kindIcon(sm.icon), 16)),
            h('span', { className: 'gp-leg-copy' }, h('b', null, title, h('em', null, when)), h('small', null, sm.line)),
            h('button', { type: 'button', className: `gp-todo-btn ${sm.done ? 'quiet' : ''}`, onClick: () => openBooking(leg.key) }, sm.done ? 'View' : leg.kind === 'transfer' ? 'Book' : 'Find flights'));
        })))));
}

/* ---------- v1.16 · booking sheet in the style of Google Flights (sample schedules; booking happens on the real site) ---------- */
const gfLink = (from, to, date) => `https://www.google.com/travel/flights?q=${encodeURIComponent(`Flights from ${from} to ${to}${date ? ` on ${date}` : ''} one way`)}`;
const OPERATOR = { train: ['SmartEX (JR Central)', 'https://smart-ex.jp/en/'], bus: ['Willer Express', 'https://willerexpress.com/en/'] };
function BookingHost() {
  const [, bump] = React.useState(0);
  React.useEffect(() => { const f = () => bump((x) => x + 1); bookingSubs.add(f); return () => bookingSubs.delete(f); }, []);
  if (!openBookingFor || !live.draft) return null;
  const leg = tripLegs(live.draft).find((l) => l.key === openBookingFor);
  if (!leg) return null;
  return h(BookingDialog, { key: leg.key, leg, draft: live.draft, setDraft: live.setDraft, onClose: () => openBooking(null) });
}
function BookingDialog({ leg, draft, setDraft, onClose }) {
  const [sort, setSort] = React.useState('Best');
  const [picked, setPicked] = React.useState(null);
  const [airportIx, setAirportIx] = React.useState(0);
  const booked = bookingOf(draft, leg.key);
  const dated = !isUndated(draft.startDate);
  const home = ORIGINS.find((o) => o.code === draft.homeAirport);
  React.useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const save = (next) => setDraft({ ...draft, ...next });
  const markBooked = (label, when, extra) => {
    save({ bookings: { ...(draft.bookings || {}), [leg.key]: { label, when } }, ...(extra || {}) });
    toast(`Marked as booked: ${label}`); onClose();
  };
  const unbook = () => { const b = { ...(draft.bookings || {}) }; delete b[leg.key]; save({ bookings: b }); toast('Booking removed from your checklist'); };
  const dateText = dated ? wkDate(leg.date) : leg.kind === 'arrive' ? 'Day before day 1' : leg.kind === 'home' ? 'Day after your last day' : `Day ${leg.dayIndex + 1}`;
  const isFlight = leg.kind !== 'transfer';
  const airports = isFlight ? CITY_AIRPORTS[leg.kind === 'arrive' ? leg.to : leg.from] : [];
  const airport = airports[airportIx] || airports[0];
  let rows = [];
  if (isFlight && home) rows = rank(flightOptions(home, airport, leg.kind === 'arrive'), sort);
  const tOpts = leg.kind === 'transfer' ? (TRANSFER_OPTIONS[`${leg.from}>${leg.to}`] || []) : [];
  const fromLabel = isFlight ? (leg.kind === 'arrive' ? (home ? `${home.city} (${home.code})` : 'Where from?') : `${airport.name} (${airport.code})`) : leg.from;
  const toLabel = isFlight ? (leg.kind === 'arrive' ? `${airport.name} (${airport.code})` : (home ? `${home.city} (${home.code})` : 'Where to?')) : leg.to;
  const chooser = h('div', { className: 'gp-gf-origins' }, h('b', null, leg.kind === 'arrive' ? 'Where are you flying from?' : 'Where are you flying home to?'),
    h('div', null, ORIGINS.map((o) => h('button', { key: o.code, type: 'button', className: `chip ${draft.homeAirport === o.code ? 'active' : ''}`, onClick: () => { save({ homeAirport: o.code }); setPicked(null); } }, `${o.city} `, h('small', null, o.code)))),
    h('small', null, 'Used for both your outbound and return flights. Change it any time.'));
  const flightRow = (r) => {
    const open = picked === r.id; const cheapest = r.price === Math.min(...rows.map((x) => x.price));
    const date = dated ? leg.date : null;
    return h('div', { key: r.id, className: `gp-gf-row ${open ? 'open' : ''}` },
      h('button', { type: 'button', className: 'gp-gf-main', 'aria-expanded': open, onClick: () => setPicked(open ? null : r.id) },
        h('span', { className: 'gp-gf-logo', style: { background: r.car[2], color: lightBg(r.car[2]) ? '#202124' : '#fff' } }, r.car[0]),
        h('span', { className: 'gp-gf-times' }, h('b', null, `${fmtTime(toMin(r.dep))} – ${fmtTime(r.arr)}`, r.plusDays > 0 && h('sup', null, `+${r.plusDays}`)), h('small', null, `${r.car[1]} · ${r.no}`)),
        h('span', { className: 'gp-gf-dur' }, h('b', null, durText(r.min)), h('small', null, `${r.from}–${r.to}`)),
        h('span', { className: 'gp-gf-stops' }, h('b', null, r.via ? '1 stop' : 'Nonstop'), h('small', null, r.via ? `via ${r.via}` : r.lcc ? 'Low-cost · bags extra' : 'Direct')),
        h('span', { className: 'gp-gf-price' }, h('b', { className: cheapest ? 'low' : '' }, usd(r.price)), h('small', null, 'one way'))),
      open && h('div', { className: 'gp-gf-book' },
        h('div', null, h('b', null, `Book with ${r.car[1]}`), h('small', null, `${usd(r.price)} · Economy · 1 adult${date ? ` · ${wkDate(date)}` : ''}`)),
        h('a', { className: 'action-button soft', href: gfLink(r.from, r.to, date), target: '_blank', rel: 'noopener noreferrer' }, 'Continue on Google Flights', SVGI('<path d="M14 5h5v5M19 5l-8 8M18 14v5H5V6h5"/>', 15)),
        h('button', { type: 'button', className: 'action-button outline', onClick: () => markBooked(`${r.car[1]} ${r.no}`, `${dated ? `${wkDate(leg.date)}, ` : ''}${fmtTime(toMin(r.dep))} ${r.from} → ${r.to}`) }, 'I’ve booked this')));
  };
  const transferRow = (o) => {
    const open = picked === o.id; const chosen = draft.days[leg.dayIndex].transfer.choice === o.id;
    const op = o.kind === 'plane' ? ['Google Flights', gfLink(o.name.match(/([A-Z]{3}) →/)?.[1] || leg.from, o.name.match(/→ ([A-Z]{3})/)?.[1] || leg.to, dated ? leg.date : null)] : OPERATOR[o.kind];
    return h('div', { key: o.id, className: `gp-gf-row ${open ? 'open' : ''}` },
      h('button', { type: 'button', className: 'gp-gf-main', 'aria-expanded': open, onClick: () => setPicked(open ? null : o.id) },
        h('span', { className: `gp-gf-logo k-${o.kind}` }, SVGI(kindIcon(o.kind), 16)),
        h('span', { className: 'gp-gf-times' }, h('b', null, `${fmtTime(toMin(o.dep))} – ${fmtTime(transferArrive(o))}`), h('small', null, o.name)),
        h('span', { className: 'gp-gf-dur' }, h('b', null, durText(o.min)), h('small', null, o.overnight ? 'Overnight' : `${o.from.replace(/ Station| Airport/, '')}–${o.to.replace(/ Station| Airport/, '')}`)),
        h('span', { className: 'gp-gf-stops' }, chosen ? h('b', { className: 'gp-in-plan' }, 'In your plan') : o.best ? h('b', null, 'Fastest') : h('b', null, ''), h('small', null, o.note.split(' · ')[0])),
        h('span', { className: 'gp-gf-price' }, h('b', null, o.fare.replace('about ', '~')), h('small', null, 'per person'))),
      open && h('div', { className: 'gp-gf-book' },
        h('div', null, h('b', null, `Book with ${op[0]}`), h('small', null, chosen ? 'This is the trip in your plan.' : `Day ${leg.dayIndex + 1} will start at ${fmtTime(dayStartAfter(o))} if you take this one.`)),
        h('a', { className: 'action-button soft', href: op[1], target: '_blank', rel: 'noopener noreferrer' }, `Continue on ${op[0].split(' (')[0]}`, SVGI('<path d="M14 5h5v5M19 5l-8 8M18 14v5H5V6h5"/>', 15)),
        h('button', { type: 'button', className: 'action-button outline', onClick: () => {
          const { L } = FX();
          markBooked(o.name.replace(/ \(.*\)/, ''), `${dated ? `${wkDate(leg.date)}, ` : `Day ${leg.dayIndex + 1}, `}${fmtTime(toMin(o.dep))}`, chosen ? null : { days: draft.days.map((d, k) => (k === leg.dayIndex ? L(applyTransfer(d, o)) : d)) });
        } }, 'I’ve booked this')));
  };
  return ReactDOM.createPortal(h('div', { className: 'gp-modal', role: 'presentation', onClick: onClose },
    h('div', { className: 'gp-share gp-gf', role: 'dialog', 'aria-modal': 'true', 'aria-label': isFlight ? 'Find flights' : `Travel from ${leg.from} to ${leg.to}`, onClick: (e) => e.stopPropagation() },
      h('div', { className: 'gp-gf-top' },
        h('b', null, isFlight ? 'Flights' : 'Trains and flights'),
        h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Close', onClick: onClose }, Icon('close', 20))),
      h('div', { className: 'gp-gf-chips' }, h('span', { className: 'chip' }, 'One way'), h('span', { className: 'chip' }, '1 adult'), h('span', { className: 'chip' }, isFlight ? 'Economy' : 'Reserved seat')),
      h('div', { className: 'gp-gf-route' },
        h('span', { className: 'gp-gf-field' }, h('small', null, 'From'), h('b', null, fromLabel)),
        h('span', { className: 'gp-gf-swap', 'aria-hidden': 'true' }, SVGI('<path d="M7 7h12l-3-3M17 17H5l3 3"/>', 16)),
        h('span', { className: 'gp-gf-field' }, h('small', null, 'To'), h('b', null, toLabel)),
        h('span', { className: 'gp-gf-field gp-gf-date' }, h('small', null, 'Date'), h('b', null, dateText))),
      !dated && h('div', { className: 'gp-gf-note' }, SVGI(CAL, 16), h('span', null, 'Your trip has no dates yet, so these are typical schedules and fares. Add dates in your checklist to search your days.')),
      booked && h('div', { className: 'gp-gf-booked' }, SVGI(TICK, 16), h('span', null, h('b', null, `Booked: ${booked.label}`), h('small', null, booked.when)), h('button', { type: 'button', className: 'gp-todo-link', onClick: unbook }, 'Not booked')),
      isFlight && airports.length > 1 && home && h('div', { className: 'jump-bar gp-filter', role: 'group', 'aria-label': 'Airport' }, airports.map((a, k) =>
        h('button', { key: a.code, type: 'button', className: k === airportIx ? 'active' : '', 'aria-pressed': k === airportIx, onClick: () => { setAirportIx(k); setPicked(null); } }, `${a.code} · ${a.name.split(' ').pop()}`))),
      isFlight && airport && h('small', { className: 'gp-gf-hint' }, `${airport.name}: ${airport.note}.`),
      isFlight && !home && chooser,
      isFlight && home && h(React.Fragment, null,
        h('div', { className: 'gp-gf-tabs', role: 'tablist' }, ['Best', 'Cheapest'].map((t) => h('button', { key: t, type: 'button', role: 'tab', 'aria-selected': sort === t, className: sort === t ? 'active' : '', onClick: () => setSort(t) },
          h('b', null, t), h('small', null, t === 'Best' ? `${usd(rank(rows, 'Best')[0].price)} · ${durText(rank(rows, 'Best')[0].min)}` : usd(Math.min(...rows.map((x) => x.price))))))),
        h('div', { className: 'gp-gf-list' }, rows.map(flightRow)),
        h('button', { type: 'button', className: 'gp-todo-link gp-gf-change', onClick: () => save({ homeAirport: null }) }, `Not flying ${leg.kind === 'arrive' ? 'from' : 'to'} ${home.city}? Change`)),
      !isFlight && h('div', { className: 'gp-gf-list' }, tOpts.map(transferRow)),
      h('small', { className: 'gp-share-note' }, h('span', { className: 'gp-sim' }, 'Sample'), ' schedules and fares. Booking happens on the airline’s, rail operator’s or Google Flights’ site; nothing is booked here.'))), document.body);
}

/* v1.4 · Lock the plan once it's right: hides every edit control. v1.16: one line with sharing, then the checklist. */
function LockBar({ draft, setDraft }) {
  seedShares();
  return h(React.Fragment, null, h(DragHost, { draft, setDraft }), h(PlanBar, { draft, setDraft }), h(PubSync, { draft }), h(BookingHost),
    h('button', { type: 'button', className: 'gp-tips-link gp-tips-plan', onClick: () => replayTips('plan') }, SVGI(TIP, 15), 'Show tips for this page'), h(ShareHost), h(CoachTour, { id: 'plan', delay: 1200 }));
}
/* v1.30 · Unused pins: tap one to see it on the map, with the day it fits best */
let unusedSel = null; const unusedSubs = new Set();
function pickUnused(id) { unusedSel = unusedSel === id ? null : id; unusedSubs.forEach((f) => f()); }
function bestDayFor(draft, id) {
  const { p, F, h: coords } = FX(); const at = coords[id]; const pl = p.get(id); if (!at || !pl || !draft) return null;
  const fmtKm = (d) => (d < 1 ? `${Math.max(50, Math.round(d * 20) * 50)} m` : `${d.toFixed(1)} km`);
  const opts = draft.days.map((d, k) => {
    const pts = d.stops.map((st) => ({ id: st.placeId, pos: coords[st.placeId] })).filter((x) => x.pos);
    if (d.stops.length && dayRegion(d) !== pl.region) return null;          // another city that day
    let near = null; pts.forEach((x) => { const dk = km(at, x.pos); if (!near || dk < near.km) near = { ...x, km: dk }; });
    let detour = near ? near.km * 2 : 3;                                        // cheapest place to slot it in
    for (let i = 0; i + 1 < pts.length; i++) detour = Math.min(detour, km(pts[i].pos, at) + km(at, pts[i + 1].pos) - km(pts[i].pos, pts[i + 1].pos));
    let end = null; try { end = timeline(F(d, id).day).end; } catch (e) { /* keep the estimate */ }
    const late = end ? Math.max(0, end - 20 * 60) / 60 : 0;
    return { k, near, end, score: detour + late * 2.5 + d.stops.length * 0.15 };
  }).filter(Boolean).sort((a, b) => a.score - b.score);
  const b = opts[0]; if (!b) return null;
  const why = [b.near ? `${fmtKm(b.near.km)} from ${p.get(b.near.id)?.name}` : 'This day has room', b.end ? `day ends about ${fmtTime(b.end)}` : ''].filter(Boolean).join(' · ');
  return { dayIndex: b.k, near: b.near, why };
}
function UnusedSuggest({ id }) {
  const [, bump] = React.useState(0);
  React.useEffect(() => { const f = () => bump((x) => x + 1); unusedSubs.add(f); return () => unusedSubs.delete(f); }, []);
  const on = unusedSel === id; const draft = live.draft;
  const sug = on && draft ? bestDayFor(draft, id) : null;
  React.useEffect(() => {
    const map = window.__mainMap; const { h: coords, p } = FX(); const at = coords[id];
    if (!on || !map || !at || !window.L) return undefined;
    const L = window.L; const color = sug ? DAY_COLORS[sug.dayIndex % DAY_COLORS.length] : '#5F6368';
    const g = L.layerGroup().addTo(map);
    if (sug && sug.near) L.polyline([at, sug.near.pos], { color, weight: 3, opacity: 0.9, dashArray: '2 7', lineCap: 'round', interactive: false }).addTo(g);
    L.marker(at, { icon: L.divIcon({ className: 'gp-unused-pin', html: `<span style="--pin-color:${color}"></span>`, iconSize: [28, 36], iconAnchor: [14, 34] }), zIndexOffset: 1200, keyboard: false })
      .bindTooltip(p.get(id)?.name || '', { direction: 'top', offset: [0, -34], permanent: true, className: 'gp-unused-tip' }).addTo(g);
    const panel = document.querySelector('.side-panel'); const left = panel ? panel.getBoundingClientRect().right : 0;
    const b = L.latLngBounds([at, ...(sug && sug.near ? [sug.near.pos] : [])]);
    const go = () => map.flyToBounds(b.pad(0.4), { paddingTopLeft: [left + 40, 80], paddingBottomRight: [40, 60], maxZoom: 15, duration: 0.6 });
    go();
    // the plan map refits when the visible day changes; if that moved the pin out of view, bring it back once
    const off = () => { const pt = map.latLngToContainerPoint(at); const sz = map.getSize(); return pt.x < left + 20 || pt.x > sz.x - 20 || pt.y < 20 || pt.y > sz.y - 20 || map.getZoom() < 13; };
    let tries = 0; const back = () => { if (tries < 3 && off()) { tries++; go(); } };
    map.on('moveend', back); const stop = setTimeout(() => map.off('moveend', back), 4000); const again = setTimeout(back, 1500);
    return () => { clearTimeout(stop); clearTimeout(again); map.off('moveend', back); map.removeLayer(g); };
  }, [on, id, sug && sug.dayIndex]);
  React.useEffect(() => () => { if (unusedSel === id) unusedSel = null; }, []);
  if (!on || !draft) return null;
  const day = sug && draft.days[sug.dayIndex];
  const add = () => {
    const { F, p } = FX(); const d = sug.dayIndex;
    live.setDraft({ ...draft, days: draft.days.map((x, k) => (k === d ? F(x, id).day : x)), unusedPlaceIds: draft.unusedPlaceIds.filter((x) => x !== id) });
    unusedSel = null; toast(`Added ${p.get(id)?.name} to Day ${d + 1}`);
  };
  return h('div', { className: 'gp-unused-suggest', style: { '--day-color': sug ? DAY_COLORS[sug.dayIndex % DAY_COLORS.length] : undefined }, onClick: (e) => e.stopPropagation() },
    sug ? h(React.Fragment, null,
      h('div', { className: 'gp-unused-suggest-head' }, h('span', null, h('b', null, `Fits best on Day ${sug.dayIndex + 1}`), day && day.title ? ` · ${day.title}` : ''), h('span', { className: 'gp-sim' }, 'Suggested')),
      h('small', null, sug.why),
      h('div', { className: 'gp-unused-suggest-actions' },
        h('button', { type: 'button', className: 'action-button soft', onClick: add }, Icon('plus', 15), ` Add to Day ${sug.dayIndex + 1}`)))
      : h('small', null, 'Shown on the map. No day in this city has room for it yet.'));
}
function SuggestTag({ draft, dayIndex, id }) {
  const sug = React.useMemo(() => (draft && id ? bestDayFor(draft, id) : null), [draft, id]);
  return sug && sug.dayIndex === dayIndex ? h('em', { className: 'gp-suggest-tag' }, 'Best fit') : null;
}

/* v1.4 · Lunch and dinner: suggest nearby food when the day has none. */
const isFood = (id) => { const pl = FX().p.get(id) || {}; return /-food$/.test(pl.listId || '') || id === 'nishiki' || pl.category === 'Food' || /food|market/i.test(pl.category || ''); };
function mealGaps(day) {
  const tl = timeline(day); if (!tl.rows.length) return [];
  const food = tl.rows.filter((r) => isFood(r.stop.placeId));
  const gaps = [];
  const lastLeave = tl.rows[tl.rows.length - 1].leave;
  if (lastLeave > 12 * 60 && !food.some((r) => r.leave > 11.5 * 60 && r.arrive < 14.5 * 60)) {
    const anchor = tl.rows.find((r) => r.leave >= 12 * 60) || tl.rows[tl.rows.length - 1];
    gaps.push({ meal: 'Lunch', anchor: anchor.stop.placeId });
  }
  const lastIsFood = isFood(tl.rows[tl.rows.length - 1].stop.placeId);
  if (!lastIsFood && !food.some((r) => r.leave > 18 * 60 || r.arrive >= 17 * 60)) gaps.push({ meal: 'Dinner', anchor: tl.rows[tl.rows.length - 1].stop.placeId });
  return gaps;
}
/* Put a meal where it belongs in the day: lunch around midday, dinner last. */
function mealInsert(day, id, meal) {
  const { D, L } = FX(); const n = day.stops.length;
  const at = (k) => { const stops = [...day.stops]; stops.splice(k, 0, D(id, day.dayMode)); const d = L({ ...day, stops }); return { day: d, index: k, row: timeline(d).rows[k], end: timeline(d).end }; };
  if (meal === 'Dinner') return at(n);
  const opts = Array.from({ length: n + 1 }, (_, k) => at(k));
  const inWindow = opts.filter((o) => o.row.arrive >= 11.5 * 60 && o.row.arrive <= 14 * 60).sort((a, b) => a.end - b.end);
  return inWindow[0] || opts.sort((a, b) => Math.abs(a.row.arrive - 12.5 * 60) - Math.abs(b.row.arrive - 12.5 * 60))[0];
}
function MealTips({ day, dayIndex, draft, setDraft }) {
  const { i: nearby, p, F, h: coords } = FX();
  const gaps = mealGaps(day); if (!gaps.length || !draft) return null;
  const inPlan = new Set(draft.days.flatMap((d) => d.stops.map((s) => s.placeId)));
  const region = dayRegion(day);
  const add = (id, meal) => {
    const res = mealInsert(draft.days[dayIndex], id, meal);
    setDraft({ ...draft, days: draft.days.map((d, k) => (k === dayIndex ? res.day : d)), unusedPlaceIds: draft.unusedPlaceIds.filter((x) => x !== id) });
    toast(`Added ${p.get(id)?.name} for ${meal.toLowerCase()} as stop ${res.index + 1}`);
  };
  return h('div', { className: 'gp-meals' }, gaps.map((g) => {
    const A = coords[g.anchor];
    const picks = nearby.filter((pl) => pl.category === 'Food' && pl.region === region && !inPlan.has(pl.id) && coords[pl.id])
      .map((pl) => ({ pl, km: km(A, coords[pl.id]) })).sort((a, b) => a.km - b.km).slice(0, 2);
    if (!picks.length) return null;
    return h('div', { key: g.meal, className: 'gp-meal' },
      h('div', { className: 'gp-meal-head' }, SVGI('<path d="M7 3v7M4 3v4c0 2 6 2 6 0V3M7 10v11M16 3v18M16 3c4 3 4 8 0 10"/>', 16),
        h('b', null, 'Add a food stop'), h('small', null, `for ${g.meal.toLowerCase()} near ${p.get(g.anchor)?.name}`)),
      picks.map(({ pl, km: d }) => h('div', { key: pl.id, className: 'gp-meal-row' },
        h(Thumb, { id: pl.id, crop: pl.crop }),
        h('div', null, h('b', null, pl.name), h('small', null, `${pl.area} · ${d * 1.25 < 1.5 ? `${Math.max(1, Math.round(d * 1.25 / 4.8 * 60))} min walk` : modeFor(region) === 'car' && window.__legBetween && window.__legBetween(g.anchor, pl.id) ? `${Math.round(window.__legBetween(g.anchor, pl.id).min)} min by car` : `${Math.round(8 + d * 1.25 / 22 * 60)} min by transit`}${INFO[pl.id] && INFO[pl.id].photo && INFO[pl.id].photo.sample ? ' · Sample photo' : ''}`)),
        h('button', { type: 'button', className: 'action-button outline gp-meal-add', onClick: (e) => { e.stopPropagation(); add(pl.id, g.meal); } }, Icon('plus', 14), ' Add'))));
  }));
}

/* In each day card: activity, things to check, and the day summary button. */
function DayInsights({ day, dayIndex, color, draft, setDraft }) {
  const [open, setOpen] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  if (!day.stops.length) return null;
  const st = dayStats(day); const { p } = FX();
  const warns = st.items.flatMap((r) => r.warnings.map((w) => ({ ...w, place: p.get(r.stop.placeId)?.name })));
  const holiday = holidayOf(day.date, dayRegion(day));
  const list = warns.filter((w) => w.kind !== 'holiday');
  if (holiday) list.unshift({ kind: 'holiday', text: `${holiday} (public holiday). Hours may differ and it may be busier.` });
  const shown = showAll ? list : list.slice(0, 2);
  const host = document.querySelector('.web-app');
  return h('div', { className: 'gp-insights', style: { '--day-color': color } },
    h('div', { className: 'gp-insights-row' }, IconPeople(), h('span', null, 'When you arrive: ',
      h('b', null, [[2, 'very busy'], [1, 'busy'], [0, 'less busy']].filter(([k]) => st.counts[k]).map(([k, t]) => `${st.counts[k]} ${t}`).join(' · '))),
      h('span', { className: 'gp-sim' }, 'Simulated')),
    st.busiest && st.busiest.level > 0 && h('div', { className: 'gp-insights-sub' }, `${p.get(st.busiest.stop.placeId)?.name}: ${st.busiest.busy.charAt(0).toLowerCase() + st.busiest.busy.slice(1)}`),
    list.length > 0 && h('div', { className: 'gp-warn' },
      h('div', { className: 'gp-warn-head' }, IconWarn(), h('b', null, `${list.length} ${list.length === 1 ? 'thing' : 'things'} to check`)),
      h(WarnList, { items: shown }),
      list.length > 2 && h('button', { type: 'button', className: 'action-button text gp-warn-more', onClick: (e) => { e.stopPropagation(); setShowAll(!showAll); } }, showAll ? 'Show less' : `Show all ${list.length}`)),
    h('button', { type: 'button', className: 'action-button soft gp-summary-btn', onClick: (e) => { e.stopPropagation(); setOpen(true); } }, 'View day summary'),
    open && host && ReactDOM.createPortal(h(DaySummary, { day, dayIndex, color, stats: st, warnings: list, onClose: () => setOpen(false) }), host));
}

/* Day summary: the day's route animated on the real map, plus a photo filmstrip from start to end. */
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finitePt = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
// The day's route as [lat, lng] points: road geometry when bundled, else straight hops between the stops
function dayRoute(day) {
  const { y } = FX();
  const stops = day.stops.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  const hotelId = day.startHotel && day.startHotel.id ? day.startHotel.id : '';
  const hotel = hotelId && finitePt(y[hotelId]) ? y[hotelId] : null;     // v1.4+: a day may have no hotel yet
  let pts = [];
  try { pts = (window.__roadFor ? window.__roadFor(hotelId, hotel, stops) : []) || []; } catch (e) { pts = []; }
  pts = pts.filter(finitePt);
  if (pts.length < 2) pts = (hotel ? [hotel] : []).concat(stops.map((s) => [s.lat, s.lng]));
  return { pts, stops, hotel };
}
function RouteMap({ day, color, onStep, replay }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    let map = null; let raf = 0; let start = 0; let alive = true;
    try {
      let { pts, stops, hotel } = dayRoute(day);
      if (!pts.length || !ref.current) return undefined;
      if (pts.length === 1) pts = [pts[0], pts[0]];
      map = L.map(ref.current, { zoomControl: false, attributionControl: false, scrollWheelZoom: false, dragging: true, keyboard: false });
      if (window.__osmLayer) window.__osmLayer().addTo(map);
      const bounds = L.latLngBounds(pts.concat(stops.map((s) => [s.lat, s.lng])));
      const fit = () => { try { map.invalidateSize(); map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16, animate: false }); } catch (e) { map.setView(bounds.getCenter(), 13); } };
      fit();                                                     // the map always has a view before anything is added
      if (hotel) L.marker(hotel, { icon: L.divIcon({ className: 'plan-hotel-pin', html: '<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18V8m0 7h16v3M7 15v-4h5a3 3 0 0 1 3 3v1M4 18v3m16-6v6"/></svg></span>', iconAnchor: [16, 16], iconSize: [32, 32] }), keyboard: false }).addTo(map);
      // where each stop sits along the route line
      const cum = [0]; for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + map.distance(pts[k - 1], pts[k]));
      const total = cum[cum.length - 1] || 1;
      let from = 0;
      const stopAt = stops.map((s) => { let best = from, bd = Infinity; for (let k = from; k < pts.length; k++) { const d = map.distance(pts[k], [s.lat, s.lng]); if (d < bd) { bd = d; best = k; } } from = best; return cum[best]; });
      const pins = stops.map((s, i) => L.marker([s.lat, s.lng], { icon: L.divIcon({ className: 'numbered-plan-pin gp-pin-pop', html: `<span style="--pin-color:${color}"><b>${i + 1}</b></span>`, iconAnchor: [15, 35], iconSize: [30, 37] }), keyboard: false, opacity: 0 }).addTo(map));
      const line = L.polyline([pts[0]], { color, weight: 5, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(map);
      const dot = L.circleMarker(pts[0], { radius: 7, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(map);
      const DUR = 1200 + 650 * stops.length;
      let t0 = null, shown = -1;
      const at = (d) => { let k = cum.findIndex((c) => c >= d); if (k <= 0) return { k: 0, p: pts[0] }; const f = (d - cum[k - 1]) / ((cum[k] - cum[k - 1]) || 1);
        return { k, p: [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * f, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * f] }; };
      const finish = () => {                                   // the end state: whole route, every pin
        try { line.setLatLngs(pts); dot.setStyle({ opacity: 0, fillOpacity: 0 }); pins.forEach((p) => p.setOpacity(1)); } catch (e) { /* map already gone */ }
        if (alive) onStep && onStep(null);
      };
      const frame = (ts) => {
        if (!alive) return;
        try {
          if (t0 === null) t0 = ts;
          const prog = REDUCED ? 1 : Math.min(1, (ts - t0) / DUR);
          const e = prog < 0.5 ? 2 * prog * prog : 1 - Math.pow(-2 * prog + 2, 2) / 2;   // ease in-out
          const d = e * total, { k, p } = at(d);
          line.setLatLngs(pts.slice(0, k).concat([p])); dot.setLatLng(p);
          stopAt.forEach((sd, i) => { if (d + 1 >= sd && i > shown) { shown = i; pins[i].setOpacity(1); const el = pins[i].getElement(); el && el.classList.add('is-bouncing'); onStep && onStep(i); } });
          if (prog < 1) raf = requestAnimationFrame(frame); else finish();
        } catch (e) { console.warn('[Google Plan] route animation stopped', e); finish(); }
      };
      // start once the dialog has its size; a timer backs up requestAnimationFrame when the tab is in the background
      start = setTimeout(() => { if (!alive) return; fit(); raf = requestAnimationFrame(frame); setTimeout(() => { if (alive && t0 === null) finish(); }, DUR + 1500); }, 250);
    } catch (e) {
      console.warn('[Google Plan] day summary map unavailable', e);
    }
    return () => { alive = false; clearTimeout(start); cancelAnimationFrame(raf); try { map && map.remove(); } catch (e) { /* already removed */ } };
  }, [replay]);
  return h('div', { ref, className: 'gp-summary-map', role: 'img', 'aria-label': `Animated route for ${day.title}` });
}
function DaySummary({ day, dayIndex, color, stats, warnings, onClose }) {
  const { p, g: IconButton } = FX();
  const [step, setStep] = React.useState(null);
  const [replay, setReplay] = React.useState(0);
  const [recap, setRecap] = React.useState(false);
  React.useEffect(() => { const k = (e) => e.key === 'Escape' && !document.querySelector('.gp-recap') && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const steps = [];
  steps.push(h('div', { key: 'start', className: 'gp-film-card gp-film-hotel' }, h('div', { className: 'gp-film-img gp-film-hotel-img' }, Icon('pin', 22)),
    h('b', null, (day.startHotel || {}).name || 'Your hotel'), h('small', null, (day.startHotel || {}).name ? `Leave ${fmtTime(toMin(day.startTime))}` : `Not added yet · start ${fmtTime(toMin(day.startTime))}`)));
  stats.items.forEach((r, i) => {
    const pl = p.get(r.stop.placeId) || {}; const src = photoSrc(r.stop.placeId);
    steps.push(h('div', { key: `leg${i}`, className: 'gp-film-leg' }, Icon(r.stop.mode, 16), h('small', null, `${r.stop.travelMinutes} min`)));
    steps.push(h('div', { key: r.stop.placeId, className: `gp-film-card ${step === i ? 'is-active' : ''}`, style: { '--day-color': color } },
      h('div', { className: 'gp-film-img' }, src ? h('img', { src, alt: '' }) : h('span', { className: `map-crop japan-crop ${pl.crop || 'crop-a'}` }), h('i', null, i + 1),
        h('span', { className: 'gp-eye' }, h('svg', { className: 'icon', viewBox: '0 0 24 24', width: 11, height: 11, 'aria-hidden': 'true', dangerouslySetInnerHTML: { __html: EYE } }), fmtCount(r.views))),
      h('b', null, pl.name), h('small', null, `${fmtTime(r.arrive)}–${fmtTime(r.leave)}`),
      h('small', { className: `gp-film-busy gp-busy-${r.level}` }, r.busy),
      r.warnings.length > 0 && h('small', { className: 'gp-film-warn' }, IconWarn(13), ` ${r.warnings.length} to check`)));
  });
  steps.push(h('div', { key: 'end', className: 'gp-film-leg' }, Icon(day.dayMode, 16), h('small', null, 'Back')));
  steps.push(h('div', { key: 'endc', className: 'gp-film-card gp-film-hotel' }, h('div', { className: 'gp-film-img gp-film-hotel-img' }, Icon('pin', 22)),
    h('b', null, (day.startHotel || {}).name || 'Your hotel'), h('small', null, (day.startHotel || {}).name ? `Back about ${fmtTime(stats.end)}` : 'Add it to see the time back')));
  return h('div', { className: 'modal-layer gp-summary-layer' },
    h('button', { type: 'button', className: 'modal-scrim', 'aria-label': 'Close', onClick: onClose }),
    h('div', { className: 'add-dialog gp-summary', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Day ${dayIndex + 1} summary` },
      h('div', { className: 'dialog-header' },
        h('div', null, h('div', { className: 'title' }, `Day ${dayIndex + 1}${dayHead(day.date)}`),
          h('p', null, `${day.title} · ${fmtTime(toMin(day.startTime))} – ${fmtTime(stats.end)} · ${day.stops.length} stops · ${stats.travel} min travelling`)),
        h(IconButton, { icon: 'close', label: 'Close', quiet: true, onClick: onClose })),
      h('div', { className: 'gp-summary-mapwrap' }, h(RouteMap, { day, color, onStep: setStep, replay }),
        h('button', { type: 'button', className: 'action-button soft gp-replay', onClick: () => setReplay((x) => x + 1) }, Icon('directions', 15), ' Replay route')),
      h('div', { className: 'gp-film', role: 'list' }, steps),
      h('button', { type: 'button', className: 'action-button gp-recap-open', onClick: () => setRecap(true) }, SVGI(SHARE, 16), 'Share day recap'),
      recap && h(Recap, { recap: dayRecap(day, dayIndex, stats), onClose: () => setRecap(false) }),
      h('div', { className: 'gp-summary-foot' },
        h('span', null, IconPeople(), ' Busyness is shown for the time you arrive. ', h('span', { className: 'gp-sim' }, 'Simulated')),
        warnings.length > 0 && h('div', { className: 'gp-warn' }, h('div', { className: 'gp-warn-head' }, IconWarn(), h('b', null, 'Things to check')), h(WarnList, { items: warnings })))));
}

/* v1.28 update · Day and trip recap: a 9:16 story card of the route you took, to save or share.
   v1.28 redesign (23 Nov): the day reads as a transit line in Google Maps' own vocabulary (stations, times, travel
   modes between them) on a white Maps sheet below a full-bleed photo, not a stack of big numbers. The Map style
   draws the real road route with direction chevrons, Maps teardrop pins and white place labels.
   Tracking is simulated in this prototype: the "tracked" route is the planned route. */
const kmOf = (pts) => { let m = 0; for (let k = 1; k < pts.length; k++) { const [a, b] = pts[k - 1], [c, d] = pts[k], r = Math.PI / 180;
  const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; m += 12742 * Math.asin(Math.sqrt(x)); } return m; };
const durOf = (min) => { const hh = Math.floor(min / 60), mm = Math.round(min % 60); return hh ? `${hh}h ${mm}m` : `${mm}m`; };
const loadImg = (src) => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src; });
const kmText = (km) => `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
// Material icons (24 px grid), drawn as paths so the card needs no icon font
const RICON = {
  route: 'M19 15.18V7c0-2.21-1.79-4-4-4s-4 1.79-4 4v10c0 1.1-.9 2-2 2s-2-.9-2-2V8.82C8.16 8.4 9 7.3 9 6c0-1.66-1.34-3-3-3S3 4.34 3 6c0 1.3.84 2.4 2 2.82V17c0 2.21 1.79 4 4 4s4-1.79 4-4V7c0-1.1.9-2 2-2s2 .9 2 2v8.18c-1.16.41-2 1.51-2 2.82 0 1.66 1.34 3 3 3s3-1.34 3-3c0-1.3-.84-2.4-2-2.82z',
  schedule: 'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z',
  place: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z',
  hotel: 'M7 13c1.66 0 3-1.34 3-3S8.66 7 7 7s-3 1.34-3 3 1.34 3 3 3zm12-6h-8v7H3V5H1v15h2v-3h18v3h2v-9c0-2.21-1.79-4-4-4z',
  calendar: 'M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V9h14v11z',
  walk: 'M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6l1.8-.7',
  transit: 'M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2.23l2-2H14l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-7H6V6h5v4zm2 0V6h5v4h-5zm3.5 7c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z',
  car: 'M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z',
  cycling: 'M15.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM5 12c-2.8 0-5 2.2-5 5s2.2 5 5 5 5-2.2 5-5-2.2-5-5-5zm0 8.5c-1.9 0-3.5-1.6-3.5-3.5s1.6-3.5 3.5-3.5 3.5 1.6 3.5 3.5-1.6 3.5-3.5 3.5zm5.8-10 2.4-2.4.8.8c1.3 1.3 3 2.1 5.1 2.1V9c-1.5 0-2.7-.6-3.6-1.5l-1.9-1.9c-.5-.4-1-.6-1.6-.6s-1.1.2-1.4.6L7.8 8.4c-.4.4-.6.9-.6 1.4 0 .6.2 1.1.6 1.4L11 14v5h2v-6.2l-2.2-2.3zM19 12c-2.8 0-5 2.2-5 5s2.2 5 5 5 5-2.2 5-5-2.2-5-5-5zm0 8.5c-1.9 0-3.5-1.6-3.5-3.5s1.6-3.5 3.5-3.5 3.5 1.6 3.5 3.5-1.6 3.5-3.5 3.5z',
};
const modeIcon = (m) => (m === 'walk' ? 'walk' : m === 'transit' ? 'transit' : m === 'cycling' ? 'cycling' : 'car');
const RF = '"Google Sans", Roboto, Arial, sans-serif';
const INK = '#1F1F1F', INK2 = '#5E5E5E', SURF = '#F1F3F4';
const drawIcon = (g, name, x, y, size, color) => { g.save(); g.translate(x, y); g.scale(size / 24, size / 24); g.fillStyle = color; g.fill(new Path2D(RICON[name])); g.restore(); };
const rrect = (g, x, y, w, hh, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + hh, r); g.arcTo(x + w, y + hh, x, y + hh, r); g.arcTo(x, y + hh, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
const fit = (g, text, max) => { if (g.measureText(text).width <= max) return text; let t = text; while (t.length > 1 && g.measureText(t + '…').width > max) t = t.slice(0, -1); return t.trimEnd() + '…'; };
const wrap2 = (g, text, max) => { const words = text.split(' '); let a = ''; let k = 0;
  for (; k < words.length; k++) { const t = a ? a + ' ' + words[k] : words[k]; if (g.measureText(t).width > max && a) break; a = t; }
  const rest = words.slice(k).join(' '); return rest ? [a, fit(g, rest, max)] : [a]; };
async function recapFonts() { try { await Promise.all([document.fonts.load(`500 76px ${RF}`), document.fonts.load(`400 30px ${RF}`), document.fonts.load(`700 30px ${RF}`)]); } catch (e) { /* next font */ } }
// chips: icon + text on the Maps surface grey; returns the right edge
function chips(g, x, y, list) {
  list.forEach(([ic, text]) => { g.font = `500 32px ${RF}`; const w = g.measureText(text).width + 104;
    rrect(g, x, y, w, 72, 36); g.fillStyle = SURF; g.fill(); drawIcon(g, ic, x + 26, y + 20, 32, INK2);
    g.fillStyle = INK; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(text, x + 70, y + 37); x += w + 16; });
  g.textBaseline = 'alphabetic'; return x;
}
/* v1.32 · Scan to open the plan: a mini QR in the recap's sign-off row.
   The link opens the live prototype on GitHub Pages with the plan and day in the query string
   (the prototype has no plan server, so a viewer lands in Google Plan, not in this exact plan). */
const PUBLIC_URL = 'https://feryferyanto1995.github.io/google-plan-prototype/';
// v1.33: the link carries the plan itself (name, mood, the places of each day) so a scan opens it on any phone.
// Place ids are short slugs, so a 5-day plan stays a few hundred characters and the QR stays scannable.
const recapLink = (dayIndex) => { const d = live.draft; const q = new URLSearchParams();
  if (d) { q.set('n', d.name || 'Shared plan'); if (d.mood) q.set('m', d.mood);
    q.set('d', d.days.map((dy) => dy.stops.map((st) => st.placeId).join(',')).join('~')); }
  if (dayIndex != null) q.set('day', String(dayIndex + 1));
  return PUBLIC_URL + '?' + q.toString(); };
// read a shared plan from the page URL once; the app opens the Plan panel on it at start
let SHARED_IN = (() => { try { const q = new URLSearchParams(location.search), d = q.get('d'); if (!d) return null;
  const days = d.split('~').map((x) => x.split(',').filter(Boolean)).filter((x) => x.length).slice(0, 14);
  return days.length ? { name: q.get('n') || 'Shared plan', mood: q.get('m') || 'Balanced', days, day: Math.max(1, +q.get('day') || 1) } : null; } catch (e) { return null; } })();
const bootScreen = () => (SHARED_IN ? 'plans' : 'map');
function openShared(onUse) {
  const sh = SHARED_IN; if (!sh) return; SHARED_IN = null;
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* file:// */ }
  const { p } = FX(); const days = sh.days.map((x) => x.filter((id) => p.has(id))).filter((x) => x.length);   // drop places this build doesn't know
  if (!days.length) { toast('This shared plan uses places that aren’t in this prototype'); return; }
  const d = generate({ name: sh.name, mood: sh.mood, days: days.length }, [], `plan-shared-${Date.now()}`, { fixedDays: days, source: 'shared' });
  onUse(d);
  toast(`Opened "${sh.name}", shared from a recap. Save it to keep your own copy`);
  if (sh.day > 1) setTimeout(() => { const b = [...document.querySelectorAll('.jump-bar button, .day-tabs button, button')].find((x) => x.textContent.trim() === `Day ${sh.day}`); b && b.click(); }, 900);
}
// draws a QR (with its white quiet zone) at x, y, size px; returns false when the library is missing
function drawQR(g, text, x, y, size) {
  if (typeof window.qrcode !== 'function') return false;
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(), quiet = 2, cell = Math.floor(size / (n + quiet * 2)), w = cell * (n + quiet * 2), ox = x + Math.round((size - w) / 2), oy = y + Math.round((size - w) / 2);
  rrect(g, ox, oy, w, w, 12); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#E3E3E3'; g.stroke();
  g.fillStyle = INK;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(ox + (c + quiet) * cell, oy + (r + quiet) * cell, cell, cell);
  return true;
}
// sign-off row: logo + name on the left, "Scan to open the plan" and the QR on the right; `note` sits under the name
function signOff(g, y, note, link) {
  return loadImg('assets/plan-logo-77.png').then((logo) => logo, () => null).then((logo) => {
    const W = 1080, Q = 132, qx = W - 64 - Q, qy = y - Q / 2 - 8;
    if (logo) g.drawImage(logo, 64, y - 36, 48, 48);
    g.fillStyle = INK; g.font = `500 36px ${RF}`; g.textAlign = 'left'; g.fillText('Google Plan', logo ? 126 : 64, y);
    if (note) { g.fillStyle = INK2; g.font = `400 20px ${RF}`; g.fillText(fit(g, note, 480), 64, y + 38); }
    if (link && drawQR(g, link, qx, qy, Q)) {
      g.textAlign = 'right'; g.fillStyle = INK; g.font = `500 28px ${RF}`; g.fillText('Scan to open', qx - 24, y - 12);
      g.fillStyle = INK2; g.font = `400 24px ${RF}`; g.fillText('the full plan', qx - 24, y + 22);
    }
  });
}
const photoCredit = (id) => { const c = id && INFO[id] && INFO[id].photo; return c ? `Photo: ${c.artist || 'Wikimedia Commons'}${c.license ? ', ' + c.license : ''}` : ''; };

const dayRecap = (day, dayIndex, stats) => {
  const r = dayRoute(day), color = DAY_COLORS[dayIndex % DAY_COLORS.length], { p } = FX();
  const hotel = (day.startHotel || {}).name || '', start = toMin(day.startTime), km = kmOf(r.pts);
  const nodes = [];
  if (hotel) nodes.push({ kind: 'end', name: hotel, sub: `Leave ${fmtTime(start)}` });
  stats.items.forEach((row, i) => nodes.push({ kind: 'stop', n: i + 1, id: row.stop.placeId, name: (p.get(row.stop.placeId) || {}).name || 'Stop',
    sub: `${fmtTime(row.arrive)} – ${fmtTime(row.leave)}`, leg: { mode: row.stop.mode, min: row.stop.travelMinutes } }));
  if (hotel) nodes.push({ kind: 'end', name: hotel, sub: `Back ${fmtTime(stats.end)}`, leg: { mode: day.dayMode, min: null } });
  const date = isUndated(day.date) ? '' : wkDate(day.date);
  return { name: `day-${dayIndex + 1}`, title: 'Day recap', color, head: [`Day ${dayIndex + 1}${date ? ' · ' + date : ''}`, day.title],
    rows: [['Distance', kmText(km)], ['Places', String(r.stops.length)], ['Time', durOf(stats.end - start)]],
    chips: [['route', kmText(km)], ['schedule', durOf(stats.end - start)], ['place', `${r.stops.length} places`]],
    nodes, traces: [{ ...r, color }], photos: day.stops.map((s) => s.placeId), footer: '', link: recapLink(dayIndex),
    map: { hotelName: hotel, names: r.stops.map((s) => (p.get(s.placeId) || {}).name || 'Stop') } };
};
const tripRecap = (draft) => {
  const days = draft.days.filter((d) => d.stops.length);
  const traces = days.map((d) => ({ ...dayRoute(d), color: DAY_COLORS[draft.days.indexOf(d) % DAY_COLORS.length] }));
  const cities = [...new Set(days.map((d) => dayRegion(d)).filter(Boolean))];
  const km = traces.reduce((a, t) => a + kmOf(t.pts), 0), places = traces.reduce((a, t) => a + t.stops.length, 0);
  const nodes = days.map((d, k) => { const n = draft.days.indexOf(d) + 1, prev = days[k - 1];
    const moved = prev && dayRegion(prev) !== dayRegion(d);
    return { kind: 'day', n, color: traces[k].color, id: (d.stops.find((s) => photoSrc(s.placeId)) || {}).placeId, name: d.title,
      sub: `${d.stops.length} places · ${kmText(kmOf(traces[k].pts))}`, leg: moved ? { mode: 'transit', text: `${dayRegion(prev)} to ${dayRegion(d)}` } : null }; });
  return { name: 'trip', title: 'Trip recap', head: [`${days.length} days · ${cities.join(' · ')}`, draft.name],
    rows: [['Distance', kmText(km)], ['Places', String(places)], ['Days', String(days.length)]],
    chips: [['route', kmText(km)], ['calendar', `${days.length} days`], ['place', `${places} places`]],
    nodes, traces, photos: days.flatMap((d) => d.stops.map((s) => s.placeId)), footer: '', link: recapLink(null) };
};

// Photo style: full-bleed photo with the title, then a white Maps sheet with chips and the day drawn as a transit line
async function drawRecap(rc) {
  const { head, chips: cl, nodes, photoId, color } = rc;
  const W = 1080, H = 1920, c = document.createElement('canvas');
  const row = nodes.some((nd) => nd.leg && nd.leg.min) ? 190 : nodes.some((nd) => nd.leg && nd.leg.text) ? 150 : 124, PH = Math.max(560, Math.min(900, H - 480 - (nodes.length - 1) * row));   // the photo gives way to longer days
  c.width = W; c.height = H; const g = c.getContext('2d');
  await recapFonts();
  g.fillStyle = '#E8EAED'; g.fillRect(0, 0, W, PH + 60);
  const src = photoId && photoSrc(photoId);
  if (src) { try { const im = await loadImg(src); const k = Math.max(W / im.naturalWidth, (PH + 60) / im.naturalHeight);
    g.drawImage(im, (W - im.naturalWidth * k) / 2, (PH + 60 - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k); } catch (e) { /* grey */ } }
  const sh = g.createLinearGradient(0, PH * 0.42, 0, PH + 40); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,0.62)');
  g.fillStyle = sh; g.fillRect(0, 0, W, PH + 60);
  const top = g.createLinearGradient(0, 0, 0, 140); top.addColorStop(0, 'rgba(0,0,0,0.35)'); top.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = top; g.fillRect(0, 0, W, 140);
  // title block on the photo: the place first, the day under it
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.font = `500 80px ${RF}`;
  const lines = wrap2(g, head[1] || head[0], W - 128);
  lines.forEach((t, i) => g.fillText(t, 64, PH - 96 - (lines.length - 1 - i) * 90));
  g.font = `400 36px ${RF}`; g.globalAlpha = 0.9; g.fillText(head[1] ? head[0] : '', 64, PH - 36); g.globalAlpha = 1;
  const cr = photoCredit(photoId); if (cr) { g.font = `400 22px ${RF}`; g.globalAlpha = 0.85; g.textAlign = 'right'; g.fillText(fit(g, cr, 700), W - 40, 52); g.globalAlpha = 1; }
  // the sheet
  g.shadowColor = 'rgba(0,0,0,0.22)'; g.shadowBlur = 30; g.shadowOffsetY = -6;
  rrect(g, 0, PH, W, H - PH + 60, 48); g.fillStyle = '#fff'; g.fill();
  g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
  chips(g, 64, PH + 56, cl);
  // the line
  const X = 118, Y0 = PH + 230, Y1 = H - 250, n = nodes.length;
  const pitch = n > 1 ? Math.min(210, (Y1 - Y0) / (n - 1)) : 0, yOf = (i) => Y0 + i * pitch + (n > 1 ? ((Y1 - Y0) - pitch * (n - 1)) / 2 : (Y1 - Y0) / 2);
  const big = pitch >= 140, nameF = big ? 40 : 36, subF = big ? 30 : 27, thumb = Math.max(84, Math.min(136, pitch - 18));
  g.lineCap = 'round';
  for (let i = 1; i < n; i++) {                       // segments: solid for rides, dotted for walking (as Maps draws them)
    const a = yOf(i - 1) + 30, b = yOf(i) - 30, walk = nodes[i].leg && nodes[i].leg.mode === 'walk', col = nodes[i].color || color;
    g.strokeStyle = col; g.lineWidth = 14;
    if (walk) { g.setLineDash([0.1, 26]); g.lineWidth = 16; } g.beginPath(); g.moveTo(X, a); g.lineTo(X, b); g.stroke(); g.setLineDash([]);
  }
  const imgs = await Promise.all(nodes.map((nd) => (nd.id && photoSrc(nd.id) ? loadImg(photoSrc(nd.id)).catch(() => null) : null)));
  nodes.forEach((nd, i) => {
    const y = yOf(i), col = nd.color || color;
    if (nd.kind === 'end') { g.beginPath(); g.arc(X, y, 26, 0, 7); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 8; g.strokeStyle = col; g.stroke(); drawIcon(g, 'hotel', X - 14, y - 14, 28, col); }
    else { g.beginPath(); g.arc(X, y, 34, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 6; g.strokeStyle = '#fff'; g.stroke();
      g.fillStyle = '#fff'; g.font = `700 32px ${RF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(nd.n), X, y + 1); g.textBaseline = 'alphabetic'; }
    const im = imgs[i], tx = 186, maxW = (im ? W - 64 - thumb - 28 : W - 64) - tx;
    g.textAlign = 'left'; g.fillStyle = INK; g.font = `500 ${nameF}px ${RF}`; g.fillText(fit(g, nd.name, maxW), tx, y - 4);
    g.fillStyle = INK2; g.font = `400 ${subF}px ${RF}`; g.fillText(fit(g, nd.sub, maxW), tx, y + subF + 8);
    if (im) { const x = W - 64 - thumb, yy = y - thumb / 2, k = Math.max(thumb / im.naturalWidth, thumb / im.naturalHeight);
      g.save(); rrect(g, x, yy, thumb, thumb, 24); g.clip(); g.drawImage(im, x + (thumb - im.naturalWidth * k) / 2, yy + (thumb - im.naturalHeight * k) / 2, im.naturalWidth * k, im.naturalHeight * k); g.restore(); }
    // the leg into this node, between the two stations
    const lg = nd.leg; if (i > 0 && lg && (lg.min || lg.text) && pitch >= 140) {
      const my = (yOf(i - 1) + y) / 2 - 2, t = lg.text || `${lg.min} min`;
      g.font = `500 26px ${RF}`; const w = g.measureText(t).width + 66; rrect(g, X + 46, my - 24, w, 44, 22); g.fillStyle = SURF; g.fill();
      drawIcon(g, modeIcon(lg.mode), X + 58, my - 14, 26, INK2); g.fillStyle = INK2; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(t, X + 92, my - 1); g.textBaseline = 'alphabetic'; }
  });
  g.fillStyle = '#E3E3E3'; g.fillRect(64, H - 186, W - 128, 2);
  await signOff(g, H - 84, rc.footer, rc.link);
  return c;
}

// Map style: the day on the real map; the road route with chevrons, Maps pins, white labels, a Maps bottom sheet
let RECAP_STYLE = null;
const recapStyle = () => (RECAP_STYLE ||= fetch('data/style.json?v=1.28.8').then((r) => r.json()));
async function drawMapRecap(rc) {
  const { head, chips: cl, traces, map: info, color } = rc;
  const W = 1080, H = 1920, SHEET = 1410, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  await recapFonts();
  const { stops, hotel, pts } = traces[0];
  const all = pts.concat(stops.map((s) => [s.lat, s.lng])), lats = all.map((q) => q[0]), lngs = all.map((q) => q[1]);
  const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:-20000px;top:0;width:540px;height:960px;'; document.body.appendChild(el);
  let m = null; let P = () => [0, 0];
  try {
    m = new maplibregl.Map({ container: el, style: await recapStyle(), interactive: false, attributionControl: false, preserveDrawingBuffer: true, pixelRatio: 2, fadeDuration: 0,
      bounds: [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], fitBoundsOptions: { padding: { top: 120, bottom: 300, left: 70, right: 150 }, maxZoom: 16 } });
    await new Promise((ok) => { const t = setTimeout(ok, 15000); m.once('idle', () => { clearTimeout(t); ok(); }); });
    g.drawImage(m.getCanvas(), 0, 0, W, H);
    P = (pt) => { const q = m.project([pt[1], pt[0]]); return [q.x * 2, q.y * 2]; };
  } catch (e) { g.fillStyle = 'hsl(20, 18%, 91%)'; g.fillRect(0, 0, W, H); console.warn('[Google Plan] recap map', e); }
  const line = []; pts.forEach((pt) => { const q = P(pt), last = line[line.length - 1]; if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) > 3) line.push(q); });
  const stopXY = stops.map((s) => P([s.lat, s.lng])), hotelXY = hotel ? P(hotel) : null;
  try { m && m.remove(); } catch (e) { /* gone */ } el.remove();
  // the route along the roads: white casing, day colour, then white chevrons every ~150 px pointing the way you went
  const stroke = (col, lw) => { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.shadowColor = 'rgba(0,0,0,0.25)'; g.shadowBlur = 10; g.shadowOffsetY = 3; stroke('#fff', 30); g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
  stroke(color, 18);
  let run = 70; g.strokeStyle = '#fff'; g.lineWidth = 6;
  for (let k = 1; k < line.length; k++) {
    const [x0, y0] = line[k - 1], [x1, y1] = line[k], d = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / (d || 1), uy = (y1 - y0) / (d || 1);
    let at = run; while (at < d) { const x = x0 + ux * at, y = y0 + uy * at;
      g.beginPath(); g.moveTo(x - ux * 8 - uy * 10, y - uy * 8 + ux * 10); g.lineTo(x + ux * 6, y + uy * 6); g.lineTo(x - ux * 8 + uy * 10, y - uy * 8 - ux * 10); g.stroke(); at += 140; }
    run = at - d;
  }
  // pins: hotel as a round marker, stops as Maps teardrops (tip on the place)
  if (hotelXY) { const [x, y] = hotelXY; g.shadowColor = 'rgba(0,0,0,0.3)'; g.shadowBlur = 10; g.shadowOffsetY = 3;
    g.beginPath(); g.arc(x, y, 30, 0, 7); g.fillStyle = '#1A73E8'; g.fill(); g.shadowColor = 'transparent'; g.lineWidth = 5; g.strokeStyle = '#fff'; g.stroke(); drawIcon(g, 'hotel', x - 16, y - 16, 32, '#fff'); }
  const heads = stopXY.map(([x, y]) => [x, y - 58]);
  stopXY.forEach(([x, y], i) => { const hx = x, hy = y - 58;
    g.shadowColor = 'rgba(0,0,0,0.3)'; g.shadowBlur = 10; g.shadowOffsetY = 4;
    g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x - 10, y - 18, hx - 32, hy + 20, hx - 32, hy); g.arc(hx, hy, 32, Math.PI, 0); g.bezierCurveTo(hx + 32, hy + 20, x + 10, y - 18, x, y); g.closePath();
    g.fillStyle = color; g.fill(); g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,0.18)'; g.stroke();
    g.fillStyle = '#fff'; g.font = `700 32px ${RF}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), hx, hy + 1); g.textBaseline = 'alphabetic'; });
  // labels: white pills with a soft shadow, beside the pin head; flipped left at the edge, nudged off earlier labels
  const placed = [];
  const label = (text, x, y, r) => { g.font = `500 30px ${RF}`; const t = fit(g, text, 440), w = g.measureText(t).width + 40, hh = 56;
    let bx = x + r + 12 + w > W - 28 ? x - r - 12 - w : x + r + 12, by = y - hh / 2;
    for (let k = 0; k < 6 && placed.some((q) => bx < q[0] + q[2] + 8 && bx + w + 8 > q[0] && by < q[1] + q[3] + 8 && by + hh + 8 > q[1]); k++) by += 64;
    placed.push([bx, by, w, hh]);
    g.shadowColor = 'rgba(0,0,0,0.22)'; g.shadowBlur = 14; g.shadowOffsetY = 4; rrect(g, bx, by, w, hh, 28); g.fillStyle = '#fff'; g.fill();
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0; g.fillStyle = INK; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(t, bx + 20, by + hh / 2 + 1); g.textBaseline = 'alphabetic'; };
  if (hotelXY) label(info.hotelName || 'Your hotel', hotelXY[0], hotelXY[1], 34);
  heads.forEach(([x, y], i) => label(info.names[i], x, y, 34));
  // the Maps bottom sheet
  g.shadowColor = 'rgba(0,0,0,0.22)'; g.shadowBlur = 30; g.shadowOffsetY = -6; rrect(g, 0, SHEET, W, H - SHEET + 60, 48); g.fillStyle = '#fff'; g.fill();
  g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
  rrect(g, W / 2 - 40, SHEET + 22, 80, 10, 5); g.fillStyle = '#C4C7C5'; g.fill();
  g.textAlign = 'left'; g.fillStyle = INK; g.font = `500 56px ${RF}`; g.fillText(fit(g, head[1] || head[0], W - 128), 64, SHEET + 110);
  g.fillStyle = INK2; g.font = `400 32px ${RF}`; g.fillText(head[1] ? head[0] : '', 64, SHEET + 160);
  chips(g, 64, SHEET + 200, cl);
  g.fillStyle = '#E3E3E3'; g.fillRect(64, H - 186, W - 128, 2);
  await signOff(g, H - 84, 'Map data © OpenStreetMap contributors', rc.link);
  return c;
}
function Recap({ recap, onClose }) {
  const photos = recap.photos.filter((id) => photoSrc(id));
  const [pi, setPi] = React.useState(0);
  const [look, setLook] = React.useState('photo');     // 'photo' | 'map' (map only for a single day)
  const [url, setUrl] = React.useState(null);
  const blob = React.useRef(null);
  React.useEffect(() => { let live = true; setUrl(null);
    (look === 'map' ? drawMapRecap(recap) : drawRecap({ ...recap, photoId: photos[pi] })).then((c) => c.toBlob((b) => { if (!live || !b) return; blob.current = b; setUrl(URL.createObjectURL(b)); }, 'image/png'))
      .catch((e) => { console.warn('[Google Plan] recap', e); toast('Could not make the recap image'); });
    return () => { live = false; }; }, [pi, look]);
  React.useEffect(() => () => url && URL.revokeObjectURL(url), [url]);
  React.useEffect(() => { const k = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }; addEventListener('keydown', k, true); return () => removeEventListener('keydown', k, true); }, []);
  const name = `google-plan-${recap.name}-recap${look === 'map' ? '-map' : ''}.png`;
  const file = () => blob.current && new File([blob.current], name, { type: 'image/png' });
  const canShare = !!(navigator.canShare && blob.current && navigator.canShare({ files: [file()] }));
  const share = async () => { try { await navigator.share({ files: [file()], title: recap.head.filter(Boolean).join(' · ') }); } catch (e) { /* cancelled */ } };
  return ReactDOM.createPortal(h('div', { className: 'modal-layer gp-recap-layer' },
    h('button', { type: 'button', className: 'modal-scrim', 'aria-label': 'Close', onClick: onClose }),
    h('div', { className: 'add-dialog gp-recap', role: 'dialog', 'aria-modal': 'true', 'aria-label': recap.title },
      h('div', { className: 'dialog-header' }, h('div', null, h('div', { className: 'title' }, recap.title),
        h('p', null, recap.traces.length > 1 ? 'Every day of your trip in one picture, ready for your story. ' : 'The route you took today, ready for your story. ', h('span', { className: 'gp-sim' }, 'Simulated tracking'))),
        h('button', { type: 'button', className: 'icon-button quiet', 'aria-label': 'Close', onClick: onClose }, Icon('close', 20))),
      recap.map && h('div', { className: 'gp-recap-looks', role: 'group', 'aria-label': 'Card style' },
        [['photo', 'Photo'], ['map', 'Map']].map(([k, t]) => h('button', { key: k, type: 'button', className: `chip ${look === k ? 'selected' : ''}`, 'aria-pressed': look === k, onClick: () => setLook(k) }, t))),
      h('div', { className: 'gp-recap-frame' }, url ? h('img', { src: url, alt: `${recap.title}: ${recap.rows.map(([k, v]) => `${k} ${v}`).join(', ')}` }) : h('span', { className: 'gp-recap-wait' }, 'Making your recap…')),
      h('p', { className: 'gp-recap-note' }, 'This prototype does not track your location. The route shown is the one in your plan.'),
      h('div', { className: 'gp-recap-acts' },
        look === 'photo' && photos.length > 1 && h('button', { type: 'button', className: 'action-button soft', onClick: () => setPi((pi + 1) % photos.length) }, 'Change photo'),
        h('a', { className: `action-button ${canShare ? 'soft' : ''}`, href: url || undefined, download: name, 'aria-disabled': !url }, 'Save image'),
        canShare && h('button', { type: 'button', className: 'action-button primary', onClick: share }, SVGI(SHARE, 16), 'Share')))), document.body);
}
function TripRecapButton({ draft }) {
  const [open, setOpen] = React.useState(false);
  if (!draft.days.some((d) => d.stops.length)) return null;
  return h(React.Fragment, null,
    h('button', { type: 'button', className: 'action-button soft gp-trip-recap', onClick: () => setOpen(true) }, SVGI(SHARE, 16), 'Share trip recap'),
    open && h(Recap, { recap: tripRecap(draft), onClose: () => setOpen(false) }));
}

/* ---------------- place card above a numbered pin ---------------- */
let INFO = {};
fetch('data/places-info.json?v=1.29').then((r) => r.json()).then((j) => { INFO = j; }).catch(() => {});
const META = {   // local name, category, entry. Ratings are sample values (labelled in the card).
  sensoji: ['浅草寺', 'Buddhist temple', 'free', 4.5], meiji: ['明治神宮', 'Shinto shrine', 'free', 4.6], shibuya: ['渋谷スクランブル交差点', 'Landmark', 'free', 4.5],
  teamlab: ['チームラボプラネッツ TOKYO', 'Art museum', 'timed', 4.6], skytree: ['東京スカイツリー', 'Observation tower', 'paid', 4.5], ueno: ['上野恩賜公園', 'Park', 'free', 4.4],
  tsukiji: ['築地場外市場', 'Market', 'free', 4.3], omoide: ['思い出横丁', 'Food alley', 'free', 4.3], ichiran: ['一蘭 渋谷店', 'Ramen restaurant', 'food', 4.4],
  ameyoko: ['アメ横商店街', 'Market street', 'free', 4.2], fushimi: ['伏見稲荷大社', 'Shinto shrine', 'free', 4.6], kinkakuji: ['金閣寺', 'Buddhist temple', 'paid', 4.6],
  kiyomizu: ['清水寺', 'Buddhist temple', 'paid', 4.6], ryoanji: ['龍安寺', 'Zen temple', 'paid', 4.4], ginkakuji: ['銀閣寺', 'Buddhist temple', 'paid', 4.5],
  arashiyama: ['嵐山竹林の小径', 'Bamboo forest', 'free', 4.4], tenryuji: ['天龍寺', 'Zen temple', 'paid', 4.5], nara: ['奈良公園', 'Park', 'free', 4.6],
  gion: ['祇園', 'Historic district', 'free', 4.4], nishiki: ['錦市場', 'Market', 'free', 4.3],
};
// Example reviews written for this prototype (shown under a "not real reviews" label).
const REVIEWS = {
  sensoji: [['Aiko', 'Came at 7am and had the main hall almost to myself. Nakamise gets busy after 10.']],
  meiji: [['Yuki', 'Peaceful forest walk right next to Harajuku. Go early before the tour groups.']],
  shibuya: [['Ana', 'Watch the scramble from above, then cross it at least once. Very cool at night.']],
  teamlab: [['Mina', 'You walk through water, so wear shorts. Book a timed ticket in advance.']],
  skytree: [['Hana', 'Book online to skip the line. The sunset slot is the best.']],
  ueno: [['Mei', 'Easy place to rest between museums. The pond is lovely in autumn.']],
  tsukiji: [['Kaito', 'Tamagoyaki and tuna skewers for breakfast. Most stalls wind down after 1pm.']],
  omoide: [['Sho', 'Tiny yakitori bars, smoky and lively. Some have a seat charge.']],
  ichiran: [['Emi', 'Solo booths are fun. Expect a queue at peak times.']],
  ameyoko: [['Kenji', 'Loud, cheap and full of snacks. Grab skewers under the tracks.']],
  fushimi: [['Rina', 'Start early or go at dusk. Crowds thin out after the first viewpoint.']],
  kinkakuji: [['Daichi', 'Sunny mornings make the gold glow. The path is one way and moves quickly.']],
  kiyomizu: [['Aya', 'The wooden stage view over the trees is stunning in November.']],
  ryoanji: [['Sora', 'Sit quietly with the rock garden for a few minutes. The pond walk is underrated.']],
  ginkakuji: [['Mai', 'Moss garden and sand cone are beautiful. Less busy than Kinkaku-ji.']],
  arashiyama: [['Kana', 'Go before 8am for the famous empty-path photo.']],
  tenryuji: [['Rei', 'One of the best gardens in Kyoto. Exit straight into the bamboo grove.']],
  nara: [['Ken', 'The deer bow for crackers. Combine it with Todai-ji next door.']],
  gion: [['Yui', 'Hanamikoji at dusk is magical. Please don’t chase or photograph maiko.']],
  nishiki: [['Taro', 'Five blocks of snacks. Try the soy milk doughnuts.']],
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d, s = 18) => `<svg class="icon" viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true">${d}</svg>`;
const ICONS = {
  directions: '<path d="m12 3 9 9-9 9-9-9Z"/><path d="M8 13h7v3M15 13l-2-2m2 2-2 2"/>', saved: '<path d="M7 4h10v16l-5-3-5 3Z"/>',
  nearby: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M10 6h4M11 18h2"/>',
  share: '<circle cx="6" cy="12" r="2"/><circle cx="17" cy="6" r="2"/><circle cx="17" cy="18" r="2"/><path d="m8 11 7-4M8 13l7 4"/>',
};
function stars(r) { let s = ''; for (let k = 1; k <= 5; k++) s += `<span class="gp-star ${r >= k ? 'on' : r >= k - 0.5 ? 'half' : ''}">★</span>`; return s; }
const savedIds = new Set();

function cardHTML(point, tab) {
  const { p } = FX(); const pl = p.get(point.id) || {}; const meta = META[point.id]; const info = INFO[point.id] || {};
  const app = window.__V11.app || {}; const day = app.draft?.days?.[point.day - 1]; const stop = day?.stops?.find((s) => s.placeId === point.id);
  const rating = meta ? meta[3] : Number(pl.rating || 0); const cat = meta ? meta[1] : (pl.category || 'Place');
  const photo = info.photo ? `<img src="photos/${point.id}.jpg" alt="${esc(pl.name)}">` : `<div class="map-crop japan-crop ${pl.crop || 'crop-a'}">${svg('<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>', 22)}</div>`;
  const tabs = ['Overview', 'Tickets', 'Reviews', 'About'];
  let body = '';
  if (tab === 'Overview') {
    const row = day ? timeline(day).rows.find((r) => r.stop.placeId === point.id) : null;
    const date = day ? day.date : null;
    let activity = '';
    if (date) {
      const pr = profile(point.id), max = Math.max(...pr), from = row ? Math.floor(row.arrive / 60) - 6 : -1, to = row ? Math.floor((row.leave - 1) / 60) - 6 : -1;
      activity = `<div class="gp-pop-activity"><div class="gp-pop-row">${svg(EYE, 16)}<span><b>${fmtCount(views(point.id))} people</b> viewed this place this week · <span class="gp-sim">Simulated</span></span></div>
        <div class="gp-pop-row gp-pop-rowhead"><b>Popular times</b><span>${esc(dayLabel(date).split(',')[0])}</span></div>
        <div class="gp-bars" aria-hidden="true">${pr.map((v, k) => `<i class="${k >= from && k <= to ? 'on' : ''}" style="height:${Math.max(6, Math.round(v / max * 100))}%"></i>`).join('')}</div>
        <div class="gp-bars-axis"><span>6 AM</span><span>12 PM</span><span>6 PM</span></div>
        ${row ? `<div class="gp-pop-busy gp-busy-${busyLevel(point.id, row.arrive, date)}">${esc(busyText(point.id, row.arrive, date))}</div>` : ''}</div>`;
    }
    const warns = date ? warningsFor(point.id, date, row && row.arrive, row && row.leave) : [];
    body = `<p class="gp-pop-text">${esc(info.desc ? info.desc.charAt(0).toUpperCase() + info.desc.slice(1) + '.' : `${cat} in ${pl.area || pl.region || 'the area'}.`)}</p>
      ${stop ? `<div class="gp-pop-row">${svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 16)}<span>Stop ${point.order} on Day ${point.day} · ${esc(stop.time)} · ${pl.duration} min visit</span></div>` : ''}
      ${warns.length ? `<div class="gp-warn"><div class="gp-warn-head">${svg('<path d="M12 4 2.5 20h19ZM12 10v4M12 17h.01"/>', 16)}<b>Check before you go</b></div><ul class="gp-warn-list">${warns.map((w) => `<li>${esc(w.text)}${w.link ? ` <a href="${esc(w.link)}" target="_blank" rel="noopener">Book on the official site</a>` : ''}</li>`).join('')}</ul></div>` : ''}
      ${activity}`;
  } else if (tab === 'Tickets') {
    const e = meta ? meta[2] : 'free';
    body = `<p class="gp-pop-text">${e === 'free' ? 'Free to enter.' : e === 'timed' ? 'Timed tickets. Book ahead, as slots sell out.' : e === 'food' ? 'No tickets. Order at the venue.' : 'Paid entry. Check the official site for prices.'}</p>`;
  } else if (tab === 'Reviews') {
    const rv = REVIEWS[point.id] || [];
    body = `<p class="gp-pop-note">Example reviews written for this prototype. Not real Google reviews.</p>` +
      (rv.length ? rv.map(([n, t]) => `<div class="gp-pop-review"><b>${esc(n)}</b><span>${esc(t)}</span></div>`).join('') : '<p class="gp-pop-text">No reviews yet.</p>');
  } else {
    // v1.24: sample photos (a dish or another branch, not this exact place) say so next to the credit
    const credit = info.photo ? ` · ${info.photo.sample ? `${esc(info.photo.sample)}. ` : ''}Photo: ${esc(info.photo.artist || 'Wikimedia Commons')}, ${esc(info.photo.license)}` : '';
    body = info.extract ? `<p class="gp-pop-text gp-clamp">${esc(info.extract)}</p><p class="gp-pop-note">From <a href="${esc(info.wiki)}" target="_blank" rel="noopener">Wikipedia</a>${credit}</p>` : `<p class="gp-pop-text">${esc(info.desc || pl.name)} · ${esc(pl.area || pl.region)}</p>${info.photo ? `<p class="gp-pop-note">${credit.slice(3)}</p>` : ''}`;
  }
  return `<div class="gp-pop">
    <div class="gp-pop-hero">${photo}</div>
    <div class="gp-pop-body">
      <div class="gp-pop-title">${esc(pl.name)}</div>
      ${meta ? `<div class="gp-pop-local">${esc(meta[0])}</div>` : ''}
      <div class="gp-pop-rating">${rating ? `<span>${rating.toFixed(1)}</span><span class="gp-stars" aria-hidden="true">${stars(rating)}</span><span class="gp-pop-sample">Sample rating</span>` : ''}</div>
      <div class="gp-pop-cat">${esc(cat)}</div>
      <div class="location-tabs gp-pop-tabs" role="tablist">${tabs.map((t) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${t === tab}" class="${t === tab ? 'active' : ''}">${t}</button>`).join('')}</div>
      <div class="gp-pop-actions">
        <button type="button" data-act="directions" class="primary"><span>${svg(ICONS.directions)}</span><small>Directions</small></button>
        <button type="button" data-act="saved" class="${savedIds.has(point.id) ? 'on' : ''}"><span>${svg(ICONS.saved)}</span><small>${savedIds.has(point.id) ? 'Saved' : 'Save'}</small></button>
        <button type="button" data-act="nearby"><span>${svg(ICONS.nearby)}</span><small>Nearby</small></button>
        <button type="button" data-act="phone"><span>${svg(ICONS.phone)}</span><small>Send to phone</small></button>
        <button type="button" data-act="share"><span>${svg(ICONS.share)}</span><small>Share</small></button>
      </div>
      <div class="gp-pop-content">${body}</div>
    </div></div>`;
}

let popup = null;
function openPinPopup(map, point, activeDay, onNearby) {
  if (!point || activeDay === null || activeDay === undefined) { if (popup) map.closePopup(popup); return; }
  const panelW = Math.min(700, Math.max(80, Math.round(0.48 * map.getSize().x)));
  const el = document.createElement('div');
  const render = (tab) => {
    el.innerHTML = cardHTML(point, tab);
    el.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); render(b.dataset.tab); popup && popup.update(); }));
    el.querySelectorAll('[data-act]').forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation(); const a = b.dataset.act; const app = window.__V11.app || {};
      if (a === 'directions') { map.closePopup(popup); app.goDirections && app.goDirections(point.day - 1, point.order - 1); }
      if (a === 'saved') { savedIds.has(point.id) ? savedIds.delete(point.id) : savedIds.add(point.id); render(tab); toast(savedIds.has(point.id) ? 'Saved to your list' : 'Removed from your list'); }
      if (a === 'nearby') { map.closePopup(popup); onNearby && onNearby(); }
      if (a === 'phone') toast('Sent to your phone');
      if (a === 'share') { try { await navigator.clipboard.writeText(`https://www.google.com/maps/search/?api=1&query=${point.position[0]},${point.position[1]}`); } catch (_) {} toast('Link copied'); }
    }));
  };
  render('Overview');
  popup = L.popup({ className: 'gp-place-popup', maxWidth: 320, minWidth: 300, offset: [0, -96], autoPanPaddingTopLeft: [panelW + 24, 24], autoPanPaddingBottomRight: [24, 24] })
    .setLatLng(point.position).setContent(el).openOn(map);
  // images load after the popup opens; re-measure so the card isn't clipped
  el.querySelectorAll('img').forEach((img) => img.addEventListener('load', () => popup && popup.update(), { once: true }));
}

/* v1.11 · Error boundaries: a part that fails shows a small notice (or steps aside) instead of blanking the whole app */
class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { console.error(`[Google Plan] ${this.props.name || 'part'} failed and was contained`, err); }
  // retry when the parent renders again (new props), so a passing glitch doesn't hide the part for good
  componentDidUpdate(prev) { if (this.state.err && prev.children !== this.props.children) this.setState({ err: null }); }
  render() {
    if (!this.state.err) return this.props.children;
    const retry = () => this.setState({ err: null });
    if (this.props.fallback) return this.props.fallback(retry);
    return null;
  }
}
const Oops = (retry, msg) => h('div', { className: 'gp-oops', role: 'status' }, h('span', null, msg || 'This part didn’t load.'),
  h('button', { type: 'button', className: 'action-button text', onClick: retry }, 'Try again'));
// wrap a component; mode 'panel' keeps a usable side panel, 'inline' a one-line notice, 'quiet' renders nothing
function safe(Comp, name, mode = 'inline') {
  const Wrapped = (props) => h(Boundary, { name, fallback: mode === 'quiet' ? null : (retry) => (mode === 'panel'
    ? h(FX().k, null, h(FX().b, { title: 'Google Plan', onClose: props.onClose || (() => {}), onBack: props.onBack, hideBrand: !props.onBack }),
      h('div', { className: 'panel-scroll' }, Oops(retry, 'Something went wrong on this screen.')))
    : Oops(retry)) }, h(Comp, props));
  Wrapped.displayName = `Safe(${name})`;
  return Wrapped;
}
// Directions: if the route animation fails, keep the Directions panel itself
const SafeDirWrap = (props) => h(Boundary, { name: 'Directions animation', fallback: () => h(props.Comp, (({ Comp, ...rest }) => rest)(props)) }, h(DirWrap, props));
// Whole app: last line of defence, so the page is never left blank
function AppBoundary({ children }) {
  const [key, setKey] = React.useState(0);
  return h(Boundary, { key, name: 'app', fallback: () => h('div', { className: 'gp-app-oops' },
    h('img', { src: 'assets/new-google-icon.svg', alt: '', width: 48, height: 48 }),
    h('b', null, 'Something went wrong'), h('p', null, 'The plan hit an error. Your changes in this session may be lost.'),
    h('button', { type: 'button', className: 'action-button soft', onClick: () => setKey((k) => k + 1) }, 'Reload the plan')) }, children);
}

// v1.25: the bundled cover is a map of Japan, so plans outside Japan use their first stop's photo
function planCover(plan) {
  const japan = { src: 'assets/japan-map-cover.png', alt: 'Tokyo and Kyoto trip cover' };
  try {
    const { p } = FX(); const ids = (plan.days || []).flatMap((d) => (d.stops || []).map((st) => st.placeId));
    const regions = [...new Set(ids.map((id) => p.get(id)?.region).filter(Boolean))];
    if (!regions.length || regions.every((r) => (COUNTRY_OF[r] || 'Japan') === 'Japan')) return japan;
    const id = ids.find((x) => photoSrc(x));
    return id ? { src: photoSrc(id), alt: `${regions.join(' and ')} trip cover` } : japan;
  } catch (e) { return japan; }
}
window.__V11 = { bootScreen, keepOnBack, planCover, ReadyBanner: safe(ReadyBanner, 'plan summary', 'quiet'), Checklist: safe(Checklist, 'checklist', 'quiet'), isUndated, dayHead, EditMark: safe(EditMark, 'edit mark', 'quiet'), StopActions: safe(StopActions, 'stop actions', 'quiet'), extendData, TransferCard: safe(TransferCard, 'travel day', 'quiet'), ListThumb: safe(ListThumb, 'list photo', 'quiet'), DirIcon, Thumb: safe(Thumb, 'photo', 'quiet'), DirWrap: SafeDirWrap, PlansHome: safe(PlansHome, 'Plans home', 'panel'), MealTips: safe(MealTips, 'meal suggestions', 'quiet'), UnusedSuggest: safe(UnusedSuggest, 'unused pin', 'quiet'), ActivityTray: safe(ActivityTray, 'activity', 'quiet'), SuggestTag: safe(SuggestTag, 'best day', 'quiet'), pickUnused,
  generate, Start: safe(Start, 'New plan', 'panel'), Published: safe(Published, 'Published plans', 'panel'), Details: safe(Details, 'Trip details', 'panel'),
  TripDates: safe(TripDates, 'trip dates'), openPinPopup, photoPinHTML, DayInsights: safe(DayInsights, 'day insights'), StartRow: safe(StartRow, 'start row'),
  LockBar: safe(LockBar, 'lock and share'), AppBoundary, app: null, PUBLISHED };
})();
