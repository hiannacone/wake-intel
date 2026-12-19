/* ============ Zoning & future land use lookups ============ */
/* District meaning from data/zoning_key.json. scripts/refresh/zoning_check.py mirrors zoningLookup(). */
function zoningLookup(juris, code, depth){
  if(!code) return null;
  const c = String(code).toUpperCase().trim().replace(/\s+/g, " ");
  const dict = ZONING_KEY.exact[juris] || {};
  if(dict[c]) return dict[c];
  if((depth || 0) > 1) return null;
  for(const [re, tpl] of (ZONING_KEY.patterns[juris] || [])){
    const m = new RegExp(re).exec(c);
    if(!m) continue;
    if(tpl.includes("{base}")){
      const base = m[1] && zoningLookup(juris, m[1], (depth || 0) + 1);
      if(!base) continue;
      return tpl.replace("{base}", base).replace("{code}", c);
    }
    return tpl.replace("{code}", c);
  }
  return null;
}
/* identify results send missing values as the text "Null" (queries send real nulls) */
const isBlank = v => v == null || /^\s*(null|none|<null>)?\s*$/i.test(String(v));
function cleanAttrs(attrs){
  const out = {};
  for(const [k, v] of Object.entries(attrs || {})) if(!isBlank(v)) out[k] = v;
  return out;
}
function zoningMeaning(juris, code, attrs){
  if(!code) return null;
  if(attrs){
    attrs = cleanAttrs(attrs);
    // Raleigh publishes district, height, frontage and conditional status as separate fields
    if(juris === "Raleigh" && attrs.ZONE_TYPE_DECODE){
      const t = String(attrs.ZONE_TYPE || "").replace(/-$/, "").toUpperCase();
      return (ZONING_KEY.exact.Raleigh[t] || String(attrs.ZONE_TYPE_DECODE)) +
        (attrs.HEIGHT ? `, max ${attrs.HEIGHT} stories` : "") +
        (attrs.FRONTAGE_DECODE ? `, ${attrs.FRONTAGE_DECODE} frontage` : "") +
        (attrs.CONDITIONAL || /-CU$/i.test(code) ? " (conditional use: site-specific conditions apply)" : "");
    }
    // Wake Forest: ZONECLASS is the clean base district; its free-text ZONEDEFINE is sometimes wrong,
    // so it is used only when the key has no entry. Conditional/TND/PUD status comes from ZONELABEL.
    if(juris === "Wake Forest" && attrs.ZONECLASS){
      const base = zoningLookup(juris, attrs.ZONECLASS);
      const lab = String(attrs.ZONELABEL || "").toUpperCase();
      const extra = [/\(TND\)/.test(lab) && "traditional neighborhood development",
                     /\(PUD\)/.test(lab) && "planned unit development",
                     /(^|[\s-])CD\b/.test(lab) && "conditional district: site-specific conditions apply",
                     /^\s*CU\b/.test(lab) && "conditional use: site-specific conditions apply"].filter(Boolean);
      const b = base || (attrs.ZONEDEFINE ? String(attrs.ZONEDEFINE).trim() : null);
      if(b) return b + (extra.length ? ` (${extra.join("; ")})` : "");
    }
    if(attrs.OLAY_DECODE) return String(attrs.OLAY_DECODE) + (attrs.OLAY_NAME ? ` — ${attrs.OLAY_NAME}` : "");
  }
  return zoningLookup(juris, code);
}
function pickZoneCode(attrs){
  for(const f of ["ZONING","FV_ZONING","ZONECLASS","CLASS","DISTRICT","OVERLAY","OLAY_NAME","NAME"]){
    const k = Object.keys(attrs||{}).find(k => k.toUpperCase() === f);
    // text only: Holly Springs' ZONING field is a numeric id, its district code is in CLASS
    if(k && typeof attrs[k] === "string" && !isBlank(attrs[k]) && attrs[k].trim() !== "0") return attrs[k].trim();
  }
  return null;
}
async function loadPlanning(lat, lng, reid){
  $("dZoning").innerHTML = '<span class="spin"></span>Checking county zoning and adopted plans…';
  const out = [];
  const [zon, flu] = await Promise.all([
    (async () => {
      const b = map.getBounds(), s = map.getSize();
      const j = await netJson(`${ZONING_URL}/identify`, {method:"POST", body:new URLSearchParams({
        f:"json", geometry:JSON.stringify({x:lng, y:lat, spatialReference:{wkid:4326}}),
        geometryType:"esriGeometryPoint", sr:"4326", layers:"all:5,"+ZONING_LAYER_IDS.join(","),
        tolerance:"1", mapExtent:`${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()}`,
        imageDisplay:`${s.x},${s.y},96`, returnGeometry:"false"})}, {label:"The Wake County zoning service", timeout:20000});
      return j.results || [];
    })().catch(e => ({error: e.message})),
    (async () => {
      const hits = [];
      const failedPlans = [];
      await Promise.all(FLU_SERVICES.map(async s => {
        try{
          const j = await netJson(`${s.url}/query`, {method:"POST", body:new URLSearchParams({
            f:"json", geometry:JSON.stringify({x:lng, y:lat, spatialReference:{wkid:4326}}),
            geometryType:"esriGeometryPoint", inSR:"4326", spatialRel:"esriSpatialRelIntersects",
            outFields:"*", returnGeometry:"false"})},    // no resultRecordCount: Raleigh returns nothing with it
            {label:`The ${s.name} service`, timeout:15000, retries:1});
          // where a plan's own areas overlap, a constrained designation (floodplain, open space) wins
          const cats = (j.features || []).map(ft => pickCat(ft.attributes, s)).filter(Boolean);
          const cat = cats.find(c => fluClass(s.idx, c) === "constrained") || cats[0];
          if(cat) hits.push({plan:s.name, cat, idx:s.idx});
        }catch(e){ failedPlans.push(s.name); /* one plan failing does not stop the others */ }
      }));
      hits.failed = failedPlans;     // an incomplete lookup is not cached as the parcel's designation
      return hits.sort((p, q) => p.idx - q.idx);     // plan precedence, as on the map
    })()
  ]);
  if(!selected || String(selected.REID) !== reid) return;   // user moved on
  const lines = [];
  if(zon.error){
    lines.push(`⚠️ Zoning lookup failed: ${esc(zon.error)}. <button class="linkBtn planRetry">Retry</button>`);
  } else if(!zon.length){
    lines.push("No zoning district mapped at this location.");
  } else {
    const seen = new Set();
    for(const res of zon){
      const juris = ZONING_JURIS[res.layerId] || res.layerName;
      const code = pickZoneCode(res.attributes);
      if(!code || seen.has(juris + code)) continue;
      seen.add(juris + code);
      const meaning = zoningMeaning(juris, code, res.attributes);
      lines.push(`<b>${esc(code)}</b> (${esc(juris)})${meaning ? " — " + esc(meaning) : " — no plain-English key on file; check the town's UDO"}`);
    }
  }
  // the parcel's designation for the Acquisition Score: highest-precedence plan at this point
  selected._flu = flu.length ? {cat: flu[0].cat, p: flu[0].idx} : {cat: "", p: -1};
  if(!flu.failed.length){
    fluCache[reid] = selected._flu;
    if(results.some(r => String(r.a.REID) === reid)) rescoreResults(); else refreshDetailScore();
  }
  for(const h of flu){
    const note = (h.idx === 0 ? RAL_FLU_DESC[h.cat] : "") || FLU_KEY[h.cat];
    lines.push(`<b>Future land use: ${esc(fluLabel(h.cat, FLU_SERVICES[h.idx]))}</b> (${esc(h.plan)})${note ? " — " + esc(note) : ""}`);
  }
  if(flu.failed.length) lines.push(`⚠️ No reply from ${esc(flu.failed.join(", "))}, so the future land use here may be incomplete. <button class="linkBtn planRetry">Retry</button>`);
  if(!flu.length && !zon.error && !flu.failed.length) lines.push('<span style="color:#8a97a6">No adopted future-land-use plan mapped here (plans cover unincorporated Wake and select towns).</span>');
  // multifamily verdict from the district meanings + land use designations actually found
  const corpus = lines.join(" ") + " " + flu.map(h => (h.idx === 0 && RAL_FLU_DESC[h.cat]) || "").join(" ");
  let verdict = "", vColor = "";
  if(NO_BUILD_RE.test(corpus) && !MF_RE.test(corpus)){ verdict = "Not developable — open space / protected"; vColor = "#8a97a6"; }
  else if(MF_RE.test(corpus)){ verdict = "Multifamily potential — zoning or plan supports attached/mixed-use housing"; vColor = "#1f7a4d"; }
  else if(/RESIDENTIAL|SINGLE.?FAM|DETACHED/i.test(corpus)){ verdict = "Residential, single-family oriented — rezoning likely needed for multifamily"; vColor = "#b8860b"; }
  if(verdict) lines.unshift(`<div style="background:${vColor}1a; border-left:3px solid ${vColor}; padding:6px 9px; border-radius:0 6px 6px 0; margin-bottom:7px; color:${vColor}; font-weight:600;">${esc(verdict)}</div>`);
  selected._mfVerdict = verdict;
  selected._planning = lines.map(l => l.replace(/<button[^>]*>.*?<\/button>/g, "").replace(/<[^>]+>/g, "").trim()).filter(Boolean);   // plain text for the Excel report
  $("dZoning").innerHTML = lines.join("<br>");
  $("dZoning").querySelectorAll(".planRetry").forEach(b => b.onclick = () => loadPlanning(lat, lng, reid));
}
