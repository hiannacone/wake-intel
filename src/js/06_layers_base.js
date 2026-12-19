L.control.scale({imperial:true}).addTo(map);
const parcelLayer = L.layerGroup().addTo(map);
const amenLayer = L.layerGroup().addTo(map);
// UI overlaid on the map must not leak clicks/scrolls through to the map itself
for(const id of ["detail","navBar","measureBtn","measureBox","zoomHint","letterModal"]){
  const el = document.getElementById(id);
  L.DomEvent.disableClickPropagation(el);
  L.DomEvent.disableScrollPropagation(el);
}
let radiusCircle = null, selMarker = null;
