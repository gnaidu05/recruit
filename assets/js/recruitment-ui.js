/* Fresher Recruitment Engine — recruiter console (index.html).
 *
 * Renders the pipeline summary, the applications table and the per-application
 * detail, and wires the recruiter actions to the engine (RECRUIT):
 *   - create jobs and applications,
 *   - record stage evidence (profile, assessment score, interview rounds,
 *     offer extension/acceptance/approvals),
 *   - advance / hold / release / reject / issue LOI.
 * Recording evidence never moves a stage; it opens the gate, and only the
 * Advance / Issue LOI actions cross it.
 *
 * Confirmations use native prompt()/confirm() where available; embedded
 * sandboxes that suppress dialogs (they return null/false instantly) get an
 * inline confirmation form instead, so no action is ever a dead button.
 *
 * Console state persists to localStorage; "Reset demo data" restores the
 * sample dataset. All user-entered content is escaped before innerHTML.
 */
(function () {
  "use strict";

  const R = window.RECRUIT;
  const STORE_KEY = "kitaab-recruitment-state-v1";

  // User content never hits innerHTML raw — everything goes through esc().
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---- State ---------------------------------------------------------------
  let jobs, apps;
  const jobsById = () => Object.fromEntries(jobs.map((j) => [j.id, j]));

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        if (Array.isArray(s.jobs) && Array.isArray(s.apps)) { jobs = s.jobs; apps = s.apps; return; }
      }
    } catch (e) { /* fall through to demo data */ }
    resetState();
  }
  function saveState() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ jobs, apps })); } catch (e) { /* private mode etc. */ }
  }
  function resetState() {
    jobs = JSON.parse(JSON.stringify(RECRUIT_JOBS));
    apps = JSON.parse(JSON.stringify(RECRUIT_APPS));
    saveState();
  }

  // Sequential ids: next free APP-### / C-### / JOB-### in this console.
  function nextId(prefix, ids) {
    let max = 0;
    for (const id of ids) {
      const m = String(id || "").match(new RegExp("^" + prefix + "-(\\d+)$"));
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return prefix + "-" + String(max + 1).padStart(3, "0");
  }

  // ---- Filters ---------------------------------------------------------------
  const filter = { job: "All", stage: "All", status: "All", q: "" };

  function visibleApps() {
    const q = filter.q.trim().toLowerCase();
    return apps.filter((a) =>
      (filter.job === "All" || a.jobId === filter.job) &&
      (filter.stage === "All" || a.stage === filter.stage) &&
      (filter.status === "All" || a.status === filter.status) &&
      (!q || a.candidateName.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)));
  }

  // ---- Rendering -------------------------------------------------------------
  const STATUS_LABEL = { active: "Active", held: "Held", rejected: "Rejected", loi_issued: "LOI issued" };
  const STATUS_CLASS = { active: "rec-status--active", held: "rec-status--held", rejected: "rec-status--rejected", loi_issued: "rec-status--loi" };

  function renderSummary() {
    const s = R.summarize(apps);
    const tiles = R.STAGES.map((st) =>
      `<div class="rec-tile"><div class="stat__num">${s.byStage[st]}</div><div class="stat__label">${esc(st)}</div></div>`
    ).join("");
    document.getElementById("recSummary").innerHTML = tiles +
      `<div class="rec-tile rec-tile--held"><div class="stat__num">${s.held}</div><div class="stat__label">Held</div></div>` +
      `<div class="rec-tile rec-tile--rejected"><div class="stat__num">${s.rejected}</div><div class="stat__label">Rejected</div></div>`;
  }

  function gateBadge(app) {
    if (app.status !== "active") {
      return `<span class="rec-status ${STATUS_CLASS[app.status] || ""}">${esc(STATUS_LABEL[app.status] || app.status)}</span>`;
    }
    const gate = R.gateCheck(app, jobsById()[app.jobId]);
    if (!gate.next) return `<span class="rec-status rec-status--loi">Terminal</span>`;
    if (gate.met && gate.next === "Letter of Intent") return `<span class="rec-status rec-status--ready">Ready for LOI</span>`;
    if (gate.met) return `<span class="rec-status rec-status--ready">Ready → ${esc(gate.next)}</span>`;
    return `<span class="rec-status rec-status--waiting">Gate not met</span>`;
  }

  // Ids ticked for a bulk status update. Survives re-renders; pruned of
  // applications that no longer exist.
  const selected = new Set();

  function renderTable() {
    const rows = visibleApps();
    const jb = jobsById();
    document.getElementById("recCount").textContent =
      rows.length === apps.length ? `${apps.length} applications` : `${rows.length} of ${apps.length} applications`;

    document.getElementById("recRows").innerHTML = rows.map((a) => `
      <tr class="rec-row" data-app="${esc(a.id)}">
        <td><input type="checkbox" data-sel="${esc(a.id)}" ${selected.has(a.id) ? "checked" : ""} aria-label="Select ${esc(a.id)}"></td>
        <td><strong>${esc(a.id)}</strong></td>
        <td>${esc(a.candidateName)}<div class="muted rec-sub">${esc(a.email)}</div></td>
        <td>${esc((jb[a.jobId] || {}).title || a.jobId)}</td>
        <td>${esc(a.stage)}</td>
        <td>${gateBadge(a)}${a.statusReason ? `<div class="muted rec-sub">${esc(a.statusReason)}</div>` : ""}</td>
        <td><button class="btn btn--ghost btn--sm" data-detail="${esc(a.id)}">Details</button></td>
      </tr>`).join("") || `<tr><td colspan="7" class="muted" style="padding:18px">No applications match the current filters.</td></tr>`;

    document.querySelectorAll("[data-detail]").forEach((b) =>
      b.addEventListener("click", () => openDetail(b.getAttribute("data-detail"))));
    document.querySelectorAll("[data-sel]").forEach((cb) =>
      cb.addEventListener("change", () => {
        const id = cb.getAttribute("data-sel");
        if (cb.checked) selected.add(id); else selected.delete(id);
        syncSelAll();
        renderBulkBar();
      }));
    syncSelAll();
    renderBulkBar();
  }

  function syncSelAll() {
    const selAll = document.getElementById("recSelAll");
    if (!selAll) return;
    const rows = visibleApps();
    selAll.checked = rows.length > 0 && rows.every((a) => selected.has(a.id));
  }

  // ---- Bulk status updates ------------------------------------------------
  function renderBulkBar() {
    for (const id of [...selected]) if (!apps.some((a) => a.id === id)) selected.delete(id);
    const bar = document.getElementById("recBulkBar");
    if (!selected.size) { bar.classList.add("hidden"); bar.innerHTML = ""; return; }
    bar.classList.remove("hidden");
    bar.innerHTML = `
      <strong>${selected.size} selected</strong>
      <button class="btn btn--primary btn--sm" data-bulk="advance">Advance selected</button>
      <button class="btn btn--ghost btn--sm" data-bulk="hold">Hold selected…</button>
      <button class="btn btn--ghost btn--sm" data-bulk="reject">Reject selected…</button>
      <button class="btn btn--ghost btn--sm" data-bulk="release">Release selected</button>
      <button class="btn btn--ghost btn--sm" data-bulk="clear">Clear</button>
      <span class="rec-bulk__reason" id="recBulkReason"></span>`;
    bar.querySelectorAll("[data-bulk]").forEach((b) =>
      b.addEventListener("click", () => bulkAct(b.getAttribute("data-bulk"))));
  }

  function bulkSay(msg, ok) {
    const el = document.getElementById("recBatchMsg");
    el.textContent = msg; el.className = "rec-msg " + (ok ? "rec-ok" : "rec-warn");
  }

  function bulkAct(action) {
    if (action === "clear") { selected.clear(); renderTable(); return; }
    if (action === "hold" || action === "reject") {
      // The reason is recorded on every affected application, so it is asked
      // for inline, once, before anything changes.
      const wrap = document.getElementById("recBulkReason");
      wrap.innerHTML = `
        <input id="recBulkReasonInput" type="text" placeholder="Reason — recorded on every application">
        <button class="btn btn--primary btn--sm" id="recBulkConfirm">Confirm ${esc(action)}</button>`;
      document.getElementById("recBulkConfirm").addEventListener("click", () => {
        const reason = document.getElementById("recBulkReasonInput").value.trim();
        if (!reason) { bulkSay("A bulk " + action + " needs a reason — it is recorded on every application.", false); return; }
        runBulkStatus(action, reason);
      });
      document.getElementById("recBulkReasonInput").focus();
      return;
    }
    runBulkStatus(action);
  }

  function runBulkStatus(action, reason) {
    const out = R.bulkStatus(apps, jobsById(), [...selected], action, reason);
    saveState();
    renderSummary(); renderTable();
    if (openId) openDetail(openId);
    let msg = "Bulk " + action + " — " + out.done.length + " done, " + out.failed.length + " unchanged" +
      (out.missing.length ? ", " + out.missing.length + " not found" : "") + ".";
    if (out.failed.length) {
      msg += " Unchanged: " + out.failed.slice(0, 3).map((f) => f.id + " (" + f.reasons[0] + ")").join("; ") +
        (out.failed.length > 3 ? "; +" + (out.failed.length - 3) + " more — open details for reasons." : ".");
    }
    bulkSay(msg, out.done.length > 0);
  }

  // ---- Creation forms ---------------------------------------------------------
  let openForm = null; // 'app' | 'job' | null

  function formField(label, inner) {
    return `<div class="rec-form__field"><label>${esc(label)}</label>${inner}</div>`;
  }

  function renderForms() {
    const host = document.getElementById("recForms");
    if (!openForm) { host.innerHTML = ""; return; }

    if (openForm === "app") {
      const options = jobs.map((j) => `<option value="${esc(j.id)}">${esc(j.title)}</option>`).join("");
      host.innerHTML = `<div class="rec-form">
        <h3>New application</h3>
        <p class="muted" style="margin-top:-6px">One application = one candidate applied to one job. It starts at the Application stage; eligibility is checked by the gate, not at entry.</p>
        <div class="rec-form__grid">
          ${formField("Candidate name", `<input id="nfName" type="text">`)}
          ${formField("Email", `<input id="nfEmail" type="email">`)}
          ${formField("Job", `<select id="nfJob">${options}</select>`)}
          ${formField("Degree", `<input id="nfDegree" type="text" placeholder="B.Tech">`)}
          ${formField("Branch", `<input id="nfBranch" type="text" placeholder="CSE">`)}
          ${formField("Graduation year", `<input id="nfGradYear" type="number" placeholder="2026">`)}
          ${formField("CGPA (10-point)", `<input id="nfCgpa" type="number" step="0.1" min="0" max="10">`)}
        </div>
        <label class="rec-form__check"><input id="nfComplete" type="checkbox"> Application form is complete</label>
        <div class="rec-form__actions">
          <button class="btn btn--primary btn--sm" id="nfSubmit">Add application</button>
          <button class="btn btn--ghost btn--sm" id="nfCancel">Cancel</button>
        </div>
        <p class="rec-msg" id="recFormMsg" role="status"></p>
      </div>`;
      document.getElementById("nfSubmit").addEventListener("click", submitNewApp);
      document.getElementById("nfCancel").addEventListener("click", () => { openForm = null; renderForms(); });
      document.getElementById("nfName").focus();

    } else if (openForm === "job") {
      const d = R.DEFAULT_CRITERIA;
      host.innerHTML = `<div class="rec-form">
        <h3>New job</h3>
        <p class="muted" style="margin-top:-6px">The criteria below become this job's stage gates. Comma-separate lists; leave branches empty for "any branch".</p>
        <div class="rec-form__grid">
          ${formField("Job title", `<input id="njTitle" type="text" placeholder="Graduate Data Engineer — 2026 Batch">`)}
          ${formField("Eligible degrees", `<input id="njDegrees" type="text" value="${esc(d.degrees.join(", "))}">`)}
          ${formField("Eligible branches (empty = any)", `<input id="njBranches" type="text" placeholder="CSE, IT">`)}
          ${formField("Graduation years", `<input id="njYears" type="text" value="${esc(d.gradYears.join(", "))}">`)}
          ${formField("Minimum CGPA", `<input id="njCgpa" type="number" step="0.1" value="${esc(d.minCgpa)}">`)}
          ${formField("Assessment cutoff (%)", `<input id="njCutoff" type="number" value="${esc(d.assessmentCutoff)}">`)}
          ${formField("Required interview rounds", `<input id="njRounds" type="text" value="${esc(d.requiredRounds.join(", "))}">`)}
          ${formField("Required approvals for LOI", `<input id="njApprovals" type="text" value="${esc(d.requiredApprovals.join(", "))}">`)}
        </div>
        <div class="rec-form__actions">
          <button class="btn btn--primary btn--sm" id="njSubmit">Add job</button>
          <button class="btn btn--ghost btn--sm" id="njCancel">Cancel</button>
        </div>
        <p class="rec-msg" id="recFormMsg" role="status"></p>
      </div>`;
      document.getElementById("njSubmit").addEventListener("click", submitNewJob);
      document.getElementById("njCancel").addEventListener("click", () => { openForm = null; renderForms(); });
      document.getElementById("njTitle").focus();

    } else if (openForm === "import") {
      host.innerHTML = `<div class="rec-form">
        <h3>Bulk import candidates</h3>
        <p class="muted" style="margin-top:-6px">Paste CSV below or pick a file. A header row is required; columns <code>name</code>, <code>email</code> and <code>job</code> (job id or exact title) are mandatory, <code>degree</code>, <code>branch</code>, <code>gradYear</code>, <code>cgpa</code> and <code>complete</code> (yes/no) are optional. Every imported application starts at the Application stage — stage moves still go through the gates.</p>
        <input type="file" id="biFile" accept=".csv,text/csv,text/plain" aria-label="CSV file">
        <textarea id="biText" rows="7" spellcheck="false" placeholder="name,email,job,degree,branch,gradYear,cgpa,complete"></textarea>
        <div class="rec-form__actions">
          <button class="btn btn--primary btn--sm" id="biSubmit">Import</button>
          <button class="btn btn--ghost btn--sm" id="biSample">Load sample rows</button>
          <button class="btn btn--ghost btn--sm" id="biCancel">Cancel</button>
        </div>
        <p class="rec-msg" id="recFormMsg" role="status"></p>
        <ul class="rec-reasons" id="biSkipped"></ul>
      </div>`;
      document.getElementById("biFile").addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) f.text().then((t) => { document.getElementById("biText").value = t; });
      });
      document.getElementById("biSample").addEventListener("click", () => {
        document.getElementById("biText").value =
          "name,email,job,degree,branch,gradYear,cgpa,complete\n" +
          "Asha Patel,asha.patel@example.com,JOB-SWE-26,B.Tech,CSE,2026,8.3,yes\n" +
          "Ravi Kumar,ravi.kumar@example.com,Graduate QA Engineer — 2026 Batch,B.Sc,Computer Science,2026,7.2,yes\n" +
          "Zoya Khan,zoya.khan@example.com,JOB-SWE-26,B.E.,IT,2025,7.8,no";
      });
      document.getElementById("biSubmit").addEventListener("click", importCsv);
      document.getElementById("biCancel").addEventListener("click", () => { openForm = null; renderForms(); });
      document.getElementById("biText").focus();
    }
  }

  // ---- CSV import -----------------------------------------------------------
  // Minimal CSV parser: quoted fields, escaped quotes, CRLF.
  function parseCsv(text) {
    const rows = [];
    let row = [], field = "", inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        if (row.some((c) => c.trim() !== "")) rows.push(row);
        row = [];
      } else field += ch;
    }
    row.push(field);
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    return rows;
  }

  function importCsv() {
    const text = document.getElementById("biText").value;
    const skippedEl = document.getElementById("biSkipped");
    skippedEl.innerHTML = "";
    const rows = parseCsv(text);
    if (rows.length < 2) { formSay("Nothing to import: need a header row plus at least one data row.", false); return; }

    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z]/g, ""));
    const col = (...names) => header.findIndex((h) => names.includes(h));
    const ci = {
      name: col("name", "candidatename", "candidate"),
      email: col("email", "mail", "emailid"),
      job: col("job", "jobid", "jobtitle", "role", "position"),
      degree: col("degree", "qualification"),
      branch: col("branch", "stream", "specialization"),
      gradYear: col("gradyear", "graduationyear", "year", "batch", "passingyear"),
      cgpa: col("cgpa", "gpa", "percentage", "marks"),
      complete: col("complete", "applicationcomplete", "formcomplete"),
    };
    if (ci.name < 0 || ci.email < 0 || ci.job < 0) {
      formSay("The header row must include name, email and job columns (found: " + rows[0].map((h) => h.trim()).join(", ") + ").", false);
      return;
    }

    const cell = (r, i) => (i >= 0 && r[i] != null ? String(r[i]).trim() : "");
    const yes = (s) => /^(y|yes|true|1|complete|done)$/i.test(s);
    const added = [], skipped = [];

    for (let n = 1; n < rows.length; n++) {
      const r = rows[n], line = n + 1;
      const name = cell(r, ci.name), email = cell(r, ci.email), jobRef = cell(r, ci.job);
      if (!name || !email || !jobRef) { skipped.push({ line, reason: "missing name, email or job" }); continue; }
      const job = jobs.find((j) => j.id.toLowerCase() === jobRef.toLowerCase() || j.title.toLowerCase() === jobRef.toLowerCase());
      if (!job) { skipped.push({ line, reason: "unknown job '" + jobRef + "'" }); continue; }
      const existing = apps.find((a) => a.email.toLowerCase() === email.toLowerCase());
      const candidateId = existing ? existing.candidateId : nextId("C", apps.map((a) => a.candidateId));
      if (apps.some((a) => a.candidateId === candidateId && a.jobId === job.id)) {
        skipped.push({ line, reason: name + " already has an application for " + job.id });
        continue;
      }
      const gy = parseInt(cell(r, ci.gradYear), 10);
      const cg = parseFloat(cell(r, ci.cgpa));
      const app = R.createApplication({
        id: nextId("APP", apps.map((a) => a.id)),
        candidateId, candidateName: name, email, jobId: job.id,
        profile: {
          degree: cell(r, ci.degree) || undefined,
          branch: cell(r, ci.branch) || undefined,
          gradYear: isNaN(gy) ? undefined : gy,
          cgpa: isNaN(cg) ? undefined : cg,
          applicationComplete: yes(cell(r, ci.complete)),
        },
      });
      apps.push(app);
      added.push(app.id);
    }

    saveState();
    renderSummary(); renderTable();
    formSay("Imported " + added.length + " application(s)" +
      (skipped.length ? "; " + skipped.length + " row(s) skipped:" : "."), added.length > 0);
    skippedEl.innerHTML = skipped.map((s) => `<li>line ${s.line}: ${esc(s.reason)}</li>`).join("");
  }

  function formSay(msg, ok) {
    const el = document.getElementById("recFormMsg");
    if (el) { el.textContent = msg; el.className = "rec-msg " + (ok ? "rec-ok" : "rec-warn"); }
  }

  const csv = (id) => (document.getElementById(id).value || "").split(",").map((s) => s.trim()).filter(Boolean);
  const num = (id) => { const v = parseFloat(document.getElementById(id).value); return isNaN(v) ? undefined : v; };

  function submitNewApp() {
    const name = document.getElementById("nfName").value.trim();
    const email = document.getElementById("nfEmail").value.trim();
    const jobId = document.getElementById("nfJob").value;
    if (!name || !email) { formSay("Candidate name and email are required.", false); return; }
    if (!jobId) { formSay("Pick a job — create one first if the list is empty.", false); return; }

    // Same person (matched by email) keeps one candidate id across jobs, and
    // can hold at most one application per job.
    const existing = apps.find((a) => a.email.toLowerCase() === email.toLowerCase());
    const candidateId = existing ? existing.candidateId : nextId("C", apps.map((a) => a.candidateId));
    const dup = apps.find((a) => a.candidateId === candidateId && a.jobId === jobId);
    if (dup) { formSay(name + " already has an application for this job (" + dup.id + ").", false); return; }

    const app = R.createApplication({
      id: nextId("APP", apps.map((a) => a.id)),
      candidateId, candidateName: name, email, jobId,
      profile: {
        degree: document.getElementById("nfDegree").value.trim() || undefined,
        branch: document.getElementById("nfBranch").value.trim() || undefined,
        gradYear: num("nfGradYear"),
        cgpa: num("nfCgpa"),
        applicationComplete: document.getElementById("nfComplete").checked,
      },
    });
    apps.unshift(app);
    saveState();
    openForm = null; renderForms();
    renderSummary(); renderTable();
    openDetail(app.id);
    say("Added " + app.id + " for " + name + " at the Application stage.", true);
  }

  function submitNewJob() {
    const title = document.getElementById("njTitle").value.trim();
    if (!title) { formSay("The job needs a title.", false); return; }
    const minCgpa = num("njCgpa");
    const cutoff = num("njCutoff");
    const job = {
      id: nextId("JOB", jobs.map((j) => j.id)),
      title,
      criteria: {
        degrees: csv("njDegrees"),
        branches: csv("njBranches"),
        gradYears: csv("njYears").map(Number).filter((n) => !isNaN(n)),
        minCgpa: minCgpa === undefined ? R.DEFAULT_CRITERIA.minCgpa : minCgpa,
        assessmentCutoff: cutoff === undefined ? R.DEFAULT_CRITERIA.assessmentCutoff : cutoff,
        requiredRounds: csv("njRounds"),
        requiredApprovals: csv("njApprovals"),
      },
    };
    jobs.push(job);
    saveState();
    openForm = null; renderForms();
    refreshJobFilter();
    renderTable();
    const el = document.getElementById("recBatchMsg");
    el.textContent = "Added " + job.id + " — " + title + ". New applications can now target it.";
    el.className = "rec-msg rec-ok";
  }

  function refreshJobFilter() {
    const jobSel = document.getElementById("recJobFilter");
    const cur = jobSel.value || "All";
    jobSel.innerHTML = `<option value="All">All jobs</option>` +
      jobs.map((j) => `<option value="${esc(j.id)}">${esc(j.title)}</option>`).join("");
    jobSel.value = jobs.some((j) => j.id === cur) || cur === "All" ? cur : "All";
    filter.job = jobSel.value;
  }

  // ---- Detail panel & actions -----------------------------------------------
  let openId = null;

  // Native prompt()/confirm() first. Some embedded sandboxes suppress dialogs
  // (they return null/false immediately); detect that and fall back to an
  // inline confirmation form so no action is lost.
  let pending = null; // { kind: 'hold'|'reject'|'loi', id }

  function ask(message) {
    const t0 = Date.now();
    let v = null;
    try { v = window.prompt(message); } catch (e) { v = null; }
    if (v === null && Date.now() - t0 < 75) return { blocked: true, value: null };
    return { blocked: false, value: v };
  }

  function renderPending(app) {
    if (!pending || pending.id !== app.id) return "";
    const cfg = {
      hold: { label: "Reason for holding " + app.id + " (recorded on the application):", btn: "Confirm hold", cls: "btn--primary" },
      reject: { label: "Reason for REJECTING " + app.id + " (recorded on the application):", btn: "Confirm rejection", cls: "btn--primary" },
      loi: { label: "Issuing a Letter of Intent is final and irreversible. Type the application id (" + app.id + ") to confirm:", btn: "Issue LOI", cls: "btn--teal" },
    }[pending.kind];
    if (!cfg) return "";
    return `<div class="rec-pending">
      <label for="recPendingInput">${esc(cfg.label)}</label>
      <div class="rec-pending__row">
        <input id="recPendingInput" type="text" autocomplete="off">
        <button class="btn ${cfg.cls} btn--sm" data-act="pending-confirm">${esc(cfg.btn)}</button>
        <button class="btn btn--ghost btn--sm" data-act="pending-cancel">Cancel</button>
      </div>
    </div>`;
  }

  // Stage-appropriate controls for recording the evidence the next gate reads.
  function evidenceControls(app, job) {
    if (app.status === "rejected" || app.status === "loi_issued") return "";
    const c = R.criteriaFor(job);
    const p = app.profile || {}, asmt = app.assessment || {}, off = app.offer || {};

    if (app.stage === "Application") {
      return `<div class="rec-evidence">
        <h4>Update record — eligibility</h4>
        <div class="rec-form__grid">
          ${formField("Degree", `<input id="evDegree" type="text" value="${esc(p.degree || "")}">`)}
          ${formField("Branch", `<input id="evBranch" type="text" value="${esc(p.branch || "")}">`)}
          ${formField("Graduation year", `<input id="evGradYear" type="number" value="${esc(p.gradYear == null ? "" : p.gradYear)}">`)}
          ${formField("CGPA (10-point)", `<input id="evCgpa" type="number" step="0.1" min="0" max="10" value="${esc(p.cgpa == null ? "" : p.cgpa)}">`)}
        </div>
        <label class="rec-form__check"><input id="evComplete" type="checkbox" ${p.applicationComplete ? "checked" : ""}> Application form is complete</label>
        <div class="rec-form__actions"><button class="btn btn--ghost btn--sm" data-act="save-profile">Save eligibility record</button></div>
      </div>`;
    }

    if (app.stage === "Assessment") {
      return `<div class="rec-evidence">
        <h4>Update record — assessment result</h4>
        <div class="row">
          <label for="evScore">Score (%) — cutoff is ${esc(c.assessmentCutoff)}:</label>
          <input id="evScore" type="number" min="0" max="100" value="${esc(asmt.score == null ? "" : asmt.score)}" style="width:90px">
          <button class="btn btn--ghost btn--sm" data-act="save-assessment">Record result</button>
        </div>
        <p class="muted" style="margin:0;font-size:.85rem">Recording a result marks the assessment completed. The gate still decides whether it clears the cutoff.</p>
      </div>`;
    }

    if (app.stage === "Interview") {
      const rounds = (app.interview && app.interview.rounds) || [];
      const rows = c.requiredRounds.map((name) => {
        const r = rounds.find((x) => x.name === name) || {};
        const rec = r.recommendation || "";
        return `<div class="row">
          <strong style="min-width:90px">${esc(name)}</strong>
          <label class="rec-form__check"><input type="checkbox" data-round-done="${esc(name)}" ${r.completed ? "checked" : ""}> completed</label>
          <select data-round-rec="${esc(name)}">
            <option value="" ${rec === "" ? "selected" : ""}>panel: not recorded</option>
            <option value="proceed" ${rec === "proceed" ? "selected" : ""}>panel: proceed</option>
            <option value="hold" ${rec === "hold" ? "selected" : ""}>panel: hold</option>
            <option value="reject" ${rec === "reject" ? "selected" : ""}>panel: reject</option>
          </select>
          <button class="btn btn--ghost btn--sm" data-act="save-round" data-round="${esc(name)}">Save round</button>
        </div>`;
      }).join("");
      return `<div class="rec-evidence"><h4>Update record — interview rounds</h4>${rows}</div>`;
    }

    if (app.stage === "Interim Offer") {
      const parts = [];
      if (!off.extendedAt) {
        parts.push(`<button class="btn btn--ghost btn--sm" data-act="extend-offer">Mark offer extended</button>`);
      } else if (off.accepted !== true) {
        parts.push(`<button class="btn btn--ghost btn--sm" data-act="accept-offer">Record candidate acceptance</button>`);
      }
      const got = off.approvals || [];
      for (const need of c.requiredApprovals) {
        if (!got.includes(need)) {
          parts.push(`<button class="btn btn--ghost btn--sm" data-act="approve" data-approver="${esc(need)}">Record approval: ${esc(need)}</button>`);
        }
      }
      const body = parts.length ? `<div class="row">${parts.join(" ")}</div>`
        : `<p class="muted" style="margin:0">Offer accepted and every required approval recorded — the LOI gate is open.</p>`;
      return `<div class="rec-evidence"><h4>Update record — offer &amp; approvals</h4>${body}</div>`;
    }

    return "";
  }

  function renderDetail(app) {
    const job = jobsById()[app.jobId] || {};
    const c = R.criteriaFor(job);
    const gate = app.status === "active" ? R.gateCheck(app, job) : null;

    const gateHtml = !gate ? `<p class="muted">No gate to evaluate — application is ${esc(STATUS_LABEL[app.status] || app.status)}.</p>`
      : gate.met
        ? `<p class="rec-ok">✔ Gate to <strong>${esc(gate.next)}</strong> is met.</p>`
        : `<p class="rec-warn">Gate to <strong>${esc(gate.next || "—")}</strong> is not met:</p>
           <ul class="rec-reasons">${gate.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`;

    const history = (app.history || []).slice().reverse().map((h) => {
      const when = String(h.at || "").replace("T", " ").replace(/:\d\d(\.\d+)?Z?$/, "");
      const what = h.event === "advanced" ? `Advanced ${esc(h.from)} → ${esc(h.to)}`
        : h.event === "loi_issued" ? `LOI issued by ${esc(h.issuedBy || "recruiter")}`
        : h.event === "held" ? `Held at ${esc(h.stage)}: ${esc(h.reason)}`
        : h.event === "released" ? `Released from hold at ${esc(h.stage)}`
        : h.event === "rejected" ? `Rejected at ${esc(h.stage)}: ${esc(h.reason)}`
        : h.event === "applied" ? "Applied"
        : h.event === "profile_updated" ? `Eligibility record updated (${(h.fields || []).map(esc).join(", ") || "no fields"})`
        : h.event === "assessment_recorded" ? `Assessment result recorded: score ${esc(h.score)}`
        : h.event === "round_recorded" ? `Round '${esc(h.round)}' recorded${h.recommendation ? `, panel says '${esc(h.recommendation)}'` : ""}`
        : h.event === "offer_updated" ? `Offer updated: ${esc(h.noted)}`
        : esc(h.event);
      return `<li><span class="muted">${esc(when)}</span> — ${what}</li>`;
    }).join("");

    const p = app.profile || {}, asmt = app.assessment || {}, off = app.offer || {};
    const rounds = ((app.interview || {}).rounds || []).map((r) =>
      `<li>${esc(r.name)}: ${r.completed ? "complete" : "pending"}${r.recommendation ? `, panel says '${esc(r.recommendation)}'` : ""}</li>`).join("") || "<li class='muted'>No rounds recorded</li>";

    const actions = [];
    if (app.status === "active" && gate && gate.next && gate.next !== "Letter of Intent") {
      actions.push(`<button class="btn btn--primary btn--sm" data-act="advance" ${gate.met ? "" : "disabled title='Gate not met'"}>Advance → ${esc(gate.next)}</button>`);
    }
    if (app.status === "active" && app.stage === "Interim Offer") {
      actions.push(`<button class="btn btn--teal btn--sm" data-act="loi" ${gate && gate.met ? "" : "disabled title='Gate not met'"}>Issue LOI…</button>`);
    }
    if (app.status === "active") {
      actions.push(`<button class="btn btn--ghost btn--sm" data-act="hold">Hold…</button>`);
      actions.push(`<button class="btn btn--ghost btn--sm" data-act="reject">Reject…</button>`);
    }
    if (app.status === "held") {
      actions.push(`<button class="btn btn--primary btn--sm" data-act="release">Release hold</button>`);
      actions.push(`<button class="btn btn--ghost btn--sm" data-act="reject">Reject…</button>`);
    }

    return `
      <div class="rec-detail__head">
        <div>
          <h3 style="margin:0">${esc(app.candidateName)} <span class="muted" style="font-weight:400">· ${esc(app.id)}</span></h3>
          <p class="muted" style="margin:4px 0 0">${esc(job.title || app.jobId)} — at <strong>${esc(app.stage)}</strong> ${gateBadge(app)}</p>
        </div>
        <button class="icon-btn" data-act="close" aria-label="Close details">✕</button>
      </div>
      <div class="grid grid--2" style="margin-top:16px">
        <div>
          <h4>Record</h4>
          <ul class="rec-facts">
            <li>Degree: ${esc(p.degree || "—")} (${esc(p.branch || "—")}), batch of ${esc(p.gradYear || "—")}</li>
            <li>CGPA: ${typeof p.cgpa === "number" ? esc(p.cgpa) : "<em>not recorded</em>"} (cutoff ${esc(c.minCgpa)})</li>
            <li>Application form: ${p.applicationComplete ? "complete" : "incomplete"}</li>
            <li>Assessment: ${asmt.completedAt ? "completed" : "not completed"}, score ${typeof asmt.score === "number" ? esc(asmt.score) : "<em>not recorded</em>"} (cutoff ${esc(c.assessmentCutoff)})</li>
            <li>Interview rounds:<ul>${rounds}</ul></li>
            <li>Interim offer: ${off.extendedAt ? "extended" : "not extended"}${off.accepted === true ? ", accepted" : off.extendedAt ? ", awaiting acceptance" : ""}</li>
            <li>Approvals: ${(off.approvals || []).map(esc).join(", ") || "<em>none recorded</em>"} (required: ${c.requiredApprovals.map(esc).join(", ")})</li>
          </ul>
        </div>
        <div>
          <h4>Stage gate</h4>
          ${gateHtml}
          <h4 style="margin-top:16px">History</h4>
          <ul class="rec-history">${history || "<li class='muted'>No events recorded</li>"}</ul>
        </div>
      </div>
      ${evidenceControls(app, job)}
      <div class="rec-detail__actions">${actions.join(" ") || "<span class='muted'>No actions available.</span>"}</div>
      ${renderPending(app)}
      <p class="rec-msg" id="recDetailMsg" role="status"></p>`;
  }

  function openDetail(id) {
    openId = id;
    const app = apps.find((a) => a.id === id);
    const panel = document.getElementById("recDetail");
    if (!app) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    panel.innerHTML = renderDetail(app);
    panel.querySelectorAll("[data-act]").forEach((b) =>
      b.addEventListener("click", () => act(b.getAttribute("data-act"), app, b)));
    const pi = panel.querySelector("#recPendingInput");
    if (pi) pi.focus();
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function say(msg, ok) {
    const el = document.getElementById("recDetailMsg") || document.getElementById("recBatchMsg");
    if (el) { el.textContent = msg; el.className = "rec-msg " + (ok ? "rec-ok" : "rec-warn"); }
  }

  function act(kind, app, el) {
    const job = jobsById()[app.jobId];
    const panel = document.getElementById("recDetail");
    let res;

    if (kind === "close") { openId = null; pending = null; panel.classList.add("hidden"); return; }
    if (kind === "advance") res = R.advance(app, job);
    if (kind === "release") res = R.release(app);

    // Evidence recording — never moves the stage by itself.
    if (kind === "save-profile") {
      res = R.updateProfile(app, {
        degree: document.getElementById("evDegree").value.trim() || undefined,
        branch: document.getElementById("evBranch").value.trim() || undefined,
        gradYear: num("evGradYear"),
        cgpa: num("evCgpa"),
        applicationComplete: document.getElementById("evComplete").checked,
      });
    }
    if (kind === "save-assessment") {
      const score = num("evScore");
      if (score === undefined) { say("Enter a numeric score before recording the result.", false); return; }
      res = R.recordAssessment(app, { score });
    }
    if (kind === "save-round") {
      const name = el.getAttribute("data-round");
      const done = panel.querySelector(`[data-round-done="${CSS.escape(name)}"]`);
      const rec = panel.querySelector(`[data-round-rec="${CSS.escape(name)}"]`);
      res = R.recordRound(app, {
        name,
        completed: done ? done.checked : undefined,
        recommendation: rec && rec.value ? rec.value : undefined,
      });
    }
    if (kind === "extend-offer") res = R.recordOffer(app, { extended: true });
    if (kind === "accept-offer") res = R.recordOffer(app, { accepted: true });
    if (kind === "approve") res = R.recordOffer(app, { approval: el.getAttribute("data-approver") });

    // Confirmed actions: native dialog, inline fallback when suppressed.
    if (kind === "hold" || kind === "reject" || kind === "loi") {
      const message = kind === "loi"
        ? "Issuing a Letter of Intent is final and irreversible.\n\nType the application id (" + app.id + ") to confirm:"
        : "Reason for " + (kind === "hold" ? "holding " : "REJECTING ") + app.id + " (recorded on the application):";
      const a = ask(message);
      if (a.blocked) { pending = { kind, id: app.id }; openDetail(app.id); return; }
      if (a.value == null) return;
      if (kind === "hold") res = R.hold(app, a.value.trim());
      if (kind === "reject") res = R.reject(app, a.value.trim());
      if (kind === "loi") res = R.issueLoi(app, job, { confirm: a.value.trim(), issuedBy: "console" });
    }
    if (kind === "pending-cancel") { pending = null; openDetail(app.id); return; }
    if (kind === "pending-confirm") {
      const val = ((document.getElementById("recPendingInput") || {}).value || "").trim();
      const k = pending && pending.kind;
      if (k === "hold") res = R.hold(app, val);
      else if (k === "reject") res = R.reject(app, val);
      else if (k === "loi") res = R.issueLoi(app, job, { confirm: val, issuedBy: "console" });
      else return;
      if (res.ok) pending = null;
      kind = k;
    }

    if (!res) return;
    saveState();
    renderSummary(); renderTable();
    if (openId) openDetail(openId);
    say(res.ok ? "Done: " + kind + " on " + app.id + "." : res.reasons.join(" · "), res.ok);
  }

  // "Advance all ready" — one stage each, never issues an LOI. Reports the
  // exact split: advanced / not ready / excluded.
  function runBatch() {
    const out = R.batchAdvance(apps, jobsById());
    saveState();
    renderSummary(); renderTable();
    if (openId) openDetail(openId);
    const readyLoi = apps.filter((a) => a.status === "active" && a.stage === "Interim Offer" && R.gateCheck(a, jobsById()[a.jobId]).met).length;
    const parts = [
      out.advanced.length + " advanced",
      out.notReady.length + " not ready (gate unmet)",
      out.excluded.length + " excluded (held/rejected/LOI-gated)",
    ];
    const msg = "Batch result — " + parts.join(", ") + "." +
      (readyLoi ? " " + readyLoi + " application(s) are ready for LOI — issue individually from their details." : "");
    const el = document.getElementById("recBatchMsg");
    el.textContent = msg; el.className = "rec-msg " + (out.advanced.length ? "rec-ok" : "rec-warn");
  }

  // ---- Boot -------------------------------------------------------------------
  document.addEventListener("DOMContentLoaded", function () {
    loadState();

    refreshJobFilter();
    document.getElementById("recJobFilter").addEventListener("change", (e) => { filter.job = e.target.value; renderTable(); });

    const stageChips = document.getElementById("recStageChips");
    stageChips.innerHTML = `<button class="chip active" data-val="All">All stages</button>` +
      R.STAGES.map((s) => `<button class="chip" data-val="${esc(s)}">${esc(s)}</button>`).join("");
    stageChips.querySelectorAll(".chip").forEach((ch) => ch.addEventListener("click", () => {
      stageChips.querySelectorAll(".chip").forEach((x) => x.classList.remove("active"));
      ch.classList.add("active");
      filter.stage = ch.getAttribute("data-val");
      renderTable();
    }));

    const statusSel = document.getElementById("recStatusFilter");
    statusSel.addEventListener("change", () => { filter.status = statusSel.value; renderTable(); });

    const search = document.getElementById("recSearch");
    search.addEventListener("input", () => { filter.q = search.value; renderTable(); });

    document.getElementById("recNewAppBtn").addEventListener("click", () => {
      openForm = openForm === "app" ? null : "app"; renderForms();
    });
    document.getElementById("recNewJobBtn").addEventListener("click", () => {
      openForm = openForm === "job" ? null : "job"; renderForms();
    });
    document.getElementById("recImportBtn").addEventListener("click", () => {
      openForm = openForm === "import" ? null : "import"; renderForms();
    });

    document.getElementById("recSelAll").addEventListener("change", (e) => {
      const rows = visibleApps();
      if (e.target.checked) rows.forEach((a) => selected.add(a.id));
      else rows.forEach((a) => selected.delete(a.id));
      renderTable();
    });

    document.getElementById("recBatchBtn").addEventListener("click", runBatch);

    const resetBtn = document.getElementById("recResetBtn");
    let resetArmed = null;
    resetBtn.addEventListener("click", () => {
      const t0 = Date.now();
      let ok = false;
      try { ok = window.confirm("Reset the console to the sample dataset? Applications and jobs added in this browser will be discarded."); } catch (e) {}
      if (!ok) {
        if (Date.now() - t0 >= 75) return; // real dialog, user said no
        // dialog suppressed by the sandbox → two-click arming fallback
        if (!resetArmed) {
          resetBtn.textContent = "Click again to reset";
          resetArmed = setTimeout(() => { resetArmed = null; resetBtn.textContent = "Reset demo data"; }, 4000);
          return;
        }
        clearTimeout(resetArmed); resetArmed = null;
        resetBtn.textContent = "Reset demo data";
      }
      resetState(); openId = null; pending = null; openForm = null; selected.clear();
      renderForms();
      document.getElementById("recDetail").classList.add("hidden");
      document.getElementById("recBatchMsg").textContent = "";
      refreshJobFilter();
      renderSummary(); renderTable();
    });

    renderSummary();
    renderTable();
  });
})();
