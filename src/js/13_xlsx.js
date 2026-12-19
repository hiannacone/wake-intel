/* ============ Excel property report (self-contained .xlsx writer) ============ */
let lastScan = null;   // {mi, results} from the most recent radius scan of the selected parcel

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for(let n=0; n<256; n++){
    let c = n;
    for(let k=0; k<8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes){
  let c = 0xFFFFFFFF;
  for(let i=0; i<bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zipStore(files){    // files: [name, string] -> uncompressed ("stored") zip Uint8Array
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  const u16 = v => new Uint8Array([v & 255, (v >> 8) & 255]);
  const u32 = v => new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]);
  for(const [name, content] of files){
    const nameB = enc.encode(name), data = enc.encode(content);
    const crc = crc32(data);
    const head = [u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0x5000|33),  // fixed DOS time/date
                  u32(crc), u32(data.length), u32(data.length), u16(nameB.length), u16(0)];
    central.push({nameB, crc, size: data.length, offset});
    for(const p of [...head, nameB, data]){ parts.push(p); offset += p.length; }
  }
  const cdStart = offset;
  for(const f of central){
    const rec = [u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0x5000|33),
                 u32(f.crc), u32(f.size), u32(f.size), u16(f.nameB.length), u16(0), u16(0),
                 u16(0), u16(0), u32(0), u32(f.offset)];
    for(const p of [...rec, f.nameB]){ parts.push(p); offset += p.length; }
  }
  const eocd = [u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length),
                u32(offset - cdStart), u32(cdStart), u16(0)];
  for(const p of eocd){ parts.push(p); offset += p.length; }
  const outBytes = new Uint8Array(offset);
  let pos = 0;
  for(const p of parts){ outBytes.set(p, pos); pos += p.length; }
  return outBytes;
}
const xmlEsc = s => String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const colName = i => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : "") + String.fromCharCode(65 + i % 26);
/* rows: array of arrays of [value, styleIdx]. opts.widths = column widths; opts.filterRow = 1-based header
   row to put Excel's sort/filter buttons on (through the last row); opts.sheet = sheet name */
function makeXlsx(rows, opts = {}){
  let body = "";
  rows.forEach((row, ri) => {
    body += `<row r="${ri+1}">`;
    (row||[]).forEach((cell, ci) => {
      if(cell == null) return;
      const [v, s] = cell;
      const ref = colName(ci) + (ri+1);
      if(typeof v === "number" && isFinite(v)) body += `<c r="${ref}" s="${s||0}"><v>${v}</v></c>`;
      else body += `<c r="${ref}" s="${s||0}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    });
    body += "</row>";
  });
  const widths = opts.widths || [26, 48, 34, 14];
  const nCols = opts.filterRow ? (rows[opts.filterRow - 1] || []).length : 0;
  const filter = opts.filterRow && nCols && rows.length > opts.filterRow
    ? `<autoFilter ref="A${opts.filterRow}:${colName(nCols - 1)}${rows.length}"/>` : "";
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths.map((w, i) => `<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData>${filter}</worksheet>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF122A44"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F4"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/><xf fontId="1" fillId="3" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEsc(opts.sheet || "Property Report")}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  return zipStore([["[Content_Types].xml", types], ["_rels/.rels", rels], ["xl/workbook.xml", workbook],
                   ["xl/_rels/workbook.xml.rels", wbRels], ["xl/styles.xml", styles], ["xl/worksheets/sheet1.xml", sheet]]);
}

function downloadXlsx(rows, opts, filename){
  const blob = new Blob([makeXlsx(rows, opts)], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
/* Score columns shared by the results and shortlist exports (numbers, so Excel sorts them) */
const SCORE_COLS = ["Acquisition Score", "Distress", "Development upside", "Size fit", "Motivation", "Constrained", "Future land use"];
function scoreCells(sc){
  if(!sc) return SCORE_COLS.map(() => ["", 0]);
  const pt = k => sc.parts.find(p => p.key === k).pts;
  return [[sc.total, 0], [pt("distress"), 0], [sc.fluPending ? "not looked up" : pt("upside"), 0], [pt("size"), 0],
          [pt("motivation"), 0], [sc.constrained ? "yes" : "", 0],
          [sc.flu && sc.flu.known ? (sc.flu.cat ? `${sc.flu.label} (${sc.flu.plan})` : "none") : "not looked up", 0]];
}
function scoreSettingsLine(){
  return `Score settings (this browser): distress ${scoreCfg.w.distress}, development upside ${scoreCfg.w.upside}, ` +
    `size fit ${scoreCfg.w.size} (${sizeTarget() === "vacant" ? "vacant land ≥ 2 ac" : "multifamily 5–40 ac"}), motivation ${scoreCfg.w.motivation}; ` +
    `maximum ${scoreMax()}. The signals are screening aids built from public records; verify them before acting.`;
}
$("resExport").onclick = () => {
  if(!results.length) return;
  const head = [...SCORE_COLS, "Address", "Owner", "PIN", "REID", "Deeded acres", "Assessed total ($)",
                "Building value ($)", "Land class", "Years held", "Signals"];
  const R = [[["ACQUISITION SCREENING RESULTS — WAKE COUNTY", 2], ...head.slice(1).map(() => ["", 2])],
             [["Generated", 1], [new Date().toLocaleString(), 0]],
             [[scoreSettingsLine(), 0]], [],
             head.map(h => [h, 1])];
  for(const r of results){
    const a = r.a, ac = parcelAcres(a);
    R.push([...scoreCells(r.score), [a.SITE_ADDRESS || a.PROPDESC || "", 0], [a.OWNER || "", 0], [a.PIN_NUM || "", 0],
            [String(a.REID || ""), 0], [ac !== null ? Math.round(ac * 100) / 100 : "", 0],
            [a.TOTAL_VALUE_ASSD ?? "", 0], [a.BLDG_VAL ?? "", 0], [a.LAND_CLASS_DECODE || "", 0],
            [yearsHeld(a.DEED_DATE) ?? "", 0], [sigSummary(r.sig), 0]]);
  }
  downloadXlsx(R, {widths:[11,9,11,9,11,11,30,30,30,13,10,10,12,12,22,9,34], filterRow:5, sheet:"Results"},
               "Acquisition_Results.xlsx");
};
