$("dExport").onclick = () => {
  if(!selected) return;
  const a = selected, sig = signalsFor(a);
  const R = [];
  const kv = (k, v) => R.push([[k, 1], [v ?? "—", 0]]);
  const sec = t => { R.push([]); R.push([[t, 3], ["", 3], ["", 3], ["", 3]]); };
  R.push([["PROPERTY REPORT — WAKE COUNTY", 2], ["", 2], ["", 2], ["", 2]]);
  R.push([[a.SITE_ADDRESS || a.PROPDESC || "(no site address)", 1]]);
  kv("Generated", new Date().toLocaleString());
  kv("Prepared with", "Wake County Property Intelligence");
  sec("PROPERTY SUMMARY");
  kv("PIN", a.PIN_NUM); kv("REID", a.REID); kv("Owner", a.OWNER);
  kv("Owner mailing address", [a.ADDR1, a.ADDR2, a.ADDR3].filter(Boolean).join(", "));
  kv("City / jurisdiction", a.CITY_DECODE || a.PLANNING_JURISDICTION);
  kv("Land class", a.LAND_CLASS_DECODE); kv("Type / use", a.TYPE_USE_DECODE);
  kv("Deeded acres", a.DEED_ACRES); kv("GIS acres", a.CALC_AREA != null ? Number(Number(a.CALC_AREA).toFixed(2)) : "—");
  kv("Year built", a.YEAR_BUILT || "—"); kv("Heated sqft", a.HEATEDAREA || "—");
  kv("Legal description", a.PROPDESC);
  sec("VALUATION (COUNTY ASSESSED)");
  kv("Building value ($)", a.BLDG_VAL); kv("Land value ($)", a.LAND_VAL); kv("Total assessed ($)", a.TOTAL_VALUE_ASSD);
  kv("Assessed $/acre", (a.TOTAL_VALUE_ASSD > 0 && a.DEED_ACRES > 0) ? Math.round(a.TOTAL_VALUE_ASSD / a.DEED_ACRES) : "—");
  kv("Last sale price ($)", a.TOTSALPRICE || "—");
  kv("Last sale date", a.SALE_DATE ? new Date(a.SALE_DATE).toLocaleDateString() : "—");
  kv("Deed date", a.DEED_DATE ? new Date(a.DEED_DATE).toLocaleDateString() : "—");
  kv("Years held by owner", yearsHeld(a.DEED_DATE) ?? "—");
  sec("ACQUISITION SCORE");
  const sc = scoreFor(a, a._c);
  kv("Acquisition Score", `${sc.total} of ${sc.max}` + (sc.constrained ? " (constrained: open space / floodplain / parks in the adopted plan)" : ""));
  for(const p of sc.parts) R.push([[`— ${p.label}`, 1], [`${p.pts} of ${p.max}: ${p.why}`, 0]]);
  kv("Weights", "Score settings in this browser: distress " + scoreCfg.w.distress + ", upside " + scoreCfg.w.upside +
     ", size " + scoreCfg.w.size + " (" + (sizeTarget() === "vacant" ? "vacant land ≥ 2 ac" : "multifamily 5–40 ac") + "), motivation " + scoreCfg.w.motivation);
  sec("DISTRESS & OWNERSHIP SIGNALS");
  if(sig.fc){
    kv("Tax foreclosure (docketed)", `${sig.fc.type} — sale: ${sig.fc.saleStatus}`);
    kv("— amount due at listing ($)", sig.fc.due); kv("— first action", sig.fc.firstAction); kv("— judgment filed", sig.fc.judgment);
  }
  if(sig.delqDue > 0){
    kv("Delinquent taxes due ($)", Math.round(sig.delqDue * 100) / 100);
    kv("— tax years owed", sig.delqYears.join(", "));
  }
  if(sig.inherited) kv("Inherited / estate signal", `Owner name contains "${sig.inherited}"`);
  if(sig.absentee) kv("Absentee owner (proxy)", "Mailing address differs from property address");
  if(sig.outOfState) kv("Out-of-state owner (proxy)", sig.outOfState);
  if(sig.vacancy) kv("Vacancy proxy", "Absentee + delinquent");
  if(!sig.fc && !(sig.delqDue > 0) && !sig.inherited && !sig.absentee && !sig.outOfState) kv("Signals", "None on record");
  kv("Signal data as of", `Delinquency file ${asOf("delinquency")} · Foreclosure list ${asOf("foreclosure")}`);
  sec("ZONING & FUTURE LAND USE");
  if(a._planning && a._planning.length){
    for(const line of a._planning) R.push([[line, 0]]);
  } else {
    kv("Zoning", "Lookup pending or unavailable — reopen the parcel with internet access");
  }
  sec("RADIUS ANALYSIS");
  if(lastScan){
    kv("Radius", `${lastScan.mi} miles`);
    R.push([]);
    R.push([["Category", 1], ["Name", 1], ["Details", 1], ["Miles", 1]]);
    for(const g of Object.keys(lastScan.results)){
      for(const it of lastScan.results[g].slice().sort((x,y) => x.dist - y.dist)){
        R.push([[g, 0], [it.name, 0], [it.sub || "", 0], [Math.round(it.dist * 100) / 100, 0]]);
      }
    }
  } else {
    kv("Radius analysis", "Not run — press Scan in the tool before exporting to include nearby schools, transit, stores, etc.");
  }
  R.push([]);
  R.push([["Parcels & ownership from Wake County GIS (live). The signals are screening aids built from public records; verify them before acting.", 0]]);
  const bytes = makeXlsx(R);
  const blob = new Blob([bytes], {type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `Property_Report_${String(a.PIN_NUM || a.REID || "parcel").replace(/[^\w-]/g, "_")}.xlsx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
};
