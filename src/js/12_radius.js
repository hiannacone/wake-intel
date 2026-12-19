/* ============ Radius analysis ============ */
$("radiusSlider").oninput = () => $("radiusVal").textContent = Number($("radiusSlider").value).toFixed(2).replace(/0$/,"") + " mi";
function haversineMi(lat1,lon1,lat2,lon2){
  const R=3958.761, d=Math.PI/180;
  const a = Math.sin((lat2-lat1)*d/2)**2 + Math.cos(lat1*d)*Math.cos(lat2*d)*Math.sin((lon2-lon1)*d/2)**2;
  return 2*R*Math.asin(Math.sqrt(a));
}
const AMEN_STYLES = {
  "Public school":"#2e7d32", "Charter school":"#558b2f", "College / university":"#1565c0",
  "Restaurant / food service":"#ad1457", "Hospital / clinic":"#c62828", "Pharmacy":"#00838f",
  "Grocery / store":"#ef6c00", "Shopping centre":"#f4511e", "Park / recreation":"#33691e",
  "Bank":"#4527a0", "Fuel":"#616161", "Transit":"#0277bd", "Highway access":"#37474f",
  "Childcare / daycare":"#6d4c41", "Fitness / gym":"#00695c", "Library / community":"#7b1fa2"
};
/* An amenity already supplied by authoritative data is not repeated from OpenStreetMap.
   Matching on distinctive words, not the first word, so "UNC Rex Hospital" (CMS) and
   "Rex Hospital" (OSM) are recognised as the same place. */
const GENERIC_WORDS = new Set(["HOSPITAL","HOSPITALS","MEDICAL","CENTER","CENTRE","HEALTH",
  "HEALTHCARE","CAMPUS","CLINIC","THE","OF","AND","AT","MARKET","MARKETS","STORE","SUPERMARKET",
  "FOOD","FOODS","GROCERY","SHOP","MALL","INC","LLC","CO","COMPANY","SERVICES"]);
const keyWords = name => new Set(String(name).toUpperCase().split(/[^A-Z0-9]+/)
  .filter(w => w.length >= 3 && !GENERIC_WORDS.has(w)));
const flatName = name => String(name).toUpperCase().replace(/[^A-Z0-9]/g, "");
function alreadyListed(group, name, lat, lng, results){
  const mine = keyWords(name), flat = flatName(name);
  for(const it of results[group] || []){
    if(haversineMi(lat, lng, it.lat, it.lng) >= 0.12) continue;
    for(const w of keyWords(it.name)) if(mine.has(w)) return true;
    // names made only of short or generic words (e.g. "A C Supermarket") still match
    const theirs = flatName(it.name);
    if(flat && theirs && (flat === theirs || flat.includes(theirs) || theirs.includes(flat))) return true;
  }
  return false;
}
function addAmen(group, name, sub, lat, lng, dist, results){
  (results[group] = results[group] || []).push({name, sub, lat, lng, dist});
}
$("radiusBtn").onclick = async () => {
  if(!selected){ return; }
  const lat = selected._lat, lng = selected._lng;
  const mi = parseFloat($("radiusSlider").value);
  const meters = mi * 1609.344;
  if(radiusCircle) map.removeLayer(radiusCircle);
  radiusCircle = L.circle([lat,lng], {radius:meters, color:"#122a44", weight:2, fillOpacity:0.05}).addTo(map);
  map.fitBounds(radiusCircle.getBounds(), {padding:[20,20]});
  amenLayer.clearLayers();
  $("radiusResults").innerHTML = '<span class="spin"></span>Scanning embedded county data and OpenStreetMap…';
  const results = {};
  for(const s of AMEN.schools){
    const dst = haversineMi(lat,lng,s.y,s.x);
    if(dst<=mi) addAmen("Public school", s.n, `${s.g} · ${s.a}`, s.y, s.x, dst, results);
  }
  for(const s of AMEN.charters){
    const dst = haversineMi(lat,lng,s.y,s.x);
    if(dst<=mi) addAmen("Charter school", s.n, `${s.g} · ${s.a}`, s.y, s.x, dst, results);
  }
  for(const s of AMEN.colleges){
    const dst = haversineMi(lat,lng,s.y,s.x);
    if(dst<=mi) addAmen("College / university", s.n, s.a, s.y, s.x, dst, results);
  }
  for(const s of AMEN.restaurants){
    const dst = haversineMi(lat,lng,s.y,s.x);
    if(dst<=mi) addAmen("Restaurant / food service", s.n, s.a, s.y, s.x, dst, results);
  }
  for(const s of GROCERY){
    const dst = haversineMi(lat,lng,s.y,s.x);
    if(dst<=mi) addAmen("Grocery / store", s.n, [s.a, s.s || "Wake County permit"].filter(Boolean).join(" · "), s.y, s.x, dst, results);
  }
  for(const h of HOSPITALS){
    const dst = haversineMi(lat,lng,h.y,h.x);
    if(dst<=mi) addAmen("Hospital / clinic", h.n,
      `${h.t}${h.er ? " · emergency dept" : " · no emergency dept"}${h.r ? ` · CMS rating ${h.r}/5` : ""}` +
      ` · ${h.a} · ${h.ph}`, h.y, h.x, dst, results);
  }
  // Live OSM for hospitals, pharmacies, stores, parks, banks, fuel
  let osmNote = "";
  try{
    const ar = `(around:${Math.round(meters)},${lat},${lng})`;
    const q = `[out:json][timeout:30];(
      nwr["amenity"~"^(hospital|clinic|pharmacy|bank|fuel|kindergarten|childcare|library|community_centre|bus_station)$"]${ar};
      nwr["healthcare"~"^(hospital|clinic)$"]${ar};
      nwr["shop"~"^(supermarket|convenience|grocery|greengrocer|health_food|general|variety_store|wholesale)$"]${ar};
      nwr["shop"~"^(mall|department_store)$"]${ar};
      nwr["landuse"="retail"]["name"]${ar};
      nwr["leisure"~"^(park|fitness_centre|sports_centre|playground|swimming_pool|golf_course)$"]["name"]${ar};
      node["highway"="bus_stop"]${ar};
      nwr["railway"~"^(station|halt|tram_stop)$"]${ar};
      node["highway"="motorway_junction"]${ar};
    );out center tags;`;
    let j = null, err = null;
    for(const ep of OVERPASS){                       // main server, then the mirror
      try{
        j = await netJson(ep, {method:"POST", body:"data="+encodeURIComponent(q),
          headers:{"Content-Type":"application/x-www-form-urlencoded"}},
          {label:"OpenStreetMap (Overpass)", timeout:40000, retries:1, arcgis:false});
        break;
      }catch(e){ err = e; }
    }
    if(!j) throw err;
    for(const el of j.elements||[]){
      const t = el.tags||{};
      const elat = el.lat ?? el.center?.lat, elng = el.lon ?? el.center?.lon;
      if(elat==null) continue;
      const dst = haversineMi(lat,lng,elat,elng);
      if(dst>mi) continue;
      let group, name = t.name;
      if(t.amenity==="hospital"||t.amenity==="clinic"||t.healthcare==="hospital"||t.healthcare==="clinic") group="Hospital / clinic";
      else if(t.amenity==="pharmacy") group="Pharmacy";
      else if(t.amenity==="bank") group="Bank";
      else if(t.amenity==="fuel") group="Fuel";
      else if(t.amenity==="kindergarten"||t.amenity==="childcare") group="Childcare / daycare";
      else if(t.amenity==="library"||t.amenity==="community_centre") group="Library / community";
      else if(t.amenity==="bus_station"||t.highway==="bus_stop"||t.railway){
        group="Transit";
        name = name || (t.railway ? "Rail stop" : "Bus stop");
      }
      else if(t.highway==="motorway_junction"){
        group="Highway access";
        name = "Exit " + (t.ref||"") + (t.name ? " — "+t.name : "");
      }
      else if(t.shop==="mall"||t.shop==="department_store"||t.landuse==="retail") group="Shopping centre";
      else if(t.shop) group="Grocery / store";
      else if(t.leisure==="fitness_centre"||t.leisure==="sports_centre") group="Fitness / gym";
      else if(t.leisure) group="Park / recreation";
      else continue;
      if(!name) continue;
      if(alreadyListed(group, name, elat, elng, results)) continue;   // county data already has it
      const sub = [t["addr:housenumber"], t["addr:street"]].filter(Boolean).join(" ") || (t.shop||t.amenity||t.leisure||t.landuse||t.highway||t.railway);
      addAmen(group, name, sub, elat, elng, dst, results);
    }
  }catch(e){
    osmNote = `<div class="note">⚠️ ${esc(e.message)}. Pharmacies, stores, parks, transit and other OpenStreetMap places are omitted; ` +
      `the embedded county school, restaurant, grocery and hospital data is still shown. <button class="linkBtn" onclick="document.getElementById('radiusBtn').click()">Retry</button></div>`;
  }
  // render
  let html = "", total = 0;
  const order = ["Transit","Highway access","Public school","Charter school","College / university",
                 "Childcare / daycare","Hospital / clinic","Pharmacy","Grocery / store","Shopping centre",
                 "Restaurant / food service","Fitness / gym","Park / recreation",
                 "Library / community","Bank","Fuel"];
  for(const g of order){
    const items = (results[g]||[]).sort((a,b)=>a.dist-b.dist);
    if(!items.length) continue;
    total += items.length;
    const color = AMEN_STYLES[g];
    const LIMIT = 40;
    html += `<div class="amenGroup"><h5>${g} (${items.length})</h5>` +
      items.slice(0,LIMIT).map(i =>
        `<div class="amenItem" style="border-left-color:${color}"><b>${esc(i.name)}</b> <span class="dist">${i.dist.toFixed(2)} mi</span><br>${esc(i.sub||"")}</div>`).join("") +
      (items.length>LIMIT?`<div class="note">…and ${items.length-LIMIT} more (markers on map)</div>`:"") + `</div>`;
    for(const i of items){
      L.circleMarker([i.lat,i.lng], {radius:5, color:"#fff", weight:1.2, fillColor:color, fillOpacity:0.95})
        .bindPopup(`<b>${esc(i.name)}</b><br>${g}<br>${esc(i.sub||"")}<br>${i.dist.toFixed(2)} mi`)
        .addTo(amenLayer);
    }
  }
  $("radiusResults").innerHTML =
    `<div style="font-size:12.6px;color:#1d2733;margin-bottom:2px"><b>${total}</b> places within <b>${mi} mi</b></div>` + html + osmNote;
  lastScan = {mi, results};   // included in the Excel property report
};
