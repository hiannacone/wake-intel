/* ---- Zoning overlay: live dynamic image from the county Zoning MapServer (all 15 jurisdictions) ---- */
const ZONING_URL = "https://maps.wake.gov/arcgis/rest/services/Planning/Zoning/MapServer";
const ZONING_LAYER_IDS = [14,15,16,17,18,19,20,21,22,23,24,25,26,27,28];   // every jurisdiction + RDU airport
const ZONING_JURIS = {5:"Wake County overlays", 14:"Apex", 15:"Angier", 16:"Cary", 17:"Wake County",
  18:"Fuquay-Varina", 19:"Garner", 20:"Holly Springs", 21:"Knightdale", 22:"Morrisville", 23:"Raleigh",
  24:"Rolesville", 25:"Wake Forest", 26:"Wendell", 27:"Zebulon", 28:"Airport zoning"};
/* Zoning is drawn by this tool as fills with NO outline stroke (weight 0). The county's map
   images draw a fixed-pixel border on every polygon; those pile up into heavy borders wherever
   districts are dense — central Wake — and shift as you zoom. Drawing the fills here removes
   outlines by construction and guarantees identical appearance at every zoom level, while
   colour categories keep the districts clearly distinguishable. */
const ZONE_CATS = [
  ["Residential",               "#7cb342"],
  ["Mixed use / centre",        "#fb8c00"],
  ["Commercial",                "#e53935"],
  ["Office & institutional",    "#5c6bc0"],
  ["Industrial",                "#ab47bc"],
  ["Planned development",       "#00897b"],
  ["Manufactured housing",      "#8d6e63"],
  ["Agricultural / open space", "#33691e"],
  ["Other / unclassified",      "#90a4ae"]
];
const ZONE_CAT_COLOR = Object.fromEntries(ZONE_CATS);
/* Classify from the county's own plain-English definition wherever one exists — the same code
   means different things in different towns (Wake County "HD" is a highway district, the airport's
   "HD" is a height district), so the definition is authoritative. Codes are the fallback. */
function zoneCategory(code, meaning){
  // classify on the district name (text before the first colon), not the longer description,
  // so a description that mentions "offices" or "manufactured homes" does not decide the category
  const m = String(meaning || "").split(":")[0].toUpperCase();
  if(m){
    if(/OVERLAY DISTRICT/.test(m) && !/,/.test(m)) return "Other / unclassified";
    if(/MANUFACTURED HOME|MANUFACTURED HOUSING|MOBILE HOME/.test(m)) return "Manufactured housing";
    if(/MIXED[- ]USE|TOWN CENT|DOWNTOWN|ACTIVITY CENT|TRANSIT-ORIENTED|VILLAGE|HISTORIC CORE|TRADITIONAL NEIGHBO|TRADITIONAL BUSINESS|MAIN STREET|MIXED OFFICE/.test(m)) return "Mixed use / centre";
    if(/AGRICULT|OPEN SPACE|CONSERVATION|AIRPORT|RECREATION|PRODUCTIVE|GREENWAY|PRESERVE/.test(m)) return "Agricultural / open space";
    if(/INDUSTR|MANUFACTURING|MINING|QUARRY|WAREHOUS|FLEX/.test(m)) return "Industrial";
    if(/OFFICE|INSTITUTION|PROFESSIONAL|RESEARCH|CAMPUS/.test(m)) return "Office & institutional";
    if(/RESIDENTIAL|DWELLING|MULTI-?FAMILY|RURAL HOLDING|RURAL TRANSITION/.test(m)) return "Residential";
    if(/BUSINESS|COMMERCIAL|COMMERCE|RETAIL|SHOPPING|HIGHWAY DISTRICT|CENTER/.test(m)) return "Commercial";
    if(/PLANNED|SPECIAL/.test(m)) return "Planned development";
  }
  const c = String(code).toUpperCase().trim().replace(/^(CU-|CZ-)/, "").replace(/-(CZD|CD|CU|CZ|C)$/, "");
  if(/^(PUD|PD|TND|MUPD|MSPD|SD|SUD|R&PUD)/.test(c)) return "Planned development";
  if(/^(MH|RMH|MHP|MHD|MHO)/.test(c)) return "Manufactured housing";
  if(/^(AD|AO|OSP|OSR|AG|OS)/.test(c) || /^(CM|A)(-|$)/.test(c)) return "Agricultural / open space";
  // Raleigh's -X family (RX/NX/CX/DX/OX/IX) and the -MX/-MU districts all permit housing,
  // which is the fact that matters for multifamily screening — group them together.
  if(/(MU|MX)|^[A-Z]{1,2}X(-|$)|^TC|^DTC|^DTP|^CBD|^CB$|^DC-|^MORR|^TOD|^[NCR]AC$|^BAC|^TCC|^TCR/.test(c)) return "Mixed use / centre";
  if(/^(O&I|OI|OP|ORD|PGO|INS|ICD)/.test(c) || /^O(-|$)/.test(c)) return "Office & institutional";
  if(/^(I-|LI|HI|MI|IM|IH|GI|MQ|IND|M-|BRT)/.test(c) || /^I(-|$)/.test(c)) return "Industrial";
  if(/^(B1|B2|GB|GC|HC|NC|CC|CH|PC|HB|BCS|COM|CT|CP|NB)/.test(c) || /^[BC](-|$)/.test(c)) return "Commercial";
  if(/^(RA|RR|RL|RM|RH|GR|UR|VLDR|LDR|MDR|HDR|RHD|RLD|RMD|RLI|RC|RT|RNP|MF|SR|NR|R)/.test(c)) return "Residential";
  return "Other / unclassified";
}
const zoneColor = (code, meaning) => ZONE_CAT_COLOR[zoneCategory(code, meaning)];

/* Per-district colour, replicating the county's own zoning map symbology.
   The service publishes a renderer per jurisdiction layer; it is fetched once and each district's
   published colour is used, so the map matches what the county shows. Where a layer publishes no
   renderer, every district still gets its own distinct shade of its category colour. */
let zoneRenderers = null;
async function ensureZoneRenderers(){
  if(zoneRenderers) return zoneRenderers;
  const out = {};
  await Promise.all(ZONING_LAYER_IDS.map(async id => {
    try{
      const j = await netJson(`${ZONING_URL}/${id}?f=json`, {}, {label:"The Wake County zoning service", timeout:15000, retries:1});
      const rd = j.drawingInfo && j.drawingInfo.renderer;
      if(!rd) return;
      const rgb = c => Array.isArray(c) && c.length >= 3 ? `rgb(${c[0]},${c[1]},${c[2]})` : null;
      if(rd.type === "uniqueValue"){
        const m = {};
        for(const u of rd.uniqueValueInfos || []){
          const col = rgb(u.symbol && u.symbol.color);
          if(col) m[String(u.value).trim().toUpperCase()] = col;
        }
        out[id] = {fields:[rd.field1, rd.field2, rd.field3].filter(Boolean), map:m, def:rgb(rd.defaultSymbol && rd.defaultSymbol.color)};
      } else if(rd.type === "simple"){
        out[id] = {fields:[], map:{}, def:rgb(rd.symbol && rd.symbol.color)};
      }
    }catch(e){ /* fall back to distinct category shades for this layer */ }
  }));
  zoneRenderers = out;
  return out;
}
function shade(hex, pct){          // lighten (+) / darken (−) a hex colour by pct
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v =>
    Math.max(0, Math.min(255, Math.round(v + (pct >= 0 ? (255 - v) * pct : v * pct)))));
  return `rgb(${ch[0]},${ch[1]},${ch[2]})`;
}
function districtColor(id, attrs, code, meaning){
  const r = zoneRenderers && zoneRenderers[id];
  if(r){
    for(const f of r.fields){
      const k = Object.keys(attrs || {}).find(k => k.toUpperCase() === String(f).toUpperCase());
      const v = k ? String(attrs[k]).trim().toUpperCase() : null;
      if(v && r.map[v]) return r.map[v];          // the county's published colour for this district
    }
    if(r.def) return r.def;
  }
  // distinct shade per district code within its use category
  let h = 0;
  const c = String(code).toUpperCase();
  for(let i = 0; i < c.length; i++) h = (h * 31 + c.charCodeAt(i)) >>> 0;
  return shade(ZONE_CAT_COLOR[zoneCategory(code, meaning)], ((h % 7) - 3) * 0.11);
}
const zoningLayer = L.layerGroup();
let zoneFeats = [], zoneSeq = 0;
/* Shared behaviour for both overlays: identical popup, identical click handling.
   Clicking an overlay shows its information AND still selects the parcel underneath, so
   turning a layer on never takes away the property workflow. */
function overlayPopup(kind, title, source, note, category, color){
  return `<div style="font-size:12.6px;line-height:1.5;min-width:190px">` +
    `<div style="font-size:10.5px;text-transform:uppercase;letter-spacing:.8px;color:#8a97a6">${esc(kind)}</div>` +
    `<div style="font-weight:700;font-size:14px;color:#16202c;margin:2px 0 3px">` +
      `<i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${color};margin-right:6px"></i>` +
      `${esc(title)}</div>` +
    `<div style="color:#5a6b7d">${esc(source)}</div>` +
    (note ? `<div style="margin-top:5px;color:#415263">${esc(note)}</div>` : "") +
    (category ? `<div style="margin-top:5px;color:#8a97a6">Category: ${esc(category)}</div>` : "") +
    `</div>`;
}
function overlayClick(ev){
  if(measuring){ L.DomEvent.stop(ev); addMeasurePoint(ev.latlng); return; }
  identifyParcelAt(ev.latlng);   // popup opens on its own; the parcel is selected as well
}

/* Districts are fetched for the current view, drawn as outline-free fills, and cached so panning
   or zooming only requests what is newly visible. The same cache powers instant hover lookup. */
let zoneKeys = new Set(), zoningAbort = null;
async function loadZoningShapes(){
  const seq = ++zoneSeq;
  if(zoningAbort) zoningAbort.abort();
  zoningAbort = new AbortController();
  const signal = zoningAbort.signal;
  await ensureZoneRenderers();          // county colours, fetched once
  if(seq !== zoneSeq) return;
  const b = map.getBounds(), z = map.getZoom();
  // simplify geometry to roughly one screen pixel at the current zoom — keeps county-wide views fast
  const offset = (360 / (256 * Math.pow(2, z))).toFixed(7);
  const geometry = JSON.stringify({xmin:b.getWest(), ymin:b.getSouth(), xmax:b.getEast(), ymax:b.getNorth(),
    spatialReference:{wkid:4326}});
  // page each jurisdiction until the service has no more to give — every district loads at any zoom
  const jobs = ZONING_LAYER_IDS.map(id => async () => {
    const out = [];
    let offsetRows = 0;
    for(let page = 0; page < PAGE_LIMIT; page++){
      const j = await netJson(`${ZONING_URL}/${id}/query`, {method:"POST", signal, body:new URLSearchParams({
        f:"json", where:"1=1", geometry, geometryType:"esriGeometryEnvelope", inSR:"4326",
        spatialRel:"esriSpatialRelIntersects", outFields:"*", outSR:"4326",
        maxAllowableOffset:offset, resultOffset:String(offsetRows), resultRecordCount:"2000"})},
        {label:"The Wake County zoning service"});
      const feats = j.features || [];
      out.push(...feats.map(ft => ({id, ft})));
      if(!j.exceededTransferLimit || !feats.length) break;
      offsetRows += feats.length;
    }
    return out;
  });
  const collected = [], zoneFailed = [];
  for(let i=0; i<jobs.length; i+=PARALLEL){
    const res = await Promise.all(jobs.slice(i, i+PARALLEL).map((fn, k) => fn().catch(e => {
      if(e.name !== "AbortError") zoneFailed.push({id: ZONING_LAYER_IDS[i + k], msg: e.message});
      return [];
    })));
    if(seq !== zoneSeq) return;
    res.forEach(list => collected.push(...list));
    status(`<span class="spin"></span>Loading zoning districts… ${collected.length.toLocaleString()} loaded`);
  }
  if(seq !== zoneSeq || !map.hasLayer(zoningLayer)) return;
  if(zoneFailed.length === ZONING_LAYER_IDS.length)
    svcDown("zoning", `Wake County zoning service: ${zoneFailed[0].msg}. Zoning districts are not shown.`, zoningRefresh);
  else if(zoneFailed.length)
    svcDown("zoning", `Zoning did not load for ${zoneFailed.map(f => ZONING_JURIS[f.id]).join(", ")}: ${zoneFailed[0].msg}.`, zoningRefresh);
  else svcUp("zoning");
  if(zoneFeats.length > 14000){ zoningLayer.clearLayers(); zoneFeats = []; zoneKeys.clear(); }
  for(const {id, ft} of collected){
    const key = id + ":" + (ft.attributes.OBJECTID ?? ft.attributes.OBJECTID_1 ?? ft.attributes.GLOBALID ?? Math.random());
    if(zoneKeys.has(key)) continue;
    const code = pickZoneCode(ft.attributes);
    if(!code) continue;
    const latlngs = esriToLatLngs(ft.geometry);
    if(!latlngs.length) continue;
    zoneKeys.add(key);
    const juris = ZONING_JURIS[id];
    const meaning = zoningMeaning(juris, code, ft.attributes);
    const color = districtColor(id, ft.attributes, code, meaning);
    // stroke:false — no outline is drawn at any zoom, so borders can never thicken or shift
    const poly = L.polygon(latlngs, {stroke:false, weight:0, fill:true, fillColor:color, fillOpacity:0.5});
    poly.bindPopup(overlayPopup("Zoning district", code, juris, meaning,
      zoneCategory(code, meaning), ZONE_CAT_COLOR[zoneCategory(code, meaning)]));
    poly.on("click", ev => overlayClick(ev));
    poly.addTo(zoningLayer);
    let minLat=90, maxLat=-90, minLng=180, maxLng=-180;
    for(const ring of latlngs) for(const [la,ln] of ring){
      if(la<minLat)minLat=la; if(la>maxLat)maxLat=la; if(ln<minLng)minLng=ln; if(ln>maxLng)maxLng=ln;
    }
    zoneFeats.push({juris, code, attrs:ft.attributes, rings:latlngs, bbox:[minLat,minLng,maxLat,maxLng]});
  }
  $("zoneHint").style.display = zoneFeats.length ? "block" : "none";
  $("zoneHint").textContent = "Hover or click any district for details";
}
function zoningRefresh(){ if(map.hasLayer(zoningLayer)) loadZoningShapes(); }
zoningLayer.on("add", zoningRefresh);
zoningLayer.on("remove", () => { zoneSeq++; zoneFeats = []; zoneKeys.clear(); zoningLayer.clearLayers();
  $("zoneTip").style.display = "none"; $("zoneHint").style.display = "none"; });
let zoneMoveT = null;
map.on("moveend", () => {
  clearTimeout(zoneMoveT);
  zoneMoveT = setTimeout(() => { zoningRefresh(); loadFlu(); }, 200);
});

/* hover: point-in-polygon over cached vector zoning, shown in a floating tip */
function pointInRings(lat, lng, rings){
  let inside = false;
  for(const ring of rings){
    for(let i=0, j=ring.length-1; i<ring.length; j=i++){
      const [yi,xi] = ring[i], [yj,xj] = ring[j];
      if(((yi>lat) !== (yj>lat)) && (lng < (xj-xi)*(lat-yi)/(yj-yi)+xi)) inside = !inside;
    }
  }
  return inside;
}
let hoverT = 0;
const hitTest = (feats, lat, lng) => {
  for(const f of feats){
    const [a,b2,c,d] = f.bbox;
    if(lat<a || lat>c || lng<b2 || lng>d) continue;
    if(pointInRings(lat, lng, f.rings)) return f;
  }
  return null;
};
map.on("mousemove", ev => {
  const tip = $("zoneTip");
  const zOn = map.hasLayer(zoningLayer) && zoneFeats.length;
  const fOn = map.hasLayer(fluLayer) && fluFeats.length;
  if(measuring || (!zOn && !fOn)){ tip.style.display = "none"; return; }
  const now = Date.now();
  if(now - hoverT < 50) return;
  hoverT = now;
  const {lat, lng} = ev.latlng;
  const rows = [];
  if(zOn){
    const hit = hitTest(zoneFeats, lat, lng);
    if(hit){
      const meaning = zoningMeaning(hit.juris, hit.code, hit.attrs);
      const cat = zoneCategory(hit.code, meaning);
      rows.push(`<b>${esc(hit.code)}</b> · ${esc(hit.juris)}${meaning ? `<br>${esc(meaning)}` : ""}` +
        `<br><span style="opacity:.75">${esc(cat)}</span>`);
    }
  }
  if(fOn){
    const hit = hitTest(fluFeats, lat, lng);
    if(hit) rows.push(`<b>${esc(hit.label)}</b> · ${esc(hit.plan)}${hit.note ? `<br><span style="opacity:.8">${esc(hit.note)}</span>` : ""}`);
  }
  if(!rows.length){ tip.style.display = "none"; return; }
  tip.innerHTML = rows.join('<hr style="border:none;border-top:1px solid rgba(255,255,255,.22);margin:6px 0">');
  tip.style.display = "block";
  const pt = ev.containerPoint;
  tip.style.left = Math.min(pt.x + 14, map.getSize().x - 260) + "px";
  tip.style.top = (pt.y + 14) + "px";
});
map.on("mouseout", () => $("zoneTip").style.display = "none");
