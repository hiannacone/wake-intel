/* ============ ArcGIS helpers ============ */
let parcelAbort = null;   // in-flight parcel queries are aborted when superseded — never wait on stale requests
async function agsQuery(params){
  const body = new URLSearchParams({f:"json", ...params});
  return netJson(PARCEL_URL, {method:"POST", body, signal: parcelAbort ? parcelAbort.signal : undefined},
                 {label:"The Wake County parcel service"});
}
function esriToLatLngs(geom){
  // esri polygon rings [[x,y],...] (outSR 4326) -> leaflet [[lat,lng],...]
  return (geom?.rings||[]).map(ring => ring.map(p => [p[1], p[0]]));
}
