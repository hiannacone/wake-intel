/* ============ Parcel loading ============ */
let loadSeq = 0, countyNote = "";
const GEO_PARAMS = {outFields:OUT_FIELDS, outSR:"4326", returnGeometry:"true", maxAllowableOffset:GEOM_OFFSET};
async function inBatches(jobs, seq){       // run query jobs with limited concurrency; bail if superseded
  const out = [];
  for(let i=0; i<jobs.length; i+=PARALLEL){
    const batch = await Promise.all(jobs.slice(i, i+PARALLEL).map(fn => fn()));
    if(seq !== loadSeq) return null;
    for(const j of batch) out.push(...(j.features||[]));
    status(`<span class="spin"></span>Searching Wake County… ${out.length.toLocaleString()} parcels loaded`);
  }
  return out;
}
async function refreshParcels(autoZoom = false){
  const seq = ++loadSeq;
  if(parcelAbort) parcelAbort.abort();
  parcelAbort = new AbortController();
  const f = filters();
  countyNote = "";
  const distressWide = f.fc || f.delq2 || f.delq1;
  const attrWide = attrWhere().length > 0;      // any type/acreage/value filter => search ALL of Wake County
  const countyWide = distressWide || attrWide;
  $("zoomHint").style.display = (!countyWide && map.getZoom() < MIN_PARCEL_ZOOM) ? "block" : "none";
  if(!countyWide && map.getZoom() < MIN_PARCEL_ZOOM){ parcelLayer.clearLayers(); setResults([], false); return; }
  status('<span class="spin"></span>Searching Wake County…');
  try{
    let feats;
    if(distressWide) feats = await loadByReids(seq, f);
    else if(attrWide) feats = await loadCountyWide(seq);
    else feats = await loadByViewport(seq);
    if(seq !== loadSeq || feats === null) return;
    svcUp("parcels");
    renderParcels(feats, autoZoom);
  }catch(e){
    if(seq !== loadSeq || e.name === "AbortError") return;
    // literal syntax differs between ArcGIS SQL dialects — try the other form once
    if(f.old && deedSyntax === 0){ deedSyntax = 1; refreshParcels(autoZoom); return; }
    if(f.zip && zipSyntax === 0){ zipSyntax = 1; refreshParcels(autoZoom); return; }
    status(`⚠️ Parcels could not be loaded. ${esc(e.message)}.`);
    svcDown("parcels", `Wake County parcel service: ${e.message}. Results on the map may be out of date.`,
            () => refreshParcels(autoZoom));
  }
}
async function loadByViewport(seq){
  const b = map.getBounds();
  const geometry = JSON.stringify({xmin:b.getWest(), ymin:b.getSouth(), xmax:b.getEast(), ymax:b.getNorth(),
    spatialReference:{wkid:4326}});
  let out = [], offset = 0;
  while(out.length < MAX_FEATURES){
    const j = await agsQuery({where:"1=1", geometry, geometryType:"esriGeometryEnvelope", inSR:"4326",
      spatialRel:"esriSpatialRelIntersects", resultOffset:offset, resultRecordCount:PAGE_SIZE, ...GEO_PARAMS});
    if(seq !== loadSeq) return null;
    out = out.concat(j.features||[]);
    if(!j.exceededTransferLimit || !(j.features||[]).length) break;
    offset += (j.features||[]).length;
  }
  return out;
}
async function loadCountyWide(seq){        // attribute filters across the entire county, pages in parallel
  const where = attrWhere().join(" AND ");
  const cj = await agsQuery({where, returnCountOnly:"true"});
  if(seq !== loadSeq) return null;
  const count = cj.count || 0;
  if(count === 0){ countyNote = " No Wake County parcels match these filters."; return []; }
  if(count > COUNTY_CAP)
    countyNote = ` ⚠️ ${count.toLocaleString()} parcels match county-wide — showing the first ${COUNTY_CAP.toLocaleString()}; tighten filters to see all.`;
  const jobs = [];
  for(let off=0; off<Math.min(count, COUNTY_CAP); off+=PAGE_SIZE)
    jobs.push(() => agsQuery({where, resultOffset:off, resultRecordCount:PAGE_SIZE, ...GEO_PARAMS}));
  return await inBatches(jobs, seq);
}
async function loadByReids(seq, f){
  // union of REIDs matching the checked county-wide tiers
  const reids = Object.entries(SIGNALS).filter(([, s]) =>
      (f.fc && s.f) || (f.delq2 && (s.y||[]).length>=2) || (f.delq1 && s.d>0))
    .map(([reid]) => reid);
  const extra = attrWhere();
  const jobs = [];
  for(let i=0; i<reids.length; i+=300){
    const chunk = reids.slice(i, i+300).map(r=>`'${r}'`).join(",");
    const where = [`REID IN (${chunk})`, ...extra].join(" AND ");
    jobs.push(() => agsQuery({where, ...GEO_PARAMS}));
  }
  return await inBatches(jobs, seq);
}
function severity(sig){
  if(sig.fc) return 0;
  if(sig.delqYears.length>=2) return 1;
  if(sig.delqDue>0) return 2;
  if(sig.inherited) return 3;
  return 4;
}
function parcelStyle(r){
  if(scoreCfg.colorBy === "score"){
    const col = scoreColor(r.score.pct);
    return {color: r.score.constrained ? "#7a7a7a" : "#33506e", weight:1, fillColor:col, fillOpacity:0.62,
            dashArray: r.score.constrained ? "3 3" : null};
  }
  const color = tierColor(r.sig);
  return {color, weight:1.4, fillColor:color, fillOpacity: color === "#5b7fa6" ? 0.13 : 0.4, dashArray:null};
}
function sortResults(list){
  const byAddr = (p, q) => String(p.a.SITE_ADDRESS||"").localeCompare(String(q.a.SITE_ADDRESS||""));
  if(scoreCfg.sortBy === "score") list.sort((p, q) => q.score.total - p.score.total || p.sev - q.sev || byAddr(p, q));
  else list.sort((p, q) => p.sev - q.sev || q.score.total - p.score.total || byAddr(p, q));
}
function renderParcels(feats, autoZoom){
  parcelLayer.clearLayers();
  const list = [];
  for(const ft of feats){
    const a = ft.attributes;
    const sig = signalsFor(a);
    if(!passesClientFilters(sig)) continue;
    const latlngs = esriToLatLngs(ft.geometry);
    if(!latlngs.length) continue;
    const c = ringsCentroid(latlngs);
    const r = {a, sig, c, sev: severity(sig), score: scoreFor(a, c, sig)};
    r.poly = L.polygon(latlngs, parcelStyle(r));
    r.poly._baseWeight = scoreCfg.colorBy === "score" ? 1 : 1.4;
    r.poly.addTo(parcelLayer);
    r.poly.on("click", ev => {
      L.DomEvent.stop(ev);
      if(measuring){ addMeasurePoint(ev.latlng); return; }
      goToResult(results.indexOf(r), false);
    });
    list.push(r);
  }
  sortResults(list);
  const capNote = countyNote || (feats.length >= MAX_FEATURES ? ` (display capped at ${MAX_FEATURES.toLocaleString()} — zoom in or add filters)` : "");
  status(`${list.length.toLocaleString()} parcel${list.length===1?"":"s"} shown.${capNote} Step through with ◀ ▶.`);
  setResults(list, autoZoom);
}
/* re-score the loaded parcels (weights changed, a plan designation arrived, preset changed) */
function rescoreResults(){
  const cur = resultIdx >= 0 ? results[resultIdx] : null;
  for(const r of results){
    r.score = scoreFor(r.a, r.c, r.sig);
    r.poly._baseWeight = scoreCfg.colorBy === "score" ? 1 : 1.4;
    r.poly.setStyle(parcelStyle(r));
  }
  sortResults(results);
  resultIdx = cur ? results.indexOf(cur) : -1;
  if(cur){ cur.poly.setStyle({weight:3.4, dashArray:"5 4"}); $("navPos").textContent = `${resultIdx+1} of ${results.length.toLocaleString()}`; }
  renderResultsList();
  renderLegend();
  refreshDetailScore();
}

/* ============ Results list (sidebar) ============ */
const LIST_LIMIT = 200;
function renderResultsList(){
  const box = $("resList");
  $("resCount").textContent = results.length ? `(${results.length.toLocaleString()})` : "";
  if(!results.length){
    box.innerHTML = '<div class="note">Zoom in, pick a preset or set a filter: matching parcels are listed here with their Acquisition Score.</div>';
    return;
  }
  const pending = results.some(r => r.score.fluPending);
  box.innerHTML = results.slice(0, LIST_LIMIT).map((r, i) => {
    const ac = parcelAcres(r.a);
    return `<div class="resItem${i === resultIdx ? " on" : ""}" data-i="${i}">${scoreBadge(r.score)}` +
      `<div class="resTxt"><b>${esc(r.a.SITE_ADDRESS || r.a.PROPDESC || "REID " + r.a.REID)}</b>` +
      `<span class="slSub">${ac !== null ? ac.toFixed(2) + " ac · " : ""}${fmt$(r.a.TOTAL_VALUE_ASSD)} · ${esc(sigSummary(r.sig))}</span></div></div>`;
  }).join("") +
    (results.length > LIST_LIMIT ? `<div class="note">Showing the top ${LIST_LIMIT} of ${results.length.toLocaleString()}: export to Excel for all of them, or step through with ◀ ▶.</div>` : "") +
    (pending ? '<div class="note"><sup>?</sup> Development upside not looked up yet. Turn on <b>Future land use</b> under Map layers, or open a parcel, to score it. Signal parcels are pre-scored.</div>' : "");
  box.querySelectorAll(".resItem").forEach(el => el.onclick = () => goToResult(+el.dataset.i));
}
$("resSort").value = scoreCfg.sortBy;
$("resSort").onchange = () => { scoreCfg.sortBy = $("resSort").value; saveScoreSettings(); rescoreResults(); };

/* ============ Results navigator ============ */
let results = [], resultIdx = -1, navigating = false, highlighted = null;
function setResults(list, autoZoom){
  results = list; resultIdx = -1;
  if(highlighted){ unhighlight(); }
  $("navBar").style.display = list.length ? "flex" : "none";
  $("navPos").textContent = list.length ? `${list.length.toLocaleString()} propert${list.length===1?"y":"ies"}` : "";
  $("navAddr").textContent = list.length ? "◀ ▶ to step through each one" : "";
  renderResultsList();
  if(autoZoom && list.length) goToResult(0, true);
}
function unhighlight(){
  if(highlighted){
    const r = results.find(x => x.poly === highlighted);
    highlighted.setStyle(r ? parcelStyle(r) : {weight:highlighted._baseWeight, dashArray:null});
  }
  highlighted = null;
}
function goToResult(i, zoom){
  if(!results.length) return;
  resultIdx = ((i % results.length) + results.length) % results.length;
  const r = results[resultIdx];
  unhighlight();
  r.poly.setStyle({weight:3.4, dashArray:"5 4"});
  r.poly.bringToFront();
  highlighted = r.poly;
  if(zoom !== false){
    navigating = true;
    map.flyToBounds(r.poly.getBounds(), {maxZoom:17, padding:[60,60], duration:0.7});
    map.once("moveend", () => setTimeout(() => navigating = false, 120));
  }
  selectParcel(r.a, r.poly);
  $("navPos").textContent = `${resultIdx+1} of ${results.length.toLocaleString()}`;
  $("navAddr").innerHTML = scoreBadge(r.score, "sm") + " " + esc(r.a.SITE_ADDRESS || r.a.PROPDESC || `REID ${r.a.REID}`);
  document.querySelectorAll("#resList .resItem").forEach(el => el.classList.toggle("on", +el.dataset.i === resultIdx));
  const on = document.querySelector("#resList .resItem.on");
  if(on) on.scrollIntoView({block:"nearest"});
}
$("navNext").onclick = () => goToResult(resultIdx + 1);
$("navPrev").onclick = () => goToResult(resultIdx - 1);
$("navClose").onclick = () => { $("navBar").style.display = "none"; unhighlight(); };
document.addEventListener("keydown", e => {
  if(e.target.tagName === "INPUT" || $("navBar").style.display === "none") return;
  if(e.key === "ArrowRight"){ e.preventDefault(); goToResult(resultIdx + 1); }
  if(e.key === "ArrowLeft"){ e.preventDefault(); goToResult(resultIdx - 1); }
});
