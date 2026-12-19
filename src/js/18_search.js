/* ============ Search ============ */
$("searchBtn").onclick = doSearch;
$("searchBox").addEventListener("keydown", e => { if(e.key==="Enter") doSearch(); });
async function doSearch(){
  const q = $("searchBox").value.trim().toUpperCase().replace(/'/g,"''");
  if(!q) return;
  $("searchNote").innerHTML = '<span class="spin"></span>Searching all of Wake County…';
  try{
    const text = /^\d{5,}$/.test(q)
      ? `(PIN_NUM LIKE '${q}%' OR REID LIKE '%${q}%')`
      : `(UPPER(OWNER) LIKE '%${q}%' OR UPPER(SITE_ADDRESS) LIKE '%${q}%')`;
    const where = [text, ...attrWhere()].join(" AND ");   // search honors the selected type/acreage/value filters
    const j = await agsQuery({where, resultRecordCount:50, ...GEO_PARAMS});
    const feats = j.features||[];
    if(!feats.length){ $("searchNote").textContent = "No Wake County parcel matches this search and the selected filters."; return; }
    loadSeq++; countyNote = "";     // cancel any in-flight load
    renderParcels(feats, true);     // distress/proxy filters apply here too — only selected categories shown
    const shown = results.length;
    if(!shown) $("searchNote").textContent = `${feats.length} matched the search, but none pass the selected distress filters.`;
    else $("searchNote").textContent = shown > 1
      ? `${shown} match${shown===1?"":"es"}${feats.length===50?" (first 50)":""} — step through with the ◀ ▶ navigator.`
      : "";
  }catch(e){
    $("searchNote").innerHTML = `⚠️ Search failed: ${esc(e.message)}. <button class="linkBtn" id="searchRetry">Retry</button>`;
    $("searchRetry").onclick = () => $("searchBtn").click();
  }
}

/* ============ Property types (live domain values) ============ */
async function loadTypes(){
  try{
    const j = await agsQuery({where:"LAND_CLASS_DECODE IS NOT NULL", outFields:"LAND_CLASS_DECODE",
      returnDistinctValues:"true", returnGeometry:"false", orderByFields:"LAND_CLASS_DECODE"});
    allTypes = (j.features||[]).map(f=>f.attributes.LAND_CLASS_DECODE).filter(Boolean);
    $("typeList").innerHTML = allTypes.map((t,i) =>
      `<label class="chk"><input type="checkbox" class="typeChk" data-v="${esc(t)}" checked>${esc(t)}</label>`).join("");
    selectedTypes = new Set(allTypes);
    document.querySelectorAll(".typeChk").forEach(cb => cb.addEventListener("change", () => {
      selectedTypes = new Set([...document.querySelectorAll(".typeChk:checked")].map(c=>c.dataset.v));
      refreshParcels(true);
    }));
  }catch(e){
    $("typeList").innerHTML = `<span class="note">⚠️ Could not load property types (${esc(e.message)}). The type filter is off; other filters still work. <button class="linkBtn" id="typeRetry">Retry</button></span>`;
    $("typeRetry").onclick = () => { $("typeList").innerHTML = '<span class="note"><span class="spin"></span>Loading types from Wake County…</span>'; loadTypes(); };
    selectedTypes = null;
  }
}
/* ============ ZIP codes (live list from the county) ============ */
async function loadZips(){
  try{
    const j = await agsQuery({where:"ZIPNUM IS NOT NULL", outFields:"ZIPNUM",
      returnDistinctValues:"true", returnGeometry:"false", orderByFields:"ZIPNUM"});
    const zips = [...new Set((j.features||[]).map(f => String(f.attributes.ZIPNUM||"").trim())
      .filter(z => /^\d{5}$/.test(z)))].sort();
    $("zipList").innerHTML = zips.map(z => `<option value="${z}">`).join("");
    if(zips.length) $("zipNote").textContent = `${zips.length} Wake County ZIP codes — pick or type one to restrict every search and filter.`;
  }catch(e){
    $("zipNote").innerHTML = 'ZIP list unavailable: you can still type a 5-digit ZIP to restrict searches. <button class="linkBtn" id="zipRetry">Retry</button>';
    $("zipRetry").onclick = loadZips;
  }
}
function applyZip(){
  const z = zipValue();
  const raw = ($("zipBox").value || "").trim();
  $("zipBox").classList.toggle("on", !!z);
  // an incomplete entry applies no restriction — refresh so the map always matches the box
  $("zipNote").textContent = (raw && !z) ? "Enter a full 5-digit ZIP code — searching all of Wake County until then."
    : z ? `Restricted to ZIP ${z}. Clear to search all of Wake County.`
        : "Pick or type a ZIP to restrict every search and filter to it.";
  refreshParcels(true);
}
$("zipBox").addEventListener("change", applyZip);
$("zipBox").addEventListener("keydown", e => { if(e.key === "Enter"){ e.preventDefault(); applyZip(); } });
$("zipClear").onclick = () => { $("zipBox").value = ""; applyZip(); };

$("typeAll").onclick = (e) => {
  e.preventDefault();                                // don't toggle the collapsible section
  document.querySelectorAll(".typeChk").forEach(cb => cb.checked = true);
  selectedTypes = new Set(allTypes);
  refreshParcels(true);
};
