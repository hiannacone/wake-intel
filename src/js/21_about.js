/* ============ Data sources panel: per-dataset source, as-of date and last refresh ============ */
function renderAbout(){
  const ds = DATA_META.datasets || {};
  const rows = Object.values(ds).map(d => {
    const refreshed = d.refreshed ? `refreshed ${usDate(d.refreshed)}` : "seed snapshot, not yet refreshed";
    const warn = d.warning ? ` <span title="${esc(d.warning)}">⚠️ last refresh failed, previous data kept</span>` : "";
    const check = d.checked ? ` · checked against the live zoning service ${usDate(d.checked)}` +
      (d.unmapped ? ` (${d.unmapped} newer district codes have no plain-English meaning yet)` : "") : "";
    return `<li><b>${esc(d.label)}</b>: ${esc(d.source)} · as of ${usDate(d.as_of)} · ${refreshed}${check}${warn}</li>`;
  }).join("");
  $("aboutBody").innerHTML =
    `Parcels &amp; ownership: Wake County GIS (live, updated daily). Zoning: Wake County Planning zoning map service, ` +
    `all 15 jurisdictions (live). Future land use: adopted PlanWake area plans &amp; town plans (live). ` +
    `Other amenities in radius scans: OpenStreetMap (live).` +
    `<ul class="dsList">${rows}</ul>` +
    `<b>Acquisition Score</b>: distress, development upside (adopted future land use × vacant/underbuilt), size fit and years held. ` +
    `Weights are set in Score settings and, like the shortlist, are saved in this browser only.<br><br>` +
    `<b>The signals are screening aids built from public records; verify them before acting.</b><br><br><b>To use:</b> open this page in any modern browser ` +
    `(Chrome, Edge, Safari, Firefox). No install or login needed. Requires an internet connection for the map and live county data.`;
}
renderAbout();
