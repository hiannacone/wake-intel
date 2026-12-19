/* ============ Measure tool ============ */
let measuring = false, mPts = [], mLine = null, mPoly = null, mDots = L.layerGroup().addTo(map);
function polyAreaAcres(pts){
  if(pts.length < 3) return 0;
  const R = 6378137, d = Math.PI/180, lat0 = pts[0].lat * d;
  const xy = pts.map(p => [R * p.lng * d * Math.cos(lat0), R * p.lat * d]);
  let s = 0;
  for(let i=0; i<xy.length; i++){
    const [x1,y1] = xy[i], [x2,y2] = xy[(i+1) % xy.length];
    s += x1*y2 - x2*y1;
  }
  return Math.abs(s/2) / 4046.8564224;
}
function measureRender(){
  if(mLine) map.removeLayer(mLine);
  if(mPoly) map.removeLayer(mPoly);
  mDots.clearLayers();
  mLine = mPoly = null;
  let dist = 0;
  for(let i=1; i<mPts.length; i++) dist += haversineMi(mPts[i-1].lat, mPts[i-1].lng, mPts[i].lat, mPts[i].lng);
  if(mPts.length >= 2) mLine = L.polyline(mPts, {color:"#b8860b", weight:3, dashArray:"6 4"}).addTo(map);
  if(mPts.length >= 3) mPoly = L.polygon(mPts, {color:"#b8860b", weight:0, fillOpacity:0.12}).addTo(map);
  for(const p of mPts) L.circleMarker(p, {radius:4, color:"#fff", weight:1.5, fillColor:"#b8860b", fillOpacity:1}).addTo(mDots);
  const acres = polyAreaAcres(mPts);
  $("measureBox").innerHTML = mPts.length
    ? `<b>${dist.toFixed(2)} mi</b> (${Math.round(dist*5280).toLocaleString()} ft)` +
      (acres ? `<br><b>${acres.toFixed(2)} acres</b> (closed shape)` : "") +
      `<br><span class="note">Click map to add points</span><br><button class="btn-ghost" id="mReset">Reset</button>`
    : `<span class="note">Click the map to start measuring</span>`;
  const mr = $("mReset");
  if(mr) mr.onclick = () => { mPts = []; measureRender(); };
}
$("measureBtn").onclick = () => {
  measuring = !measuring;
  $("measureBtn").classList.toggle("active", measuring);
  $("measureBox").style.display = measuring ? "block" : "none";
  if(measuring) measureRender();
  else { mPts = []; if(mLine) map.removeLayer(mLine); if(mPoly) map.removeLayer(mPoly); mDots.clearLayers(); mLine = mPoly = null; }
};
function addMeasurePoint(latlng){ mPts.push(latlng); measureRender(); }
