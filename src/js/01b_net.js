/* ============ Network: every live call gets a timeout and retries; outages show on screen ============ */
const NET = {timeout:25000, retries:2, backoff:900};
const abortError = () => { try{ return new DOMException("Aborted", "AbortError"); }catch(e){ const x = new Error("Aborted"); x.name = "AbortError"; return x; } };
const sleep = ms => new Promise(res => setTimeout(res, ms));

/* fetch + parse JSON. Retries timeouts, network errors, HTTP 429/5xx and ArcGIS 5xx errors; never retries a
   request the caller aborted (superseded by a newer one). opts.label names the service in error messages. */
async function netJson(url, init = {}, opts = {}){
  const timeout = opts.timeout || NET.timeout, retries = opts.retries ?? NET.retries;
  const label = opts.label || "The data service";
  let last = null;
  for(let attempt = 0; attempt <= retries; attempt++){
    if(init.signal && init.signal.aborted) throw abortError();
    if(attempt) await sleep(NET.backoff * attempt);
    if(init.signal && init.signal.aborted) throw abortError();
    const ctl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeout);
    const onAbort = () => ctl.abort();
    if(init.signal) init.signal.addEventListener("abort", onAbort, {once:true});
    try{
      const r = await fetch(url, {...init, signal: ctl.signal});
      if(r.status === 429 || r.status >= 500){ last = `${label} returned HTTP ${r.status}`; continue; }
      if(!r.ok) throw Object.assign(new Error(`${label} returned HTTP ${r.status}`), {final:true});
      let j;
      try{ j = await r.json(); }catch(e){ if(timedOut) throw e; last = `${label} sent an unreadable reply`; continue; }
      if(j && j.error && opts.arcgis !== false){
        const code = Number(j.error.code) || 0;
        const msg = `${label} error: ${j.error.message || JSON.stringify(j.error)}`;
        if(code >= 500 && !opts.noRetryOnServiceError){ last = msg; continue; }
        throw Object.assign(new Error(msg), {final:true, code});
      }
      return j;
    }catch(e){
      if(e.final) throw e;
      if(init.signal && init.signal.aborted) throw abortError();
      last = timedOut ? `${label} did not respond within ${Math.round(timeout / 1000)} s`
                      : `${label} could not be reached (${navigator.onLine === false ? "you are offline" : "network error"})`;
    }finally{
      clearTimeout(timer);
      if(init.signal) init.signal.removeEventListener("abort", onAbort);
    }
  }
  throw Object.assign(new Error(`${last}; tried ${retries + 1} times`), {unavailable:true});
}

/* ---------- service status banner ----------
   svcDown(key, message, retryFn) shows a line with a Retry button; svcUp(key) clears it. */
const SVC_DOWN = {};
function renderSvcBanner(){
  const el = $("svcBanner");
  if(!el) return;
  const keys = Object.keys(SVC_DOWN);
  if(!keys.length){ el.style.display = "none"; el.innerHTML = ""; return; }
  el.innerHTML = keys.map(k => `<div class="svcLine"><span>⚠️ ${esc(SVC_DOWN[k].msg)}</span>` +
    (SVC_DOWN[k].retry ? `<button class="svcRetry" data-k="${esc(k)}">Retry</button>` : "") +
    `<button class="svcX" data-k="${esc(k)}" title="Dismiss">×</button></div>`).join("");
  el.style.display = "block";
  el.querySelectorAll(".svcRetry").forEach(b => b.onclick = () => {
    const s = SVC_DOWN[b.dataset.k]; delete SVC_DOWN[b.dataset.k]; renderSvcBanner();
    if(s && s.retry) s.retry();
  });
  el.querySelectorAll(".svcX").forEach(b => b.onclick = () => { delete SVC_DOWN[b.dataset.k]; renderSvcBanner(); });
}
function svcDown(key, msg, retry){ SVC_DOWN[key] = {msg, retry}; renderSvcBanner(); }
function svcUp(key){ if(SVC_DOWN[key]){ delete SVC_DOWN[key]; renderSvcBanner(); } }
window.addEventListener("offline", () => svcDown("offline",
  "You are offline. Embedded signal data still works; parcels, zoning and land use need a connection.", null));
window.addEventListener("online", () => { svcUp("offline"); if(typeof refreshParcels === "function") refreshParcels(false); });
