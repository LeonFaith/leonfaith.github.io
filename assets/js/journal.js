/*
 * Private journal: a Markdown editor whose entries live in a private
 * GitHub repo. The page holds no private data; everything is read and
 * written with the GitHub API using a token kept only in this browser.
 */
(function () {
  "use strict";

  var app = document.getElementById("journal-app");
  if (!app) return;

  var REPO = app.dataset.repo;
  var BRANCH = app.dataset.branch || "main";
  var API = "https://api.github.com";
  var TOKEN_KEY = "journal.token";
  var DRAFT_PREFIX = "journal.draft.";
  var MODE_KEY = "journal.mode";
  var ENTRY_RE = /^(\d{4})\/(\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/;

  var $ = function (id) { return document.getElementById(id); };
  var gate = $("j-gate"), main = $("j-main");
  var text = $("j-text"), preview = $("j-preview");
  var statusEl = $("j-status"), titleEl = $("j-title"), listEl = $("j-list");
  var saveBtn = $("j-save"), panes = $("j-panes");

  var token = null;
  var store = null; // localStorage or sessionStorage, whichever holds the token
  var state = { date: null, sha: null, saved: "", dirty: false, busy: false };
  var entries = []; // dates (YYYY-MM-DD) that exist in the repo

  /* ---------------- storage ---------------- */

  function findToken() {
    var t = localStorage.getItem(TOKEN_KEY);
    if (t) { store = localStorage; return t; }
    t = sessionStorage.getItem(TOKEN_KEY);
    if (t) { store = sessionStorage; return t; }
    return null;
  }

  function draftKeys() {
    var keys = [];
    [localStorage, sessionStorage].forEach(function (s) {
      for (var i = 0; i < s.length; i++) {
        var k = s.key(i);
        if (k && k.indexOf(DRAFT_PREFIX) === 0) keys.push([s, k]);
      }
    });
    return keys;
  }

  function signOut() {
    var drafts = draftKeys();
    if (drafts.length && !confirm("You have unsaved drafts on this device. Signing out deletes them. Continue?")) return;
    drafts.forEach(function (p) { p[0].removeItem(p[1]); });
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    state.dirty = false;
    location.reload();
  }

  /* ---------------- GitHub API ---------------- */

  function gh(path, opts) {
    opts = opts || {};
    var headers = {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + token,
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (opts.body) headers["Content-Type"] = "application/json";
    return fetch(API + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store"
    });
  }

  function encodePath(p) {
    return p.split("/").map(encodeURIComponent).join("/");
  }

  function b64encode(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = "";
    for (var i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  function b64decode(b64) {
    var bin = atob(b64.replace(/\s/g, ""));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function checkAccess() {
    function authError(msg) { var e = new Error(msg); e.auth = true; return e; }
    return gh("/repos/" + REPO).catch(function () {
      throw new Error("Couldn't reach GitHub. Check your connection and reload.");
    }).then(function (res) {
      if (res.status === 401) throw authError("That token is invalid or has expired.");
      if (res.status === 403) throw new Error("GitHub refused the request (403). Check the token's permissions or try again later.");
      if (res.status === 404) throw authError("This token can't access " + REPO + ". Give it access to that repository.");
      if (!res.ok) throw new Error("GitHub returned an error (" + res.status + ").");
      return res.json();
    }).then(function (repo) {
      if (repo.permissions && repo.permissions.push === false) {
        throw authError("This token is read-only. It needs Contents: Read and write.");
      }
      return repo;
    });
  }

  function loadList() {
    return gh("/repos/" + REPO + "/git/trees/" + encodeURIComponent(BRANCH) + "?recursive=1")
      .then(function (res) {
        if (res.status === 404 || res.status === 409) return { tree: [] };
        if (!res.ok) throw new Error("Couldn't load entries (" + res.status + ").");
        return res.json();
      })
      .then(function (data) {
        entries = (data.tree || [])
          .map(function (n) { var m = ENTRY_RE.exec(n.path); return m ? m[3] : null; })
          .filter(Boolean)
          .sort()
          .reverse();
        renderList();
      });
  }

  function pathFor(date) {
    return date.slice(0, 4) + "/" + date.slice(5, 7) + "/" + date + ".md";
  }

  /* ---------------- dates ---------------- */

  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function parseDate(date) {
    var p = date.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  function longDate(date) {
    return parseDate(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }

  function template(date) {
    return "# " + longDate(date) + "\n\n";
  }

  /* ---------------- entries ---------------- */

  function renderList() {
    var dates = entries.slice();
    if (state.date && dates.indexOf(state.date) === -1) dates.push(state.date);
    draftKeys().forEach(function (p) {
      var d = p[1].slice(DRAFT_PREFIX.length);
      if (dates.indexOf(d) === -1) dates.push(d);
    });
    dates.sort().reverse();

    listEl.textContent = "";
    if (!dates.length) {
      var empty = document.createElement("p");
      empty.className = "j-empty";
      empty.textContent = "No entries yet.";
      listEl.appendChild(empty);
      return;
    }
    var month = null, group = null;
    dates.forEach(function (d) {
      var m = d.slice(0, 7);
      if (m !== month) {
        month = m;
        var h = document.createElement("p");
        h.className = "j-month";
        h.textContent = parseDate(d).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
        listEl.appendChild(h);
        group = document.createElement("ul");
        listEl.appendChild(group);
      }
      var li = document.createElement("li");
      var b = document.createElement("button");
      b.type = "button";
      b.className = "j-entry" + (d === state.date ? " is-active" : "");
      var dt = parseDate(d);
      b.textContent = dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
      if (entries.indexOf(d) === -1 || store.getItem(DRAFT_PREFIX + d)) {
        var dot = document.createElement("span");
        dot.className = "j-dot";
        dot.title = "Unsaved";
        b.appendChild(dot);
      }
      b.addEventListener("click", function () { openDate(d); });
      li.appendChild(b);
      group.appendChild(li);
    });
  }

  function setStatus(msg, kind) {
    statusEl.textContent = msg || "";
    statusEl.dataset.kind = kind || "";
  }

  function setBusy(b) {
    state.busy = b;
    saveBtn.disabled = b;
    text.readOnly = b && !state.date;
  }

  function openDate(date) {
    if (state.busy || !date) return;
    flushDraft();
    setBusy(true);
    setStatus("Loading…");
    titleEl.textContent = longDate(date);
    $("j-date").value = date;

    gh("/repos/" + REPO + "/contents/" + encodePath(pathFor(date)) + "?ref=" + encodeURIComponent(BRANCH))
      .then(function (res) {
        if (res.status === 404) return null;
        if (!res.ok) throw new Error("Couldn't open this entry (" + res.status + ").");
        return res.json();
      })
      .then(function (file) {
        state.date = date;
        state.sha = file ? file.sha : null;
        state.saved = file ? b64decode(file.content) : "";
        var draft = readDraft(date);
        var body = draft !== null ? draft : (file ? state.saved : template(date));
        text.value = body;
        state.dirty = body !== state.saved;
        render();
        renderList();
        if (draft !== null && draft !== state.saved) setStatus("Unsaved draft restored", "warn");
        else if (!file) setStatus("New entry", "");
        else setStatus("Saved", "ok");
        history.replaceState(null, "", "#" + date);
      })
      .catch(function (e) { setStatus(e.message, "error"); })
      .then(function () { setBusy(false); text.focus(); });
  }

  function save() {
    if (state.busy || !state.date) return;
    if (!state.dirty && state.sha) { setStatus("Saved", "ok"); return; }
    var date = state.date, body = text.value;
    setBusy(true);
    setStatus("Saving…");
    var payload = { message: "Journal " + date, content: b64encode(body), branch: BRANCH };
    if (state.sha) payload.sha = state.sha;

    gh("/repos/" + REPO + "/contents/" + encodePath(pathFor(date)), { method: "PUT", body: payload })
      .then(function (res) {
        if (res.status === 409 || res.status === 422) {
          throw new Error("This entry changed somewhere else. Your text is kept as a draft; reopen the entry to compare.");
        }
        if (res.status === 401) throw new Error("Your token has expired. Sign out and unlock again.");
        if (res.status === 403 || res.status === 404) {
          throw new Error("Save refused: the token needs Contents: Read and write on " + REPO + ". Your text is kept as a draft.");
        }
        if (!res.ok) throw new Error("Save failed (" + res.status + "). Your text is kept as a draft.");
        return res.json();
      })
      .then(function (data) {
        if (state.date !== date) return;
        state.sha = data.content.sha;
        state.saved = body;
        state.dirty = text.value !== body;
        if (!state.dirty) store.removeItem(DRAFT_PREFIX + date);
        if (entries.indexOf(date) === -1) entries.push(date);
        renderList();
        setStatus("Saved", "ok");
      })
      .catch(function (e) { flushDraft(); setStatus(e.message, "error"); })
      .then(function () { setBusy(false); });
  }

  /* ---------------- drafts ---------------- */

  var draftTimer = null;

  function readDraft(date) {
    return store.getItem(DRAFT_PREFIX + date);
  }

  function flushDraft() {
    clearTimeout(draftTimer);
    if (!state.date) return;
    if (state.dirty) store.setItem(DRAFT_PREFIX + state.date, text.value);
    else store.removeItem(DRAFT_PREFIX + state.date);
  }

  /* ---------------- markdown (escape-first, no raw HTML) ---------------- */

  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function safeUrl(u) {
    var raw = u.replace(/&amp;/g, "&");
    return /^(https?:|mailto:)/i.test(raw) ? u : null;
  }

  function inline(s) {
    // s is already HTML-escaped
    // Finished HTML (code, links, images) is stashed behind placeholders so
    // the emphasis rules below can't touch URLs or code.
    var codes = [];
    function stash(html) { codes.push(html); return "\u0000" + (codes.length - 1) + "\u0000"; }
    s = s.replace(/`([^`]+)`/g, function (_, c) { return stash("<code>" + c + "</code>"); });
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, url) {
      var u = safeUrl(url);
      return u ? stash('<img src="' + u + '" alt="' + alt + '" loading="lazy" />') : m;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, url) {
      var u = safeUrl(url);
      return u ? stash('<a href="' + u + '" target="_blank" rel="noopener noreferrer">') + label + stash("</a>") : m;
    });
    s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)\u0000]+)/g, function (_, pre, url) {
      return pre + stash('<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + "</a>");
    });
    s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "<strong>$2</strong>");
    s = s.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, "$1<em>$2</em>");
    s = s.replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?!\w)/g, "$1<em>$2</em>");
    s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>");
    return s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return codes[+i]; });
  }

  var LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  var TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

  function splitRow(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(function (c) { return c.trim(); });
  }

  function isBlockStart(line, next) {
    return /^\s*(```|#{1,6}\s|>|(\*{3,}|-{3,}|_{3,})\s*$)/.test(line) || LIST_RE.test(line) ||
      (line.indexOf("|") !== -1 && next !== undefined && TABLE_SEP_RE.test(next));
  }

  function renderMdList(items) {
    function build(i) {
      var base = items[i].indent, ordered = items[i].ordered;
      var out = ordered ? "<ol>" : "<ul>";
      while (i < items.length && items[i].indent === base && items[i].ordered === ordered) {
        var t = items[i].text, li, liClass = "";
        var task = /^\[( |x|X)\](?:\s+(.*))?$/.exec(t);
        if (task) {
          liClass = ' class="j-task-item"';
          li = '<input type="checkbox" class="j-task" data-line="' + items[i].line + '"' + (task[1] === " " ? "" : " checked") + " /> " + inline(task[2] || "");
        } else {
          li = inline(t);
        }
        i++;
        while (i < items.length && items[i].indent > base) {
          var r = build(i);
          li += r.html;
          i = r.i;
        }
        out += "<li" + liClass + ">" + li + "</li>";
      }
      return { html: out + (ordered ? "</ol>" : "</ul>"), i: i };
    }
    var html = "", i = 0;
    while (i < items.length) { var r = build(i); html += r.html; i = r.i; }
    return html;
  }

  function md(src, offset) {
    offset = offset || 0;
    var lines = esc(src.replace(/\r\n?/g, "\n")).split("\n");
    var out = [], i = 0;
    while (i < lines.length) {
      var line = lines[i], m;
      if (/^\s*$/.test(line)) { i++; continue; }

      if (/^\s*```/.test(line)) {
        var code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push("<pre><code>" + code.join("\n") + "</code></pre>");
        continue;
      }
      if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) {
        out.push("<h" + m[1].length + ">" + inline(m[2]) + "</h" + m[1].length + ">");
        i++;
        continue;
      }
      if (/^\s*(\*{3,}|-{3,}|_{3,})\s*$/.test(line)) { out.push("<hr />"); i++; continue; }
      if (/^\s*&gt;/.test(line)) {
        var q = [], qStart = i;
        while (i < lines.length && /^\s*&gt;/.test(lines[i])) q.push(lines[i++].replace(/^\s*&gt;\s?/, ""));
        // unescape so the nested pass escapes exactly once
        var inner = q.join("\n").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
        out.push("<blockquote>" + md(inner, offset + qStart) + "</blockquote>");
        continue;
      }
      if (line.indexOf("|") !== -1 && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1])) {
        var head = splitRow(line);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].indexOf("|") !== -1 && !/^\s*$/.test(lines[i])) rows.push(splitRow(lines[i++]));
        out.push("<table><thead><tr>" + head.map(function (c) { return "<th>" + inline(c) + "</th>"; }).join("") +
          "</tr></thead><tbody>" + rows.map(function (r) {
            return "<tr>" + r.map(function (c) { return "<td>" + inline(c) + "</td>"; }).join("") + "</tr>";
          }).join("") + "</tbody></table>");
        continue;
      }
      if (LIST_RE.test(line)) {
        var items = [];
        while (i < lines.length) {
          var lm = LIST_RE.exec(lines[i]);
          if (lm) {
            items.push({ indent: lm[1].replace(/\t/g, "    ").length, ordered: /\d/.test(lm[2]), text: lm[3], line: offset + i });
            i++;
          } else if (items.length && /^\s+\S/.test(lines[i])) {
            items[items.length - 1].text += " " + lines[i].trim();
            i++;
          } else break;
        }
        out.push(renderMdList(items));
        continue;
      }
      var para = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !(para.length && isBlockStart(lines[i], lines[i + 1]))) {
        para.push(lines[i++]);
      }
      out.push("<p>" + para.map(inline).join("<br />") + "</p>");
    }
    return out.join("\n");
  }

  var renderTimer = null;
  function render() {
    preview.innerHTML = md(text.value) || '<p class="j-empty">Nothing here yet.</p>';
  }

  /* ---------------- view mode ---------------- */

  function setMode(mode) {
    panes.dataset.mode = mode;
    localStorage.setItem(MODE_KEY, mode);
    document.querySelectorAll(".j-seg button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    });
  }

  /* ---------------- wiring ---------------- */

  function showMain() {
    gate.hidden = true;
    main.hidden = false;
    var wide = window.matchMedia("(min-width: 900px)").matches;
    setMode(localStorage.getItem(MODE_KEY) || (wide ? "split" : "write"));
    var hash = location.hash.slice(1);
    var start = /^\d{4}-\d{2}-\d{2}$/.test(hash) ? hash : today();
    loadList().catch(function (e) { setStatus(e.message, "error"); });
    openDate(start);
  }

  function showGate(err) {
    main.hidden = true;
    gate.hidden = false;
    var el = $("j-gate-error");
    el.hidden = !err;
    el.textContent = err || "";
  }

  $("j-gate-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var t = $("j-token").value.trim();
    if (!t) return;
    var btn = e.target.querySelector("button");
    btn.disabled = true;
    btn.textContent = "Checking…";
    token = t;
    checkAccess()
      .then(function () {
        store = $("j-remember").checked ? localStorage : sessionStorage;
        store.setItem(TOKEN_KEY, t);
        $("j-token").value = "";
        showMain();
      })
      .catch(function (err) { token = null; showGate(err.message || "Couldn't reach GitHub."); })
      .then(function () { btn.disabled = false; btn.textContent = "Unlock"; });
  });

  text.addEventListener("input", function () {
    state.dirty = text.value !== state.saved;
    setStatus(state.dirty ? "Unsaved changes" : "Saved", state.dirty ? "warn" : "ok");
    clearTimeout(renderTimer);
    renderTimer = setTimeout(render, 60);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(flushDraft, 400);
  });

  text.addEventListener("keydown", function (e) {
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      var s = text.selectionStart, en = text.selectionEnd;
      text.setRangeText("  ", s, en, "end");
      text.dispatchEvent(new Event("input"));
    }
  });

  document.addEventListener("keydown", function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && !main.hidden) {
      e.preventDefault();
      save();
    }
  });

  var TASK_LINE_RE = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\])/;
  preview.addEventListener("change", function (e) {
    var box = e.target;
    if (!box.classList || !box.classList.contains("j-task")) return;
    var lines = text.value.split("\n");
    var n = +box.dataset.line;
    if (!TASK_LINE_RE.test(lines[n] || "")) { render(); return; }
    lines[n] = lines[n].replace(TASK_LINE_RE, function (_, a, mark, b) { return a + (box.checked ? "x" : " ") + b; });
    var scroll = preview.scrollTop;
    text.value = lines.join("\n");
    text.dispatchEvent(new Event("input"));
    clearTimeout(renderTimer);
    render();
    preview.scrollTop = scroll;
  });

  var SIDE_KEY = "journal.sidebar";
  function setSidebar(open) {
    main.classList.toggle("side-hidden", !open);
    var b = $("j-side-toggle");
    b.setAttribute("aria-expanded", String(open));
    b.title = open ? "Hide entry list" : "Show entry list";
    localStorage.setItem(SIDE_KEY, open ? "open" : "hidden");
  }
  setSidebar(localStorage.getItem(SIDE_KEY) !== "hidden");
  $("j-side-toggle").addEventListener("click", function () {
    setSidebar(main.classList.contains("side-hidden"));
  });

  saveBtn.addEventListener("click", save);
  $("j-today").addEventListener("click", function () { openDate(today()); });
  $("j-date").addEventListener("change", function (e) { if (e.target.value) openDate(e.target.value); });
  $("j-signout").addEventListener("click", signOut);
  document.querySelectorAll(".j-seg button").forEach(function (b) {
    b.addEventListener("click", function () { setMode(b.dataset.mode); });
  });

  window.addEventListener("beforeunload", function (e) {
    flushDraft();
    if (state.dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  /* ---------------- start ---------------- */

  token = findToken();
  if (!token) { showGate(); return; }
  checkAccess()
    .then(showMain)
    .catch(function (err) {
      if (err.auth) {
        localStorage.removeItem(TOKEN_KEY);
        sessionStorage.removeItem(TOKEN_KEY);
        token = null;
      }
      showGate(err.message);
    });
})();
