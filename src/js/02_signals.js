/* Inherited-owner pattern. The words "REAL ESTATE" are
   stripped first so business names that contain them do not false-match on "ESTATE". */
const INH_RE = /\b(HEIRS|ESTATE|EST OF|LIFE ESTATE|LIFE EST|LIFE TENANT|DECEASED|DEC'?D|ET ?AL|EXECUTOR|EXR|ADMINISTRATOR|ADMR)\b/;
function inheritSignal(owner){
  if(!owner) return null;
  const o = owner.toUpperCase().replace(/REAL ESTATE/g, "");
  const m = o.match(INH_RE);
  return m ? m[1] : null;
}
function stateOf(f){
  for(const fld of ["ADDR3","ADDR2"]){
    const v = (f[fld]||"").toUpperCase();
    const m = v.match(/\b([A-Z]{2})\s+\d{5}(-\d{4})?\s*$/);
    if(m) return m[1];
  }
  return null;
}
function isAbsentee(f){
  const situs = (f.SITE_ADDRESS||"").toUpperCase().trim();
  const mail = (f.ADDR1||"").toUpperCase().trim();
  if(!situs || !mail) return false;
  const sTok = situs.split(/\s+/), mTok = mail.split(/\s+/);
  // same street number AND same first street-name token => owner-occupied
  return !(sTok[0] === mTok[0] && sTok[1] && sTok[1] === mTok[1]);
}
function signalsFor(f){
  const reid = String(f.REID||"").padStart(7,"0");
  const s = SIGNALS[reid] || {};
  const inh = inheritSignal(f.OWNER);
  const abs = isAbsentee(f);
  const st = stateOf(f);
  return {
    fc: s.f || null,
    delqDue: s.d || 0,
    delqYears: s.y || [],
    inherited: inh,
    absentee: abs,
    outOfState: st !== null && st !== "NC" ? st : null,
    vacancy: abs && (s.d > 0)
  };
}
function tierColor(sig){
  if(sig.fc) return "#d92f2f";
  if(sig.delqYears.length >= 2) return "#f07f13";
  if(sig.delqDue > 0) return "#e6b800";
  if(sig.inherited) return "#8e44ad";
  return "#5b7fa6";
}
