/* ============ Layers panel, explainer guide, dismissal ============ */
$("bmStreet").onchange = () => { map.addLayer(streetBase); map.removeLayer(aerialBase); };
$("bmAerial").onchange = () => { map.addLayer(aerialBase); map.removeLayer(streetBase); };
$("lyrZoning").onchange = e => e.target.checked ? map.addLayer(zoningLayer) : map.removeLayer(zoningLayer);
$("lyrFlu").onchange = e => e.target.checked ? map.addLayer(fluLayer) : map.removeLayer(fluLayer);
for(const id of ["layersCard","zoneModal"]){
  L.DomEvent.disableClickPropagation($(id));
  L.DomEvent.disableScrollPropagation($(id));
}
// pull-down behavior + property tab always directly below the layers panel
function placeDetail(){
  if(window.matchMedia("(max-width: 760px)").matches){       // phones: bottom sheet, sized by the stylesheet
    $("detail").style.top = ""; $("detail").style.maxHeight = ""; return;
  }
  const h = $("layersCard").offsetHeight || 40;
  $("detail").style.top = (h + 22) + "px";
  $("detail").style.maxHeight = `calc(100% - ${h + 34}px)`;
}
$("lcToggle").onclick = () => { $("layersCard").classList.toggle("collapsed"); placeDetail(); };
$("layersCard").classList.add("collapsed");   // starts as a compact pull-down tab
placeDetail();
window.matchMedia("(max-width: 760px)").addEventListener?.("change", placeDetail);

function zmRow(code, text, color){
  const mf = MF_RE.test(text) ? '<span class="mfChip">multifamily potential</span>' : "";
  const dot = color ? `<i class="zdot" style="background:${color}"></i>` : "";
  return `<div class="zmRow"><div class="zc">${dot}${esc(code)}</div><div class="zd">${esc(text)}${mf}</div></div>`;
}
let zmBuilt = false;
function buildGuide(){
  if(zmBuilt) return;
  zmBuilt = true;
  let h = "<h3>Future land use — Raleigh 2030 Comprehensive Plan</h3>";
  for(const [code, name] of Object.entries(RAL_FLU)) h += zmRow(code, `${name}. ${RAL_FLU_DESC[code] || ""}`);
  h += "<h3>Future land use — PlanWake &amp; town plans</h3>";
  for(const [cat, note] of Object.entries(FLU_KEY)) h += zmRow(cat, note);
  const juriOrder = Object.keys(ZONING_KEY.exact).sort((a,b) =>
    (a==="Raleigh"?-1:b==="Raleigh"?1:a==="Wake County"?-1:b==="Wake County"?1:a.localeCompare(b)));
  for(const juris of juriOrder){
    h += `<h3>Zoning — ${esc(juris)}</h3>`;
    for(const [code, meaning] of Object.entries(ZONING_KEY.exact[juris]))
      h += zmRow(code, meaning, zoneColor(code, meaning));
    for(const [, tpl, label] of (ZONING_KEY.patterns[juris] || []))
      h += zmRow(label, tpl.replace("{base}", "Base district").replace("{code}", label));
    const src = (ZONING_KEY.sources || {})[juris];
    if(src) h += `<div class="zmSrc">Source: <a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(src.title)}</a>` +
      (/^\d{4}-/.test(src.as_of) ? ` (${esc(usDate(src.as_of))})` : "") + `</div>`;
  }
  $("zmBody").innerHTML = h;
}
$("zoneHelp").onclick = () => { buildGuide(); $("zoneModal").style.display = "block"; $("zmSearch").focus(); };
$("zmClose").onclick = () => $("zoneModal").style.display = "none";
$("zoneModal").addEventListener("click", ev => { if(ev.target === $("zoneModal")) $("zoneModal").style.display = "none"; });
$("zmSearch").addEventListener("input", () => {
  const q = $("zmSearch").value.trim().toUpperCase();
  document.querySelectorAll("#zmBody .zmRow").forEach(r => r.style.display = !q || r.textContent.toUpperCase().includes(q) ? "flex" : "none");
  document.querySelectorAll("#zmBody .zmSrc").forEach(r => r.style.display = q ? "none" : "block");
  document.querySelectorAll("#zmBody h3").forEach(hd => {
    let el = hd.nextElementSibling, any = false;
    while(el && el.tagName !== "H3"){ if(el.style.display !== "none" && !el.classList.contains("zmSrc")) any = true; el = el.nextElementSibling; }
    hd.style.display = any ? "block" : "none";
  });
});
document.addEventListener("keydown", e => {
  if(e.key === "Escape"){
    if($("letterModal").style.display === "block") $("letterModal").style.display = "none";
    else if($("zoneModal").style.display === "block") $("zoneModal").style.display = "none";
    else closeDetail();
  }
});
