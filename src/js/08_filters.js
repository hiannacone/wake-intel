/* ============ Filters state ============ */
const distressBoxes = ["f_fc","f_delq2","f_delq1","f_inh","f_abs","f_oos","f_vac","f_old"];
/* Long-held parcels are filtered by the county server (not in the browser) so the filter
   reaches every parcel in Wake County, not only those already loaded in the view. */
const DEED_CUTOFF = "2010-12-31";
let deedSyntax = 0;
const deedClause = () => deedSyntax === 0
  ? `DEED_DATE <= DATE '${DEED_CUTOFF}'`
  : `DEED_DATE <= TIMESTAMP '${DEED_CUTOFF} 23:59:59'`;
/* ZIP restriction — applied by the county server so it constrains every search and filter,
   county-wide. Blank means no restriction. */
let zipSyntax = 0;
const zipValue = () => {
  const v = ($("zipBox").value || "").trim();
  return /^\d{5}$/.test(v) ? v : null;
};
const zipClause = z => zipSyntax === 0 ? `ZIPNUM = ${z}` : `ZIPNUM = '${z}'`;
function yearsHeld(deed){
  if(!deed) return null;
  const t = new Date(deed).getTime();
  if(!isFinite(t)) return null;
  return Math.floor((Date.now() - t) / 31557600000);
}
let selectedTypes = null;   // null = all; else Set of LAND_CLASS_DECODE values
let allTypes = [];
function filters(){
  return {
    fc:$("f_fc").checked, delq2:$("f_delq2").checked, delq1:$("f_delq1").checked,
    inh:$("f_inh").checked, abs:$("f_abs").checked, oos:$("f_oos").checked, vac:$("f_vac").checked,
    old:$("f_old").checked, zip: zipValue(),
    acMin: parseFloat($("acMin").value), acMax: parseFloat($("acMax").value),
    valMin: parseFloat($("valMin").value), valMax: parseFloat($("valMax").value)
  };
}
function attrWhere(){
  const w = [];
  const f = filters();
  if(!isNaN(f.acMin)) w.push(`DEED_ACRES >= ${f.acMin}`);
  if(!isNaN(f.acMax)) w.push(`DEED_ACRES <= ${f.acMax}`);
  if(!isNaN(f.valMin)) w.push(`TOTAL_VALUE_ASSD >= ${f.valMin}`);
  if(!isNaN(f.valMax)) w.push(`TOTAL_VALUE_ASSD <= ${f.valMax}`);
  if(f.old) w.push(deedClause());
  if(f.zip) w.push(zipClause(f.zip));
  if(selectedTypes && selectedTypes.size && selectedTypes.size < allTypes.length){
    const vals = [...selectedTypes].map(v=>`'${v.replace(/'/g,"''")}'`).join(",");
    w.push(`LAND_CLASS_DECODE IN (${vals})`);
  }
  return w;
}
function passesClientFilters(sig){
  const f = filters();
  const anyDistressChecked = f.fc||f.delq2||f.delq1||f.inh||f.abs||f.oos||f.vac;
  if(!anyDistressChecked) return true;
  return (f.fc && sig.fc) || (f.delq2 && sig.delqYears.length>=2) ||
         (f.delq1 && sig.delqDue>0) || (f.inh && sig.inherited) ||
         (f.abs && sig.absentee) || (f.oos && sig.outOfState) || (f.vac && sig.vacancy);
}
