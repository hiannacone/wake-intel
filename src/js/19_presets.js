/* ============ Acquisition presets ============ */
function setTypesBySubstring(subs){          // select land classes whose decode contains any substring
  document.querySelectorAll(".typeChk").forEach(cb => {
    cb.checked = subs === null || subs.some(s => cb.dataset.v.toUpperCase().includes(s));
  });
  selectedTypes = new Set([...document.querySelectorAll(".typeChk:checked")].map(c=>c.dataset.v));
}
function clearDistress(){ distressBoxes.forEach(id => $(id).checked = false); }
document.querySelectorAll(".preset").forEach(b => b.addEventListener("click", () => {
  const p = b.dataset.p;
  activePreset = (p === "vacant" || p === "mf" || p === "distress") ? p : null;   // drives the score's size target
  if(p === "vacant"){ clearDistress(); setTypesBySubstring(["VACANT"]); }
  else if(p === "mf"){ clearDistress(); setTypesBySubstring(["APART","MULTI","CONDO","TOWNH","DUPLEX"]); }
  else if(p === "distress"){ setTypesBySubstring(null); $("f_fc").checked = $("f_delq2").checked = $("f_delq1").checked = true; }
  else {
    clearDistress(); setTypesBySubstring(null);
    $("acMin").value=$("acMax").value=$("valMin").value=$("valMax").value="";
    $("zipBox").value=""; $("zipBox").classList.remove("on");
    $("zipNote").textContent = "Pick or type a ZIP to restrict every search and filter to it.";
  }
  if((p==="vacant"||p==="mf") && selectedTypes.size===0){
    status("⚠️ No Wake County land class matches this preset — check the Property Type list.");
    setTypesBySubstring(null);
    return;
  }
  refreshParcels(true);
}));
