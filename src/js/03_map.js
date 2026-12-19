/* ============ Map ============ */
/* Bounds = Wake County parcel-layer extent (from the county's ArcGIS item metadata), small margin */
const WAKE_BOUNDS = L.latLngBounds([35.50, -79.17], [36.09, -78.00]);
const map = L.map("map", {zoomControl:true, maxBounds:WAKE_BOUNDS, maxBoundsViscosity:1.0, minZoom:10,
  preferCanvas:true})   // canvas renderer: much faster with thousands of parcel polygons
  .setView([35.78, -78.64], 11);
const streetBase = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  {maxZoom:19, attribution:"&copy; OpenStreetMap contributors"}).addTo(map);
const aerialBase = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {maxZoom:19, attribution:"Esri, Maxar, Earthstar Geographics"});
