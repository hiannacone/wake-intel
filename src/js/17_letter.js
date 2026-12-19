/* ============ Purchase-interest letter ============ */
const ENTITY_RE = /\b(LLC|L\.L\.C|INC|CORP|CO\b|COMPANY|TRUST|TRUSTEE|LP\b|LLP|LTD|PARTNERSHIP|PROPERTIES|HOLDINGS|ASSOCIATES|INVESTMENTS|ENTERPRISES|FOUNDATION|CHURCH|MINISTRIES|AUTHORITY|CITY OF|COUNTY OF|STATE OF|BANK|ASSN|ASSOCIATION|HOA|DEVELOPMENT|BUILDERS|HOMES)\b/;
const titleCase = s => String(s).toLowerCase().replace(/\b([a-z])/g, (m,c) => c.toUpperCase())
  .replace(/\b(Llc|Inc|Lp|Llp|Ltd|Hoa|Nc|Ii|Iii|Iv)\b/g, m => m.toUpperCase());
/* County owner strings are "LAST, FIRST" and sometimes pack two owners together, which cannot be
   split reliably. A confidently-parsed single person is greeted by name; anything else gets a
   correct, professional fallback, and the letter stays editable. */
function ownerSalutation(owner){
  const o = String(owner || "").trim();
  if(!o) return "Dear Property Owner,";
  if(ENTITY_RE.test(o.toUpperCase())) return "Dear Sir or Madam,";
  const parts = o.split(",");
  if(parts.length === 2){
    const last = parts[0].trim(), first = parts[1].trim();
    if(last && first && !/\s{2,}/.test(first) && first.split(/\s+/).length <= 3)
      return `Dear ${titleCase(first.split(/\s+/)[0])} ${titleCase(last)},`;
  }
  return "Dear Property Owner,";
}
function loadSender(){
  let s = {};
  try{ s = JSON.parse(localStorage.getItem("wcpm_sender") || "{}"); }catch(e){ s = {}; }
  $("sName").value = s.name || ""; $("sTitle").value = s.title || "";
  $("sCompany").value = s.company || "";
  $("sAddr").value = s.addr || ""; $("sCity").value = s.city || "";
  $("sPhone").value = s.phone || ""; $("sEmail").value = s.email || "";
}
function saveSender(){
  const s = {name:$("sName").value.trim(), title:$("sTitle").value.trim(), company:$("sCompany").value.trim(),
    addr:$("sAddr").value.trim(), city:$("sCity").value.trim(), phone:$("sPhone").value.trim(), email:$("sEmail").value.trim()};
  try{ localStorage.setItem("wcpm_sender", JSON.stringify(s)); }catch(e){ /* private mode: session only */ }
  return s;
}
function buildLetter(a){
  const s = saveSender();
  const co = s.company || "our firm";
  const owner = String(a.OWNER || "").trim();
  const mail = [a.ADDR1, a.ADDR2, a.ADDR3].filter(Boolean).map(x => String(x).trim());
  const site = a.SITE_ADDRESS || a.PROPDESC || "the referenced property";
  const place = a.CITY_DECODE || a.PLANNING_JURISDICTION || "Wake County";
  const acres = (a.DEED_ACRES > 0) ? `${a.DEED_ACRES} acres` : null;
  const today = new Date().toLocaleDateString("en-US", {month:"long", day:"numeric", year:"numeric"});
  const reLine = ["PIN " + (a.PIN_NUM || "—"), "Wake County REID " + (a.REID || "—")]
    .concat(acres ? [acres] : []).join(" · ");
  const contact = [s.phone, s.email].filter(Boolean).join(" or ");
  const L = [];
  // sender letterhead
  [s.name, s.title, s.company, s.addr, s.city].filter(Boolean).forEach(x => L.push(x));
  L.push("", today, "");
  // recipient block — as the county records it, which is what the tax bill uses
  L.push(owner || "Property Owner");
  mail.forEach(m => L.push(m));
  L.push("");
  L.push(`RE:  Interest in purchasing ${site}, ${place}, North Carolina`);
  L.push(`     ${reLine}`);
  L.push("");
  L.push(ownerSalutation(owner));
  L.push("");
  L.push(`My name is ${s.name || "[your name]"}, and I am writing on behalf of ${co}, a real estate investment and development firm. County records indicate that you own the property at ${site}, and I am writing to ask whether you would consider selling it.`);
  L.push("");
  L.push(`We purchase directly and are prepared to buy the property in its present condition. That means no repairs on your part, no listing it on the open market, no showings, and no real estate commission. We are also able to work around your schedule, whether a prompt closing would be helpful or you would prefer to wait several months.`);
  L.push("");
  L.push(`If you have any interest in selling, now or at some point in the future, I would welcome a short conversation to understand what terms would make sense for you and to discuss what we would be able to offer. There is no cost or obligation of any kind.`);
  L.push("");
  L.push(`You can reach me directly at ${contact || "[your phone or email]"}. If you would prefer not to hear from us again regarding this property, please let me know and we will remove it from our records.`);
  L.push("");
  L.push("Thank you for your time and consideration.");
  L.push("", "Sincerely,", "", "", s.name || "[your name]");
  if(s.title) L.push(s.title + (s.company ? ", " + s.company : ""));
  else if(s.company) L.push(s.company);
  L.push("");
  L.push("This letter is an expression of interest only. It is not a formal offer to purchase and creates no binding obligation on either party. Any sale would be subject to a written purchase agreement signed by both parties.");
  return L.join("\n");
}
function openLetter(){
  if(!selected) return;
  loadSender();
  $("ltBody").textContent = buildLetter(selected);
  const missing = ["sName","sPhone","sEmail"].filter(id => !$(id).value.trim()).length;
  $("ltNote").textContent = missing
    ? "Fill in your contact details above — the letter updates as you type."
    : "Ready to send. Edit the text directly if you'd like.";
  $("letterModal").style.display = "block";
}
$("dLetter").onclick = openLetter;
$("ltClose").onclick = () => $("letterModal").style.display = "none";
$("letterModal").addEventListener("click", ev => { if(ev.target === $("letterModal")) $("letterModal").style.display = "none"; });
$("ltReset").onclick = () => { if(selected) $("ltBody").textContent = buildLetter(selected); };
["sName","sTitle","sCompany","sAddr","sCity","sPhone","sEmail"].forEach(id =>
  $(id).addEventListener("input", () => { if(selected){ $("ltBody").textContent = buildLetter(selected); $("ltNote").textContent = "Ready to send. Edit the text directly if you'd like."; } }));
$("ltCopy").onclick = async () => {
  try{ await navigator.clipboard.writeText($("ltBody").textContent); $("ltNote").textContent = "Letter copied to the clipboard."; }
  catch(e){ $("ltNote").textContent = "Copy blocked by the browser — select the text and copy manually."; }
};
$("ltPrint").onclick = () => {
  $("letterPrint").textContent = $("ltBody").textContent;
  window.print();
};
/* Word (.docx) — Open XML written with the same zip writer used for the Excel exports */
function buildDocx(text){
  const paras = text.split("\n").map(line =>
    `<w:p><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="22"/></w:rPr>` +
    `<w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`).join("");
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}` +
    `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
    `</w:body></w:document>`;
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipStore([["[Content_Types].xml", types], ["_rels/.rels", rels], ["word/document.xml", doc]]);
}
$("ltDocx").onclick = () => {
  const blob = new Blob([buildDocx($("ltBody").textContent)],
    {type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `Letter_${String((selected && (selected.PIN_NUM || selected.REID)) || "parcel").replace(/[^\w-]/g,"_")}.docx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  $("ltNote").textContent = "Word document downloaded.";
};
