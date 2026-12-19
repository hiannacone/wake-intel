/* ============ Selection & detail panel ============ */
let selected = null;
const selIcon = L.divIcon({className:"selpin", html:'<div class="pin"></div>', iconSize:[24,24], iconAnchor:[3,22]});
function selectParcel(a, poly){
  selected = a;
  if(selMarker){ map.removeLayer(selMarker); selMarker = null; }
  const center = poly ? poly.getBounds().getCenter() : map.getCenter();
  selected._lat = center.lat; selected._lng = center.lng;
  selected._c = polyCentroid(poly) || {lat:center.lat, lng:center.lng};
  selMarker = L.marker(center, {icon:selIcon, interactive:false, zIndexOffset:1000}).addTo(map);
  $("lnkImaps").href = `https://maps.raleighnc.gov/iMAPS/?pin=${encodeURIComponent(a.PIN_NUM||"")}`;
  $("lnkGmaps").href = `https://www.google.com/maps/search/?api=1&query=${center.lat},${center.lng}`;
  updateStarBtn();
  const sig = signalsFor(a);
  $("dTitle").textContent = a.SITE_ADDRESS || a.PROPDESC || "(no site address)";
  $("dPin").textContent = `PIN ${a.PIN_NUM||"—"} · REID ${a.REID||"—"} · ` +
    `${a.CITY_DECODE||a.PLANNING_JURISDICTION||""}${a.ZIPNUM ? " " + a.ZIPNUM : ""}`;
  const tags = [];
  if(sig.fc) tags.push(`<span class="tag" style="background:var(--red)">Tax foreclosure — ${esc(sig.fc.saleStatus)}</span>`);
  else if(sig.delqYears.length>=2) tags.push(`<span class="tag" style="background:var(--orange)">Delinquent ${sig.delqYears.length} yrs</span>`);
  else if(sig.delqDue>0) tags.push(`<span class="tag" style="background:var(--yellow);color:#333">Delinquent</span>`);
  if(sig.inherited) tags.push(`<span class="tag" style="background:var(--purple)">Inherited signal: ${esc(sig.inherited)}</span>`);
  if(sig.absentee) tags.push(`<span class="tag" style="background:var(--teal)">Absentee (proxy)</span>`);
  if(sig.outOfState) tags.push(`<span class="tag" style="background:var(--teal)">Out-of-state: ${esc(sig.outOfState)}</span>`);
  if(sig.vacancy) tags.push(`<span class="tag" style="background:#555">Vacancy proxy</span>`);
  const held = yearsHeld(a.DEED_DATE);
  if(held !== null && held >= 16) tags.push(`<span class="tag" style="background:#6d4c41">Long-held — ${held} yrs</span>`);
  if(!tags.length) tags.push(`<span class="tag" style="background:#8a97a6">No distress signals</span>`);
  $("dTags").innerHTML = tags.join("");
  refreshDetailScore();
  const saleDate = a.SALE_DATE ? new Date(a.SALE_DATE).toLocaleDateString() : "—";
  const rows = [
    ["Owner", a.OWNER], ["Owner mailing", [a.ADDR1,a.ADDR2,a.ADDR3].filter(Boolean).join(", ")],
    ["Land class", a.LAND_CLASS_DECODE], ["Use", a.TYPE_USE_DECODE],
    ["Deeded acres", a.DEED_ACRES], ["GIS acres", a.CALC_AREA!=null ? Number(a.CALC_AREA).toFixed(2) : null],
    ["Assessed $/acre", (a.TOTAL_VALUE_ASSD>0 && a.DEED_ACRES>0) ? fmt$(a.TOTAL_VALUE_ASSD/a.DEED_ACRES) : "—"],
    ["Assessed total", fmt$(a.TOTAL_VALUE_ASSD)], ["— building", fmt$(a.BLDG_VAL)], ["— land", fmt$(a.LAND_VAL)],
    ["Year built", a.YEAR_BUILT||"—"], ["Heated sqft", a.HEATEDAREA ? Number(a.HEATEDAREA).toLocaleString() : "—"],
    ["Last sale", `${fmt$(a.TOTSALPRICE)} on ${saleDate}`],
    ["Deed date / held", a.DEED_DATE ? `${new Date(a.DEED_DATE).toLocaleDateString()}${held !== null ? ` · ${held} yrs` : ""}` : "—"],
    ["Description", a.PROPDESC]
  ];
  $("dProps").innerHTML = rows.map(([k,v]) =>
    `<div class="k">${k}</div><div class="v">${esc(v??"—")}</div>`).join("");
  const dd = [];
  if(sig.fc){
    dd.push(`<b>Docketed tax foreclosure</b> (county list ${asOf("foreclosure")}): ${esc(sig.fc.type)}.<br>` +
      `Amount due at listing: ${fmt$c(sig.fc.due)} · First action ${esc(sig.fc.firstAction)} · ` +
      `Judgment filed ${esc(sig.fc.judgment)} · Sale: ${esc(sig.fc.saleStatus)}.`);
  }
  if(sig.delqDue>0){
    dd.push(`<b>Delinquent taxes</b> (county file ${asOf("delinquency")}): ${fmt$c(sig.delqDue)} due across tax year${sig.delqYears.length>1?"s":""} ${sig.delqYears.join(", ")}.`);
  }
  if(sig.inherited) dd.push(`<b>Inherited/estate signal</b>: owner name contains “${esc(sig.inherited)}”.`);
  if(sig.absentee) dd.push(`<b>Absentee proxy</b>: mailing address differs from property address.`);
  if(!dd.length) dd.push("None on record in the loaded signal data.");
  $("dDistress").innerHTML = dd.join("<br><br>");
  $("radiusResults").innerHTML = 'Set a radius and press Scan for the full site-evaluation picture: transit & highway access, schools, childcare, hospitals, grocery, shopping centres, restaurants, fitness, parks and more.';
  lastScan = null;   // scan results belong to the previously selected parcel
  loadPlanning(center.lat, center.lng, String(a.REID));
  $("detail").style.display = "block";
}
/* Acquisition Score breakdown for the selected parcel; re-run when its plan designation arrives */
function refreshDetailScore(){
  if(!selected || !$("dScore")) return;
  const sc = scoreFor(selected, selected._c);
  selected._score = sc;
  $("dScore").innerHTML = scoreBreakdownHtml(sc);
}
function closeDetail(){
  $("detail").style.display = "none";
  amenLayer.clearLayers();
  if(radiusCircle){ map.removeLayer(radiusCircle); radiusCircle = null; }
  if(selMarker){ map.removeLayer(selMarker); selMarker = null; }
}
$("dclose").onclick = closeDetail;

/* click a parcel = identify & select; click empty map = dismiss the property tab */
async function identifyParcelAt(latlng){
  if(map.getZoom() < MIN_PARCEL_ZOOM){ closeDetail(); return; }
  try{
    const j = await agsQuery({geometry:JSON.stringify({x:latlng.lng, y:latlng.lat, spatialReference:{wkid:4326}}),
      geometryType:"esriGeometryPoint", inSR:"4326", spatialRel:"esriSpatialRelIntersects",
      outFields:OUT_FIELDS, outSR:"4326", returnGeometry:"true", where:"1=1"});
    const ft = (j.features||[])[0];
    if(ft) selectParcel(ft.attributes, L.polygon(esriToLatLngs(ft.geometry)));
    else closeDetail();
  }catch(e){
    if(e.name === "AbortError") return;
    status(`⚠️ Could not identify the parcel here. ${esc(e.message)}.`);
    svcDown("parcels", `Wake County parcel service: ${e.message}.`, () => identifyParcelAt(latlng));
  }
}
map.on("click", ev => {
  if(measuring){ addMeasurePoint(ev.latlng); return; }
  identifyParcelAt(ev.latlng);
});
