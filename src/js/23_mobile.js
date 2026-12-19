/* ============ Phones: the sidebar is a drawer, the detail panel a bottom sheet ============ */
const mobileMQ = window.matchMedia("(max-width: 760px)");
const isMobile = () => mobileMQ.matches;
function openDrawer(){ document.body.classList.add("drawerOpen"); }
function closeDrawer(){ document.body.classList.remove("drawerOpen"); }
$("menuBtn").onclick = () => document.body.classList.contains("drawerOpen") ? closeDrawer() : openDrawer();
$("drawerShade").onclick = closeDrawer;
document.addEventListener("keydown", e => { if(e.key === "Escape") closeDrawer(); });

/* picking a result, preset or search hit on a phone should show the map, not leave the drawer over it */
$("resList").addEventListener("click", e => { if(isMobile() && e.target.closest(".resItem")) closeDrawer(); });
$("slList").addEventListener("click", e => { if(isMobile() && e.target.closest(".slAddr")) closeDrawer(); });
document.querySelectorAll(".preset").forEach(b => b.addEventListener("click", () => { if(isMobile()) closeDrawer(); }));
$("searchBtn").addEventListener("click", () => { if(isMobile()) setTimeout(closeDrawer, 50); });

/* result count on the menu button */
const menuCountObserver = new MutationObserver(() => { $("menuCount").textContent = $("resCount").textContent; });
menuCountObserver.observe($("resCount"), {childList:true, characterData:true, subtree:true});

/* bottom sheet: tap the grip to expand/shrink; drag it down to close */
$("sheetGrip").onclick = () => $("detail").classList.toggle("full");
let sheetY0 = null;
$("sheetGrip").addEventListener("touchstart", e => { sheetY0 = e.touches[0].clientY; }, {passive:true});
$("sheetGrip").addEventListener("touchend", e => {
  if(sheetY0 === null) return;
  const dy = e.changedTouches[0].clientY - sheetY0;
  sheetY0 = null;
  if(dy > 70){ if($("detail").classList.contains("full")) $("detail").classList.remove("full"); else closeDetail(); }
  else if(dy < -50) $("detail").classList.add("full");
});
/* ◀ ▶ inside the sheet, because the navigator bar would sit underneath it */
$("dPrev").onclick = () => goToResult(resultIdx - 1);
$("dNext").onclick = () => goToResult(resultIdx + 1);
const syncSheetNav = () => {
  const on = results.length > 1 && resultIdx >= 0;
  $("dPrev").style.visibility = $("dNext").style.visibility = on ? "visible" : "hidden";
  document.body.classList.toggle("sheetOpen", $("detail").style.display === "block");
};
new MutationObserver(syncSheetNav).observe($("detail"), {attributes:true, attributeFilter:["style"]});
new MutationObserver(syncSheetNav).observe($("navPos"), {childList:true, characterData:true, subtree:true});
mobileMQ.addEventListener ? mobileMQ.addEventListener("change", () => { closeDrawer(); map.invalidateSize(); })
                          : mobileMQ.addListener(() => { closeDrawer(); map.invalidateSize(); });
syncSheetNav();
