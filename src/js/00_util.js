const $ = id => document.getElementById(id);
let mStatusT = 0;
const status = (html) => {
  $("status").innerHTML = html;
  const m = $("mStatus");                     // on phones the sidebar is hidden, so status also shows on the map
  if(!m) return;
  m.innerHTML = html; m.classList.add("on");
  clearTimeout(mStatusT);
  if(!/class="spin"/.test(html)) mStatusT = setTimeout(() => m.classList.remove("on"), /⚠️/.test(html) ? 9000 : 4000);
};
const fmt$ = n => (n==null||n==="") ? "—" : "$" + Number(n).toLocaleString(undefined,{maximumFractionDigits:0});
/* Tax amounts are legal figures — always shown to the cent, never rounded */
const fmt$c = n => (n==null||n==="") ? "—" :
  "$" + Number(n).toLocaleString(undefined,{minimumFractionDigits:2, maximumFractionDigits:2});
const esc = s => String(s??"").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ============ Dataset dates (DATA_META is written by scripts/build.py from data/meta.json) ============ */
const usDate = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "—";
};
/* "as of" date for a dataset: the date of the source file/page the data came from */
const asOf = key => usDate(((DATA_META.datasets || {})[key] || {}).as_of);
