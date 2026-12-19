/* ============ Shortlist (persists in this browser) ============ */
function loadShortlist(){
  try{ return JSON.parse(localStorage.getItem("wcpm_shortlist") || "[]"); }catch(e){ return []; }
}
let shortlist = loadShortlist();
function saveShortlist(){
  try{ localStorage.setItem("wcpm_shortlist", JSON.stringify(shortlist)); }catch(e){ /* private mode: session-only */ }
  renderShortlist();
}
function sigSummary(sig){
  const s = [];
  if(sig.fc) s.push("Foreclosure");
  if(sig.delqDue > 0) s.push(`Delinquent ${sig.delqYears.length} yr${sig.delqYears.length>1?"s":""}`);
  if(sig.inherited) s.push("Inherited");
  if(sig.absentee) s.push("Absentee");
  if(sig.outOfState) s.push("Out-of-state " + sig.outOfState);
  return s.join(" · ") || "No signals";
}
const SCORE_FIELDS = ["REID","OWNER","ADDR1","ADDR2","ADDR3","SITE_ADDRESS","DEED_ACRES","CALC_AREA","BLDG_VAL",
                      "TOTAL_VALUE_ASSD","LAND_CLASS_DECODE","DEED_DATE"];
function shortlistScore(p){
  if(!p.attrs) return null;                        // starred before scoring existed
  if(p.flu && !fluCache[p.reid]) fluCache[p.reid] = p.flu;
  return scoreFor(p.attrs, p.c);
}
function renderShortlist(){
  $("slCount").textContent = shortlist.length ? `(${shortlist.length})` : "";
  if(!shortlist.length){
    $("slList").innerHTML = '<div class="note">Star parcels (★ in the detail panel) to build your acquisition shortlist. It\'s saved in this browser only (not shared with anyone who opens the link).</div>';
    return;
  }
  $("slList").innerHTML = shortlist.map((p,i) =>
    `<div class="slItem">${(sc => sc ? scoreBadge(sc) : "")(shortlistScore(p))}<div class="slAddr" data-i="${i}"><b>${esc(p.addr)}</b><br><span class="slSub">${esc(p.owner||"")} · ${p.acres??"—"} ac · ${fmt$(p.val)} · ${esc(p.sig)}</span></div><button class="slRm" data-i="${i}" title="Remove">×</button></div>`).join("");
  document.querySelectorAll(".slRm").forEach(b => b.onclick = () => { shortlist.splice(+b.dataset.i, 1); saveShortlist(); updateStarBtn(); });
  document.querySelectorAll(".slAddr").forEach(el => el.onclick = async () => {
    const p = shortlist[+el.dataset.i];
    try{
      const j = await agsQuery({where:`REID = '${p.reid}'`, outFields:OUT_FIELDS, outSR:"4326", returnGeometry:"true"});
      const ft = (j.features||[])[0];
      if(!ft){ status("⚠️ Parcel " + p.reid + " not found in the live county layer."); return; }
      const poly = L.polygon(esriToLatLngs(ft.geometry));
      navigating = true;
      map.flyToBounds(poly.getBounds(), {maxZoom:17, padding:[60,60]});
      map.once("moveend", () => setTimeout(() => navigating = false, 120));
      selectParcel(ft.attributes, poly);
    }catch(e){ status("⚠️ Could not open the shortlisted parcel. " + esc(e.message) + "."); }
  });
}
function updateStarBtn(){
  if(!selected) return;
  const on = shortlist.some(p => p.reid === String(selected.REID));
  $("dStar").textContent = on ? "★ On shortlist" : "☆ Shortlist";
  $("dStar").style.color = on ? "#b8860b" : "";
}
$("dStar").onclick = () => {
  if(!selected) return;
  const reid = String(selected.REID);
  const i = shortlist.findIndex(p => p.reid === reid);
  if(i >= 0) shortlist.splice(i, 1);
  else shortlist.push({reid, pin:selected.PIN_NUM, addr:selected.SITE_ADDRESS || selected.PROPDESC || ("REID " + reid),
    owner:selected.OWNER, acres:selected.DEED_ACRES, val:selected.TOTAL_VALUE_ASSD,
    sig:sigSummary(signalsFor(selected)), added:new Date().toISOString().slice(0,10),
    // what the score needs, so it is recomputed with the current weights at export time
    attrs:Object.fromEntries(SCORE_FIELDS.map(k => [k, selected[k] ?? null])), c:selected._c || null,
    flu:fluCache[reid] || selected._flu || null});
  saveShortlist(); updateStarBtn();
};
$("slClear").onclick = () => { if(shortlist.length && confirm("Remove all " + shortlist.length + " parcels from the shortlist?")){ shortlist = []; saveShortlist(); updateStarBtn(); } };
$("slExport").onclick = () => {
  if(!shortlist.length) return;
  const head = [...SCORE_COLS, "Address", "Owner", "PIN", "REID", "Deeded acres", "Assessed total ($)", "Signals", "Added"];
  const R = [];
  R.push([["ACQUISITION SHORTLIST — WAKE COUNTY", 2], ...head.slice(1).map(() => ["", 2])]);
  R.push([["Generated", 1], [new Date().toLocaleString(), 0]]);
  R.push([[scoreSettingsLine(), 0]]);
  R.push([]);
  R.push(head.map(h => [h, 1]));
  for(const p of shortlist)
    R.push([...scoreCells(shortlistScore(p)), [p.addr, 0], [p.owner || "", 0], [p.pin || "", 0], [p.reid, 0],
            [typeof p.acres === "number" ? p.acres : (p.acres || ""), 0],
            [typeof p.val === "number" ? p.val : (p.val || ""), 0], [p.sig, 0], [p.added || "", 0]]);
  downloadXlsx(R, {widths:[11,9,11,9,11,11,30,30,30,13,10,10,14,34,11], filterRow:5, sheet:"Shortlist"},
               "Acquisition_Shortlist.xlsx");
};
renderShortlist();
