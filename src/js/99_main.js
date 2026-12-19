/* ============ Wiring ============ */
distressBoxes.forEach(id => $(id).addEventListener("change", () => refreshParcels(true)));
$("acApply").onclick = () => refreshParcels(true);
let moveTimer = null;
map.on("moveend", () => {
  if(navigating) return;                            // stepping through results — keep the list stable
  if(filters().fc || filters().delq2 || filters().delq1 || attrWhere().length){
    $("zoomHint").style.display = "none";           // county-wide sets don't need viewport reloads
    return;
  }
  clearTimeout(moveTimer);
  moveTimer = setTimeout(() => refreshParcels(false), 250);   // debounce panning
});
loadTypes();
loadZips();
refreshParcels(false);
