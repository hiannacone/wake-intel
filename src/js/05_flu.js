/* ---- Future land use overlay: adopted PlanWake area plans (live county feature services) ---- */
/* Ordered by precedence. Several plans cover the same ground (a town plan and a county area
   plan overlap), so areas are drawn in this order and a lower plan is skipped where a higher
   one already covers that spot — the layer shows one designation per location, never a stack. */
/* The plan list lives in data/flu_services.json (FLU_CONFIG) so the monthly refresh precomputes each
   signal parcel's designation from exactly the same services, fields and precedence. */
const FLU_SERVICES = FLU_CONFIG.services.map((s, idx) => ({...s, idx, draw:true}));
/* Raleigh 2030 Comprehensive Plan future land use codes (uploaded Future_Land_Use CSV uses these) */
const RAL_FLU = {RR:"Rural Residential", LR:"Low Density Residential", MODR:"Moderate Density Residential",
  MR:"Medium Density Residential", HR:"High Density Residential", NMU:"Neighborhood Mixed Use",
  CMU:"Community Mixed Use", RMU:"Regional Mixed Use", CBD:"Central Business District",
  ORD:"Office / Research & Development", ORMU:"Office & Residential Mixed Use",
  BCS:"Business & Commercial Services", GI:"General Industrial", INS:"Institutional",
  PF:"Public Facilities", PPOS:"Public Parks & Open Space", POS:"Private Open Space", SSA:"Special Study Area"};
function fluLabel(cat, svc){
  if(svc && svc.decode && svc.decode[cat]) return svc.decode[cat];
  return RAL_FLU[cat] ? `${cat} — ${RAL_FLU[cat]}` : cat;
}
/* "upside" = plan supports multifamily / mixed-use / commercial; "constrained" = open space, floodplain, parks */
function fluClass(svcIdx, cat){
  const s = FLU_SERVICES[svcIdx];
  if(!s || !cat) return null;
  if((s.upside || []).includes(cat)) return "upside";
  if((s.constrained || []).includes(cat)) return "constrained";
  return null;
}
/* what property types each designation allows (Raleigh 2030 comp plan, qualitative) */
const RAL_FLU_DESC = {
  RR:"Very low density detached homes on rural lots", LR:"Detached single-family neighborhoods",
  MODR:"Single-family, duplexes, townhomes and small-scale apartments",
  MR:"Townhomes and mid-scale apartment buildings", HR:"Larger apartment and condo buildings — the strongest multifamily designation",
  NMU:"Small-scale shops and services with residential above or beside", CMU:"Retail centers with apartments serving several neighborhoods",
  RMU:"Large mixed-use centers — major retail, offices and apartments", CBD:"Downtown high-rise office, residential and retail",
  ORD:"Office campuses and research parks; limited residential", ORMU:"Offices mixed with residential buildings",
  BCS:"Auto-oriented commercial and services; little to no residential", GI:"Manufacturing and warehousing — no residential",
  INS:"Schools, hospitals, campuses and government uses", PF:"Utilities, public works and government facilities",
  PPOS:"Public parks and protected open space — not developable", POS:"Private open space (HOA commons, golf courses) — generally not developable",
  SSA:"Flagged for a special planning study — designation pending"};
const MF_RE = /MULTI|APART|MIXED USE|UNITS PER ACRE|HIGH DENSITY|TOWNHOM/i;
const NO_BUILD_RE = /NOT DEVELOPABLE|OPEN SPACE|FLOODPLAIN|CEMETERY|PARKS/i;
const FLU_COLORS = {Residential:"#e6e600", Commercial:"#e60000", Civic:"#005ce6", Cemetery:"#002673",
  "Light Industrial":"#df73ff", Industrial:"#df73ff", Agricultural:"#38a800", Agriculture:"#38a800",
  Recreational:"#b4d79e", "Golf Course":"#737300", "Open Space":"#267300", OS_Floodplain:"#828282",
  "Open Space Floodplain":"#828282", Institutional:"#005ce6", Forestry:"#267326", Vacant:"#cccccc",
  "Utility Conservation":"#7a8ef5"};
/* Only these fields are treated as the future-land-use designation. Guessing from any
   vaguely-matching field produced "(unclassified)" areas drawn over correctly classified
   ones; a feature with no recognised designation is now skipped instead of drawn. */
const FLU_FIELDS = ["FUTURELANDUSE","FUTURELANDUSECATEGORY","FUTURELU","FLU","FLUCODE","FLUCAT",
  "LANDUSE","LANDUSECODE","LANDUSECAT","LANDUSECATEGORY","PROPOSEDLANDUSE","PLANLANDUSE",
  "FUTURELANDUSEDESC","LUCODE","LANDUSEDESIGNATION"];
function pickCat(props, svc){
  const ok = v => typeof v === "string" && v.trim() && !/^(NULL|NONE|N\/A|UNKNOWN|0)$/i.test(v.trim());
  if(svc && svc.field){                       // the plan's configured designation field
    const k = Object.keys(props || {}).find(k => k.toUpperCase() === svc.field.toUpperCase());
    if(k) return ok(props[k]) ? props[k].trim() : null;
  }
  const norm = s => String(s).toUpperCase().replace(/[^A-Z]/g, "");
  for(const key of Object.keys(props || {})){
    const n = norm(key);
    if(n.startsWith("EXISTING")) continue;                 // existing use is not the plan designation
    if(FLU_FIELDS.includes(n)){
      const v = props[key];
      if(typeof v === "string" && v.trim() && !/^(NULL|NONE|N\/A|UNKNOWN|0)$/i.test(v.trim())) return v.trim();
    }
  }
  return null;
}
function fluColor(cat){
  if(FLU_COLORS[cat]) return FLU_COLORS[cat];
  const m = (RAL_FLU[cat] || String(cat)).toUpperCase();
  if(/PARK|OPEN SPACE|RECREAT|GREENWAY|CONSERV/.test(m)) return "#267300";
  if(/RURAL|LOW DENSITY/.test(m)) return "#f5f5c3";
  if(/MODERATE|MEDIUM/.test(m)) return "#e6e600";
  if(/HIGH DENSITY|MULTI/.test(m)) return "#d4a017";
  if(/RESIDENTIAL/.test(m)) return "#e6e600";
  if(/CENTRAL BUSINESS|DOWNTOWN/.test(m)) return "#8b0000";
  if(/MIXED USE|CENTER|CENTRE/.test(m)) return "#fb8c00";
  if(/OFFICE/.test(m)) return "#5c6bc0";
  if(/INDUSTRIAL/.test(m)) return "#df73ff";
  if(/BUSINESS|COMMERCIAL|RETAIL/.test(m)) return "#e60000";
  if(/INSTITUTION|PUBLIC|CIVIC|FACILIT/.test(m)) return "#005ce6";
  if(/AGRICULT|FORESTRY|FARM/.test(m)) return "#38a800";
  if(/STUDY|TBD|VACANT/.test(m)) return "#9e9e9e";
  return "#9e6fd8";
}
/* Future land use draws only what's in view and caches it, so the county-wide parcel-level plans
   (Knightdale and Wendell alone are ~18,000 polygons) can never stall the browser. */
const fluLayer = L.layerGroup();
let fluKeys = new Set(), fluSeq = 0, fluAbort = null, fluCount = 0, fluFeats = [];
/* Coverage grid (~150 m cells) used to keep overlapping plans from stacking. */
const FLU_CELL = 0.0015;
const fluCells = new Set();
const cellKey = (lat, lng) => `${Math.round(lat / FLU_CELL)}:${Math.round(lng / FLU_CELL)}`;
function markCells(mnLat, mnLng, mxLat, mxLng){
  const y0 = Math.round(mnLat / FLU_CELL), y1 = Math.round(mxLat / FLU_CELL);
  const x0 = Math.round(mnLng / FLU_CELL), x1 = Math.round(mxLng / FLU_CELL);
  if((y1 - y0 + 1) * (x1 - x0 + 1) > 4000){ fluCells.add(cellKey((mnLat+mxLat)/2, (mnLng+mxLng)/2)); return; }
  for(let y = y0; y <= y1; y++) for(let x = x0; x <= x1; x++) fluCells.add(`${y}:${x}`);
}
async function loadFlu(){
  if(!map.hasLayer(fluLayer)) return;
  const seq = ++fluSeq;
  if(fluAbort) fluAbort.abort();
  fluAbort = new AbortController();
  const signal = fluAbort.signal;
  const b = map.getBounds(), z = map.getZoom();
  const offset = (360 / (256 * Math.pow(2, z))).toFixed(7);
  const geometry = JSON.stringify({xmin:b.getWest(), ymin:b.getSouth(), xmax:b.getEast(), ymax:b.getNorth(),
    spatialReference:{wkid:4326}});
  status('<span class="spin"></span>Loading future land use…');
  const failed = [];
  const services = FLU_SERVICES.filter(s => s.draw);
  // fetched in parallel but assembled in precedence order, paging until each service is exhausted
  const fetched = await Promise.all(services.map(async s => {
    const feats = [];
    try{
      let off = 0;
      for(let page = 0; page < PAGE_LIMIT; page++){
        const j = await netJson(`${s.url}/query`, {method:"POST", signal, body:new URLSearchParams({
          f:"json", where:"1=1", geometry, geometryType:"esriGeometryEnvelope", inSR:"4326",
          spatialRel:"esriSpatialRelIntersects", outFields:"*", outSR:"4326",
          maxAllowableOffset:offset, resultOffset:String(off), resultRecordCount:"2000"})},
          {label:`The ${s.name} service`, timeout:20000});
        const fs = j.features || [];
        feats.push(...fs);
        if(!j.exceededTransferLimit || !fs.length) break;
        off += fs.length;
      }
    }catch(e){ if(e.name !== "AbortError") failed.push(s.name); }
    return {s, feats};
  }));
  if(seq !== fluSeq || !map.hasLayer(fluLayer)) return;
  if(fluCount > 12000){ fluLayer.clearLayers(); fluKeys.clear(); fluCount = 0; fluFeats = []; fluCells.clear(); fluLoaded = []; }
  let skippedOverlap = 0;
  for(const {s, feats} of fetched){
    for(const ft of feats){
      const key = s.name + ":" + (ft.attributes.OBJECTID ?? ft.attributes.FID ?? ft.attributes.GLOBALID ?? Math.random());
      if(fluKeys.has(key)) continue;
      const cat = pickCat(ft.attributes, s);
      if(!cat) continue;                       // no recognised designation — never drawn as "unclassified"
      const latlngs = esriToLatLngs(ft.geometry);
      if(!latlngs.length) continue;
      let mnLat=90, mxLat=-90, mnLng=180, mxLng=-180;
      for(const ring of latlngs) for(const [la,ln] of ring){
        if(la<mnLat)mnLat=la; if(la>mxLat)mxLat=la; if(ln<mnLng)mnLng=ln; if(ln>mxLng)mxLng=ln;
      }
      // a higher-precedence plan already covers this spot → skip, so plans never stack
      const cx = (mnLng + mxLng) / 2, cy = (mnLat + mxLat) / 2;
      if(fluCells.has(cellKey(cy, cx))){ skippedOverlap++; continue; }
      markCells(mnLat, mnLng, mxLat, mxLng);
      fluKeys.add(key);
      const label = fluLabel(cat, s);
      const color = fluColor(label);
      const note = (s.idx === 0 ? RAL_FLU_DESC[cat] : "") || FLU_KEY[cat] || "";
      const poly = L.polygon(latlngs, {stroke:false, weight:0, fillColor:color, fillOpacity:0.5});
      poly.bindPopup(overlayPopup("Future land use", label, s.name, note, null, color));
      poly.on("click", ev => overlayClick(ev));
      poly.addTo(fluLayer);
      fluFeats.push({label, plan:s.name, note, color, cat, idx:s.idx,
                     rings:latlngs, bbox:[mnLat,mnLng,mxLat,mxLng]});
      fluCount++;
    }
  }
  // a parcel inside an extent where every plan loaded and no area matched has no plan designation
  if(failed.length) svcDown("flu", `Future land use did not load for: ${failed.join(", ")}. Those plan areas are missing from the map and the score.`, loadFlu);
  else svcUp("flu");
  if(!failed.length) fluLoaded.push({s:b.getSouth(), w:b.getWest(), n:b.getNorth(), e:b.getEast()});
  if(results.length) rescoreResults();
  status(`Future land use: ${fluCount.toLocaleString()} plan areas shown` +
    (skippedOverlap ? ` (${skippedOverlap.toLocaleString()} overlapping duplicates suppressed)` : "") +
    (failed.length ? ` — ⚠️ unavailable: ${esc(failed.join(", "))}` : "") + ". Hover or click an area for its designation.");
}
fluLayer.on("add", loadFlu);
fluLayer.on("remove", () => { fluSeq++; fluLayer.clearLayers(); fluKeys.clear(); fluCount = 0; fluFeats = []; fluLoaded = [];
  if(results.length) setTimeout(rescoreResults, 0);
  fluCells.clear(); $("zoneTip").style.display = "none"; });
