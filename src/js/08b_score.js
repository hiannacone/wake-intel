/* ============ Acquisition Score ============
   0–100 by default: distress (40) + development upside (30) + size fit (15) + motivation (15).
   Every weight is editable in the Score settings drawer and saved in this browser (localStorage). */
const SCORE_KEY = "wcpm_score_v1";
const SCORE_DEFAULTS = {
  w: {distress:40, upside:30, size:15, motivation:15},          // category maxima
  d: {fc:40, delq2:30, delq1:20, inh:15, vac:5, oos:5},          // distress points (capped at w.distress)
  size: "auto",                                                  // auto (follows preset) | mf | vacant
  colorBy: "tier",                                               // map coloring: tier | score
  sortBy: "score"                                                // results order: score | tier
};
const UNDERBUILT_RATIO = 0.2;   // building value below 20% of total assessed value = underbuilt
let activePreset = null;        // set by the acquisition presets; drives the "auto" size target

function loadScoreSettings(){
  let s = {};
  try{ s = JSON.parse(localStorage.getItem(SCORE_KEY) || "{}") || {}; }catch(e){ s = {}; }
  const num = (v, dflt) => (typeof v === "number" && isFinite(v) && v >= 0) ? v : dflt;
  const out = JSON.parse(JSON.stringify(SCORE_DEFAULTS));
  for(const g of ["w", "d"]) for(const k in out[g]) out[g][k] = num((s[g] || {})[k], out[g][k]);
  if(["auto", "mf", "vacant"].includes(s.size)) out.size = s.size;
  if(["tier", "score"].includes(s.colorBy)) out.colorBy = s.colorBy;
  if(["score", "tier"].includes(s.sortBy)) out.sortBy = s.sortBy;
  return out;
}
let scoreCfg = loadScoreSettings();
function saveScoreSettings(){
  try{ localStorage.setItem(SCORE_KEY, JSON.stringify(scoreCfg)); }catch(e){ /* private mode: session only */ }
}
const scoreMax = () => scoreCfg.w.distress + scoreCfg.w.upside + scoreCfg.w.size + scoreCfg.w.motivation;

/* ---------- geometry helpers ---------- */
function ringsCentroid(rings){        // rings of [lat, lng]; area centroid of the largest ring
  let best = null;
  for(const ring of rings || []){
    if(!ring || ring.length < 3) continue;
    let a = 0, cx = 0, cy = 0;
    for(let i = 0, j = ring.length - 1; i < ring.length; j = i++){
      const [y0, x0] = ring[j], [y1, x1] = ring[i];
      const cr = x0 * y1 - x1 * y0;
      a += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
    }
    a /= 2;
    let c;
    if(Math.abs(a) < 1e-14){
      c = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
    } else c = [cy / (6 * a), cx / (6 * a)];
    if(!best || Math.abs(a) > best.a) best = {a: Math.abs(a), c};
  }
  return best ? {lat: best.c[0], lng: best.c[1]} : null;
}
function polyCentroid(poly){          // a Leaflet polygon (any nesting depth)
  if(!poly) return null;
  const rings = [];
  const walk = arr => {
    if(!arr.length) return;
    if(arr[0] && typeof arr[0].lat === "number") rings.push(arr.map(p => [p.lat, p.lng]));
    else arr.forEach(walk);
  };
  walk(poly.getLatLngs());
  return ringsCentroid(rings);
}

/* ---------- future land use for a parcel ----------
   1. precomputed by the monthly refresh for every signal parcel (SIGNALS[reid].u / .p)
   2. looked up live when the parcel was opened in the detail panel (fluCache)
   3. the Future land use map layer, when it is loaded where the parcel is */
const fluCache = {};                  // reid -> {cat, p}
let fluLoaded = [];                   // extents whose plans all loaded: [{s,w,n,e}]
function fluInfo(cat, p, src){
  if(!cat || p < 0) return {known:true, cat:"", label:"", plan:"", cls:null, src};
  const svc = FLU_SERVICES[p];
  const label = fluLabel(cat, svc);
  let cls = fluClass(p, cat);
  if(!cls){                            // a designation not in either list: fall back to the wording
    const words = label + " " + ((p === 0 && RAL_FLU_DESC[cat]) || "") + " " + (FLU_KEY[cat] || "");
    if(NO_BUILD_RE.test(words) && !MF_RE.test(words)) cls = "constrained";
    else if(MF_RE.test(words) || /COMMERCIAL|MIXED/i.test(words)) cls = "upside";
  }
  return {known:true, cat, label, plan: svc ? svc.name : "", cls, src};
}
function parcelFlu(a, c){
  const reid = String(a.REID || "").padStart(7, "0");
  const s = SIGNALS[reid];
  if(s && "u" in s) return fluInfo(s.u, s.p, "precomputed from the adopted plans");
  if(fluCache[reid]) return fluInfo(fluCache[reid].cat, fluCache[reid].p, "looked up for this parcel");
  if(c && fluFeats.length){
    let best = null;
    for(const f of fluFeats){
      const [mnLat, mnLng, mxLat, mxLng] = f.bbox;
      if(c.lat < mnLat || c.lat > mxLat || c.lng < mnLng || c.lng > mxLng) continue;
      if(!pointInRings(c.lat, c.lng, f.rings)) continue;
      const constrained = fluClass(f.idx, f.cat) === "constrained";
      if(!best || f.idx < best.idx || (f.idx === best.idx && constrained && !best.constrained))
        best = {idx: f.idx, cat: f.cat, constrained};
    }
    if(best) return fluInfo(best.cat, best.idx, "from the Future land use map layer");
    if(fluLoaded.some(b => c.lat >= b.s && c.lat <= b.n && c.lng >= b.w && c.lng <= b.e))
      return fluInfo("", -1, "from the Future land use map layer");
  }
  return {known:false};
}

/* ---------- the score ---------- */
function parcelAcres(a){
  const d = Number(a.DEED_ACRES), g = Number(a.CALC_AREA);
  return d > 0 ? d : (g > 0 ? g : null);
}
function sizeTarget(){
  if(scoreCfg.size !== "auto") return scoreCfg.size;
  return activePreset === "vacant" ? "vacant" : "mf";
}
function isUnderbuilt(a){
  if(/VACANT/i.test(a.LAND_CLASS_DECODE || "")) return {yes:true, why:"vacant land class"};
  const tot = Number(a.TOTAL_VALUE_ASSD), bldg = Number(a.BLDG_VAL) || 0;
  if(tot > 0 && bldg / tot < UNDERBUILT_RATIO)
    return {yes:true, why:`building is ${Math.round(100 * bldg / tot)}% of assessed value (underbuilt)`};
  return {yes:false, why: tot > 0 ? `building is ${Math.round(100 * bldg / tot)}% of assessed value` : "no assessed value"};
}
function scoreFor(a, c, sig){
  sig = sig || signalsFor(a);
  const W = scoreCfg.w, D = scoreCfg.d, parts = [];
  // distress: the strongest tax/estate signal, plus vacancy and out-of-state bonuses, capped
  const dItems = [];
  let base = 0, baseWhy = "";
  const consider = (on, pts, why) => { if(on && pts > base){ base = pts; baseWhy = why; } };
  consider(sig.fc, D.fc, "docketed tax foreclosure");
  consider(sig.delqYears.length >= 2, D.delq2, `delinquent ${sig.delqYears.length} years`);
  consider(sig.delqDue > 0, D.delq1, "tax delinquent");
  consider(!!sig.inherited, D.inh, "inherited / estate owner");
  if(base) dItems.push(`${baseWhy} +${base}`);
  let dPts = base;
  if(sig.vacancy && D.vac){ dPts += D.vac; dItems.push(`vacancy proxy +${D.vac}`); }
  if(sig.outOfState && D.oos){ dPts += D.oos; dItems.push(`out-of-state owner +${D.oos}`); }
  const dCapped = Math.min(dPts, W.distress);
  parts.push({key:"distress", label:"Distress", pts:dCapped, max:W.distress,
    why: dItems.length ? dItems.join(", ") + (dPts > W.distress ? ` (capped at ${W.distress})` : "") : "no distress signals"});
  // development upside: plan designation × current use
  const flu = parcelFlu(a, c);
  let uPts = 0, uWhy, constrained = false;
  if(!flu.known){
    uWhy = "future land use not looked up yet: open the parcel or turn on the Future land use layer";
  } else if(!flu.cat){
    uWhy = "no adopted future-land-use plan covers this parcel";
  } else if(flu.cls === "constrained"){
    constrained = true;
    uWhy = `plan designation “${flu.label}” is open space / floodplain / parks: constrained`;
  } else if(flu.cls === "upside"){
    const ub = isUnderbuilt(a);
    uPts = ub.yes ? W.upside : Math.round(W.upside / 2);
    uWhy = `plan supports multifamily / mixed-use / commercial (“${flu.label}”)` +
           (ub.yes ? ` and ${ub.why}` : `; ${ub.why}, so plan-compatible only`);
  } else {
    uWhy = `plan designation “${flu.label}” does not support multifamily, mixed-use or commercial`;
  }
  parts.push({key:"upside", label:"Development upside", pts:uPts, max:W.upside,
    why: uWhy + (flu.known && flu.cat ? ` [${flu.plan}; ${flu.src}]` : ""), pending: !flu.known});
  // size fit: depends on the preset
  const ac = parcelAcres(a), tgt = sizeTarget();
  let sPts = 0, sWhy;
  if(ac === null){ sWhy = "acreage unknown"; }
  else if(tgt === "vacant"){
    sPts = ac >= 2 ? W.size : W.size * ac / 2;
    sWhy = `${ac.toFixed(2)} ac vs vacant-land target ≥ 2 ac`;
  } else {
    sPts = (ac >= 5 && ac <= 40) ? W.size : ac < 5 ? W.size * ac / 5 : W.size * 40 / ac;
    sWhy = `${ac.toFixed(2)} ac vs multifamily target 5–40 ac`;
  }
  sPts = Math.round(sPts);
  parts.push({key:"size", label:"Size fit", pts:sPts, max:W.size, why:sWhy});
  // motivation: years held
  const held = yearsHeld(a.DEED_DATE);
  let mPts = 0;
  if(held !== null){
    if(held >= 25) mPts = W.motivation;
    else if(held >= 16) mPts = Math.round(W.motivation * 2 / 3);
    else if(held >= 10) mPts = Math.round(W.motivation / 3);
  }
  parts.push({key:"motivation", label:"Motivation", pts:mPts, max:W.motivation,
    why: held === null ? "deed date unknown" : `held ${held} years (25+ full, 16+ two-thirds, 10+ one-third)`});
  const total = parts.reduce((s, p) => s + p.pts, 0), max = scoreMax();
  return {total, max, pct: max ? Math.round(100 * total / max) : 0, parts, constrained, fluPending: !flu.known, flu};
}

/* ---------- display helpers ---------- */
const SCORE_RAMP = [[80, "#08306b"], [60, "#2171b5"], [40, "#6baed6"], [20, "#c6dbef"], [0, "#eef3f8"]];
const scoreColor = pct => (SCORE_RAMP.find(([t]) => pct >= t) || SCORE_RAMP[SCORE_RAMP.length - 1])[1];
const scoreText = pct => pct >= 40 ? "#fff" : "#1b2b3a";
function scoreBadge(sc, extra = ""){
  const bg = scoreColor(sc.pct);
  const flag = sc.constrained ? '<span class="sFlag" title="Plan designation is open space / floodplain / parks">constrained</span>' : "";
  const q = sc.fluPending ? '<sup title="Development upside not looked up yet">?</sup>' : "";
  return `<span class="sBadge ${extra}" style="background:${bg};color:${scoreText(sc.pct)}" title="Acquisition Score ${sc.total} of ${sc.max}">${sc.total}${q}</span>${flag}`;
}
function scoreBreakdownHtml(sc){
  const rows = sc.parts.map(p => {
    const w = p.max ? Math.round(100 * p.pts / p.max) : 0;
    return `<div class="sRow"><div class="sLab">${esc(p.label)}</div>` +
      `<div class="sBar"><span style="width:${w}%"></span></div><div class="sPts">${p.pts} / ${p.max}</div>` +
      `<div class="sWhy">${esc(p.why)}</div></div>`;
  }).join("");
  return `<div class="sHead">${scoreBadge(sc, "big")}<span class="sOf">of ${sc.max} points` +
    `${sc.max !== 100 ? ` (${sc.pct}%)` : ""}</span></div>${rows}`;
}
