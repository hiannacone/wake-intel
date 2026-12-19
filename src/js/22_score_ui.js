/* ============ Score settings drawer, map coloring mode, legend ============ */
const SCORE_SLIDERS = [
  {g:"w", k:"distress",   label:"Distress (maximum)",            max:60},
  {g:"w", k:"upside",     label:"Development upside (maximum)",  max:60},
  {g:"w", k:"size",       label:"Size fit (maximum)",            max:40},
  {g:"w", k:"motivation", label:"Motivation: years held (maximum)", max:40},
  {sep:"Distress points (the strongest signal counts, plus bonuses, up to the distress maximum)"},
  {g:"d", k:"fc",    label:"Tax foreclosure",        max:60},
  {g:"d", k:"delq2", label:"Delinquent 2+ years",    max:60},
  {g:"d", k:"delq1", label:"Delinquent",             max:60},
  {g:"d", k:"inh",   label:"Inherited / estate",     max:60},
  {g:"d", k:"vac",   label:"+ Vacancy proxy bonus",  max:20},
  {g:"d", k:"oos",   label:"+ Out-of-state bonus",   max:20}
];
function buildScoreDrawer(){
  const rows = SCORE_SLIDERS.map(s => s.sep
    ? `<div class="sdSep">${esc(s.sep)}</div>`
    : `<label class="sdRow"><span>${esc(s.label)}</span><input type="range" min="0" max="${s.max}" step="1" ` +
      `data-g="${s.g}" data-k="${s.k}" value="${scoreCfg[s.g][s.k]}"><b id="sdv_${s.g}_${s.k}">${scoreCfg[s.g][s.k]}</b></label>`).join("");
  $("sdBody").innerHTML = `
    <div class="note sdNote">These settings are saved <b>in this browser only</b> (localStorage). Anyone else who opens
      the link sees the defaults, and clearing your browser data resets them.</div>
    ${rows}
    <div class="sdSep">Size target</div>
    <label class="sdRow"><span>Ideal size</span><select id="sdSize">
      <option value="auto">Follow the preset</option>
      <option value="mf">Multifamily: 5–40 ac</option>
      <option value="vacant">Vacant land: 2+ ac</option></select></label>
    <div class="note">“Follow the preset” uses 2+ acres after the Vacant land preset and 5–40 acres otherwise;
      parcels outside the range taper (half the points at half the minimum or twice the maximum).</div>
    <div class="note">Development upside: full points when the adopted future-land-use plan supports multifamily,
      mixed-use or commercial <i>and</i> the parcel is vacant or underbuilt (building under 20% of assessed value);
      half when only the plan fits; none and a <b>constrained</b> flag for open space, floodplain or parks.
      Motivation: full at 25+ years held, two-thirds at 16+, one-third at 10+.</div>
    <div id="sdTotal" class="note"></div>
    <button class="btn-ghost" id="sdReset">Restore defaults</button>`;
  $("sdSize").value = scoreCfg.size;
  $("sdBody").querySelectorAll('input[type="range"]').forEach(inp => inp.oninput = () => {
    scoreCfg[inp.dataset.g][inp.dataset.k] = +inp.value;
    $(`sdv_${inp.dataset.g}_${inp.dataset.k}`).textContent = inp.value;
    scoreChanged();
  });
  $("sdSize").onchange = () => { scoreCfg.size = $("sdSize").value; scoreChanged(); };
  $("sdReset").onclick = () => {
    const keep = {colorBy: scoreCfg.colorBy, sortBy: scoreCfg.sortBy};
    scoreCfg = {...JSON.parse(JSON.stringify(SCORE_DEFAULTS)), ...keep};
    buildScoreDrawer(); scoreChanged();
  };
  updateScoreTotal();
}
function updateScoreTotal(){
  if($("sdTotal")) $("sdTotal").textContent = `Maximum possible score: ${scoreMax()} points.`;
}
let scoreTimer = null;
function scoreChanged(){
  saveScoreSettings();
  updateScoreTotal();
  clearTimeout(scoreTimer);
  scoreTimer = setTimeout(() => { rescoreResults(); renderShortlist(); }, 120);   // sliders fire rapidly
}
function openScoreDrawer(){
  buildScoreDrawer();
  $("scoreDrawer").classList.add("open");
  $("scoreDrawer").setAttribute("aria-hidden", "false");
}
function closeScoreDrawer(){
  $("scoreDrawer").classList.remove("open");
  $("scoreDrawer").setAttribute("aria-hidden", "true");
}
$("scoreCfgBtn").onclick = openScoreDrawer;
$("dScoreCfg").onclick = openScoreDrawer;
$("sdClose").onclick = closeScoreDrawer;

/* map coloring: distress tier (default) or Acquisition Score */
function renderLegend(){
  if(scoreCfg.colorBy === "score"){
    const max = scoreMax();
    const bins = SCORE_RAMP.slice().reverse().map(([t, col], i, arr) => {
      const hi = i + 1 < arr.length ? arr[i + 1][0] : 101;
      const lo = Math.round(t * max / 100), top = Math.round(hi * max / 100) - (hi > 100 ? 0 : 1);
      return `<span><span class="swatch" style="background:${col}; border:1px solid #9fb3c8"></span>${lo}–${Math.min(top, max)}</span>`;
    });
    $("legend").innerHTML = bins.join("") + '<span><span class="swatch" style="border:1px dashed #7a7a7a"></span>Constrained</span>';
  } else {
    $("legend").innerHTML = `
      <span><span class="swatch" style="background:var(--red)"></span>Foreclosure</span>
      <span><span class="swatch" style="background:var(--orange)"></span>Delq 2+</span>
      <span><span class="swatch" style="background:var(--yellow)"></span>Delinquent</span>
      <span><span class="swatch" style="background:var(--purple)"></span>Inherited</span>
      <span><span class="swatch" style="background:#5b7fa6"></span>Other</span>`;
  }
}
$(scoreCfg.colorBy === "score" ? "cbScore" : "cbTier").checked = true;
document.querySelectorAll('input[name="colorBy"]').forEach(r => r.onchange = () => {
  scoreCfg.colorBy = r.value; saveScoreSettings(); rescoreResults();
});
renderLegend();
renderResultsList();
