(function () {
  "use strict";

  var app = document.getElementById("election-simulator-app");
  if (!app) return;

  var base = app.getAttribute("data-publication-base").replace(/\/$/, "");
  var status = document.getElementById("election-app-status");

  // ---------------------------------------------------------------------
  // Canonical party palette.  This object is the single source of truth for
  // party colour in every visualisation on the page; the stylesheet only
  // consumes it through inline custom properties written from here.  Colour
  // is never the sole encoding: every mark is accompanied by a party label.
  // ---------------------------------------------------------------------
  var partyColors = {
    M: "#3657A7", L: "#4A9AD6", C: "#2B8569", KD: "#5B7C9B",
    S: "#ED1B34", V: "#A81420", MP: "#4C983E", SD: "#A87F00", REST: "#8A8A8A"
  };
  var partyNames = {
    M: "Moderaterna",
    L: "Liberalerna",
    C: "Centerpartiet",
    KD: "Kristdemokraterna",
    S: "Socialdemokraterna",
    V: "V\u00e4nsterpartiet",
    MP: "Milj\u00f6partiet",
    SD: "Sverigedemokraterna",
    REST: "\u00d6vriga partier"
  };
  // Display-only short label.  The payload key REST stays the internal
  // identity; the reader sees a Swedish abbreviation.
  var partyAbbr = { REST: "\u00d6vr." };
  // The voter-flows view on the same page draws with this palette too, so
  // a party keeps one colour across both views.
  window.electionPartyPalette = {
    colors: partyColors,
    names: partyNames,
    readableInk: readableInk
  };

  function abbr(name) {
    return partyAbbr[name] || name;
  }
  // Conventional left-to-right Riksdag seating used only to lay out the
  // chamber graphic.  It carries no bloc claim and no published semantics.
  var seatingOrder = ["V", "S", "MP", "C", "L", "KD", "M", "SD"];

  var MAJORITY = 175;
  var CHAMBER = 349;
  var EN_DASH = "\u2013";
  var NBSP = "\u00a0";
  // Abbreviating "procentenheter" has no settled Swedish form, so the unit is
  // written out; a breaking space lets a narrow cell wrap after the number.
  var PP = " procentenheter";
  var MONTHS = ["jan", "feb", "mars", "apr", "maj", "juni",
    "juli", "aug", "sep", "okt", "nov", "dec"];
  var COALITION_PARTY_ORDER = ["M", "L", "C", "KD", "S", "V", "MP", "SD"];
  // The six government alternatives the page offers, written as party names
  // and resolved against the publication's own party_order every time.  No
  // mask integer is spelled out here, so a publication that reordered its
  // parties would still resolve these to the same combinations.  The same
  // six drive the preset buttons in the builder and the comparison rows in
  // "Regeringsalternativ".
  var GOVERNMENT_PRESETS = [
    ["S", "V", "MP"],
    ["C", "L", "M", "KD", "SD"],
    ["S", "C", "MP"],
    ["S", "KD", "C", "MP"],
    ["SD", "L", "M", "KD"],
    ["S", "M", "C"]
  ];
  var COALITION_FIELDS = [
    "mean_seats", "median_seats", "p05_seats", "p10_seats", "p25_seats",
    "p75_seats", "p90_seats", "p95_seats", "prob_majority"
  ];
  var COALITION_ENTRY_FIELDS = ["mask", "parties"].concat(COALITION_FIELDS);
  // Schema 1.3 adds one exact one-seat-bin histogram per combination.  It is
  // a contiguous support: min_seats plus a count for every seat value from
  // there up, so there is nothing to interpolate and nothing to smooth.
  var COALITION_HISTOGRAM_FIELDS = ["min_seats", "counts"];
  var COALITION_ENTRY_FIELDS_WITH_HISTOGRAM =
    COALITION_ENTRY_FIELDS.concat(["seat_histogram"]);

  // =====================================================================
  // FROZEN PUBLICATION SUBSYSTEM
  //
  // Everything from here to "END FROZEN" is the release-critical loading
  // and validation contract: pointer-first loading, 404-only legacy
  // fallback, manifest byte hashing, deterministic payload linkage,
  // source_worktree_clean certification and the representative 349-seat
  // allocation rule.  It is carried over unchanged and must not be
  // weakened, duplicated or bypassed by presentation code.
  // =====================================================================

  function getJson(name, root) {
    return fetch((root || base) + "/" + name).then(function (response) {
      if (!response.ok) {
        var error = new Error("Could not load " + name + " (" + response.status + ")");
        error.status = response.status;
        throw error;
      }
      return response.json();
    });
  }

  var publicationFiles = ["forecast.json", "parties.json", "seats.json", "groups.json", "calibration.json", "metadata.json", "manifest.json"];
  var publicationContracts = publicationFiles.slice(0, 6);

  function getText(name, root) {
    return fetch((root || base) + "/" + name).then(function (response) {
      if (!response.ok) {
        var error = new Error("Could not load " + name + " (" + response.status + ")");
        error.status = response.status;
        throw error;
      }
      return response.text();
    });
  }

  function sha256Hex(text) {
    if (typeof crypto === "undefined" || !crypto.subtle || typeof TextEncoder === "undefined") {
      return Promise.reject(new Error("Browser cannot verify the publication manifest hash"));
    }
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(function (buffer) {
      return Array.prototype.map.call(new Uint8Array(buffer), function (value) {
        return value.toString(16).padStart(2, "0");
      }).join("");
    });
  }

  function loadContracts(root, pointer) {
    return Promise.all(publicationContracts.map(function (name) {
      return getJson(name, root);
    })).then(function (files) {
      if (!pointer) {
        return getJson("manifest.json", root).then(function (manifest) {
          return { files: files.concat([manifest]), manifest_sha256: null };
        });
      }
      // Hash the exact manifest bytes addressed by current.json.  Parsing and
      // re-serializing JSON would hide whitespace/content tampering.
      return getText("manifest.json", root).then(function (manifestText) {
        var manifest;
        try {
          manifest = JSON.parse(manifestText);
        } catch (error) {
          throw new Error("Publication manifest is not valid JSON");
        }
        return sha256Hex(manifestText).then(function (manifestHash) {
          return { files: files.concat([manifest]), manifest_sha256: manifestHash };
        });
      });
    });
  }

  function loadPublication() {
    // The pointer is the canonical web contract.  The 404 fallback keeps
    // older static publications readable while they are migrated, but a
    // malformed existing pointer is a hard error and is never bypassed.
    return getJson("current.json").then(function (pointer) {
      if (!pointer || pointer.publication_state !== "COMPLETE" || typeof pointer.publication_generation !== "string" || typeof pointer.manifest_sha256 !== "string" || typeof pointer.path !== "string" || pointer.path !== "versions/" + pointer.publication_generation || !/^versions\/[A-Za-z0-9_-]+$/.test(pointer.path)) {
        throw new Error("Current publication pointer is invalid");
      }
      return loadContracts(base + "/" + pointer.path, pointer).then(function (loaded) {
        loaded.pointer = pointer;
        loaded.root = base + "/" + pointer.path;
        return loaded;
      });
    }, function (error) {
      if (error.status !== 404) throw error;
      return loadContracts(base, null).then(function (loaded) {
        loaded.pointer = null;
        loaded.root = base;
        return loaded;
      });
    });
  }

  function coherentLegacyAllocation(seats, order) {
    // Older publications exposed only marginal medians.  Keep those URLs
    // usable, but normalize their display to a legal 349-seat parliament and
    // label it as a compatibility fallback rather than implying joint
    // uncertainty that the old payload did not contain.
    var allocation = {};
    var total = 0;
    order.forEach(function (name) {
      var row = seats.seat_summary[name];
      var value = row ? Math.max(0, Math.round(Number(row.median) || 0)) : 0;
      allocation[name] = value;
      total += value;
    });
    while (total < 349) {
      var addName = order.reduce(function (best, name) {
        return allocation[name] > allocation[best] ? name : best;
      }, order[0]);
      allocation[addName] += 1;
      total += 1;
    }
    while (total > 349) {
      var removeName = order.reduce(function (best, name) {
        if (allocation[name] <= 0) return best;
        return best === null || allocation[name] > allocation[best] ? name : best;
      }, null);
      if (removeName === null) break;
      allocation[removeName] -= 1;
      total -= 1;
    }
    return { allocation: allocation, source: "legacy_normalized_marginal_medians" };
  }

  function displaySeatAllocation(seats, order, requireRepresentative) {
    var representative = seats.representative_allocation;
    if (representative && representative.seats) {
      var allocation = {};
      var total = 0;
      var valid = order.every(function (name) {
        var value = representative.seats[name];
        if (!Number.isInteger(value) || value < 0) return false;
        allocation[name] = value;
        total += value;
        return true;
      });
      if (valid && total === 349 && representative.total_seats === 349) {
        return { allocation: allocation, source: "representative_joint_simulation_draw" };
      }
    }
    if (requireRepresentative) {
      throw new Error("Published seat contract has no valid representative joint allocation");
    }
    return coherentLegacyAllocation(seats, order);
  }

  function validatePublicationBundle(data, pointer, manifestHash) {
    var manifest = data[6] || {};
    if (manifest.publication_state && manifest.publication_state !== "COMPLETE") {
      throw new Error("Publication is not marked complete");
    }
    if (pointer && manifestHash !== pointer.manifest_sha256) {
      throw new Error("Current publication pointer hash does not match the manifest");
    }
    if (pointer && (manifest.source_worktree_clean !== true || !data[5] || data[5].source_worktree_clean !== true)) {
      throw new Error("Certified publication has dirty or incomplete source provenance");
    }
    var expected = manifest.deterministic_payload_sha256;
    var identities = data.slice(0, 6).map(function (value) {
      return value && value.deterministic_payload_sha256;
    }).filter(function (value) { return value; });
    if (pointer && (!expected || identities.length !== 6 || identities.some(function (value) { return value !== expected; }))) {
      throw new Error("Publication files do not all link the deterministic simulation payload");
    }
    if (!pointer && expected && identities.length > 1 && identities.some(function (value) { return value !== expected; })) {
      throw new Error("Publication files belong to different simulation payloads");
    }
    if (pointer && (manifest.publication_generation !== pointer.publication_generation || manifest.publication_state !== "COMPLETE")) {
      throw new Error("Publication pointer and manifest do not agree");
    }
    // A certified publication must carry a legal 349-seat joint allocation.
    // Checked here, where a failure reaches the load status: the seat rows
    // render later, after the election-result lookup, and a throw there was
    // lost, so a 348- or 350-seat publication loaded as certified.
    if (pointer) {
      var seats = data[2] || {};
      displaySeatAllocation(seats, seats.party_order || Object.keys(seats.seat_summary || {}), true);
    }
  }

  function isCertified(metadata, manifest) {
    return metadata.source_worktree_clean === true && manifest && manifest.source_worktree_clean === true;
  }

  // =====================================================================
  // END FROZEN
  // Everything below only renders data that has already been validated.
  // =====================================================================

  function byId(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    var node = byId(id);
    if (node) node.textContent = text;
    return node;
  }

  function setHtml(id, html) {
    var node = byId(id);
    if (node) node.innerHTML = html;
    return node;
  }

  function reveal(id) {
    var node = byId(id);
    if (node) node.hidden = false;
    return node;
  }

  function escapeHtml(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  // Every number the page prints goes through here, so the Swedish decimal
  // comma is applied in exactly one place.
  function format(value, digits) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "\u2014";
    return Number(value).toFixed(digits === undefined ? 1 : digits).replace(".", ",");
  }

  // Swedish typography separates a number from its percent sign.
  function percent(value, digits) {
    return format(value, digits) + NBSP + "%";
  }

  function num(value) {
    var parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function grouped(value) {
    var parsed = num(value);
    if (parsed === null) return "\u2014";
    var text = String(Math.round(Math.abs(parsed)));
    var out = "";
    for (var i = 0; i < text.length; i += 1) {
      if (i > 0 && (text.length - i) % 3 === 0) out += NBSP;
      out += text.charAt(i);
    }
    return (parsed < 0 ? "-" : "") + out;
  }

  function interval(party, low, high) {
    return "[" + format(party[low], 1) + EN_DASH + format(party[high], 1) + "]";
  }

  function rangeText(low, high, digits) {
    return format(low, digits) + EN_DASH + format(high, digits);
  }

  function percentRange(low, high, digits) {
    return rangeText(low, high, digits) + NBSP + "%";
  }

  // Hero dates read as Swedish prose; the technical section keeps ISO dates,
  // which are machine-facing.
  function swedishDate(iso) {
    if (typeof iso !== "string") return null;
    var parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!parts) return null;
    var month = MONTHS[Number(parts[2]) - 1];
    if (!month) return null;
    return String(Number(parts[3])) + " " + month + " " + parts[1];
  }

  function pad2(value) {
    return (value < 10 ? "0" : "") + String(value);
  }

  // Publication instants are ISO-8601 in UTC and may carry sub-millisecond
  // precision, which Date.parse is only obliged to accept to three digits.
  function parseInstant(iso) {
    if (typeof iso !== "string") return null;
    var parsed = Date.parse(iso.replace(/(\.\d{3})\d+/, "$1"));
    return Number.isFinite(parsed) ? parsed : null;
  }

  // The publication clock.  A forecast records the instant it was generated in
  // UTC, and a Swedish reader expects the Stockholm wall clock it was
  // published for.  The conversion is delegated to the browser's own zone
  // database rather than a hardcoded +1/+2 offset, which would be wrong on
  // one side of every daylight-saving change.
  var STOCKHOLM_TIME_ZONE = "Europe/Stockholm";
  var stockholmClock;

  function stockholmFormatter() {
    if (stockholmClock !== undefined) return stockholmClock;
    stockholmClock = null;
    try {
      if (typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function") {
        var formatter = new Intl.DateTimeFormat("sv-SE", {
          timeZone: STOCKHOLM_TIME_ZONE,
          year: "numeric", month: "numeric", day: "numeric",
          hour: "2-digit", minute: "2-digit", hour12: false
        });
        if (typeof formatter.formatToParts === "function") stockholmClock = formatter;
      }
    } catch (error) {
      stockholmClock = null;
    }
    return stockholmClock;
  }

  // "4 sep 13:08" — the day and the wall-clock minute a forecast was
  // published, in the timezone it was published for.  Returns null rather than
  // an approximation when the instant or the zone database is unusable, so a
  // caller can fall back to the date alone instead of printing a wrong time.
  //
  // `day` is the same wall clock as an ISO date, for callers that need to
  // count days from the publication rather than print it.  A UTC instant late
  // in the evening is already the next Stockholm day, and taking the date off
  // the ISO string would silently be a day out.
  function stockholmDateTime(iso) {
    var instant = parseInstant(iso);
    var formatter = stockholmFormatter();
    if (instant === null || !formatter) return null;
    var fields = {};
    formatter.formatToParts(new Date(instant)).forEach(function (part) {
      if (part.type !== "literal") fields[part.type] = part.value;
    });
    var day = Number(fields.day);
    var month = MONTHS[Number(fields.month) - 1];
    var year = Number(fields.year);
    if (!month || !Number.isFinite(day) || !Number.isFinite(year) ||
      !fields.hour || !fields.minute) return null;
    // Some engines resolve an hour12:false request to the h24 cycle, which
    // writes midnight as 24:00.
    var hour = fields.hour === "24" ? "00" : fields.hour;
    return {
      instant: instant,
      text: String(day) + " " + month + " " + hour + ":" + fields.minute,
      day: String(year) + "-" + pad2(Number(fields.month)) + "-" + pad2(day)
    };
  }

  // Derived from the reader's own clock, so it is never the authoritative
  // statement: the absolute Stockholm timestamp it follows is.
  function relativeAge(instant) {
    var now = Date.now();
    if (!Number.isFinite(instant) || !Number.isFinite(now)) return null;
    var seconds = Math.floor((now - instant) / 1000);
    if (seconds < 0) return null;
    if (seconds < 60) return "nyss";
    var minutes = Math.floor(seconds / 60);
    if (minutes < 60) return "f\u00f6r " + minutes + (minutes === 1 ? " minut sedan" : " minuter sedan");
    var hours = Math.floor(minutes / 60);
    if (hours < 48) return "f\u00f6r " + hours + (hours === 1 ? " timme sedan" : " timmar sedan");
    return "f\u00f6r " + Math.floor(hours / 24) + " dagar sedan";
  }

  // Probabilities are empirical frequencies over the published draws.  Show
  // the published value, but never round a strictly interior probability to
  // a flat 0% or 100%.
  function probability(value) {
    var parsed = num(value);
    if (parsed === null) return "\u2014";
    if (parsed === 0) return "0,0" + NBSP + "%";
    if (parsed === 1) return "100,0" + NBSP + "%";
    var pct = parsed * 100;
    if (pct < 0.005) return "<0,01" + NBSP + "%";
    if (pct > 99.995) return ">99,99" + NBSP + "%";
    if (pct < 1 || pct > 99) return percent(pct, 2);
    return percent(pct, 1);
  }

  // The first-screen summary rounds to whole percent: at a glance the reader is
  // deciding "likely / unlikely / too close to call", and a second decimal
  // there is precision the eye cannot use.  The exact published frequency is
  // untouched and stays in the payload, and in the row's data attribute.
  //
  // Rounding never manufactures certainty at either end.  Anything strictly
  // inside the interval that would round to 0 or 100 is printed as a bound
  // instead, so "<1 %" and ">99 %" mean "possible but unlikely" and "likely
  // but not certain"; only an exact 0 or 1 in the payload prints as 0 % or
  // 100 %.
  function headlineProbability(value) {
    var parsed = num(value);
    if (parsed === null) return "\u2014";
    if (parsed <= 0) return "0" + NBSP + "%";
    if (parsed >= 1) return "100" + NBSP + "%";
    var pct = parsed * 100;
    if (pct < 1) return "<1" + NBSP + "%";
    if (pct > 99) return ">99" + NBSP + "%";
    return String(Math.round(pct)) + NBSP + "%";
  }

  // Histogram framing keeps two decimal places so the reader can reconcile
  // the displayed percentage with the exact published draw count (for
  // example, 2.216% is shown as 2,22%).  The existing probability formatter
  // remains unchanged everywhere else on the page.
  function histogramProbability(value) {
    var parsed = num(value);
    return parsed === null ? "\u2014" : percent(parsed * 100, 2);
  }

  function niceMax(value, step) {
    var parsed = num(value);
    if (parsed === null || parsed <= 0) return step;
    return Math.ceil(parsed / step) * step;
  }

  function pct(value, scale) {
    var parsed = num(value);
    if (parsed === null) return 0;
    return Math.max(0, Math.min(100, (parsed / scale) * 100));
  }

  function daysBetween(fromIso, toIso) {
    if (!fromIso || !toIso) return null;
    var from = Date.parse(fromIso + "T00:00:00Z");
    var to = Date.parse(toIso + "T00:00:00Z");
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    return Math.round((to - from) / 86400000);
  }

  // ---------------------------------------------------------------------
  // Cross-view party selection.  Selecting a party highlights it in the vote
  // rows, the seat rows, the chamber graphic and the legend at once.
  // ---------------------------------------------------------------------
  var highlightTargets = [];
  var partyPanels = {};
  var selectedParty = null;
  var clearTimeseriesSelection = function () {};
  // "Opinionsläget" and "Vägen till valdagen" load from two
  // independent fetches that race, so the direct-navigation action is wired
  // through these two module-level handles rather than a call ordering.
  var showPartyTimeline = null;
  var partyTimelineLinks = {};
  // Which parties the history artifact actually publishes. Kept at module
  // level because the two sections load from independent fetches in either
  // order: whichever finishes second reads this and reconciles.
  var partyTimelineAvailable = [];

  function partyTimelineIsAvailable(party) {
    return partyTimelineAvailable.indexOf(party) !== -1;
  }

  function enablePartyTimelineLinks(availableParties) {
    partyTimelineAvailable = availableParties || [];
    Object.keys(partyTimelineLinks).forEach(function (party) {
      var link = partyTimelineLinks[party];
      if (link) link.hidden = !partyTimelineIsAvailable(party);
    });
  }

  function track(party, node, baseClass) {
    if (!node) return node;
    node.className = baseClass;
    highlightTargets.push({ party: party, node: node, base: baseClass });
    return node;
  }

  function applySelection() {
    var i;
    for (i = 0; i < highlightTargets.length; i += 1) {
      var target = highlightTargets[i];
      var className = target.base;
      if (selectedParty) {
        className += target.party === selectedParty ? " is-selected" : " is-muted";
      }
      target.node.className = className;
    }
    Object.keys(partyPanels).forEach(function (name) {
      var panel = partyPanels[name];
      var open = name === selectedParty;
      if (panel.detail) panel.detail.hidden = !open;
      if (panel.head) {
        panel.head.setAttribute("aria-expanded", open ? "true" : "false");
      }
    });
    // The constituency map always shows one party, so it follows a choice
    // made elsewhere but keeps its own when the selection is cleared.
    if (selectedParty && geographyView) geographyView.setParty(selectedParty);
    app.className = selectedParty ? "election-app is-focused" : "election-app";
    setText("election-selection-note", selectedParty
      ? partyNames[selectedParty] + " (" + abbr(selectedParty) + ") \u00e4r markerat i diagrammen f\u00f6r r\u00f6standelar, mandat och riksdagen."
      : "");
  }

  function selectParty(name) {
    selectedParty = selectedParty === name ? null : name;
    applySelection();
  }

  if (app.addEventListener) {
    app.addEventListener("keydown", function (event) {
      if (event && event.key === "Escape") {
        if (selectedParty) {
          selectedParty = null;
          applySelection();
        }
        clearTimeseriesSelection();
      }
    });
  }

  // ---------------------------------------------------------------------
  // The polling input
  //
  // `as_of` looks like a data-freshness fact and is not one.  It is the day
  // the forecast is anchored at, and it advances on a re-run that saw no new
  // poll at all: 20260904T110809Z, 20260905T075636Z and 20260906T081926Z carry
  // `as_of` 4, 5 and 6 September over a byte-identical `poll_data_hash`, while
  // the newest poll behind all three was published on 4 September.  Printing
  // `as_of` as "underlag till och med" therefore claimed polling the forecast
  // never saw, and grew a day more wrong with each quiet re-run.
  //
  // The frozen publication bundle names its polling input by hash only, so the
  // date itself has to come from the history artifact -- which is outside the
  // bundle, and is believed only when it carries the publication's own
  // `poll_data_hash` in `poll_source_sha256`.  When it does not, the cell says
  // nothing.  `as_of` is deliberately not a fallback: falling back to it would
  // restore precisely the overclaim this exists to remove.
  //
  // The two fetches resolve in either order, so both sides write here and
  // whichever finishes second renders.
  // ---------------------------------------------------------------------
  var pollingInput = {
    pollHash: null,
    historySource: null,
    historyNewest: null,
    ready: false
  };

  // What the publication on screen targets and when it was computed, kept
  // for the election-result views that resolve after the header.
  var publicationContext = {
    electionDate: null,
    generationDay: null,
    generatedAtUtc: null,
    forecast: null
  };

  // The last certified election result, once the publication on screen
  // postdates it.  `decided` is the narrower case: the forecast on screen is
  // the one made for that same, now decided, election.  Both stay unset until
  // the result file and the publication have each resolved.
  var electionOutcome = {
    result: null,
    decided: false
  };

  function isoDay(value) {
    if (typeof value !== "string") return null;
    var parts = /^(\d{4}-\d{2}-\d{2})/.exec(value);
    return parts ? parts[1] : null;
  }

  // Read straight from the raw artifact rather than the chart's normalized
  // form: the polling date is a provenance fact, and must not depend on the
  // chart's own validity rules.
  function readHistoryPollingInput(payload) {
    if (!payload || typeof payload !== "object") return;
    if (typeof payload.poll_source_sha256 !== "string") return;
    var raw = Array.isArray(payload.polls) ? payload.polls : [];
    var newest = null;
    raw.forEach(function (poll) {
      var day = isoDay(poll && (poll.publication_date || poll.date));
      if (day && (newest === null || day > newest)) newest = day;
    });
    if (!newest) return;
    pollingInput.historySource = payload.poll_source_sha256;
    pollingInput.historyNewest = newest;
    renderPollingInput();
  }

  function newestPollDay() {
    if (!pollingInput.pollHash || !pollingInput.historySource) return null;
    if (pollingInput.historySource !== pollingInput.pollHash) return null;
    return pollingInput.historyNewest;
  }

  function renderPollingInput() {
    if (!pollingInput.ready) return;
    var newest = newestPollDay();
    setText("election-hero-asof", swedishDate(newest) || "\u2014");
  }

  // ---------------------------------------------------------------------
  // 1. Forecast header
  // ---------------------------------------------------------------------
  function renderHeader(forecast, metadata, manifest, pointer) {
    reveal("election-hero");
    var asOf = forecast.as_of || metadata.as_of || null;
    var electionDate = forecast.election_date || metadata.election_date || null;
    setText("election-hero-election", swedishDate(electionDate) || electionDate || "\u2014");

    // The polling cell is not rendered from `as_of`; see "The polling
    // input" below.  It waits for the history artifact, which
    // resolves independently of this load and in either order.
    pollingInput.pollHash = (metadata.input_hashes &&
      typeof metadata.input_hashes.poll_data_hash === "string")
      ? metadata.input_hashes.poll_data_hash : null;
    pollingInput.ready = true;

    // Two clocks answer "how fresh is this?", and they are not
    // interchangeable: `as_of` is the newest polling input this forecast saw,
    // `generated_at_utc` is when the simulation was run.  A re-run on
    // unchanged polling moves the second and leaves the first where it was.
    var generatedAt = metadata.generated_at_utc ||
      (manifest && manifest.generated_at_utc) || null;
    var generatedStamp = stockholmDateTime(generatedAt);
    publicationContext.electionDate = electionDate;
    publicationContext.generationDay = (generatedStamp && generatedStamp.day) || null;
    publicationContext.generatedAtUtc = generatedAt;
    publicationContext.forecast = forecast;

    // Days to election day, counted from the day the forecast was computed --
    // the only anchor that keeps this cell consistent with the election date
    // printed beside it.  Counted from `as_of`, a forecast re-run a week after
    // its newest poll printed a countdown that did not reach the published
    // election day, which is arithmetic the reader can do in their head.
    var remaining = daysBetween(
      (generatedStamp && generatedStamp.day) || asOf, electionDate);
    var countdown = byId("election-hero-countdown");
    if (countdown) {
      if (remaining === null) {
        countdown.textContent = "\u2014";
      } else if (remaining > 0) {
        countdown.textContent = grouped(remaining) + (remaining === 1 ? " dag" : " dagar");
      } else if (remaining === 0) {
        countdown.textContent = "Valdagen \u00e4r i dag";
      } else {
        countdown.textContent = "Valet \u00e4r genomf\u00f6rt";
      }
    }

    // When this forecast was calculated, not merely which day its inputs run
    // to: two publications on the same day are two different forecasts, and
    // "Senaste opinionsunderlag" cannot tell them apart.  The label says
    // "beräknad" rather than "uppdaterad" because a new calculation is not by
    // itself new information -- that is the reading this line has to stop.
    // generated_at_utc is the publication's own instant and stays the
    // authoritative statement; the relative age after it is a reader-clock
    // convenience and is dropped whenever the instant itself cannot be read.
    var updated = byId("election-hero-updated");
    if (updated) {
      var stamp = generatedStamp;
      var printed = stamp ? stamp.text : swedishDate(generatedAt);
      if (printed) {
        var age = stamp ? relativeAge(stamp.instant) : null;
        updated.innerHTML = "Prognosen ber\u00e4knad <time id=\"election-hero-updated-time\" datetime=\"" +
          escapeHtml(generatedAt) + "\">" + escapeHtml(printed) + "</time>" +
          (age ? "<span class=\"election-hero__age\" id=\"election-hero-updated-age\"> \u00b7 " +
            escapeHtml(age) + "</span>" : "");
        updated.hidden = false;
      } else {
        updated.textContent = "";
        updated.hidden = true;
      }
    }

    renderPollingInput();

    return isCertified(metadata, manifest);
  }

  // ---------------------------------------------------------------------
  // 1b. The parliamentary headline
  //
  // A visitor arriving in the final week wants one thing before any chart:
  // can either side govern on its own?  That question is already answered in
  // the publication -- `groups.json` carries a joint `prob_majority`, median
  // and quantiles for each named bloc, computed over the same 100 000 draws as
  // everything else on the page.  So this panel is a rendering, not a
  // calculation: nothing here counts draws, combines parties or derives a
  // probability, and a bloc the publication does not carry simply does not
  // appear.
  //
  // The blocs are the two the chart already draws by default, named and
  // coloured from the same HISTORY_COALITIONS table, so the summary and the
  // series below it cannot disagree about what a bloc is.  The pairing is
  // verified by party set before it is trusted: a publication that redefined
  // `tido` would otherwise be silently relabelled with the chart's wording.
  //
  // Seats, not seat share.  175 of 349 is the rule the reader is being asked
  // about, and a percentage of the chamber is one conversion away from it.
  // ---------------------------------------------------------------------
  function sameParties(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    var sortedLeft = left.slice().sort();
    var sortedRight = right.slice().sort();
    return sortedLeft.every(function (party, index) {
      return party === sortedRight[index];
    });
  }

  // Every field the panel prints, or nothing: a bloc missing one of them would
  // otherwise render a row with an em dash where a headline number belongs.
  // The publication's named groups are read first; a bloc it does not name
  // (C + L + M + KD + SD) is read from its joint coalition table, which
  // carries the same fields for every combination of the eight parties.
  function publishedCoalition(groups, parties) {
    var table = groups && groups.coalition_builder;
    var entries = table && table.coalitions;
    if (!entries || typeof entries !== "object") return null;
    var found = null;
    Object.keys(entries).forEach(function (key) {
      var entry = entries[key];
      if (!found && entry && sameParties(entry.parties, parties)) found = entry;
    });
    return found;
  }

  function blocSummary(groups, definition) {
    var named = groups && groups.groups && groups.groups[definition.id];
    var published = named && sameParties(named.parties, definition.parties)
      ? named : publishedCoalition(groups, definition.parties);
    if (!published || !sameParties(published.parties, definition.parties)) return null;
    var probability = num(published.prob_majority);
    var median = num(published.median_seats);
    var low = num(published.p05_seats);
    var high = num(published.p95_seats);
    if (probability === null || median === null || low === null || high === null) return null;
    // The panel states 175; a publication that counted majority differently
    // would make that sentence wrong, so it is checked rather than assumed.
    var threshold = num(published.majority_threshold);
    if (threshold !== null && threshold !== MAJORITY) return null;
    return {
      definition: definition,
      probability: probability,
      median: median,
      low: low,
      high: high
    };
  }

  function renderBlocSummary(groups) {
    var section = byId("election-blocs");
    var host = byId("election-blocs-rows");
    if (!section || !host) return;

    var rows = HISTORY_COALITIONS.filter(function (definition) {
      return definition.defaultOn;
    }).map(function (definition) {
      return blocSummary(groups, definition);
    }).filter(function (row) { return row !== null; });
    if (!rows.length) return;

    host.innerHTML = rows.map(function (row) {
      var swatches = row.definition.parties.map(function (party) {
        return "<span class=\"ev-swatch\" style=\"background:" +
          (partyColors[party] || "#777") + "\" aria-hidden=\"true\"></span>";
      }).join("");
      var chance = headlineProbability(row.probability);
      var interval = rangeText(row.low, row.high, 0);
      // One sentence per tile, so a screen reader hears the claim whole and
      // never has to assemble it from three separate numbers. It says the same
      // rounded figure the tile prints: two readers of the same page should
      // not come away with different probabilities.
      var spoken = row.definition.parties.join(" plus ") +
        ": sannolikhet f\u00f6r minst " + MAJORITY + " mandat " + chance +
        ", median " + format(row.median, 0) + " mandat, centralt 90-procentigt " +
        "prognosintervall " + interval + " mandat.";
      return "<div class=\"eb-bloc\" role=\"listitem\" data-bloc=\"" +
          escapeHtml(row.definition.id) + "\" data-prob-majority=\"" +
          escapeHtml(String(row.probability)) + "\" data-median-seats=\"" +
          escapeHtml(String(row.median)) + "\" data-p05-seats=\"" +
          escapeHtml(String(row.low)) + "\" data-p95-seats=\"" +
          escapeHtml(String(row.high)) + "\" aria-label=\"" + escapeHtml(spoken) + "\">" +
        "<p class=\"eb-bloc__name\">" +
          "<span class=\"eb-bloc__swatches\" aria-hidden=\"true\">" + swatches + "</span>" +
          "<span class=\"eb-bloc__text\">" + escapeHtml(row.definition.label) + "</span>" +
        "</p>" +
        "<p class=\"eb-bloc__chance\" aria-hidden=\"true\">" +
          // Split at the non-breaking space the formatter already puts before
          // the sign, so the percent sign can be set smaller than the figure
          // without a second formatter deciding what the figure says.
          "<span class=\"eb-bloc__value\" data-bloc-probability=\"true\">" +
            "<span class=\"eb-bloc__number\">" +
              escapeHtml(chance.split(NBSP)[0]) + "</span>" + NBSP +
            "<span class=\"eb-bloc__unit\">" +
              escapeHtml(chance.split(NBSP)[1] || "") + "</span></span>" +
          "<span class=\"eb-bloc__word\">sannolikhet f\u00f6r egen majoritet</span>" +
        "</p>" +
        "<dl class=\"eb-bloc__seats\" aria-hidden=\"true\">" +
          "<div><dt>Median</dt><dd data-bloc-median=\"true\">" +
            escapeHtml(format(row.median, 0)) + " mandat</dd></div>" +
          "<div><dt>90&#160;% intervall</dt><dd data-bloc-interval=\"true\">" +
            escapeHtml(interval) + " mandat</dd></div>" +
        "</dl>" +
      "</div>";
    }).join("");
    section.hidden = false;
  }

  // ---------------------------------------------------------------------
  // 1c. The 4 % threshold
  //
  // The national threshold is the one place where a small move in vote share
  // stops being a small move in seats, so it deserves saying out loud rather
  // than being left as a tick mark on a bar.  This panel triages: which
  // parties is the rule actually deciding?
  //
  // Everything printed comes out of `parties.json`.  `prob_above_4pct` is the
  // publication's own frequency over the same simulated results as the rest of
  // the page, and it is rendered, never rebuilt: the frontend has no draws to
  // count and no business inferring a probability from a median and an
  // interval.  Nothing here touches the local 12 % exception either -- the
  // publication carries a separate field for it, and a panel about the
  // national rule must not quietly speak for the other one.
  //
  // Two published booleans decide who may appear at all.  REST is the reason
  // they exist: it carries a `prob_above_4pct` of its own, which is meaningless
  // -- it is aggregate vote mass for parties modelled as ineligible and cannot
  // qualify for anything -- so the flags are checked rather than the party
  // name, and any future ineligible row is excluded by the same test.
  // ---------------------------------------------------------------------
  var THRESHOLD_PCT = 4;

  // Threshold-relevant, defined from the published distribution and the
  // published probability, so the panel's membership never depends on anyone's
  // reading of the current numbers.
  //
  // Two limbs, because either alone has a blind spot:
  //
  //   * the probability limb catches a party the rule is deciding *against*.
  //     A party at 0,5 % chance of clearing 4 % is maximally threshold-
  //     relevant and its 90 % interval can sit entirely below the line, so an
  //     interval test alone would drop exactly the party most at risk.
  //   * the interval limb catches a party whose published interval straddles
  //     the line even though its probability reads high, which a skewed
  //     distribution can produce.
  //
  // The 0.99 bound is not a new constant: it is where headlineProbability
  // stops printing a figure and starts printing ">99 %".  So the rule reads as
  // one sentence -- a party appears unless its chance of clearing the
  // threshold is a headline near-certainty -- and the panel cannot show a row
  // whose own headline says there is nothing to worry about.
  var THRESHOLD_NEAR_CERTAIN = 0.99;

  function thresholdRelevant(party) {
    if (party.eligible_for_national_threshold !== true) return false;
    if (party.threshold_probability_defined !== true) return false;
    var probability = num(party.prob_above_4pct);
    var low = num(party.vote_share_p05);
    var high = num(party.vote_share_p95);
    if (probability === null || low === null || high === null) return false;
    var straddles = low <= THRESHOLD_PCT && THRESHOLD_PCT <= high;
    return probability <= THRESHOLD_NEAR_CERTAIN || straddles;
  }

  function thresholdCell(caption, value, field) {
    return "<span class=\"et-cell" + (field === "probability" ? " et-cell--prob" : "") +
        "\" aria-hidden=\"true\">" +
      "<span class=\"et-label\">" + caption + "</span>" +
      "<span class=\"et-value\" data-threshold-" + field + "=\"true\">" +
        escapeHtml(value) + "</span></span>";
  }

  function renderThresholdPanel(parties) {
    var section = byId("election-threshold");
    var host = byId("election-threshold-rows");
    if (!section || !host || !parties || !Array.isArray(parties.parties)) return;

    var order = Array.isArray(parties.party_order) ? parties.party_order : [];
    var rows = parties.parties.filter(thresholdRelevant).filter(function (party) {
      // Ordered by the publication's own party_order, so the panel never
      // invents a ranking -- least of all one by risk, which would read as a
      // league table of who is about to fall out.
      return order.indexOf(party.party) !== -1;
    }).sort(function (left, right) {
      return order.indexOf(left.party) - order.indexOf(right.party);
    });

    // No row means the rule is deciding nothing right now, and a panel saying
    // so would be noise: every party's own threshold probability is on its
    // card either way.
    if (!rows.length) return;

    // A list, not a table: each row already speaks a whole sentence, and the
    // narrow layout hides the header strip entirely -- a table whose headers
    // disappear at phone width is worse than no table. The strip is column
    // labelling for the eye only, and every cell repeats its own caption in
    // the stacked layout.
    var header = "<div class=\"et-row et-row--head\" aria-hidden=\"true\">" +
      "<span class=\"et-cell et-cell--party\">Parti</span>" +
      "<span class=\"et-cell\">Median</span>" +
      "<span class=\"et-cell\">90&#160;% intervall</span>" +
      "<span class=\"et-cell et-cell--prob\">Chans att n\u00e5 4&#160;%</span>" +
      "</div>";

    host.innerHTML = header + rows.map(function (party) {
      var name = party.party;
      var median = percent(party.vote_share_median, 1);
      var interval = percentRange(party.vote_share_p05, party.vote_share_p95, 1);
      var chance = headlineProbability(party.prob_above_4pct);
      var spoken = (partyNames[name] || name) + " (" + abbr(name) + "): median " +
        format(party.vote_share_median, 1) + " procent, 90-procentigt prognosintervall " +
        format(party.vote_share_p05, 1) + " till " + format(party.vote_share_p95, 1) +
        " procent, sannolikhet att n\u00e5 fyraprocentssp\u00e4rren " + chance + ".";
      return "<div class=\"et-row\" role=\"listitem\" data-threshold-party=\"" + escapeHtml(name) +
          "\" data-prob-above-4pct=\"" + escapeHtml(String(party.prob_above_4pct)) +
          "\" data-vote-median=\"" + escapeHtml(String(party.vote_share_median)) +
          "\" data-vote-p05=\"" + escapeHtml(String(party.vote_share_p05)) +
          "\" data-vote-p95=\"" + escapeHtml(String(party.vote_share_p95)) +
          "\" aria-label=\"" + escapeHtml(spoken) + "\">" +
        "<span class=\"et-cell et-cell--party\">" +
          "<span class=\"ev-swatch\" style=\"background:" + (partyColors[name] || "#777") +
            "\" aria-hidden=\"true\"></span>" +
          "<span class=\"et-abbr\">" + escapeHtml(abbr(name)) + "</span>" +
          "<span class=\"et-name\">" + escapeHtml(partyNames[name] || name) + "</span>" +
        "</span>" +
        thresholdCell("Median", median, "median") +
        thresholdCell("90&#160;% intervall", interval, "interval") +
        thresholdCell("Chans att n\u00e5 4&#160;%", chance, "probability") +
      "</div>";
    }).join("");

    // Only claimed when the publication actually shows it: a party whose seat
    // median is zero while its chance of clearing the threshold is not.  Left
    // unsaid otherwise, so the page never explains a situation it is not
    // displaying.
    var zeroSeats = rows.filter(function (party) {
      return num(party.seats_median) === 0 && num(party.prob_above_4pct) > 0;
    });
    var zeroNote = byId("election-threshold-zero-seats");
    if (zeroNote) {
      if (zeroSeats.length) {
        var named = zeroSeats.map(function (party) { return abbr(party.party); }).join(", ");
        zeroNote.textContent = "F\u00f6r " + named + " \u00e4r noll mandat mest sannolikt, " +
          "men chansen att n\u00e5 4\u00a0% st\u00e5r i tabellen.";
        zeroNote.hidden = false;
      } else {
        zeroNote.textContent = "";
        zeroNote.hidden = true;
      }
    }

    section.hidden = false;
  }

  // ---------------------------------------------------------------------
  // Historical coalition forecast
  //
  // This is a separate, lookup-only publication.  The historical JSON is
  // generated by the simulator; the browser only selects already-published
  // quantiles and calculates the visible SwedishPolls dots from the eight
  // parliamentary party values.  It never polls, simulates or allocates
  // seats.
  // ---------------------------------------------------------------------
  var HISTORY_PARTIES = ["M", "L", "C", "KD", "S", "V", "MP", "SD"];
  var HISTORY_DYNAMICS_CAP = 112;
  // ---------------------------------------------------------------------
  // Party definitions on the same time series.
  //
  // A party and a coalition are *different quantities* and the difference is
  // the denominator. A coalition share is renormalized over the eight
  // parliamentary parties; a party share is its share of the whole electorate,
  // REST included, which is the definition parties.json, every published poll
  // and the statutory 4 % threshold all use. Nothing here derives a party from
  // coalition numbers: every party value is read from the publication's own
  // additive party family, and the family is used only if it validates whole.
  // ---------------------------------------------------------------------
  var PARTY_VIEW_ROLE = "party_time_series";
  var PARTY_VOTE_DENOMINATOR = "all_nine_model_categories_including_rest";
  var PARTY_VOTE_DEFINITION = "national_vote_share";
  var PARTY_SEAT_DEFINITION = "statutory_mandate_allocation";
  var PARTY_VIEW_SCHEMA = "1.0";
  var NATIONAL_THRESHOLD_PCT = 4;
  // The two main blocs come first and are drawn by default: S + V + MP and
  // C + L + M + KD + SD. The second is not a coalition the history artifact
  // publishes; it is derived from S + V + MP as its exact complement (see
  // historyComplement), and the forecast's own numbers for it come from the
  // publication's joint coalition table (blocSummary).
  var HISTORY_COALITIONS = [
    { id: "v_s_mp", label: "S + V + MP", parties: ["S", "V", "MP"], color: "#bd3348", defaultOn: true },
    { id: "c_l_m_kd_sd", label: "C + L + M + KD + SD", parties: ["C", "L", "M", "KD", "SD"], color: "#315fa8", defaultOn: true, complementOf: "v_s_mp" },
    { id: "red_green_center", label: "V + MP + S + C", parties: ["V", "MP", "S", "C"], color: "#35866f", defaultOn: false },
    { id: "tido", label: "L + KD + M + SD", parties: ["L", "KD", "M", "SD"], color: "#5a6b8c", defaultOn: false },
    { id: "s_m", label: "S + M", parties: ["S", "M"], color: "#7b5b9d", defaultOn: false },
    { id: "s_mp_c", label: "S + MP + C", parties: ["S", "MP", "C"], color: "#a26a1f", defaultOn: false },
    { id: "c_kd_l_m", label: "C + KD + L + M", parties: ["C", "KD", "L", "M"], color: "#278597", defaultOn: false },
    { id: "s_mp_c_kd", label: "S + MP + C + KD", parties: ["S", "MP", "C", "KD"], color: "#c2672d", defaultOn: false }
  ];
  function historyNumber(value) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (Object.prototype.hasOwnProperty.call(value, "value")) return historyNumber(value.value);
      if (Object.prototype.hasOwnProperty.call(value, "estimate")) return historyNumber(value.estimate);
      return null;
    }
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value !== "string") return null;
    var text = value.trim();
    if (!text || /^(uncertain|unknown|na|n\/a|—|-+)$/i.test(text)) return null;
    text = text.replace(/\u00a0/g, "").replace(/\s/g, "").replace(/%$/, "").replace(",", ".");
    var parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function historyDate(value) {
    if (typeof value !== "string") return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (!match) return null;
    var time = Date.parse(match[1] + "-" + match[2] + "-" + match[3] + "T00:00:00Z");
    return Number.isFinite(time) ? {
      iso: match[1] + "-" + match[2] + "-" + match[3],
      time: time
    } : null;
  }

  // Published dates are calendar dates, not local timestamps. Constructing
  // the offset at UTC midnight keeps a range such as election day minus 30
  // days stable across browser time zones and daylight-saving transitions.
  function historyDateOffset(value, offsetDays) {
    var date = historyDate(value);
    if (!date || !Number.isFinite(Number(offsetDays))) return null;
    var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.iso);
    if (!parts) return null;
    var shifted = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1,
      Number(parts[3]) + Number(offsetDays)));
    return historyDate(shifted.toISOString().slice(0, 10));
  }

  function historyFirst(source, names) {
    if (!source || typeof source !== "object") return null;
    for (var index = 0; index < names.length; index += 1) {
      if (Object.prototype.hasOwnProperty.call(source, names[index])) {
        var value = historyNumber(source[names[index]]);
        if (value !== null) return value;
      }
    }
    return null;
  }

  function historyQuantiles(source) {
    if (!source || typeof source !== "object") return null;
    var values = {
      p05: historyFirst(source, ["p05", "q05", "lower_90", "p05_share", "p05_seats"]),
      p25: historyFirst(source, ["p25", "q25", "lower_50", "p25_share", "p25_seats"]),
      p50: historyFirst(source, ["p50", "median", "q50", "median_share", "median_seats"]),
      p75: historyFirst(source, ["p75", "q75", "upper_50", "p75_share", "p75_seats"]),
      p95: historyFirst(source, ["p95", "q95", "upper_90", "p95_share", "p95_seats"])
    };
    var keys = ["p05", "p25", "p50", "p75", "p95"];
    if (!keys.every(function (key) { return values[key] !== null; })) return null;
    if (!keys.every(function (key, index) {
      return index === 0 || values[key] >= values[keys[index - 1]];
    })) return null;
    return values;
  }

  function historyMetric(group, metric) {
    if (!group || typeof group !== "object") return null;
    var names = metric === "vote"
      ? ["vote", "vote_share", "vote_shares", "vote_percent", "vote_share_percent"]
      : ["seats", "seat", "mandates", "mandat", "seat_share", "seat_percent"];
    for (var index = 0; index < names.length; index += 1) {
      var value = group[names[index]];
      if (value && typeof value === "object") {
        var quantiles = historyQuantiles(value);
        if (quantiles) return quantiles;
      }
    }
    // A compact producer may put one metric's p05..p95 directly on the group.
    return historyQuantiles(group);
  }

  function historyDefinitions(payload) {
    var configured = payload && payload.coalitions;
    return HISTORY_COALITIONS.map(function (definition) {
      var parties = configured && Array.isArray(configured[definition.id])
        ? configured[definition.id].filter(function (party) {
          return HISTORY_PARTIES.indexOf(party) !== -1;
        })
        : definition.parties.slice();
      // A malformed configured list must not turn a known coalition into an
      // empty one.  The requested definitions remain the safe fallback.
      if (!parties.length) parties = definition.parties.slice();
      return {
        id: definition.id,
        kind: "coalition",
        label: definition.label,
        shortLabel: definition.label,
        // Renormalized over the eight parliamentary parties, which is what a
        // coalition majority question is asking about.
        denominator: "parliamentary_8",
        parties: parties,
        color: definition.color,
        defaultOn: definition.defaultOn,
        complementOf: definition.complementOf || null
      };
    });
  }

  // The eight parliamentary parties share every simulated chamber's 349 seats
  // and, renormalized over those eight, 100 % of the vote. So in every draw a
  // bloc's seats are 349 minus the other parties' seats, and its vote share is
  // 100 minus theirs, and its quantiles are the other side's mirrored:
  // p05 = total - p95, p25 = total - p75, p50 = total - p50. That is an exact
  // identity of the same joint draws, not a combination of marginals. (The
  // archived histories round seat quantiles to whole seats, so a mirrored
  // seat quantile can differ by one seat from one computed directly.)
  function historyComplement(values, total) {
    if (!values) return null;
    var mirrored = {
      p05: total - values.p95,
      p25: total - values.p75,
      p50: total - values.p50,
      p75: total - values.p25,
      p95: total - values.p05
    };
    return mirrored.p05 >= 0 ? mirrored : null;
  }

  // The party family is opt-in and fail-closed: an absent, malformed or
  // partial `parties_view` returns null, the switch is never offered, and the
  // coalition experience is bit-for-bit what it was.
  function historyPartyDefinitions(payload) {
    var view = payload && payload.parties_view;
    if (!view || typeof view !== "object" || Array.isArray(view)) return null;
    if (view.schema_version !== PARTY_VIEW_SCHEMA || view.role !== PARTY_VIEW_ROLE) return null;
    if (view.vote_share_denominator !== PARTY_VOTE_DENOMINATOR) return null;
    if (view.vote_share_definition !== PARTY_VOTE_DEFINITION) return null;
    if (view.seat_definition !== PARTY_SEAT_DEFINITION) return null;
    // REST is aggregate vote mass for modelled-ineligible parties. It cannot
    // reach the threshold or hold seats, so it is never a followable party.
    if (view.rest_is_a_party !== false) return null;
    if (view.intermediate_seat_trajectory !== false) return null;
    if (historyNumber(view.national_threshold_pct) !== NATIONAL_THRESHOLD_PCT) return null;
    var parity = view.election_day_parity;
    if (!parity || typeof parity !== "object") return null;
    if (parity.reconstructed_from_coalitions !== false) return null;
    if (typeof parity.guarantee !== "string" || !parity.guarantee.trim()) return null;
    if (!Array.isArray(view.party_order) || view.party_order.length !== HISTORY_PARTIES.length) return null;
    if (!view.party_order.every(function (party, index) { return party === HISTORY_PARTIES[index]; })) {
      return null;
    }
    var names = view.party_names_sv;
    if (!names || typeof names !== "object") return null;
    var definitions = [];
    for (var index = 0; index < HISTORY_PARTIES.length; index += 1) {
      var party = HISTORY_PARTIES[index];
      var published = typeof names[party] === "string" && names[party].trim() ? names[party] : null;
      if (!published) return null;
      definitions.push({
        id: party,
        kind: "party",
        party: party,
        label: published + " (" + party + ")",
        shortLabel: party,
        name: published,
        // The whole electorate, REST included. Never renormalized.
        denominator: "model_categories_9",
        parties: [party],
        color: partyColors[party] || "#777",
        defaultOn: false
      });
    }
    return {
      definitions: definitions,
      thresholdPct: NATIONAL_THRESHOLD_PCT,
      thresholdLabel: typeof view.threshold_label_sv === "string" && view.threshold_label_sv.trim()
        ? view.threshold_label_sv : "4 %-sp\u00e4rr",
      note: typeof view.provenance_note_sv === "string" ? view.provenance_note_sv : ""
    };
  }

  function historyPoint(raw, electionDate, definitions) {
    if (!raw || typeof raw !== "object") return null;
    var dateInfo = historyDate(raw.date || raw.as_of || raw.forecast_date || raw.observation_date);
    if (!dateInfo) return null;
    var actual = historyNumber(raw.horizon_days);
    if (actual === null) actual = daysBetween(dateInfo.iso, electionDate);
    var dynamics = historyNumber(raw.dynamics_horizon_days);
    if (dynamics === null && actual !== null) dynamics = Math.min(Math.max(0, actual), HISTORY_DYNAMICS_CAP);
    var samples = historyNumber(raw.samples);
    if (samples === null) samples = historyNumber(raw.draws);
    if (samples === null) samples = historyNumber(raw.total_samples);
    var groups = raw.groups || raw.coalitions || {};
    var partyGroups = raw.parties && typeof raw.parties === "object" && !Array.isArray(raw.parties)
      ? raw.parties : {};
    var normalizedGroups = {};
    // Coalition ids are lower-case identifiers and party ids are the eight
    // upper-case codes, so the two families share one flat definition
    // namespace without any possibility of collision. That is what lets the
    // renderer stay a single pipeline: it only ever asks a point for a
    // definition id.
    definitions.forEach(function (definition) {
      var source = definition.kind === "party" ? partyGroups : groups;
      var group = source && source[definition.id];
      if (!group) return;
      var vote = historyMetric(group, "vote");
      var seats = historyMetric(group, "seats");
      if (vote || seats) normalizedGroups[definition.id] = { vote: vote, seats: seats };
    });
    // A bloc defined as the complement of a published coalition, and not
    // published itself, is mirrored from it.
    definitions.forEach(function (definition) {
      if (!definition.complementOf || normalizedGroups[definition.id]) return;
      var base = normalizedGroups[definition.complementOf];
      if (!base) return;
      var vote = historyComplement(base.vote, 100);
      var seats = historyComplement(base.seats, CHAMBER);
      if (vote || seats) normalizedGroups[definition.id] = { vote: vote, seats: seats };
    });
    if (!Object.keys(normalizedGroups).length) return null;
    return {
      date: dateInfo.iso,
      time: dateInfo.time,
      samples: samples,
      horizonDays: actual,
      dynamicsHorizonDays: dynamics,
      provenance: String(raw.provenance || raw.source || "reconstructed_current_model"),
      groups: normalizedGroups
    };
  }

  // One published observation, read on the definition's own denominator.
  //
  // A coalition is renormalized over the eight parliamentary parties, matching
  // the coalition quantiles it is drawn beside. A party is *not*: the number a
  // pollster publishes is already that party's share of the electorate, whose
  // remainder is the same REST mass the model carries, so it is exactly
  // comparable to the published party quantiles and to the 4 % line. Dividing
  // it by the eight-party sum would inflate every party by roughly 2 % of its
  // own value and quietly move it away from the threshold.
  function definitionObservation(definition, parties, denominator) {
    if (definition.kind === "party") {
      var value = parties[definition.id];
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    }
    var total = definition.parties.reduce(function (sum, party) {
      return sum + (parties[party] || 0);
    }, 0);
    return 100 * total / denominator;
  }

  function historyPopPoint(raw, definitions) {
    if (!raw || typeof raw !== "object") return null;
    var dateInfo = historyDate(raw.date || raw.publication_date);
    if (!dateInfo) return null;
    var source = raw.parties || raw.values || {};
    var parties = {};
    var denominator = 0;
    var complete = true;
    HISTORY_PARTIES.forEach(function (party) {
      var value = historyNumber(source[party]);
      if (value === null) {
        complete = false;
        return;
      }
      parties[party] = value;
      denominator += value;
    });
    if (!complete || denominator <= 0) return null;
    var values = {};
    definitions.forEach(function (definition) {
      values[definition.id] = definitionObservation(definition, parties, denominator);
    });
    return {
      date: dateInfo.iso,
      time: dateInfo.time,
      parties: parties,
      values: values
    };
  }

  function historyPoll(raw, definitions) {
    if (!raw || typeof raw !== "object") return null;
    var dateInfo = historyDate(raw.publication_date || raw.date || raw.published || raw.publicationDate);
    if (!dateInfo) return null;
    var source = raw.parties || raw.values || raw.party_values || {};
    var parties = {};
    var denominator = 0;
    var complete = true;
    HISTORY_PARTIES.forEach(function (party) {
      var value = historyNumber(source[party]);
      if (value === null) {
        complete = false;
        return;
      }
      parties[party] = value;
      denominator += value;
    });
    // In particular, an `Uncertain` field is not a ninth party and is never
    // put in the denominator.  A poll with a missing parliamentary value is
    // omitted instead of treating missing support as zero.
    if (!complete || denominator <= 0) return null;
    var values = {};
    definitions.forEach(function (definition) {
      values[definition.id] = definitionObservation(definition, parties, denominator);
    });
    return {
      date: dateInfo.iso,
      time: dateInfo.time,
      company: String(raw.company || raw.house || raw.pollster || raw.institute || "Okänt institut"),
      fieldworkStart: String(raw.fieldwork_start || raw.fieldworkStart || raw.start_date || ""),
      fieldworkEnd: String(raw.fieldwork_end || raw.fieldworkEnd || raw.end_date || ""),
      n: historyNumber(raw.n || raw.sample_size || raw.samplesize),
      parties: parties,
      values: values
    };
  }

  // `options.archive` marks a frozen earlier cycle. Such a cycle may be
  // reconstructed end to end -- no forecast was published for the elections
  // before 2026 -- so it carries no certified point, and requiring one would
  // drop it from a chart whose live cycle has the party view.
  function normalizeHistoryPayload(payload, options) {
    var isArchive = Boolean(options && options.archive === true);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    var electionDate = historyDate(payload.election_date || payload.electionDate);
    if (!electionDate) return null;
    var definitions = historyDefinitions(payload);
    var partyView = historyPartyDefinitions(payload);
    var partyDefinitions = partyView ? partyView.definitions : null;
    // One flat definition namespace for the renderer; the two families keep
    // their own selectors, domains and copy.
    var allDefinitions = partyDefinitions ? definitions.concat(partyDefinitions) : definitions;
    var rawSeries = Array.isArray(payload.series) ? payload.series
      : (Array.isArray(payload.forecasts) ? payload.forecasts : []);
    var points = rawSeries.map(function (point) {
      return historyPoint(point, electionDate.iso, allDefinitions);
    }).filter(function (point) { return point !== null; });
    var byDate = {};
    points.forEach(function (point) {
      // A date may legitimately carry both a reconstructed point and a
      // genuinely prospective archived point.  Keep both so their provenance
      // remains visible instead of collapsing the distinction by date alone.
      var key = point.date + "|" + point.provenance;
      if (!byDate[key]) byDate[key] = point;
    });
    points = Object.keys(byDate).map(function (date) { return byDate[date]; }).sort(function (a, b) {
      return a.time - b.time;
    });
    // Archived prospective forecasts are kept in the payload but are not
    // charted: they belong to whichever model was current on their date, not
    // to the reconstructed curve, and an undrawn mark must not stay a pointer
    // or keyboard target.
    var archived = points.filter(function (point) {
      return point.provenance === "prospective_archived";
    });
    points = points.filter(function (point) {
      return point.provenance !== "prospective_archived";
    });
    if (!points.length) return null;
    // A date whose *only* observation is an archived prospective forecast is
    // dropped from the curve entirely: nothing refilled it with a
    // reconstructed value.  The renderer needs those dates by name, because a
    // hole inside the daily part of the schedule must cut the line rather than
    // let it interpolate across a day the model never restated.  A date that
    // also carries a reconstructed point is not omitted -- that point is the
    // vertex, and the archived twin was never going to be one.
    var plottedDates = {};
    points.forEach(function (point) { plottedDates[point.date] = true; });
    var omittedDates = [];
    archived.forEach(function (point) {
      if (!plottedDates[point.date] && omittedDates.indexOf(point.date) === -1) {
        omittedDates.push(point.date);
      }
    });
    omittedDates.sort();
    var rawPop = Array.isArray(payload.poll_of_polls) ? payload.poll_of_polls
      : (Array.isArray(payload.pollofpolls) ? payload.pollofpolls : []);
    var pop = rawPop.map(function (item) {
      return historyPopPoint(item, allDefinitions);
    }).filter(function (item) { return item !== null; }).sort(function (a, b) {
      return a.time - b.time;
    });
    var rawPolls = Array.isArray(payload.polls) ? payload.polls
      : (Array.isArray(payload.poll_points) ? payload.poll_points : []);
    var polls = rawPolls.map(function (poll) {
      return historyPoll(poll, allDefinitions);
    }).filter(function (poll) { return poll !== null; }).sort(function (a, b) {
      return a.time - b.time;
    });
    // The chart ends at the latest certified forecast. Any forward-looking
    // object the publication still carries (`future_projection`,
    // `future_campaign_paths`) is deliberately not read: the page makes no
    // claim about the road from today to election day.
    //
    // Party mode is offered only when every surface it needs is present and
    // agrees.
    var pointsWithParties = partyDefinitions ? points.filter(function (point) {
      return partyDefinitions.every(function (definition) {
        return point.groups && point.groups[definition.id];
      });
    }) : [];
    var certifiedPoints = pointsWithParties.filter(function (point) {
      return point.provenance === "current_production";
    });
    // Coverage must be *complete*, not merely non-empty. The publisher
    // preserves reused history points byte for byte, so a normal incremental
    // publication can add party data to the new certified point while every
    // reconstructed point behind it still has none. A partial family would
    // then draw a party series that starts a few days ago and a coalition
    // series that starts in 2022, on one axis, with nothing saying why.
    // `points` already excludes archived prospective points, which are not
    // plotted, so this is exactly the set the chart would draw.
    var partyCoverageComplete = points.length > 0 &&
      pointsWithParties.length === points.length;
    var partyModeAvailable = Boolean(partyDefinitions) && partyCoverageComplete &&
      (certifiedPoints.length > 0 || isArchive);

    return {
      partyView: partyModeAvailable ? partyView : null,
      partyDefinitions: partyModeAvailable ? partyDefinitions : null,
      partyDefinitionsDeclared: Boolean(payload.parties_view),
      partyPointCount: pointsWithParties.length,
      partyCoverageComplete: partyCoverageComplete,
      schemaVersion: String(payload.schema_version || "1.1"),
      electionDate: electionDate.iso,
      modelCommit: payload.model_commit || payload.model_revision || null,
      pollSourceSha256: payload.poll_source_sha256 || null,
      definitions: definitions,
      points: points,
      archivedPoints: archived,
      omittedDates: omittedDates,
      pop: pop,
      polls: polls
    };
  }

  // ---------------------------------------------------------------------
  // Earlier elections on the same chart
  //
  // The live history artifact covers one election. When it targets a later
  // election than an archived cycle, the archived history is drawn to its left
  // on the same axis: the line for one election stops on its election day and
  // the next election's line starts after it. Archived cycles are frozen files
  // named in history/cycles.json with their SHA-256; a cycle that does not
  // verify, does not validate, or overlaps the live history is left out, and
  // the chart is exactly the live one.
  // ---------------------------------------------------------------------
  var HISTORY_ARCHIVE_INDEX = "history/cycles.json";
  var HISTORY_ARCHIVE_SCHEMA = "1.0";
  var HISTORY_ARCHIVE_ROLE = "forecast_history_archive";
  // Marks of one kind past which they are drawn cheaply; see
  // renderForecastHistory. One election cycle in the party view stays under
  // both, every cycle since 2006 does not. Merged poll dots look the same as
  // separate ones, so their budget is the lower of the two.
  var HISTORY_POINT_BUDGET = 4000;
  var HISTORY_POLL_BUDGET = 3000;
  var HISTORY_POLL_LAYERS = 16;
  var HISTORY_MONTH_NAMES = ["januari", "februari", "mars", "april", "maj", "juni",
    "juli", "augusti", "september", "oktober", "november", "december"];

  function loadHistoryArchive(livePayload) {
    var liveDate = livePayload && historyDate(livePayload.election_date);
    if (!liveDate) return Promise.resolve([]);
    return getJson(HISTORY_ARCHIVE_INDEX).then(function (index) {
      if (!index || index.schema_version !== HISTORY_ARCHIVE_SCHEMA ||
        index.role !== HISTORY_ARCHIVE_ROLE || !Array.isArray(index.cycles)) return [];
      // A live history for an election the index has already archived is a
      // decided election shown as it was deployed, before the history moved
      // on to the next one. It is drawn alone, exactly as it was then; the
      // archives join only a history for an election still ahead of them.
      if (index.cycles.some(function (cycle) {
        return cycle && cycle.election_date === liveDate.iso;
      })) return [];
      var wanted = index.cycles.filter(function (cycle) {
        var date = cycle && historyDate(cycle.election_date);
        return date && date.time < liveDate.time && typeof cycle.path === "string" &&
          /^history\/[0-9]{4}\/[A-Za-z0-9._-]+\.json$/.test(cycle.path) &&
          typeof cycle.sha256 === "string" && /^[0-9a-f]{64}$/.test(cycle.sha256);
      });
      return Promise.all(wanted.map(function (cycle) {
        return getText(cycle.path).then(function (text) {
          return sha256Hex(text).then(function (digest) {
            if (digest !== cycle.sha256) return null;
            var payload = JSON.parse(text);
            return payload && payload.election_date === cycle.election_date ? payload : null;
          });
        }).catch(function () { return null; });
      })).then(function (payloads) {
        return payloads.filter(Boolean);
      });
    }).catch(function () { return []; });
  }

  // The certified results of the elections the archived cycles lead up to
  // (and the one the first of them starts from), listed in the same index
  // with their SHA-256. They are drawn as diamonds on their election days;
  // the page's own decided result (results/2026.json) keeps every other role.
  // A file that does not verify or validate is left out.
  function loadArchivedResults() {
    return getJson(HISTORY_ARCHIVE_INDEX).then(function (index) {
      if (!index || index.schema_version !== HISTORY_ARCHIVE_SCHEMA ||
        index.role !== HISTORY_ARCHIVE_ROLE || !Array.isArray(index.results)) return [];
      var wanted = index.results.filter(function (entry) {
        return entry && historyDate(entry.election_date) && typeof entry.path === "string" &&
          /^results\/[0-9]{4}\.json$/.test(entry.path) &&
          typeof entry.sha256 === "string" && /^[0-9a-f]{64}$/.test(entry.sha256);
      });
      return Promise.all(wanted.map(function (entry) {
        return getText(entry.path).then(function (text) {
          return sha256Hex(text).then(function (digest) {
            if (digest !== entry.sha256) return null;
            var result = normalizeElectionResult(JSON.parse(text));
            return result && result.electionDate === entry.election_date ? result : null;
          });
        }).catch(function () { return null; });
      })).then(function (results) {
        return results.filter(Boolean);
      });
    }).catch(function () { return []; });
  }

  function joinHistoryCycles(live, archivedPayloads) {
    var livePoints = live.points.slice();
    var firstLiveTime = livePoints.length ? livePoints[0].time : Infinity;
    var archives = (archivedPayloads || []).map(function (archived) {
      return normalizeHistoryPayload(archived, { archive: true });
    }).filter(function (archive) {
      if (!archive || archive.electionDate >= live.electionDate) return false;
      if (archive.points[archive.points.length - 1].time >= firstLiveTime) return false;
      // Party mode must cover every point on the axis, so an archive without
      // the party family would switch it off for the live cycle too.
      return !live.partyDefinitions || Boolean(archive.partyDefinitions);
    }).sort(function (left, right) {
      return left.electionDate < right.electionDate ? -1 : 1;
    });
    if (!archives.length) return live;
    var tag = function (points, electionDate, final) {
      return points.map(function (point) {
        var copy = Object.assign({}, point, { cycle: electionDate });
        // The last forecast before a decided election is no longer "current".
        if (final && copy.provenance === "current_production") copy.provenance = "final_production";
        return copy;
      });
    };
    var points = [];
    var archivedPoints = [];
    var omittedDates = [];
    var polls = [];
    var pop = [];
    var partyPointCount = 0;
    archives.forEach(function (archive) {
      points = points.concat(tag(archive.points, archive.electionDate, true));
      archivedPoints = archivedPoints.concat(archive.archivedPoints);
      omittedDates = omittedDates.concat(archive.omittedDates);
      polls = polls.concat(archive.polls);
      pop = pop.concat(archive.pop);
      partyPointCount += archive.partyPointCount || 0;
    });
    // A poll published after an archived history was frozen can appear in
    // both files; keep one dot per poll.
    var seenPolls = {};
    var joinedPolls = polls.concat(live.polls).filter(function (poll) {
      var key = poll.date + "|" + poll.company + "|" + poll.fieldworkEnd + "|" + poll.n;
      if (seenPolls[key]) return false;
      seenPolls[key] = true;
      return true;
    }).sort(function (a, b) { return a.time - b.time; });
    return Object.assign({}, live, {
      points: points.concat(tag(livePoints, live.electionDate, false)),
      archivedPoints: archivedPoints.concat(live.archivedPoints),
      omittedDates: omittedDates.concat(live.omittedDates).sort(),
      polls: joinedPolls,
      pop: pop.concat(live.pop).sort(function (a, b) { return a.time - b.time; }),
      partyPointCount: partyPointCount + (live.partyPointCount || 0),
      cycles: archives.map(function (archive) {
        return { electionDate: archive.electionDate, start: archive.points[0].date };
      }).concat([{ electionDate: live.electionDate, start: livePoints.length ? livePoints[0].date : null }])
    });
  }

  function historyProvenanceLabel(value) {
    if (value === "current_production") {
      return "Officiell aktuell valprognos";
    }
    if (value === "final_production") {
      return "Sista publicerade prognosen f\u00f6re valet";
    }
    if (value === "prospective_archived") {
      return "Prospektiv arkiverad prognos";
    }
    if (value === "reconstructed_current_model") {
      return "Rekonstruerad med dagens modell";
    }
    return String(value || "Okänt ursprung").replace(/_/g, " ");
  }

  function historyDaysText(value) {
    var parsed = historyNumber(value);
    return parsed === null ? "—" : grouped(parsed);
  }

  function historyMetricLabel(metric) {
    return metric === "seats" ? "mandatandel" : "röstandel";
  }

  function historyMetricValue(group, metric, key) {
    var values = group && group[metric];
    if (!values) return null;
    var value = historyNumber(values[key]);
    // Seat quantiles are published as raw joint seat draws.  The chart's
    // second mode is a share of the 349-seat chamber, so convert only at the
    // rendering boundary and keep the raw values on the normalized group for
    // the detail panel's exact seat count.
    return value === null ? null : (metric === "seats" ? 100 * value / CHAMBER : value);
  }

  function historyDisplayQuantiles(group, metric) {
    if (!group || !group[metric]) return null;
    return {
      p05: historyMetricValue(group, metric, "p05"),
      p25: historyMetricValue(group, metric, "p25"),
      p50: historyMetricValue(group, metric, "p50"),
      p75: historyMetricValue(group, metric, "p75"),
      p95: historyMetricValue(group, metric, "p95")
    };
  }

  function historyLinePath(points, metric, key, xScale, yScale) {
    var path = "";
    var count = 0;
    points.forEach(function (point) {
      var value = historyMetricValue(point.groups && point.groups[point._definitionId], metric, key);
      if (value === null) return;
      var x = xScale(point.time);
      var y = yScale(value);
      path += (count ? "L" : "M") + x.toFixed(2) + "," + y.toFixed(2);
      count += 1;
    });
    return path;
  }

  function historyAreaPath(points, metric, definitionId, xScale, yScale, upperKey, lowerKey) {
    var upper = [];
    var lower = [];
    points.forEach(function (point) {
      var group = point.groups && point.groups[definitionId];
      var high = historyMetricValue(group, metric, upperKey);
      var low = historyMetricValue(group, metric, lowerKey);
      if (high === null || low === null) return;
      upper.push([xScale(point.time), yScale(high)]);
      lower.push([xScale(point.time), yScale(low)]);
    });
    if (!upper.length) return "";
    var path = "M" + upper.map(function (point) {
      return point[0].toFixed(2) + "," + point[1].toFixed(2);
    }).join("L");
    path += "L" + lower.reverse().map(function (point) {
      return point[0].toFixed(2) + "," + point[1].toFixed(2);
    }).join("L") + "Z";
    return path;
  }

  // True when at least one omitted date falls strictly between two drawn
  // dates.  ISO dates compare correctly as strings, so no parsing is needed.
  function historyOmittedBetween(omittedDates, previousDate, currentDate) {
    for (var index = 0; index < omittedDates.length; index += 1) {
      var date = omittedDates[index];
      if (date > previousDate && date < currentDate) return true;
    }
    return false;
  }

  // Cut the drawn points into runs that may be joined by a stroke.  The break
  // rule is deliberately "an omitted date lies between these two points", not
  // "these two points are more than a day apart": the schedule is weekly until
  // 2026-05-23, so seven-day steps are the honest shape of the early history
  // and must stay connected.  Only a date the chart actually dropped breaks
  // the line.
  function historyCurveSegments(points, omittedDates) {
    var crossesElection = points.some(function (point, index) {
      return index > 0 && points[index - 1].cycle !== point.cycle;
    });
    if ((!omittedDates || !omittedDates.length) && !crossesElection) return [points];
    if (points.length < 2) return [points];
    var segments = [];
    var current = [];
    points.forEach(function (point, index) {
      // A forecast for one election never joins a forecast for the next: the
      // line stops on election day and restarts after it.
      if (index > 0 && (points[index - 1].cycle !== point.cycle ||
        (omittedDates && omittedDates.length &&
          historyOmittedBetween(omittedDates, points[index - 1].date, point.date)))) {
        segments.push(current);
        current = [];
      }
      current.push(point);
    });
    if (current.length) segments.push(current);
    return segments;
  }

  // A cycle boundary is the one place where the displayed time series may
  // show an explicit median bridge. It uses the two real adjacent
  // observations only; uncertainty bands stay in their separate cycles, and
  // an actually omitted date remains a gap even when it falls at the boundary.
  function historyCycleBridges(points, omittedDates) {
    var bridges = [];
    for (var index = 1; index < points.length; index += 1) {
      var previous = points[index - 1];
      var current = points[index];
      var previousTime = Date.parse(previous.date + "T00:00:00Z");
      var currentTime = Date.parse(current.date + "T00:00:00Z");
      if (previous.cycle !== current.cycle && currentTime - previousTime === 86400000 &&
        !historyOmittedBetween(omittedDates || [], previous.date, current.date)) {
        bridges.push({ previous: previous, current: current });
      }
    }
    return bridges;
  }

  // One `d` per segment, concatenated into a single multi-subpath attribute.
  // Fills stay correct because each band segment is closed on its own, and a
  // stroked median cannot bridge two subpaths -- which is the whole point.
  function historySegmentedPath(segments, metric, definitionId, xScale, yScale, upperKey, lowerKey) {
    return segments.map(function (segment) {
      return historyAreaPath(segment, metric, definitionId, xScale, yScale, upperKey, lowerKey);
    }).filter(function (d) { return Boolean(d); }).join(" ");
  }

  // Spread a column of labels (each { y }) at least `gap` apart inside
  // [top, bottom], moving them as little as possible. A push down from the
  // top and a push up from the bottom keep a crowded cluster local: shifting
  // every label up because the lowest ran out of room would pull uncrowded
  // labels away from their own lines.
  function historyDodgeLabels(labels, gap, top, bottom) {
    labels.sort(function (left, right) { return left.y - right.y; });
    var index;
    for (index = 0; index < labels.length; index += 1) {
      labels[index].y = Math.max(labels[index].y, top, index > 0 ? labels[index - 1].y + gap : top);
    }
    for (index = labels.length - 1; index >= 0; index -= 1) {
      labels[index].y = Math.min(labels[index].y, index < labels.length - 1 ? labels[index + 1].y - gap : bottom);
    }
    // Re-space after the bottom pass. Only a column taller than the plot
    // ends up past the bottom, which beats labels printed on top of each other.
    for (index = 0; index < labels.length; index += 1) {
      labels[index].y = Math.max(labels[index].y, index > 0 ? labels[index - 1].y + gap : top);
    }
    return labels;
  }

  function historyAxisTicks(minTime, maxTime) {
    var ticks = [];
    var firstYear = new Date(minTime).getUTCFullYear();
    var lastYear = new Date(maxTime).getUTCFullYear();
    // A window shorter than a year gets dated ends. Year labels alone would
    // print a single "2026" for a 30-day range, which orients nobody -- and
    // the chart no longer carries a dated election-day landmark to lean on.
    if (maxTime - minTime < 400 * 86400000) {
      [minTime, maxTime].forEach(function (time) {
        var iso = new Date(time).toISOString().slice(0, 10);
        var parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
        ticks.push({
          time: time,
          iso: iso,
          dated: true,
          label: parts ? String(Number(parts[3])) + " " + MONTHS[Number(parts[2]) - 1] +
            (firstYear === lastYear && time === maxTime ? " " + parts[1] : "")
            : String(firstYear)
        });
      });
      return ticks;
    }
    var seenYears = {};
    for (var year = firstYear; year <= lastYear; year += 1) {
      var yearStart = Date.parse(String(year) + "-01-01T00:00:00Z");
      var time = year === firstYear ? minTime : Math.max(minTime, yearStart);
      if (time > maxTime) continue;
      if (seenYears[year]) continue;
      seenYears[year] = true;
      ticks.push({
        time: time,
        iso: new Date(time).toISOString().slice(0, 10),
        label: String(year)
      });
    }
    // Very short histories can fall within a single year.  Keep the axis
    // useful without manufacturing duplicate year labels.
    if (!ticks.length) {
      var fallbackIso = new Date(minTime).toISOString().slice(0, 10);
      ticks.push({ time: minTime, iso: fallbackIso, label: String(firstYear) });
    }
    return ticks;
  }

  // A tick ladder that keeps every domain readable, from a 0.6 pp party window
  // to a 60 pp coalition span, without inventing a fixed zoom level.
  var HISTORY_TICK_STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20];
  function historyTickStep(span) {
    for (var index = 0; index < HISTORY_TICK_STEPS.length; index += 1) {
      // Up to nine gridlines before stepping up: a party view whose top value
      // is 42 % then ends at 45 % on five-point steps instead of 50 % on ten.
      if (span / HISTORY_TICK_STEPS[index] <= 9) return HISTORY_TICK_STEPS[index];
    }
    return HISTORY_TICK_STEPS[HISTORY_TICK_STEPS.length - 1];
  }

  function historyTickDigits(step) {
    if (step >= 1) return 0;
    var fraction = String(step).split(".")[1] || "";
    return fraction.length;
  }

  // Snap a raw data-driven domain onto its own tick ladder, so the axis labels
  // are round numbers and the ribbons still clear the frame.
  function historySnapToTicks(lower, upper, minimumSpan) {
    var span = Math.max(minimumSpan, upper - lower);
    if (upper - lower < minimumSpan) {
      var midpoint = (lower + upper) / 2;
      lower = midpoint - minimumSpan / 2;
      upper = midpoint + minimumSpan / 2;
    }
    var step = historyTickStep(span);
    var snappedLower = Math.max(0, Math.floor(lower / step) * step);
    var snappedUpper = Math.min(100, Math.ceil(upper / step) * step);
    if (snappedUpper - snappedLower < minimumSpan) {
      snappedUpper = Math.min(100, snappedLower + Math.ceil(minimumSpan / step) * step);
      if (snappedUpper - snappedLower < minimumSpan) {
        snappedLower = Math.max(0, snappedUpper - Math.ceil(minimumSpan / step) * step);
      }
    }
    step = historyTickStep(snappedUpper - snappedLower);
    // Re-snap once against the final step so the first gridline is a round
    // number rather than the raw minimum.
    snappedLower = Math.max(0, Math.floor(snappedLower / step) * step);
    snappedUpper = Math.min(100, Math.ceil(snappedUpper / step) * step);
    return {
      min: Number(snappedLower.toFixed(4)),
      max: Number(snappedUpper.toFixed(4)),
      step: step,
      digits: historyTickDigits(step)
    };
  }

  // A party moves far less than a coalition, so its domain is derived purely
  // from what is on screen. Two coalition-specific anchors are deliberately
  // absent: the 50 % vote line, which means nothing to a single party, and the
  // 20 pp minimum span, which would flatten a real 0.4 pp opinion move into a
  // horizontal line.
  function historyPartyValueDomain(values, metric, range, thresholdPct) {
    if (!values.length) {
      return historySnapToTicks(0, metric === "seats" ? 20 : 10, metric === "seats" ? 5 : 3);
    }
    var lower = Math.min.apply(Math, values);
    var upper = Math.max.apply(Math, values);
    var dataSpan = Math.max(0, upper - lower);
    var padding;
    var minimumSpan;
    if (metric === "seats") {
      padding = Math.max(0.5, Math.min(3, dataSpan * 0.08));
      minimumSpan = 3;
    } else if (range === "short") {
      // The election-relative window is where sub-percentage-point movement
      // has to be legible. The padding is proportional so a flat party is not
      // magnified into false drama, and the floor only prevents a hairline.
      padding = Math.max(0.15, Math.min(1, dataSpan * 0.1));
      minimumSpan = 1;
    } else {
      padding = Math.max(0.4, Math.min(2, dataSpan * 0.08));
      minimumSpan = 3;
    }
    var domain = historySnapToTicks(
      Math.max(0, lower - padding), Math.min(100, upper + padding), minimumSpan
    );
    // The top need not be a gridline. Rounding it up to the next round tick
    // on a five-point ladder left up to a whole empty tick band above the
    // highest ribbon -- space the crowded small parties at the bottom need
    // more. The gridlines stay on the ladder; only the frame is trimmed, to a
    // small proportional pad above what is drawn.
    var topUnit = domain.step >= 1 ? 0.5 : domain.step / 2;
    var trimmedTop = Math.ceil((upper + Math.max(padding / 4, dataSpan * 0.02)) / topUnit) * topUnit;
    if (trimmedTop < domain.max && trimmedTop - domain.min >= minimumSpan) {
      domain.max = Number(Math.min(100, trimmedTop).toFixed(4));
    }
    domain.thresholdVisible = false;
    if (metric === "vote" && Number.isFinite(thresholdPct)) {
      // Strictly inside, by half a tick. A line drawn on the frame coincides
      // with the axis, which already labels that value, so it would add ink
      // without adding information -- and widening the domain to lift it off
      // the frame would be distorting the scale to include it.
      var margin = domain.step / 2;
      if (thresholdPct >= domain.min + margin && thresholdPct <= domain.max - margin) {
        domain.thresholdVisible = true;
      } else if (thresholdPct >= domain.min && thresholdPct <= domain.max) {
        domain.thresholdVisible = false;
      } else {
        // The threshold is drawn when it is genuinely near what is on screen.
        // A party fighting for its survival has a band that reaches towards
        // the line, so the reach needed is small; a party at 30 % never comes
        // close and the scale is left alone rather than being stretched down
        // to a line that carries no information for it.
        //
        // The bound is max(0.25 pp, 15 % of the visible span) -- not a strict
        // 15 %. The floor matters: a threshold-fighting party's whole visible
        // span can be under two points, where 15 % of it would be a fraction
        // of a tick and the line would never be reachable at all.
        var reach = Math.max(0.25, dataSpan * 0.15);
        if (thresholdPct > domain.max && thresholdPct - domain.max <= reach) {
          domain = historySnapToTicks(domain.min, thresholdPct + padding / 2, minimumSpan);
          domain.thresholdVisible = true;
        } else if (thresholdPct < domain.min && domain.min - thresholdPct <= reach) {
          domain = historySnapToTicks(Math.max(0, thresholdPct - padding / 2), domain.max, minimumSpan);
          domain.thresholdVisible = true;
        }
      }
    }
    return domain;
  }

  function historyValueDomain(history, metric, definitions, domain, extraValues, withUncertainty) {
    var values = (extraValues || []).slice();
    // With the uncertainty hidden the axis fits what is drawn: the medians.
    var lowKey = withUncertainty === false ? "p50" : "p05";
    var highKey = withUncertainty === false ? "p50" : "p95";
    var inDomain = function (point) {
      return point && (!domain || (point.time >= domain.minTime && point.time <= domain.maxTime));
    };
    // The election-relative window is where sub-percentage-point movement in
    // the certified series has to stay legible, so it gets its own data-driven
    // scale instead of the four-year ladder.
    var tightWindow = Boolean(domain && domain.range === "short" && metric === "vote");
    definitions.forEach(function (definition) {
      history.points.filter(inDomain).forEach(function (point) {
        var group = point.groups && point.groups[definition.id];
        var low = historyMetricValue(group, metric, lowKey);
        var high = historyMetricValue(group, metric, highKey);
        if (low !== null) values.push(low);
        if (high !== null) values.push(high);
      });
    });
    var partyMode = Boolean(domain && domain.viewMode === "parties");
    if (metric === "vote") {
      // Individual measurements are drawn beside the series. In party mode
      // they are part of the domain in *both* ranges: a single party's poll
      // cloud is wide relative to its own forecast band, and clipping it would
      // hide exactly the disagreement the dots are there to show.
      if (domain && (partyMode || domain.range === "short") && history.polls && history.polls.length) {
        history.polls.filter(inDomain).forEach(function (item) {
          definitions.forEach(function (definition) {
            var value = item.values && historyNumber(item.values[definition.id]);
            if (value !== null) values.push(value);
          });
        });
      }
    }
    if (partyMode) {
      return historyPartyValueDomain(values, metric, domain && domain.range,
        history.partyView ? history.partyView.thresholdPct : NATIONAL_THRESHOLD_PCT);
    }
    var lower = values.length ? Math.min.apply(Math, values) : 0;
    var upper = values.length ? Math.max.apply(Math, values) : (metric === "seats" ? 100 : 50);
    // The election-relative window gets a data-driven scale, based on the
    // selected series, their 90 % bands and the in-range observations.  A small
    // proportional pad keeps the ink off the frame without introducing a fixed
    // visual zoom.
    if (tightWindow) {
      var dataSpan = Math.max(0, upper - lower);
      var tightPadding = dataSpan > 0
        ? Math.max(0.4, Math.min(1.25, dataSpan * 0.08)) : 0.5;
      lower = Math.max(0, Math.floor((lower - tightPadding) * 2) / 2);
      upper = Math.min(100, Math.ceil((upper + tightPadding) * 2) / 2);
      // A single selected coalition can have a very narrow visible envelope.
      // Four percentage points is only a guard against a hairline plot; the
      // actual values still determine the centre and both domain edges.
      var minimumTightSpan = 4;
      if (upper - lower < minimumTightSpan) {
        var tightMidpoint = (lower + upper) / 2;
        lower = Math.max(0, Math.floor((tightMidpoint - minimumTightSpan / 2) * 2) / 2);
        upper = Math.min(100, Math.ceil((tightMidpoint + minimumTightSpan / 2) * 2) / 2);
        if (upper - lower < minimumTightSpan) {
          if (lower === 0) upper = Math.min(100, lower + minimumTightSpan);
          else lower = Math.max(0, upper - minimumTightSpan);
        }
      }
      return {
        min: lower, max: upper,
        step: (upper - lower) <= 14 ? 2 : 5,
        digits: (upper - lower) <= 14 ? 1 : 0,
        thresholdVisible: false
      };
    }
    var anchor = metric === "seats" ? 100 * MAJORITY / CHAMBER : 50;
    // A small amount of breathing room prevents the uncertainty ribbons from
    // touching the frame.  Rounding at the end gives stable five-point ticks.
    lower = Math.floor((lower - 2) / 5) * 5;
    upper = Math.ceil((upper + 2) / 5) * 5;
    lower = Math.min(lower, anchor);
    upper = Math.max(upper, anchor);
    var minimumSpan = 20;
    if (upper - lower < minimumSpan) {
      var midpoint = (lower + upper) / 2;
      lower = Math.floor((midpoint - minimumSpan / 2) / 5) * 5;
      upper = Math.ceil((midpoint + minimumSpan / 2) / 5) * 5;
      lower = Math.min(lower, anchor);
      upper = Math.max(upper, anchor);
    }
    // All published vote and seat-share values are percentages.  Clamp only
    // the padded frame, never the observations themselves, so bands cannot be
    // clipped at a scale boundary.
    lower = Math.max(0, lower);
    upper = Math.min(100, upper);
    if (upper - lower < minimumSpan) {
      if (lower === 0) upper = Math.min(100, lower + minimumSpan);
      else lower = Math.max(0, upper - minimumSpan);
    }
    return {
      min: lower, max: upper,
      step: (upper - lower) <= 40 ? 5 : 10,
      digits: 0,
      thresholdVisible: false
    };
  }

  function renderForecastHistory(payload, electionResult, archivedPayloads, archivedResults) {
    var section = byId("election-timeseries");
    var svg = byId("election-timeseries-svg");
    var chartFrame = byId("election-timeseries-frame");
    if (!section || !svg) return false;
    var history = normalizeHistoryPayload(payload);
    if (!history) return false;
    history = joinHistoryCycles(history, archivedPayloads);
    var cycles = history.cycles || [];
    // The election before the live one, when its history is on the axis.
    var priorElection = cycles.length > 1 ? historyDate(cycles[cycles.length - 2].electionDate) : null;
    // Every certified result the chart can draw, one per election: the
    // decided result the page carries and those listed with the archived
    // cycles. Each is drawn only while its day is inside the window.
    var chartResults = [];
    var resultSeen = {};
    [electionResult].concat(archivedResults || []).forEach(function (result) {
      if (!result || resultSeen[result.electionDate]) return;
      resultSeen[result.electionDate] = true;
      chartResults.push(result);
    });
    chartResults.sort(function (left, right) { return left.electionTime - right.electionTime; });
    // With earlier elections on the axis, the result the first of them
    // starts from opens the chart: the first forecasts of the earliest cycle
    // are read against it.
    var openingResult = cycles.length > 1 ? chartResults.filter(function (result) {
      return result.nextElectionDate === cycles[0].electionDate &&
        result.electionTime < history.points[0].time;
    })[0] || null : null;
    var liveStatus = byId("election-timeseries-status");
    var readout = byId("election-timeseries-readout");
    var modeVote = byId("election-timeseries-vote");
    var modeSeats = byId("election-timeseries-seats");
    var rangeFull = byId("election-timeseries-range-full");
    var rangeShort = byId("election-timeseries-range-short");
    // With earlier elections on the axis, the long ranges are one control: a
    // button naming the period on screen, opening a menu of the whole
    // history, the live cycle ("Sedan valet <år>") and every earlier
    // election's own cycle. A single-election chart keeps exactly the two
    // range controls it had.
    var rangeCycle = null;
    var rangeTrigger = null;
    var rangeMenu = null;
    var rangeElections = [];
    var rangeGroup = rangeShort && rangeShort.parentNode;
    if (priorElection && rangeFull && rangeGroup && rangeGroup.parentNode) {
      var rangeButton = function (id, range, label) {
        var button = byId(id) || document.createElement("button");
        button.type = "button";
        button.id = id;
        button.className = rangeShort.className;
        button.setAttribute("data-range", range);
        button.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-controls", "election-timeseries-svg");
        if (label) button.textContent = label;
        return button;
      };
      var picker = document.createElement("div");
      picker.className = "election-timeseries__range-picker";
      rangeGroup.parentNode.insertBefore(picker, rangeGroup);
      picker.appendChild(rangeGroup);
      rangeTrigger = rangeButton("election-timeseries-range-menu-button", "menu", null);
      rangeTrigger.className += " election-timeseries__range-trigger";
      rangeTrigger.removeAttribute("aria-pressed");
      rangeTrigger.setAttribute("aria-haspopup", "true");
      rangeTrigger.setAttribute("aria-expanded", "false");
      rangeTrigger.setAttribute("aria-controls", "election-timeseries-range-menu");
      rangeGroup.insertBefore(rangeTrigger, rangeGroup.firstChild);
      rangeMenu = document.createElement("div");
      rangeMenu.id = "election-timeseries-range-menu";
      rangeMenu.className = "election-timeseries__range-menu";
      rangeMenu.setAttribute("role", "group");
      rangeMenu.setAttribute("aria-label", "Välj period");
      rangeMenu.hidden = true;
      picker.appendChild(rangeMenu);
      rangeMenu.appendChild(rangeFull);
      rangeCycle = rangeButton("election-timeseries-range-cycle", "cycle", null);
      rangeMenu.appendChild(rangeCycle);
      // Earlier elections newest first, each from the election before it to
      // its own election day.
      cycles.slice(0, -1).forEach(function (cycle, index) {
        var day = historyDate(cycle.electionDate);
        if (!day) return;
        var button = rangeButton("election-timeseries-range-election-" + day.iso.slice(0, 4), "election",
          "Inför valet " + day.iso.slice(0, 4));
        button.setAttribute("data-election-date", day.iso);
        rangeElections.unshift({ index: index, day: day, button: button });
      });
      rangeElections.forEach(function (entry) { rangeMenu.appendChild(entry.button); });
    }
    // The earlier election whose cycle is on screen, when the range is one.
    var selectedElection = null;
    var coalitionHost = byId("election-timeseries-coalitions");
    var partyHost = byId("election-timeseries-parties");
    // Deliberately not inside `partyHost`. That group is labelled "V\u00e4lj
    // parti" and holds one control per party; an action on the whole set is
    // not a ninth party, and putting it there made it answer to every query
    // that counts or clicks the parties.
    var partyActionHost = byId("election-timeseries-party-actions");
    var viewHost = byId("election-timeseries-view");
    var viewCoalitions = byId("election-timeseries-view-coalitions");
    var viewParties = byId("election-timeseries-view-parties");
    var partyNote = byId("election-timeseries-party-note");
    var partyDefinitions = history.partyDefinitions;
    var partyModeAvailable = Boolean(partyDefinitions && partyDefinitions.length);
    // Partier is the opening view whenever the publication carries the full
    // party family; a history without it opens, and stays, on Koalitioner.
    var viewMode = partyModeAvailable ? "parties" : "coalitions";
    var selectedParties = {};
    var partyButtons = {};
    var partyAllButton = null;
    var selectedMetric = "vote";
    // The 50/90 % bands. Off by default; toggling them on adds both bands,
    // and the y-axis follows what is shown.
    var showUncertainty = false;
    var uncertaintyButton = byId("election-timeseries-uncertainty");
    // The chart always opens on the whole history ("Sedan <first year>"); the shorter
    // windows are one click away.
    var selectedRange = "full";
    var selected = {};
    var selectedDate = null;
    var selectedPoint = null;
    var pinnedSelection = false;
    var renderSelection = function () {};
    var renderDetail = function () {};
    var keyboardSelect = function () {};
    // The series under the pointer (or the focused pill or point), drawn on
    // top at full strength while every other series steps back. Purely a
    // reading aid: it never changes what is selected, scaled or announced.
    var focusedSeries = null;
    var activeDomain = null;
    var compactChart = Boolean(window.matchMedia && window.matchMedia("(max-width: 46em)").matches);
    var width = 960;
    // Taller than the chart is wide would be odd, but 430 was too flat for
    // the party view: eight lines inside 320px of plot sit on top of each
    // other, and the whole reason to open that view is to compare them. The
    // extra height goes entirely to the plot -- the gutter below it holds
    // only the date axis. A desktop chart wider than the text column grows
    // taller with it (see renderChart), so widening never flattens it.
    var height = compactChart ? 520 : 560;
    // Keep a quiet right-hand gutter for the current-value labels.  The
    // generous top/bottom margins also make the chart read like the site's
    // histogram sections rather than a boxed dashboard widget.
    var plot = { left: 72, right: 880, top: 40, bottom: 490 };
    plot.width = plot.right - plot.left;
    plot.height = plot.bottom - plot.top;
    // The chart ends at the latest certified forecast, so "Senaste 30 dagarna"
    // is the last 30 days of published history rather than the 30 days before
    // election day: otherwise a third of that window would be empty space to
    // the right of the last point.
    var latestPoint = history.points[history.points.length - 1];
    var latestPointIso = latestPoint.date;
    var shortRangeStart = historyDateOffset(latestPointIso, -30);
    var shortRangeEnd = historyDate(latestPointIso);
    history.definitions.forEach(function (definition) {
      selected[definition.id] = Boolean(definition.defaultOn);
    });
    if (priorElection) {
      var priorDay = swedishDate(priorElection.iso) || priorElection.iso;
      var liveYear = history.electionDate.slice(0, 4);
      if (cycles.length > 2) {
        // Several earlier elections: name them, say where the diamonds are,
        // and say why the first line starts later than the election before it.
        var archivedYears = cycles.slice(0, -1).map(function (cycle) { return cycle.electionDate.slice(0, 4); });
        var yearList = archivedYears.slice(0, -1).join(", ") + " och " + archivedYears[archivedYears.length - 1];
        var resultYears = chartResults.filter(function (result) {
          return result.electionTime <= latestPoint.time;
        });
        var firstStart = historyDate(cycles[0].start);
        var lateStart = openingResult && firstStart && firstStart.time - openingResult.electionTime > 60 * 86400000;
        setText("election-timeseries-intro", "Prognoser inf\u00f6r valen " + yearList +
          " och inf\u00f6r valet " + liveYear + ", rekonstruerade i efterhand med dagens modell" +
          (lateStart ? " (fr\u00e5n " + HISTORY_MONTH_NAMES[Number(cycles[0].start.slice(5, 7)) - 1] + " " +
            cycles[0].start.slice(0, 4) + ")" : "") + "." +
          (resultYears.length > 1 ? " Romberna p\u00e5 valdagarna visar valresultaten." : "") +
          " Sista punkten \u00e4r den aktuella publicerade prognosen.");
      } else {
        setText("election-timeseries-intro", "Prognoser inf\u00f6r valet den " + priorDay +
          " och inf\u00f6r valet " + liveYear + ", rekonstruerade i efterhand med dagens modell." +
          (electionResult && electionResult.electionDate === priorElection.iso ? " Romberna p\u00e5 valdagen visar valresultatet." : "") +
          " Sista punkten \u00e4r den aktuella publicerade prognosen.");
      }
      var capStart = historyDateOffset(history.electionDate, -HISTORY_DYNAMICS_CAP);
      setText("election-timeseries-dynamics-note", "Mer \u00e4n " + HISTORY_DYNAMICS_CAP +
        " dagar f\u00f6re ett val r\u00e4knar modellen med h\u00f6gst " + HISTORY_DYNAMICS_CAP +
        " dagars opinionsr\u00f6relse" + (capStart ? " (inf\u00f6r valet " + liveYear + ": f\u00f6re " +
          (swedishDate(capStart.iso) || capStart.iso) + ")" : "") + ".");
      section.setAttribute("data-history-cycles", cycles.map(function (cycle) { return cycle.electionDate; }).join(" "));
    }
    // The series ends on the day of an election whose result is known: say
    // so, since the last point is no longer "the current forecast".
    if (electionResult && electionResult.electionDate === history.electionDate &&
      electionResult.electionDate <= latestPointIso) {
      setText("election-timeseries-intro", "S\u00e5 skulle dagens modell ha bed\u00f6mt l\u00e4get vid olika tidpunkter fram till valet den " +
        (swedishDate(electionResult.electionDate) || electionResult.electionDate) +
        ". Historiken \u00e4r rekonstruerad i efterhand; den sista punkten \u00e4r den sista publicerade prognosen och romberna visar valresultatet.");
    }

    function activeTimeDomain() {
      var useShortRange = selectedRange === "short" && shortRangeStart && shortRangeEnd;
      // The left edge is metric-specific: vote share includes the individual
      // polls drawn beside the series, and one can predate the first forecast;
      // seat share has no individual-poll values, so its extent is the series
      // alone.
      var fullTimes = history.points.map(function (point) { return point.time; });
      if (selectedMetric === "vote" && history.polls && history.polls.length) {
        history.polls.forEach(function (item) { fullTimes.push(item.time); });
      }
      if (openingResult) fullTimes.push(openingResult.electionTime);
      var fullMinTime = Math.min.apply(Math, fullTimes);
      // The right edge is the latest published forecast, full stop -- not the
      // latest observation of any kind. A poll that lands after the most
      // recent generation would otherwise carry the axis past the end of the
      // forecast line, and a dot out there on its own is exactly the
      // extrapolation this chart stopped inviting. It comes into view with the
      // next publication, which is hours away on a daily cadence.
      var fullMaxTime = latestPoint.time;
      if (!Number.isFinite(fullMinTime)) fullMinTime = history.points[0].time;
      if (!Number.isFinite(fullMaxTime)) fullMaxTime = history.points[history.points.length - 1].time;
      var minTime = useShortRange ? shortRangeStart.time : fullMinTime;
      if (selectedRange === "cycle" && priorElection && priorElection.time < fullMaxTime) {
        minTime = priorElection.time;
      }
      var maxTime = useShortRange ? shortRangeEnd.time : fullMaxTime;
      if (selectedRange === "election" && selectedElection) {
        // An earlier election's cycle: from the election before it -- the
        // first cycle has none on the axis and keeps the history's own start
        // -- to its own election day, where its result is drawn.
        var previousCycle = cycles[selectedElection.index - 1];
        var previousDay = previousCycle ? historyDate(previousCycle.electionDate) : null;
        minTime = previousDay ? previousDay.time : fullMinTime;
        maxTime = selectedElection.day.time;
      }
      if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) return null;
      if (maxTime <= minTime) maxTime = minTime + 86400000;
      return {
        minTime: minTime,
        maxTime: maxTime,
        minIso: new Date(minTime).toISOString().slice(0, 10),
        maxIso: new Date(maxTime).toISOString().slice(0, 10),
        range: selectedRange,
        viewMode: viewMode
      };
    }

    // Party mode works exactly like coalition mode: every party is a toggle,
    // and the chart draws whichever set is on. The y-domain is derived from
    // that set, so turning a party off rescales the axis to what is left.
    function activePartyDefinitions() {
      if (!partyModeAvailable) return [];
      return partyDefinitions.filter(function (definition) {
        return selectedParties[definition.id];
      });
    }

    function activeDefinitions() {
      if (viewMode === "parties") return activePartyDefinitions();
      return history.definitions.filter(function (definition) {
        return selected[definition.id];
      });
    }

    function pointInActiveDomain(point) {
      return Boolean(point && activeDomain && point.time >= activeDomain.minTime &&
        point.time <= activeDomain.maxTime);
    }

    function setRangeButtons() {
      if (rangeFull) rangeFull.setAttribute("aria-pressed", selectedRange === "full" ? "true" : "false");
      if (rangeShort) rangeShort.setAttribute("aria-pressed", selectedRange === "short" ? "true" : "false");
      if (rangeCycle) rangeCycle.setAttribute("aria-pressed", selectedRange === "cycle" ? "true" : "false");
      rangeElections.forEach(function (entry) {
        entry.button.setAttribute("aria-pressed",
          selectedRange === "election" && selectedElection === entry ? "true" : "false");
      });
      if (rangeTrigger) {
        // The button names the long period on screen, or the whole history
        // while the 30-day window is.
        var current = selectedRange === "cycle" ? rangeCycle
          : (selectedRange === "election" && selectedElection ? selectedElection.button : rangeFull);
        rangeTrigger.textContent = "";
        rangeTrigger.appendChild(document.createTextNode(current.textContent));
        var caret = document.createElement("span");
        caret.className = "election-timeseries__range-caret";
        caret.setAttribute("aria-hidden", "true");
        caret.textContent = "▾";
        rangeTrigger.appendChild(caret);
        rangeTrigger.classList.toggle("is-active", selectedRange !== "short");
        rangeTrigger.setAttribute("data-selected-range", selectedRange);
        rangeTrigger.setAttribute("aria-label", current.textContent + ", v\u00e4lj period");
      }
    }

    function setModeButtons() {
      if (modeVote) modeVote.setAttribute("aria-pressed", selectedMetric === "vote" ? "true" : "false");
      if (modeSeats) modeSeats.setAttribute("aria-pressed", selectedMetric === "seats" ? "true" : "false");
      var pollsKey = byId("election-timeseries-key-polls");
      if (pollsKey) pollsKey.hidden = selectedMetric !== "vote";
      setRangeButtons();
      setViewButtons();
    }

    function setViewButtons() {
      var parties = viewMode === "parties";
      if (viewHost) viewHost.hidden = !partyModeAvailable;
      if (viewCoalitions) viewCoalitions.setAttribute("aria-pressed", parties ? "false" : "true");
      if (viewParties) {
        viewParties.setAttribute("aria-pressed", parties ? "true" : "false");
        viewParties.disabled = !partyModeAvailable;
      }
      if (coalitionHost) coalitionHost.hidden = parties;
      if (partyHost) partyHost.hidden = !parties;
      if (partyActionHost) partyActionHost.hidden = !parties || !partyAllButton;
      // Party mode's one standing note. It exists because the switch changes
      // what the y-axis measures -- a party share has a different denominator
      // from a coalition share -- and nothing else on the page says so at the
      // moment the reader makes that switch. It is not a return of the
      // methodology paragraphs the page deliberately retired: those describe
      // the model, this describes the scale currently on screen.
      // Only in the vote view: it is a statement about the vote-share
      // denominator, and printing it under a mandate chart would explain
      // something that is not on screen.
      if (partyNote) partyNote.hidden = !(parties && selectedMetric === "vote");
      section.setAttribute("data-view-mode", viewMode);
      section.setAttribute("data-party-view", partyModeAvailable ? "available" : "unavailable");
      if (parties) {
        section.setAttribute("data-selected-parties", activePartyDefinitions()
          .map(function (definition) { return definition.id; }).join(","));
      } else {
        section.removeAttribute("data-selected-parties");
      }
    }

    // Whether every party is currently on. The toggle-all control reads as
    // "all of them are showing" rather than "I was the last thing pressed",
    // so it has to be derived from the selection and not remembered -- an
    // individual pill, or the isolate-one action below, changes the answer.
    function allPartiesSelected() {
      return Boolean(partyDefinitions && partyDefinitions.length) &&
        partyDefinitions.every(function (definition) {
          return Boolean(selectedParties[definition.id]);
        });
    }

    function setPartyButtons() {
      Object.keys(partyButtons).forEach(function (id) {
        var button = partyButtons[id];
        var active = Boolean(selectedParties[id]);
        // The name is set once, at construction, and left alone.
        button.setAttribute("aria-pressed", active ? "true" : "false");
        button.className = "election-timeseries__coalition election-timeseries__coalition-button" +
          " election-timeseries__party-button" + (active ? " is-active" : "");
      });
      if (partyAllButton) {
        var everyParty = allPartiesSelected();
        // Only the state changes. The accessible name stays "Alla partier":
        // a toggle that renames itself while also carrying aria-pressed is
        // announced as "D\u00f6lj alla partier, intryckt", which says the
        // opposite of what it means. The name comes from the visible text, so
        // it also matches what voice control has to say to reach it.
        partyAllButton.setAttribute("aria-pressed", everyParty ? "true" : "false");
        // The chip styling, not `__control`: that class has `border: 0`
        // because it is meant for buttons inside an already-bordered group,
        // and standalone it rendered as plain text beside the pills with no
        // sign it could be pressed. Safe to share the look now the button
        // lives outside the party group, which is what the queries address.
        partyAllButton.className = "election-timeseries__coalition" +
          " election-timeseries__party-all" + (everyParty ? " is-active" : "");
      }
    }

    // The direct-navigation action from "Opinionsl\u00e4get" asks for one
    // party's development, so it isolates that party rather than adding it to
    // whatever happened to be on. Toggling a pill afterwards works as usual.
    function selectTimeseriesParty(id, options) {
      if (!partyModeAvailable) return false;
      var match = partyDefinitions.filter(function (definition) { return definition.id === id; });
      if (!match.length) return false;
      partyDefinitions.forEach(function (definition) {
        selectedParties[definition.id] = definition.id === match[0].id;
      });
      setPartyButtons();
      if (!options || options.render !== false) renderChart();
      return true;
    }

    // Everything drawn per series that steps back when another series is
    // focused. Bands, medians and points dim through their series group, and
    // the polls through their own per-series group, so a focus change touches
    // a handful of nodes rather than every poll dot.
    var SERIES_FOCUS_TARGETS = ".election-timeseries__series-group, .election-timeseries__poll-group, " +
      "[data-endpoint-label], [data-endpoint-leader], .election-timeseries__result, " +
      "[data-crosshair-label], [data-inspection-marker]";

    function markSeriesFocus(root) {
      if (!root || !root.querySelectorAll) return;
      Array.prototype.forEach.call(root.querySelectorAll(SERIES_FOCUS_TARGETS), function (node) {
        var id = node.getAttribute("data-coalition") || node.getAttribute("data-result-series");
        node.classList.toggle("is-dimmed", focusedSeries !== null && id !== focusedSeries);
        node.classList.toggle("is-focused", focusedSeries !== null && id === focusedSeries);
      });
    }

    // SVG has no z-index: the focused series is moved to the end of its layer
    // so its line runs over the others, and the rest go back to drawing order.
    function raiseFocusedSeries(layer, selector, before) {
      if (!layer) return;
      var groups = Array.prototype.slice.call(layer.querySelectorAll(selector));
      groups.sort(function (left, right) {
        var leftFocused = left.getAttribute("data-coalition") === focusedSeries ? 1 : 0;
        var rightFocused = right.getAttribute("data-coalition") === focusedSeries ? 1 : 0;
        return leftFocused - rightFocused ||
          Number(left.getAttribute("data-series-order")) - Number(right.getAttribute("data-series-order"));
      });
      groups.forEach(function (group) { layer.insertBefore(group, before || null); });
    }

    function applySeriesFocus() {
      if (!svg) return;
      if (focusedSeries) svg.setAttribute("data-focused-series", focusedSeries);
      else svg.removeAttribute("data-focused-series");
      markSeriesFocus(svg);
      var seriesLayer = svg.querySelector(".election-timeseries__series");
      raiseFocusedSeries(seriesLayer, ".election-timeseries__series-group",
        seriesLayer && seriesLayer.querySelector("[data-endpoint-labels]"));
      raiseFocusedSeries(svg.querySelector(".election-timeseries__polls"), ".election-timeseries__poll-group", null);
      // The quiet phone readout shows only the focused series, so a change of
      // focus redraws it.
      if (svg.getAttribute("data-compact-quiet") === "true" && selectedPoint) renderSelection(selectedPoint);
    }

    // Only a series on screen, among at least two, can be brought forward:
    // with one series there is nothing to dim it against.
    function setSeriesFocus(id) {
      var active = activeDefinitions();
      if (id !== null && (active.length < 2 || !active.some(function (definition) {
        return definition.id === id;
      }))) id = null;
      if (id === focusedSeries) return;
      focusedSeries = id;
      applySeriesFocus();
    }

    function dateForEvent(event) {
      if (!event || !svg || !svg.getBoundingClientRect) return null;
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return null;
      var clientX = event.clientX;
      if (!Number.isFinite(clientX) && event.touches && event.touches.length) {
        clientX = event.touches[0].clientX;
      }
      if (!Number.isFinite(clientX) && event.changedTouches && event.changedTouches.length) {
        clientX = event.changedTouches[0].clientX;
      }
      if (!Number.isFinite(clientX)) return null;
      // SVG coordinates include the left plot margin.  Mapping the entire
      // element would make a pointer on the first plotted date resolve several
      // percent into the series.
      var svgX = (clientX - rect.left) * width / rect.width;
      var ratio = Math.max(0, Math.min(1, (svgX - plot.left) / plot.width));
      if (!activeDomain) return null;
      return activeDomain.minTime + (activeDomain.maxTime - activeDomain.minTime) * ratio;
    }

    function nearestPoint(time, direction) {
      var candidates = history.points.filter(function (point) {
        if (!pointInActiveDomain(point)) return false;
        return activeDefinitions().some(function (definition) {
          return point.groups && point.groups[definition.id] && point.groups[definition.id][selectedMetric];
        });
      });
      if (!candidates.length) return null;
      if (direction) {
        var ordered = candidates.slice().sort(function (a, b) { return a.time - b.time; });
        var current = selectedDate === null ? (direction > 0 ? -Infinity : Infinity) : selectedDate;
        var possible = ordered.filter(function (point) {
          return direction > 0 ? point.time > current : point.time < current;
        });
        return possible.length ? (direction > 0 ? possible[0] : possible[possible.length - 1])
          : (direction > 0 ? ordered[ordered.length - 1] : ordered[0]);
      }
      return candidates.reduce(function (best, point) {
        return !best || Math.abs(point.time - time) < Math.abs(best.time - time) ? point : best;
      }, null);
    }

    function defaultVisiblePoint() {
      var candidates = history.points.filter(function (point) {
        return pointInActiveDomain(point) && activeDefinitions().some(function (definition) {
          return point.groups && point.groups[definition.id] && point.groups[definition.id][selectedMetric];
        });
      }).sort(function (left, right) { return left.time - right.time; });
      if (!candidates.length) return null;
      var current = candidates.filter(function (point) {
        return point.provenance === "current_production";
      });
      return current.length ? current[current.length - 1] : candidates[candidates.length - 1];
    }

    function nearestDefinition(point) {
      var definitions = activeDefinitions();
      return definitions.filter(function (definition) {
        return point && point.groups && point.groups[definition.id] && point.groups[definition.id][selectedMetric];
      })[0] || null;
    }

    function seatMedianText(group) {
      var seats = group && group.seats;
      var median = seats && historyNumber(seats.p50);
      return median === null ? "—" : grouped(median) + NBSP + "mandat";
    }

    function seatRangeText(group, low, high) {
      var seats = group && group.seats;
      var lower = seats && historyNumber(seats[low]);
      var upper = seats && historyNumber(seats[high]);
      return lower !== null && upper !== null
        ? grouped(lower) + EN_DASH + grouped(upper) + NBSP + "mandat" : "—";
    }

    // The uncertainty a sighted reader takes off the bands, in words.
    //
    // The crosshair readout is one median per series and its labels sit inside
    // an aria-hidden layer, so without this the 50/90 % intervals -- the whole
    // point of the chart -- would be available to sighted readers only. It is
    // attached to each plotted point, where focus and browse mode both land on
    // it, rather than announced: the live region stays a short navigation
    // cue instead of reciting four numbers per series on every arrow press.
    function pointIntervalSummary(group) {
      var values = historyDisplayQuantiles(group, selectedMetric);
      if (!values || values.p50 === null) return "";
      var seats = selectedMetric === "seats";
      return "median " + (seats ? seatMedianText(group) : percent(values.p50, 1)) +
        ", 50 % intervall " + (seats ? seatRangeText(group, "p25", "p75")
          : percentRange(values.p25, values.p75, 1)) +
        ", 90 % intervall " + (seats ? seatRangeText(group, "p05", "p95")
          : percentRange(values.p05, values.p95, 1));
    }

    function forecastStatus(point) {
      if (!point) return "Välj en punkt i diagrammet för detaljer.";
      var descriptions = activeDefinitions().map(function (definition) {
        var group = point.groups && point.groups[definition.id];
        var values = historyDisplayQuantiles(group, selectedMetric);
        if (!values) return "";
        var median = selectedMetric === "seats" ? seatMedianText(group) : percent(values.p50, 1);
        return definition.label + ": vår simulering " + median;
      }).filter(function (value) { return value; });
      return (swedishDate(point.date) || point.date) + " · " + descriptions.join(", ") + ". " +
        historyProvenanceLabel(point.provenance) + ".";
    }

    // The crosshair readout sits in an aria-hidden layer, so these two
    // elements are the whole accessible surface for an inspected date. Both
    // are visually hidden; nothing is added under the chart.
    //
    // The status line is announced and stays short -- a navigation cue. The
    // readout is not announced and carries the full 50/90 % intervals, so a
    // reader who wants the numbers can go and get them without hearing four
    // per series on every arrow press.
    renderDetail = function (point) {
      if (liveStatus) {
        liveStatus.textContent = point
          ? forecastStatus(point) : "Välj en punkt i diagrammet för detaljer.";
      }
      if (!readout) return;
      if (!point) {
        readout.textContent = "";
        readout.removeAttribute("data-readout-date");
        return;
      }
      var rows = activeDefinitions().map(function (definition) {
        var summary = pointIntervalSummary(point.groups && point.groups[definition.id]);
        return summary
          ? "<dt>" + escapeHtml(definition.label) + "</dt><dd>" + escapeHtml(summary) + "</dd>"
          : "";
      }).filter(function (row) { return row; });
      readout.innerHTML = "<p>" + escapeHtml(swedishDate(point.date) || point.date) + " · " +
        escapeHtml(historyProvenanceLabel(point.provenance)) + "</p><dl>" + rows.join("") + "</dl>";
      readout.setAttribute("data-readout-date", point.date);
    };

    function clearSelection() {
      selectedDate = null;
      selectedPoint = null;
      pinnedSelection = false;
      svg.removeAttribute("data-selected-date");
      svg.removeAttribute("data-inspection-date");
      renderSelection(null);
      renderDetail(null);
    }

    clearTimeseriesSelection = clearSelection;

    // The chart may be wider than the text column. On a desktop the page
    // keeps the theme's sidebar gutter to the left of the column -- empty on
    // this page -- and more room outside #main on a wide screen, while the
    // party view packs eight series and four years into the column's 718px.
    // The frame grows into that room, evenly on both sides where it can,
    // never past a 16px margin from the viewport and never wider than
    // CHART_MAX_WIDTH, where a four-year line stops gaining legibility. The
    // controls and the notes stay on the text column.
    var CHART_MAX_WIDTH = 1160;
    function fitChartFrame() {
      if (!chartFrame || !section || !section.getBoundingClientRect) return;
      chartFrame.style.width = "";
      chartFrame.style.maxWidth = "";
      chartFrame.style.marginLeft = "";
      chartFrame.removeAttribute("data-breakout");
      if (window.matchMedia && window.matchMedia("(max-width: 46em)").matches) return;
      var column = section.getBoundingClientRect();
      var viewport = document.documentElement.clientWidth;
      if (!column.width || !viewport) return;
      var margin = 16;
      var leftRoom = Math.max(0, column.left - margin);
      var rightRoom = Math.max(0, viewport - margin - column.right);
      var extra = Math.max(0, Math.min(CHART_MAX_WIDTH, column.width + leftRoom + rightRoom) - column.width);
      if (extra < 24) return;
      var right = Math.min(rightRoom, extra / 2);
      var left = Math.min(leftRoom, extra - right);
      right = Math.min(rightRoom, extra - left);
      chartFrame.style.width = Math.floor(column.width + left + right) + "px";
      chartFrame.style.maxWidth = "none";
      chartFrame.style.marginLeft = -Math.floor(left) + "px";
      chartFrame.setAttribute("data-breakout", Math.floor(left) + "," + Math.floor(right));
    }

    function renderChart() {
      fitChartFrame();
      // Match the SVG coordinate width to the actual drawing area. On phones
      // this prevents a 600-unit drawing from being scaled into a narrow
      // column, which made labels small and left unused viewBox margins.
      compactChart = Boolean(window.matchMedia && window.matchMedia("(max-width: 46em)").matches);
      var measuredWidth = chartFrame && chartFrame.clientWidth;
      if (measuredWidth > 0) width = Math.max(320, Math.round(measuredWidth));
      // At least 55 % as tall as wide, within 560-660px: the extra width
      // spreads the years out, and the extra height is what the small
      // parties crowded together at the bottom need.
      height = compactChart ? 520 : Math.max(560, Math.min(660, Math.round(width * 0.55)));
      // The right gutter holds the current-value labels, sized to the longest
      // one. In party view they carry the party's abbreviation ("KD 6,3 %"),
      // because eight colours converging at the right edge cannot be told
      // apart by colour alone. On a phone a vote label drops its "%" -- the
      // axis carries it -- since every character there is plot width lost.
      var partyLabels = viewMode === "parties";
      var compactVoteLabel = compactChart && partyLabels && selectedMetric === "vote";
      var labelChars = (selectedMetric === "seats" ? 10 : (compactVoteLabel ? 4 : 6)) +
        (partyLabels ? 1 + activeDefinitions().reduce(function (longest, definition) {
          return Math.max(longest, String(definition.shortLabel || "").length);
        }, 0) : 0);
      var labelGutter = Math.max(compactChart ? 64 : 80,
        Math.ceil(17 + labelChars * (compactChart ? 13 : 12) * 0.62 + 6));
      plot = compactChart
        ? { left: 38, right: width - labelGutter, top: 16, bottom: height - 34 }
        : { left: 72, right: width - labelGutter, top: 16, bottom: height - 34 };
      plot.width = plot.right - plot.left;
      plot.height = plot.bottom - plot.top;
      // Keep an inspected date stable while the metric or visible coalitions
      // change. The detail panel is rebuilt from the newly active series below,
      // avoiding a distracting collapse-and-expand layout jump.
      var retainedDate = selectedDate;
      var retainedPinnedSelection = pinnedSelection;
      var definitions = activeDefinitions();
      activeDomain = activeTimeDomain();
      if (!activeDomain) return;
      section.setAttribute("data-time-range", activeDomain.range);
      section.setAttribute("data-range", activeDomain.range);
      section.setAttribute("data-time-range-start", activeDomain.minIso);
      section.setAttribute("data-time-range-end", activeDomain.maxIso);
      var minTime = activeDomain.minTime;
      var maxTime = activeDomain.maxTime;
      var visibleHistoryPoints = history.points.filter(pointInActiveDomain);
      var visiblePollPoints = history.polls
        ? history.polls.filter(pointInActiveDomain) : [];
      var span = activeDomain.maxTime - activeDomain.minTime;
      var xScale = function (time) {
        return plot.left + (time - activeDomain.minTime) / span * plot.width;
      };
      // Each certified result is drawn at its own date, and only when that
      // date is inside the window on screen: never to the right of the latest
      // published point.
      var resultGroups = chartResults.filter(function (result) {
        return result.electionTime >= activeDomain.minTime && result.electionTime <= activeDomain.maxTime;
      }).map(function (result) {
        return {
          result: result,
          marks: definitions.map(function (definition) {
            var mark = electionResultValue(result, definition, selectedMetric);
            return mark ? { definition: definition, value: mark.value, seats: mark.seats } : null;
          }).filter(Boolean)
        };
      }).filter(function (group) { return group.marks.length > 0; });
      var resultMarkValues = [];
      resultGroups.forEach(function (group) {
        group.marks.forEach(function (mark) { resultMarkValues.push(mark.value); });
      });
      var yDomain = historyValueDomain(history, selectedMetric, definitions, activeDomain,
        resultMarkValues, showUncertainty);
      var minValue = yDomain.min;
      var maxValue = yDomain.max;
      var yScale = function (value) {
        var parsed = historyNumber(value);
        if (parsed === null) return plot.bottom;
        // The guard exists only to avoid dividing by zero on a degenerate
        // domain. It must stay well below one percentage point: a party window
        // can legitimately be a single point wide, and clamping the divisor at
        // 1 would silently flatten it.
        return plot.bottom - (parsed - minValue) / Math.max(1e-6, maxValue - minValue) * plot.height;
      };
      svg.innerHTML = "";
      svg.setAttribute("viewBox", "0 0 " + width + " " + height);
      svg.setAttribute("data-metric", selectedMetric);
      svg.setAttribute("data-y-min", String(minValue));
      svg.setAttribute("data-y-max", String(maxValue));
      svg.setAttribute("data-y-domain", String(minValue) + "–" + String(maxValue));
      svg.setAttribute("data-y-domain-mode", viewMode === "parties"
        ? "adaptive-party-window"
        : (selectedMetric === "vote" && activeDomain.range === "short"
          ? "adaptive-short-window" : "published-history"));
      svg.setAttribute("data-view-mode", viewMode);
      svg.setAttribute("data-uncertainty", showUncertainty ? "shown" : "hidden");
      // On a phone, four or more series with all their bands and polls are a
      // single coloured smear in a 250px plot. At rest the chart shows the
      // medians with the 50 % bands; tapping a series brings back its 90 %
      // band and its polls, and the readout narrows to that series.
      var quietCompact = compactChart && definitions.length >= 4;
      svg.setAttribute("data-compact-quiet", quietCompact ? "true" : "false");
      if (uncertaintyButton) uncertaintyButton.setAttribute("aria-pressed", showUncertainty ? "true" : "false");
      svg.setAttribute("data-threshold-visible", yDomain.thresholdVisible ? "true" : "false");
      if (viewMode === "parties") {
        svg.setAttribute("data-selected-parties", activePartyDefinitions()
          .map(function (definition) { return definition.id; }).join(","));
      } else {
        svg.removeAttribute("data-selected-parties");
      }
      svg.setAttribute("data-dynamics-horizon-cap", String(HISTORY_DYNAMICS_CAP));
      svg.setAttribute("data-majority-rule", String(MAJORITY));
      svg.setAttribute("data-time-range", activeDomain.range);
      svg.setAttribute("data-range", activeDomain.range);
      svg.setAttribute("data-x-axis-min", activeDomain.minIso);
      svg.setAttribute("data-x-axis-max", activeDomain.maxIso);
      // Dates the chart drops for carrying only an archived prospective
      // forecast.  Named here so the omission is inspectable rather than
      // implicit in a wider-than-daily line segment.
      var omittedInView = (history.omittedDates || []).filter(function (date) {
        var time = Date.parse(date + "T00:00:00Z");
        return !isNaN(time) && time >= activeDomain.minTime && time <= activeDomain.maxTime;
      });
      svg.setAttribute("data-omitted-dates", omittedInView.join(" "));
      svg.setAttribute("data-omitted-date-count", String(omittedInView.length));
      svg.appendChild(svgNode("title", { id: "election-timeseries-title" },
        "Vägen till valdagen, " + historyMetricLabel(selectedMetric)));
      var cycleBridgeInView = historyCycleBridges(visibleHistoryPoints, history.omittedDates).length > 0;
      svg.appendChild(svgNode("desc", { id: "election-timeseries-description" },
        (showUncertainty
          ? "Vår simulering med median och 50- samt 90-procentiga prognosintervall från "
          : "Vår simulering med median från ") +
        (swedishDate(activeDomain.minIso) || activeDomain.minIso) + " till " +
        (swedishDate(activeDomain.maxIso) || activeDomain.maxIso) +
        ". Skalan är anpassad efter de valda serierna." +
        (viewMode === "parties" && activeDefinitions().length
          ? " Visar " + activeDefinitions()[0].label + "." : "") +
        (selectedMetric === "vote" ? " Enskilda mätningar visas som jämförelse." : "") +
        (cycleBridgeInView ? " Den streckade bryggan vid valcykelns gräns förenar bara medianen vid två intilliggande observerade datum; prognosintervallen förblir åtskilda. Den nya prognosen gäller valdagen " + history.electionDate.slice(0, 4) + "." : "")));

      var plotDefs = svgNode("defs");
      var plotClip = svgNode("clipPath", { id: "election-timeseries-plot-clip" });
      plotClip.appendChild(svgNode("rect", {
        x: plot.left, y: plot.top, width: plot.width, height: plot.height
      }));
      plotDefs.appendChild(plotClip);
      svg.appendChild(plotDefs);

      var background = svgNode("g", { class: "election-timeseries__background", "aria-hidden": "true" });
      // The tick ladder belongs to the domain that produced it, so a 0.6 pp
      // party window and a 60 pp coalition span are both readable without the
      // renderer keeping its own second copy of the rule.
      var yStep = yDomain.step;
      var yDigits = yDomain.digits;
      for (var yValue = minValue; yValue <= maxValue + 0.001; yValue += yStep) {
        var y = yScale(yValue);
        background.appendChild(svgNode("line", {
          x1: plot.left, y1: y, x2: plot.right, y2: y,
          class: "election-timeseries__grid-line"
        }));
        background.appendChild(svgNode("text", {
          x: plot.left - 10, y: y + 4, "text-anchor": "end", class: "election-timeseries__axis-label",
          "data-y-tick": String(yValue)
        }, format(yValue, yDigits) + "%"));
      }
      background.appendChild(svgNode("line", {
        x1: plot.left, y1: plot.bottom, x2: plot.right, y2: plot.bottom,
        class: "election-timeseries__axis-line"
      }));
      var thresholdLabel = null;
      if (viewMode === "parties" && selectedMetric === "vote" && yDomain.thresholdVisible) {
        // Drawn only when it already falls inside what the data put on screen.
        // The scale is never stretched to reach it: for a party at 30 % the
        // line carries no information and its absence is the honest state.
        var thresholdPct = history.partyView ? history.partyView.thresholdPct : NATIONAL_THRESHOLD_PCT;
        var thresholdY = yScale(thresholdPct);
        background.appendChild(svgNode("line", {
          x1: plot.left, y1: thresholdY, x2: plot.right, y2: thresholdY,
          class: "election-timeseries__threshold", "data-national-threshold": String(thresholdPct),
          "data-threshold-line": "true"
        }));
        // The line runs under the series, but its label is drawn above them
        // with a knockout halo: the small parties live right at 4 %, so any
        // spot along the line is crossed by somebody's ribbon. The left end
        // keeps it clear of the current-value dots at the right edge.
        thresholdLabel = svgNode("text", {
          x: plot.left + 6, y: thresholdY - 6, "text-anchor": "start",
          class: "election-timeseries__threshold-label", "data-threshold-label": "true",
          "aria-hidden": "true"
        }, history.partyView ? history.partyView.thresholdLabel : "4\u00a0%-sp\u00e4rr");
      }
      // The 175-seat rule is a question about a government, not about a party:
      // no single party is going to hold a majority, and drawing the line
      // invites reading a party's distance from one as meaningful. Coalition
      // mode keeps it exactly as before; "Regeringsalternativ" and the builder
      // are where the majority question belongs for a party combination.
      if (selectedMetric === "seats" && viewMode !== "parties") {
        var majorityShare = 100 * MAJORITY / CHAMBER;
        var majorityY = yScale(majorityShare);
        background.appendChild(svgNode("line", {
          x1: plot.left, y1: majorityY, x2: plot.right, y2: majorityY,
          class: "election-timeseries__majority", "data-majority": String(MAJORITY),
          "data-majority-percent": majorityShare.toFixed(4)
        }));
        background.appendChild(svgNode("text", {
          x: plot.right - 4, y: majorityY - 6, "text-anchor": "end",
          class: "election-timeseries__majority-label"
        }, "175 mandat"));
      }
      var dateTicks = historyAxisTicks(minTime, maxTime);
      // A label pinned to an end of the axis is aligned inwards so it stays
      // inside the plot; every other label is centred on its own tick.
      var tickAnchor = function (tick) {
        return tick.time === minTime ? "start" : (tick.time === maxTime ? "end" : "middle");
      };
      // The first year label is pinned to the window's start, so when that
      // start falls late in a year ("2022" for an axis from the September
      // election) it runs into the next year's label. Measured in pixels,
      // since how close is too close depends on the chart's width. A dated
      // short window has exactly two labels, one at each end, and both are
      // load-bearing. On a narrow phone later years can collide with each
      // other too, so past that a label that would overlap the one before it
      // is left off; its tick stays.
      if (dateTicks.length > 1 && !dateTicks[0].dated) {
        var tickCharWidth = (compactChart ? 13 : 12) * 0.62;
        var tickExtent = function (tick, anchor) {
          anchor = anchor || tickAnchor(tick);
          var x = xScale(tick.time);
          var labelWidth = tick.label.length * tickCharWidth;
          if (anchor === "start") return [x, x + labelWidth];
          if (anchor === "end") return [x - labelWidth, x];
          return [x - labelWidth / 2, x + labelWidth / 2];
        };
        if (tickExtent(dateTicks[1])[0] - tickExtent(dateTicks[0])[1] < 12) {
          dateTicks.shift();
        }
        var lastRight = -Infinity;
        dateTicks.forEach(function (tick) {
          var extent = tickExtent(tick);
          tick.labelHidden = extent[0] - lastRight < 12;
          if (!tick.labelHidden) lastRight = extent[1];
        });
      }
      dateTicks.forEach(function (tick) {
        var x = xScale(tick.time);
        background.appendChild(svgNode("line", {
          x1: x, y1: plot.bottom, x2: x, y2: plot.bottom + 6,
          class: "election-timeseries__axis-line"
        }));
        if (tick.labelHidden) return;
        background.appendChild(svgNode("text", {
          x: x, y: plot.bottom + 24, "text-anchor": tickAnchor(tick),
          class: "election-timeseries__axis-label", "data-date": tick.iso
        }, tick.label));
      });
      svg.appendChild(background);

      var seriesLayer = svgNode("g", {
        class: "election-timeseries__series", "aria-label": "Prognosserier", "pointer-events": "none"
      });
      var endpointLabels = [];
      // The current-value labels live in their own group so the hover readout
      // can take the gutter over. Both print medians, and near the right-hand
      // edge -- where the latest forecast is, and where a reader is most
      // likely to hover -- the two sets would otherwise sit side by side and
      // read as one crowded column of unexplained numbers.
      var endpointLayer = svgNode("g", { "data-endpoint-labels": "true" });
      // A mark per forecast and per poll is cheap over one election cycle.
      // Over every cycle since 2006 it is some 26,000 SVG nodes in the party
      // view, and the browser restyles and repaints all of them on every
      // pointer move. Past a budget the marks the eye cannot tell apart are
      // drawn more cheaply, with nothing on screen changing: the interior
      // forecast points are invisible outside the 30-day window anyway (hover
      // and keyboard go through the plot's hit target, and the readout reads
      // the point itself), and each party's poll dots become a few paths
      // instead of one node per poll.
      var thinForecastPoints = activeDomain.range !== "short" &&
        visibleHistoryPoints.length * definitions.length > HISTORY_POINT_BUDGET;
      var mergePolls = selectedMetric === "vote" &&
        visiblePollPoints.length * definitions.length > HISTORY_POLL_BUDGET;
      svg.setAttribute("data-forecast-points", thinForecastPoints ? "endpoints" : "every");
      svg.setAttribute("data-poll-marks", mergePolls ? "merged" : "every");
      definitions.forEach(function (definition, seriesOrder) {
        var validPoints = visibleHistoryPoints.filter(function (point) {
          return point.groups && point.groups[definition.id] && point.groups[definition.id][selectedMetric];
        });
        if (!validPoints.length) return;
        // The continuous line and bands answer "what would the CURRENT model
        // have forecast through time".  A prospective_archived point answers a
        // different question -- "what was actually published that day", under
        // whatever model was current then -- so it is never a vertex of this
        // curve.  Those points are filtered out of the chart entirely in
        // normalizeHistoryPayload; the payload still carries them.
        var curvePoints = validPoints;
        if (!curvePoints.length) return;
        // The curve is only continuous where the days it spans are.  Where a
        // date was dropped for carrying nothing but an archived prospective
        // forecast, the line and both bands stop and restart: the alternative
        // is a segment at double daily width that reads as an ordinary step
        // and quietly asserts a reconstructed value for a day that has none.
        var curveSegments = historyCurveSegments(curvePoints, history.omittedDates);
        var segmentGaps = curveSegments.length - 1;
        var group = svgNode("g", {
          class: "election-timeseries__series-group" + (definition.defaultOn ? " is-primary" : ""),
          "data-coalition": definition.id,
          "data-coalition-label": definition.label,
          "data-series-order": String(seriesOrder),
          "data-color": definition.color,
          "data-curve-segments": String(curveSegments.length),
          "data-curve-breaks": String(segmentGaps),
          "data-provenance": curvePoints[curvePoints.length - 1].provenance
        });
        var ninety = historySegmentedPath(curveSegments, selectedMetric, definition.id, xScale, yScale, "p95", "p05");
        var fifty = historySegmentedPath(curveSegments, selectedMetric, definition.id, xScale, yScale, "p75", "p25");
        if (ninety && showUncertainty) group.appendChild(svgNode("path", {
          class: "election-timeseries__band election-timeseries__band--90 election-timeseries__band-p90",
          d: ninety, fill: definition.color, "data-coalition": definition.id, "data-quantile": "p05-p95",
          "data-timeseries-band": "90", "data-interval": "90"
        }));
        if (fifty && showUncertainty) group.appendChild(svgNode("path", {
          class: "election-timeseries__band election-timeseries__band--50 election-timeseries__band-p50",
          d: fifty, fill: definition.color, "data-coalition": definition.id, "data-quantile": "p25-p75",
          "data-timeseries-band": "50", "data-interval": "50"
        }));
        var medianPath = historySegmentedPath(curveSegments, selectedMetric, definition.id, xScale, yScale, "p50", "p50");
        if (medianPath) group.appendChild(svgNode("path", {
          class: "election-timeseries__line election-timeseries__median", d: medianPath, stroke: definition.color,
          "data-coalition": definition.id, "data-quantile": "p50"
        }));
        var cycleBridges = historyCycleBridges(curvePoints, history.omittedDates);
        cycleBridges.forEach(function (bridge) {
          var before = bridge.previous.groups && bridge.previous.groups[definition.id];
          var after = bridge.current.groups && bridge.current.groups[definition.id];
          var beforeMedian = historyMetricValue(before, selectedMetric, "p50");
          var afterMedian = historyMetricValue(after, selectedMetric, "p50");
          if (beforeMedian === null || afterMedian === null) return;
          group.appendChild(svgNode("path", {
            class: "election-timeseries__cycle-bridge",
            d: "M" + xScale(bridge.previous.time).toFixed(2) + "," + yScale(beforeMedian).toFixed(2) +
              "L" + xScale(bridge.current.time).toFixed(2) + "," + yScale(afterMedian).toFixed(2),
            stroke: definition.color,
            "data-cycle-bridge": "true", "data-from-date": bridge.previous.date,
            "data-to-date": bridge.current.date, "data-from-cycle": bridge.previous.cycle,
            "data-to-cycle": bridge.current.cycle, "data-median-only": "true"
          }));
        });
        var currentPoints = curvePoints.filter(function (point) {
          return point.provenance === "current_production";
        });
        var latest = currentPoints.length ? currentPoints[currentPoints.length - 1] : curvePoints[curvePoints.length - 1];
        curvePoints.forEach(function (point) {
          // The last published forecast before each election stays a mark of
          // its own: one per series, and a keyboard stop worth having.
          if (thinForecastPoints && point !== latest && point.provenance !== "final_production") return;
          var rawPointValues = point.groups[definition.id][selectedMetric];
          var pointValues = historyDisplayQuantiles(point.groups[definition.id], selectedMetric);
          var current = point === latest;
          var pointCircle = svgNode("circle", {
            class: "election-timeseries__forecast-point"
              + (current ? " election-timeseries__current" : ""),
            cx: xScale(point.time), cy: yScale(pointValues.p50), r: current ? 5 : 2.7,
            fill: definition.color, "data-coalition": definition.id, "data-date": point.date,
            "data-provenance": point.provenance,
            "data-metric": selectedMetric, "data-p05": pointValues.p05,
            "data-p25": pointValues.p25, "data-p50": pointValues.p50,
            "data-p75": pointValues.p75, "data-p95": pointValues.p95,
            "data-quantiles": JSON.stringify(pointValues),
            "data-seat-quantiles": selectedMetric === "seats" ? JSON.stringify(rawPointValues) : "",
            "data-raw-p05": selectedMetric === "seats" ? rawPointValues.p05 : "",
            "data-raw-p25": selectedMetric === "seats" ? rawPointValues.p25 : "",
            "data-raw-p50": selectedMetric === "seats" ? rawPointValues.p50 : "",
            "data-raw-p75": selectedMetric === "seats" ? rawPointValues.p75 : "",
            "data-raw-p95": selectedMetric === "seats" ? rawPointValues.p95 : "",
            "data-current": current ? "true" : "false", "data-forecast-point": "true",
            "pointer-events": "all", tabindex: "0", role: "img",
            "aria-label": definition.label + ", " + (swedishDate(point.date) || point.date) +
              ": " + pointIntervalSummary(point.groups[definition.id])
          });
          if (pointCircle.addEventListener) {
            pointCircle.addEventListener("mouseenter", function (event) { chooseForecast(point, false, event); });
            pointCircle.addEventListener("focus", function (event) {
              setSeriesFocus(definition.id);
              chooseForecast(point, false, event);
            });
            pointCircle.addEventListener("mouseleave", hideInspection);
            pointCircle.addEventListener("blur", function () {
              setSeriesFocus(null);
              hideInspection();
            });
            pointCircle.addEventListener("click", function (event) { chooseForecast(point, false, event); });
            pointCircle.addEventListener("keydown", function (event) {
              if (event && (event.key === "Enter" || event.key === " ")) {
                if (event.preventDefault) event.preventDefault();
                chooseForecast(point, false, event);
              } else if (event && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
                if (event.preventDefault) event.preventDefault();
                chooseForecast(nearestPoint(point.time, event.key === "ArrowRight" ? 1 : -1), false, event);
              }
            });
          }
          group.appendChild(pointCircle);
          if (current && pointValues.p50 !== null) {
            // The current-value label belongs to the last certified point, in
            // the right-hand gutter the plot reserves for it.
            endpointLabels.push({
              definition: definition,
              value: pointValues.p50,
              text: selectedMetric === "seats" ? seatMedianText(point.groups[definition.id]) : percent(pointValues.p50, 1),
              shownText: selectedMetric === "seats" ? seatMedianText(point.groups[definition.id])
                : (compactVoteLabel ? format(pointValues.p50, 1) : percent(pointValues.p50, 1)),
              dotX: xScale(point.time),
              dotY: yScale(pointValues.p50),
              y: yScale(pointValues.p50)
            });
          }
        });
        seriesLayer.appendChild(group);
      });

      // Endpoint values are deliberately the only numeric labels on the
      // series.  They are nudged apart so the latest values stay legible when
      // several series converge, and a label that had to move is tied back to
      // its own dot by a leader in the series colour -- otherwise a column of
      // five numbers beside five touching dots cannot be matched up.
      var endpointGap = compactChart ? 17 : 16;
      historyDodgeLabels(endpointLabels, endpointGap, plot.top + 8, plot.bottom - 3);
      endpointLabels.forEach(function (label) {
        var labelX = label.dotX + 17;
        if (Math.abs(label.y - label.dotY) > 2) {
          endpointLayer.appendChild(svgNode("path", {
            class: "election-timeseries__endpoint-leader",
            d: "M" + (label.dotX + 7).toFixed(2) + "," + label.dotY.toFixed(2) +
              "L" + (labelX - 3).toFixed(2) + "," + label.y.toFixed(2),
            stroke: label.definition.color, "data-endpoint-leader": "true",
            "data-coalition": label.definition.id, "aria-hidden": "true"
          }));
        }
        var text = svgNode("text", {
          x: labelX, y: label.y + 4, "text-anchor": "start",
          class: "election-timeseries__endpoint-label",
          "data-endpoint-label": "true",
          "data-coalition": label.definition.id, "data-value": label.value,
          "data-label-value": label.text,
          // The series layer ignores the pointer; its labels are the one
          // part of it a reader can point at to bring a series forward.
          "pointer-events": "all"
        });
        text.addEventListener("mouseenter", function () { setSeriesFocus(label.definition.id); });
        text.addEventListener("mouseleave", function () { setSeriesFocus(null); });
        if (viewMode === "parties") {
          text.appendChild(svgNode("tspan", {
            class: "election-timeseries__endpoint-party", fill: label.definition.color
          }, label.definition.shortLabel || label.definition.label));
          text.appendChild(svgNode("tspan", {}, "\u00a0" + label.shownText));
        } else {
          text.textContent = label.text;
        }
        endpointLayer.appendChild(text);
      });
      seriesLayer.appendChild(endpointLayer);
      svg.appendChild(seriesLayer);

      if (selectedMetric === "vote" && visiblePollPoints.length) {
        var scatterLayer = svgNode("g", {
          class: "election-timeseries__polls", "aria-hidden": "true",
          "clip-path": "url(#election-timeseries-plot-clip)", "pointer-events": "none"
        });
        definitions.forEach(function (definition, seriesOrder) {
          var pollGroup = svgNode("g", {
            class: "election-timeseries__poll-group", "data-coalition": definition.id,
            "data-series-order": String(seriesOrder)
          });
          scatterLayer.appendChild(pollGroup);
          if (mergePolls) {
            // Dots are dealt round-robin into a few paths. One path fills
            // overlapping dots once, so a single path would lose how polls
            // pile up; neighbouring polls land in different paths, so up to
            // HISTORY_POLL_LAYERS overlapping dots still darken as before.
            var radius = compactChart ? 3.2 : 3.5;
            var layers = [];
            var counts = [];
            var drawn = 0;
            visiblePollPoints.forEach(function (poll) {
              var pollValue = poll.values && historyNumber(poll.values[definition.id]);
              if (pollValue === null) return;
              var layer = drawn % HISTORY_POLL_LAYERS;
              var cx = xScale(poll.time);
              var cy = yScale(pollValue);
              layers[layer] = (layers[layer] || "") + "M" + (cx - radius).toFixed(1) + "," + cy.toFixed(1) +
                "a" + radius + "," + radius + " 0 1,0 " + (2 * radius) + ",0" +
                "a" + radius + "," + radius + " 0 1,0 " + (-2 * radius) + ",0";
              counts[layer] = (counts[layer] || 0) + 1;
              drawn += 1;
            });
            pollGroup.setAttribute("data-poll-count", String(drawn));
            layers.forEach(function (d, layer) {
              pollGroup.appendChild(svgNode("path", {
                class: "election-timeseries__poll election-timeseries__poll--merged", d: d,
                fill: definition.color, "data-poll-layer": String(layer),
                "data-poll-count": String(counts[layer]), "data-coalition": definition.id
              }));
            });
            return;
          }
          visiblePollPoints.forEach(function (poll) {
            var pollValue = poll.values && historyNumber(poll.values[definition.id]);
            if (pollValue === null) return;
            pollGroup.appendChild(svgNode("circle", {
              class: "election-timeseries__poll", cx: xScale(poll.time), cy: yScale(pollValue),
              r: compactChart ? 3.2 : 3.5, fill: definition.color,
              "data-poll-point": "true", "data-poll": "true",
              "data-coalition": definition.id, "data-date": poll.date,
              "data-company": poll.company, "data-value": pollValue
            }));
          });
        });
        svg.appendChild(scatterLayer);
      }

      if (thresholdLabel) svg.appendChild(thresholdLabel);

      var resultKey = byId("election-timeseries-key-result");
      if (resultKey) resultKey.hidden = !resultGroups.length;
      // The latest result on screen, as a single election chart always had,
      // and beside it every result on screen.
      var latestResultGroup = resultGroups.length ? resultGroups[resultGroups.length - 1] : null;
      svg.setAttribute("data-election-result", latestResultGroup ? latestResultGroup.result.electionDate : "");
      svg.setAttribute("data-election-results", resultGroups.map(function (group) {
        return group.result.electionDate;
      }).join(" "));
      if (resultGroups.length) {
        // With several elections on screen each is labelled by its year; the
        // full date is in every diamond's own label.
        var severalResults = resultGroups.length > 1;
        setText("election-timeseries-key-result-label", severalResults ? "Valresultat"
          : "Valresultat " + (swedishDate(latestResultGroup.result.electionDate) || latestResultGroup.result.electionDate));
        var diamond = compactChart ? 7.5 : 6.5;
        // Election labels sit beside their lines, and on a narrow chart two
        // neighbouring ones can run into each other. Working back from the
        // latest, a label that would overlap the one after it is left off;
        // its line, diamonds and the year on the axis remain.
        var electionLabelChar = 12 * 0.62;
        var nextLabelLeft = Infinity;
        var electionLabelShown = {};
        resultGroups.slice().reverse().forEach(function (group) {
          var result = group.result;
          var x = xScale(result.electionTime);
          var text = "Valet " + (severalResults ? result.year : (swedishDate(result.electionDate) || result.electionDate));
          var labelWidth = text.length * electionLabelChar;
          var left = x - plot.left > 140 ? x - 6 - labelWidth : x + 6;
          var right = left + labelWidth;
          electionLabelShown[result.electionDate] = nextLabelLeft - right >= 8;
          if (electionLabelShown[result.electionDate]) nextLabelLeft = left;
        });
        resultGroups.forEach(function (group) {
          var result = group.result;
          var resultX = xScale(result.electionTime);
          var resultDay = swedishDate(result.electionDate) || result.electionDate;
          var resultLayer = svgNode("g", {
            class: "election-timeseries__results", "data-election-result-layer": "true",
            "data-election-date": result.electionDate,
            "aria-label": "Valresultatet " + resultDay
          });
          resultLayer.appendChild(svgNode("line", {
            x1: resultX, y1: plot.top, x2: resultX, y2: plot.bottom,
            class: "election-timeseries__election-line", "data-election-line": result.electionDate,
            "aria-hidden": "true"
          }));
          var labelLeft = resultX - plot.left > 140;
          if (electionLabelShown[result.electionDate]) resultLayer.appendChild(svgNode("text", {
            x: resultX + (labelLeft ? -6 : 6), y: plot.top + 12, "text-anchor": labelLeft ? "end" : "start",
            class: "election-timeseries__election-label", "aria-hidden": "true"
          }, "Valet " + (severalResults ? result.year : resultDay)));
          group.marks.forEach(function (mark) {
            var y = yScale(mark.value);
            var text = mark.definition.label + ", valresultat " + resultDay + ": " +
              (selectedMetric === "seats"
                ? mark.seats + " mandat (" + percent(mark.value, 1) + " av mandaten)"
                : percent(mark.value, 1) + (mark.definition.kind === "party" ? "" : " av de \u00e5tta riksdagspartiernas r\u00f6ster"));
            var node = svgNode("path", {
              class: "election-timeseries__result",
              d: "M" + resultX + "," + (y - diamond) + "L" + (resultX + diamond) + "," + y +
                "L" + resultX + "," + (y + diamond) + "L" + (resultX - diamond) + "," + y + "Z",
              fill: mark.definition.color, "data-result-series": mark.definition.id,
              "data-result-value": mark.value.toFixed(4), "data-result-seats": String(mark.seats),
              "data-metric": selectedMetric, role: "img", "aria-label": text
            });
            node.appendChild(svgNode("title", {}, text));
            resultLayer.appendChild(node);
          });
          svg.appendChild(resultLayer);
        });
      }

      var selectionLayer = svgNode("g", {
        class: "election-timeseries__selection", "aria-hidden": "true", "pointer-events": "none"
      });
      // Hovering a date is answered on the chart itself: the crosshair, a dot
      // per visible series, and that series' median printed beside it. The
      // intervals stay readable as the bands the dot sits inside, so the
      // readout is one number per series rather than a table underneath.
      renderSelection = function (point) {
        selectionLayer.innerHTML = "";
        // One set of medians on screen at a time.
        endpointLayer.setAttribute("display", point ? "none" : "inline");
        if (!point) {
          svg.removeAttribute("data-selected-date");
          svg.removeAttribute("data-inspection-date");
          return;
        }
        var iso = point.date;
        var x = xScale(point.time);
        selectionLayer.appendChild(svgNode("line", {
          x1: x, y1: plot.top, x2: x, y2: plot.bottom,
          class: "election-timeseries__crosshair", "data-timeseries-crosshair": "true",
          "data-date": iso
        }));
        // Labels go in whichever direction has room. Near the right-hand edge
        // -- which is where the current forecast is, and the most likely place
        // to hover -- they flip to the left of the line instead of running off
        // the frame.
        var labelGap = compactChart ? 11 : 9;
        var labelRoom = compactChart ? 96 : 104;
        var flip = x + labelRoom > plot.right;
        var readouts = [];
        var soloSeries = quietCompact ? focusedSeries : null;
        definitions.forEach(function (definition) {
          if (soloSeries !== null && definition.id !== soloSeries) return;
          var group = point.groups && point.groups[definition.id];
          var values = historyDisplayQuantiles(group, selectedMetric);
          if (!values || values.p50 === null) return;
          selectionLayer.appendChild(svgNode("circle", {
            cx: x, cy: yScale(values.p50), r: 5.5,
            class: "election-timeseries__inspection-point election-timeseries__selected-point",
            fill: definition.color, stroke: "#fff", "data-inspection-marker": "true",
            "data-marker": "selected-date", "data-coalition": definition.id,
            "data-date": iso, "data-value": values.p50,
            "aria-label": definition.label + ", " + (swedishDate(iso) || iso) +
              ": markerad median " + percent(values.p50, 1)
          }));
          readouts.push({
            definition: definition,
            y: yScale(values.p50),
            value: values.p50,
            text: definition.shortLabel + NBSP +
              (selectedMetric === "seats"
                ? seatMedianText(group) : percent(values.p50, 1))
          });
        });
        // Eight parties can converge to within a pixel of each other. Sort and
        // nudge apart, the same rule the endpoint labels use, so a crowded
        // date still reads as eight separate numbers.
        historyDodgeLabels(readouts, compactChart ? 16 : 15, plot.top + 8, plot.bottom - 3);
        readouts.forEach(function (readout) {
          selectionLayer.appendChild(svgNode("text", {
            x: flip ? x - labelGap : x + labelGap, y: readout.y + 4,
            "text-anchor": flip ? "end" : "start",
            class: "election-timeseries__crosshair-label",
            fill: readout.definition.color, "data-crosshair-label": "true",
            "data-coalition": readout.definition.id, "data-date": iso,
            "data-value": readout.value, "data-label-value": readout.text
          }, readout.text));
        });
        markSeriesFocus(selectionLayer);
        svg.setAttribute("data-selected-date", iso);
        svg.setAttribute("data-inspection-date", iso);
      };
      svg.appendChild(selectionLayer);

      var retainedPoint = retainedDate === null ? null :
        (pointInActiveDomain({ time: retainedDate }) ? nearestPoint(retainedDate) : defaultVisiblePoint());
      if (retainedPoint) {
        selectedDate = retainedPoint.time;
        selectedPoint = retainedPoint;
        pinnedSelection = retainedPinnedSelection;
        renderSelection(retainedPoint);
        renderDetail(retainedPoint);
      } else {
        selectedDate = null;
        selectedPoint = null;
        pinnedSelection = false;
        renderSelection(null);
        renderDetail(null);
      }

      var hitRight = xScale(maxTime);
      var hit = svgNode("rect", {
        class: "election-timeseries__hit", x: plot.left, y: plot.top,
        width: Math.max(0, hitRight - plot.left), height: plot.height, tabindex: "0", role: "button",
        "aria-label": "Välj datum i prognosdiagrammet"
      });
      // The series whose median at the hovered date is nearest the pointer,
      // if any is within reach. Nearest median rather than "inside a band":
      // the bands of neighbouring parties overlap, the medians do not.
      function seriesForEvent(event, point) {
        var rect = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
        var clientY = event && event.clientY;
        if (!Number.isFinite(clientY) && event && event.touches && event.touches.length) {
          clientY = event.touches[0].clientY;
        }
        if (!point || !rect || !rect.height || !Number.isFinite(clientY)) return null;
        var svgY = (clientY - rect.top) * height / rect.height;
        var reach = compactChart ? 28 : 22;
        var nearest = null;
        definitions.forEach(function (definition) {
          var values = historyDisplayQuantiles(point.groups && point.groups[definition.id], selectedMetric);
          if (!values || values.p50 === null) return;
          var distance = Math.abs(yScale(values.p50) - svgY);
          if (distance <= reach && (!nearest || distance < nearest.distance)) {
            nearest = { id: definition.id, distance: distance };
          }
        });
        return nearest ? nearest.id : null;
      }
      function chooseByEvent(event, persistent) {
        var time = dateForEvent(event);
        var point = nearestPoint(time === null ? maxTime : Math.min(maxTime, time));
        setSeriesFocus(seriesForEvent(event, point));
        chooseForecast(point, persistent, event);
      }
      if (hit.addEventListener) {
        hit.addEventListener("mouseenter", function (event) { chooseByEvent(event, false); });
        hit.addEventListener("mousemove", function (event) { chooseByEvent(event, false); });
        hit.addEventListener("mouseleave", function () {
          setSeriesFocus(null);
          hideInspection();
        });
        hit.addEventListener("click", function (event) { chooseByEvent(event, false); });
        hit.addEventListener("touchstart", function (event) {
          chooseByEvent(event, true);
        }, { passive: false });
        // Holding and dragging scrubs the readout through time. The series
        // picked where the finger came down stays focused for the whole
        // drag, so sliding along a party's line reads that party's values
        // rather than whichever line the finger happens to drift near.
        hit.addEventListener("touchmove", function (event) {
          var time = dateForEvent(event);
          if (time === null) return;
          chooseForecast(nearestPoint(Math.min(maxTime, time)), true, event);
        }, { passive: false });
      }
      svg.appendChild(hit);
      // A re-render (a toggle, a resize) keeps the focused series if it is
      // still on screen.
      var keptFocus = focusedSeries;
      focusedSeries = null;
      setSeriesFocus(keptFocus);
      keyboardSelect = function (event) {
        // Point circles own their Enter/Arrow interaction.  This handler is
        // for the SVG and the plot hit target, which are the keyboard entry
        // points for users who do not tab through every historical mark.
        if (event && event.target !== svg && event.target !== hit) return;
        if (event && (event.key === "Enter" || event.key === " ")) {
          if (event.preventDefault) event.preventDefault();
          chooseForecast(nearestPoint(maxTime), false, event);
        } else if (event && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          if (event.preventDefault) event.preventDefault();
          chooseForecast(nearestPoint(selectedDate === null ? maxTime : selectedDate,
            event.key === "ArrowRight" ? 1 : -1), false, event);
        }
      };
      if (!svg.__timeseriesKeyboardBound) {
        svg.addEventListener("keydown", function (event) { keyboardSelect(event); });
        svg.__timeseriesKeyboardBound = true;
      }
      setModeButtons();
    }

    function chooseForecast(point, persistent, event) {
      if (!point) return;
      selectedDate = point.time;
      selectedPoint = point;
      // Only a touch selection is pinned. Mouse movement and keyboard
      // inspection always remain live, including immediately after a click.
      pinnedSelection = Boolean(persistent);
      renderSelection(point);
      renderDetail(point);
      // A touch that starts while the page is still scrolling arrives with
      // cancelable=false; cancelling it then only logs an intervention.
      if (event && event.preventDefault && persistent && event.cancelable !== false) event.preventDefault();
    }

    function hideInspection() {
      if (pinnedSelection && selectedPoint) {
        renderSelection(selectedPoint);
        renderDetail(selectedPoint);
        return;
      }
      selectedDate = null;
      selectedPoint = null;
      renderSelection(null);
      renderDetail(null);
    }

    if (coalitionHost) {
      coalitionHost.innerHTML = "";
      history.definitions.forEach(function (definition) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "election-timeseries__coalition election-timeseries__coalition-button";
        button.setAttribute("data-coalition", definition.id);
        // No aria-label. The visible label is the accessible name, and
        // aria-pressed carries the state: a toggle that renames itself to
        // "Dölj V + MP + S + C" while also reporting itself pressed is
        // announced as "hide this, pressed", which contradicts itself.
        button.setAttribute("aria-pressed", selected[definition.id] ? "true" : "false");
        button.innerHTML = "<span class=\"election-timeseries__coalition-swatch\" style=\"background:" +
          definition.color + "\" aria-hidden=\"true\"></span><span class=\"election-timeseries__coalition-label\">" +
          escapeHtml(definition.label) + "</span>";
        button.addEventListener("click", function () {
          selected[definition.id] = !selected[definition.id];
          button.setAttribute("aria-pressed", selected[definition.id] ? "true" : "false");
          renderChart();
        });
        button.addEventListener("mouseenter", function () { setSeriesFocus(definition.id); });
        button.addEventListener("mouseleave", function () { setSeriesFocus(null); });
        button.addEventListener("focus", function () { setSeriesFocus(definition.id); });
        button.addEventListener("blur", function () { setSeriesFocus(null); });
        coalitionHost.appendChild(button);
      });
    }
    if (partyHost && partyModeAvailable) {
      partyHost.innerHTML = "";
      partyButtons = {};
      // Switching on eight parties one pill at a time is the friction that
      // stops anyone comparing the whole field, which is what the party view
      // is for. Ahead of the pills in the source so it is reached first, and
      // a toggle rather than two buttons: pressed means all are showing.
      if (!partyActionHost) return;
      partyActionHost.innerHTML = "";
      partyAllButton = document.createElement("button");
      partyAllButton.type = "button";
      partyAllButton.id = "election-timeseries-parties-all";
      partyAllButton.setAttribute("data-party-all", "true");
      partyAllButton.setAttribute("aria-controls", "election-timeseries-svg");
      // No aria-label: the visible "Alla partier" is the accessible name, and
      // aria-pressed alone carries whether they are all showing.
      partyAllButton.innerHTML = "<span class=\"election-timeseries__coalition-label\">" +
        "Alla partier</span>";
      partyAllButton.addEventListener("click", function () {
        var showEvery = !allPartiesSelected();
        partyDefinitions.forEach(function (definition) {
          selectedParties[definition.id] = showEvery;
        });
        setPartyButtons();
        renderChart();
      });
      partyActionHost.appendChild(partyAllButton);
      partyDefinitions.forEach(function (definition) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "election-timeseries__coalition election-timeseries__coalition-button" +
          " election-timeseries__party-button";
        button.setAttribute("data-coalition", definition.id);
        button.setAttribute("data-party", definition.id);
        button.setAttribute("aria-pressed", "false");
        // Stable, and richer than the pill's own text: "M" alone is a poor
        // name to hear. `definition.label` is "Moderaterna (M)", which keeps
        // the visible text inside the accessible name -- so a voice-control
        // user can still say what they can see. It never changes; only
        // aria-pressed does.
        button.setAttribute("aria-label", definition.label);
        button.innerHTML = "<span class=\"election-timeseries__coalition-swatch\" style=\"background:" +
          definition.color + "\" aria-hidden=\"true\"></span>" +
          "<span class=\"election-timeseries__coalition-label\">" +
          escapeHtml(definition.shortLabel) + "</span>";
        button.addEventListener("click", function () {
          selectedParties[definition.id] = !selectedParties[definition.id];
          setPartyButtons();
          renderChart();
        });
        button.addEventListener("mouseenter", function () { setSeriesFocus(definition.id); });
        button.addEventListener("mouseleave", function () { setSeriesFocus(null); });
        button.addEventListener("focus", function () { setSeriesFocus(definition.id); });
        button.addEventListener("blur", function () { setSeriesFocus(null); });
        partyButtons[definition.id] = button;
        partyHost.appendChild(button);
      });
      setPartyButtons();
    }

    function setViewMode(mode, options) {
      var next = mode === "parties" && partyModeAvailable ? "parties" : "coalitions";
      if (next === viewMode && (!options || !options.force)) {
        setViewButtons();
        return;
      }
      viewMode = next;
      renderChart();
    }

    if (viewCoalitions) viewCoalitions.addEventListener("click", function () {
      setViewMode("coalitions");
    });
    if (viewParties) viewParties.addEventListener("click", function () {
      setViewMode("parties");
    });

    if (modeVote) modeVote.addEventListener("click", function () {
      selectedMetric = "vote";
      renderChart();
    });
    function syncUncertaintyKey() {
      var forecastMark = document.querySelector(".election-timeseries__key-mark--forecast, .election-timeseries__key-mark--median-only");
      if (forecastMark) {
        forecastMark.className = "election-timeseries__key-mark " + (showUncertainty
          ? "election-timeseries__key-mark--forecast" : "election-timeseries__key-mark--median-only");
      }
      var forecastKey = byId("election-timeseries-key-forecast-label");
      if (forecastKey) {
        forecastKey.textContent = showUncertainty
          ? "Historisk prognos \u00b7 50/90 % intervall" : "Historisk prognos \u00b7 median";
      }
    }
    if (uncertaintyButton) {
      uncertaintyButton.hidden = false;
      syncUncertaintyKey();
      uncertaintyButton.addEventListener("click", function () {
        showUncertainty = !showUncertainty;
        syncUncertaintyKey();
        renderChart();
      });
    }
    if (modeSeats) modeSeats.addEventListener("click", function () {
      selectedMetric = "seats";
      renderChart();
    });
    if (rangeFull) rangeFull.addEventListener("click", function () {
      selectedRange = "full";
      renderChart();
    });
    if (rangeShort) rangeShort.addEventListener("click", function () {
      selectedRange = "short";
      renderChart();
    });
    if (rangeFull) {
      // The page ships "Sedan 2022"; with earlier elections on the axis the
      // whole history starts where its first poll, point or result does.
      var fullStartTimes = history.points.map(function (point) { return point.time; })
        .concat((history.polls || []).map(function (poll) { return poll.time; }));
      if (openingResult) fullStartTimes.push(openingResult.electionTime);
      var fullStart = Math.min.apply(Math, fullStartTimes);
      if (Number.isFinite(fullStart)) rangeFull.textContent = "Sedan " + new Date(fullStart).getUTCFullYear();
    }
    if (rangeCycle) {
      rangeCycle.textContent = "Sedan valet " + priorElection.iso.slice(0, 4);
      rangeCycle.addEventListener("click", function () {
        selectedRange = "cycle";
        renderChart();
      });
    }
    rangeElections.forEach(function (entry) {
      entry.button.addEventListener("click", function () {
        selectedRange = "election";
        selectedElection = entry;
        renderChart();
      });
    });
    if (rangeTrigger && rangeMenu) {
      var setRangeMenu = function (open, returnFocus) {
        rangeMenu.hidden = !open;
        rangeTrigger.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) {
          var pressed = rangeMenu.querySelector("[aria-pressed=\"true\"]") || rangeMenu.querySelector("button");
          if (pressed && pressed.focus) pressed.focus();
        } else if (returnFocus && rangeTrigger.focus) {
          rangeTrigger.focus();
        }
      };
      rangeTrigger.addEventListener("click", function () {
        setRangeMenu(rangeMenu.hidden, false);
      });
      // A choice closes the menu; the button then names what was chosen.
      Array.prototype.forEach.call(rangeMenu.querySelectorAll("button"), function (button) {
        button.addEventListener("click", function () {
          if (!rangeMenu.hidden) setRangeMenu(false, true);
        });
      });
      rangeMenu.addEventListener("keydown", function (event) {
        var items = Array.prototype.slice.call(rangeMenu.querySelectorAll("button"));
        var at = items.indexOf(document.activeElement);
        if (event.key === "Escape") {
          event.preventDefault();
          setRangeMenu(false, true);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          var next = items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length];
          if (next) next.focus();
        }
      });
      rangeTrigger.addEventListener("keydown", function (event) {
        if (event.key === "ArrowDown" && rangeMenu.hidden) {
          event.preventDefault();
          setRangeMenu(true, false);
        } else if (event.key === "Escape" && !rangeMenu.hidden) {
          setRangeMenu(false, true);
        }
      });
      // Outside the picker, a click or focus closes the menu.
      document.addEventListener("click", function (event) {
        if (!rangeMenu.hidden && rangeTrigger.parentNode && !rangeTrigger.parentNode.parentNode.contains(event.target)) {
          setRangeMenu(false, false);
        }
      });
      document.addEventListener("focusin", function (event) {
        if (!rangeMenu.hidden && !rangeTrigger.parentNode.parentNode.contains(event.target)) {
          setRangeMenu(false, false);
        }
      });
    }
    section.setAttribute("data-opening-view", viewMode);
    section.setAttribute("data-history-schema-version", history.schemaVersion);
    section.setAttribute("data-history-point-count", String(history.points.length));
    section.setAttribute("data-history-poll-count", String(history.polls.length));
    section.setAttribute("data-party-point-count", String(history.partyPointCount || 0));
    if (partyModeAvailable) {
      section.setAttribute("data-party-view-state", "ready");
    } else if (!history.partyDefinitionsDeclared) {
      section.setAttribute("data-party-view-state", "absent");
    } else if (!history.partyCoverageComplete) {
      // Declared, and structurally fine, but the historical series does not
      // carry it end to end yet. Named separately from "invalid" because the
      // fix is a full history regeneration, not a contract repair.
      section.setAttribute("data-party-view-state", "incomplete-history");
    } else {
      // Declared but unusable: say so in the DOM rather than silently
      // pretending nothing was published.
      section.setAttribute("data-party-view-state", "invalid");
    }

    if (partyModeAvailable) {
      // Party mode opens on the whole riksdag: all eight on, each a toggle.
      // The reader narrows down from there, and the y-domain follows whatever
      // is left on screen.
      var preselected = partyDefinitions.filter(function (definition) {
        return definition.id === selectedParty;
      });
      partyDefinitions.forEach(function (definition) {
        // Unless the reader already singled a party out elsewhere on the page,
        // in which case arriving on all eight would bury the one they asked
        // about.
        selectedParties[definition.id] = preselected.length
          ? definition.id === preselected[0].id : true;
      });
      setPartyButtons();
      enablePartyTimelineLinks(partyDefinitions.map(function (definition) {
        return definition.id;
      }));
      // The direct-navigation action from "Opinionsläget".
      showPartyTimeline = function (party) {
        if (!selectTimeseriesParty(party, { render: false })) return false;
        // The action originates in "Opinionsläget", so it has to land
        // on the vote view: arriving on a mandate history because the timeline
        // happened to be left there answers a question the reader did not ask.
        // The date range is the reader's own choice and is preserved.
        selectedMetric = "vote";
        setViewMode("parties", { force: true });
        if (section.scrollIntoView) {
          section.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        // Focus lands on the control that now holds the state, so a keyboard
        // reader arrives at the chart's own party selector rather than being
        // scrolled somewhere with focus left behind in the vote rows.
        var button = partyButtons[party];
        if (button && button.focus) button.focus({ preventScroll: true });
        return true;
      };
    } else {
      enablePartyTimelineLinks([]);
      showPartyTimeline = null;
    }
    setViewButtons();
    section.hidden = false;
    renderChart();
    var lastResponsiveWidth = width;
    var responsiveChart = function () {
      fitChartFrame();
      var nextWidth = chartFrame && chartFrame.clientWidth;
      var nextCompact = Boolean(window.matchMedia && window.matchMedia("(max-width: 46em)").matches);
      if (nextWidth > 0 && (Math.abs(nextWidth - lastResponsiveWidth) > 1 || nextCompact !== compactChart)) {
        lastResponsiveWidth = Math.max(320, Math.round(nextWidth));
        renderChart();
      }
    };
    if (window.ResizeObserver && chartFrame) {
      var chartResizeObserver = new ResizeObserver(responsiveChart);
      chartResizeObserver.observe(chartFrame);
    }
    window.addEventListener("resize", responsiveChart);
    // A touch screen has no pointer leaving the chart, so a tap anywhere
    // else on the page puts it back: the pinned date and the focused series
    // both clear. A mouse already gets that from leaving the plot.
    document.addEventListener("pointerdown", function (event) {
      if (!event || event.pointerType === "mouse") return;
      if (svg.contains(event.target)) return;
      if (!pinnedSelection && focusedSeries === null) return;
      setSeriesFocus(null);
      clearSelection();
    });
    return true;
  }

  // ---------------------------------------------------------------------
  // 2. National vote forecast
  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  // "Opinionsläget": the forecast per party, as vote share or as seats.
  //
  // One section with a Röstandel | Mandat toggle instead of two stacked
  // sections. Each row: the median with its change chip, the 50 and 90 %
  // intervals and the 4 % line. Exact probabilities are one tap away in the
  // row's detail.
  // ---------------------------------------------------------------------
  var partyView = "vote";
  var partyViewBound = false;

  function applyPartyView() {
    var seatButton = byId("election-parties-mode-seats");
    if (!seatButton || seatButton.hidden) partyView = "vote";
    var votes = byId("election-vote-view");
    var seats = byId("election-seats");
    if (votes) votes.hidden = partyView !== "vote";
    if (seats) seats.hidden = partyView !== "seats";
    ["vote", "seats"].forEach(function (view) {
      var button = byId("election-parties-mode-" + view);
      if (button) button.setAttribute("aria-pressed", partyView === view ? "true" : "false");
    });
    var section = byId("election-headline");
    if (section) section.setAttribute("data-party-view", partyView);
  }

  function bindPartyView() {
    if (partyViewBound) return;
    partyViewBound = true;
    ["vote", "seats"].forEach(function (view) {
      var button = byId("election-parties-mode-" + view);
      if (button && button.addEventListener) {
        button.addEventListener("click", function () {
          partyView = view;
          applyPartyView();
        });
      }
    });
  }

  function partiesLegend(id, items) {
    var marks = {
      median: "<span class=\"election-key\"><span class=\"election-key__mark election-key__mark--median\" aria-hidden=\"true\"></span>median</span>",
      p50: "<span class=\"election-key\"><span class=\"election-key__mark election-key__mark--p50\" aria-hidden=\"true\"></span>50\u00a0% intervall</span>",
      p90: "<span class=\"election-key\"><span class=\"election-key__mark election-key__mark--p90\" aria-hidden=\"true\"></span>90\u00a0% intervall</span>",
      threshold: "<span class=\"election-key\"><span class=\"election-key__mark election-key__mark--threshold\" aria-hidden=\"true\"></span>4 %-spärr</span>",
      ifIn: "<span class=\"election-key\"><span class=\"election-key__mark ep-key--if-in\" aria-hidden=\"true\"></span>om partiet når 4 %</span>",
      zero: "<span class=\"election-key\"><span class=\"election-key__mark ep-key--zero\" aria-hidden=\"true\"></span>0 mandat</span>"
    };
    var html = items.map(function (item) { return marks[item] || ""; }).join("");
    setHtml(id, html);
  }

  function renderVotes(forecast, parties, resultBaseline) {
    reveal("election-headline");
    bindPartyView();
    applyPartyView();
    var host = byId("election-party-cards");
    if (!host) return;
    host.innerHTML = "";

    // Read the published changes only when the payload says it has a
    // baseline.  A publication with no comparison renders the rows exactly as
    // before, with no chips and nothing added to any aria-label.
    var change = forecast.change_since_prior || {};
    var voteChange = change.status === "AVAILABLE"
      ? (change.vote_share_median_change_pp || {}) : {};
    var baselineLabel = resultBaseline ? "valresultatet " + resultBaseline.year : null;

    // The threshold chance is printed only where it decides something: the
    // same rule as the 4 %-spärren panel, so a near-certain ">99 %" never
    // takes up a row.
    var relevant = {};
    ((parties && Array.isArray(parties.parties)) ? parties.parties : []).forEach(function (entry) {
      if (entry && thresholdRelevant(entry)) relevant[entry.party] = true;
    });

    var order = parties.party_order || Object.keys(forecast.parties);
    var top = 0;
    order.forEach(function (name) {
      var party = forecast.parties[name];
      if (!party) return;
      var high = num(party.vote_share_p95);
      if (high !== null && high > top) top = high;
    });
    var scale = Math.max(10, niceMax(top * 1.04, 5));
    var thresholdLeft = pct(4, scale);
    var anyChance = false;

    order.forEach(function (name) {
      var party = forecast.parties[name];
      if (!party) return;
      var color = partyColors[name] || "#777";
      var thresholdValue = forecast.threshold_probabilities_4pct && forecast.threshold_probabilities_4pct[name];
      var thresholdKnown = name !== "REST" && thresholdValue !== undefined;
      var thresholdLabel = thresholdKnown ? probability(thresholdValue) : "gäller inte";
      var showChance = thresholdKnown && relevant[name] === true;
      if (showChance) anyChance = true;
      var voteDelta = resultBaseline
        ? (resultBaseline.parties[name] && num(resultBaseline.parties[name].share) !== null
          ? num(party.vote_share_median) - resultBaseline.parties[name].share : null)
        : voteChange[name];

      var p05 = pct(party.vote_share_p05, scale);
      var p95 = pct(party.vote_share_p95, scale);
      var p25 = pct(party.vote_share_p25, scale);
      var p75 = pct(party.vote_share_p75, scale);
      var median = pct(party.vote_share_median, scale);
      var detailId = "election-vote-detail-" + name;

      var row = document.createElement("div");
      var fullName = partyNames[name] || name;
      var label = fullName + " (" + abbr(name) + "): median " + format(party.vote_share_median, 1) +
        " procent, 90-procentigt prognosintervall " + format(party.vote_share_p05, 1) + " till " +
        format(party.vote_share_p95, 1) + " procent" +
        (thresholdKnown ? ", sannolikhet att nå fyraprocentsspärren " + thresholdLabel : "") +
        inlineDeltaLabel(voteDelta, VOTE_CHANGE.floor, VOTE_CHANGE.digits, "procentenheter", baselineLabel) +
        ". Öppna för samtliga intervall.";

      row.innerHTML =
        "<button type=\"button\" class=\"ev-head\" aria-expanded=\"false\"" +
        " aria-controls=\"" + detailId + "\" aria-label=\"" + escapeHtml(label) + "\">" +
          "<span class=\"ev-abbr\"><span class=\"ev-swatch\" style=\"background:" + color + "\" aria-hidden=\"true\"></span>" + escapeHtml(abbr(name)) + "</span>" +
          "<span class=\"ev-median\"><span class=\"ev-median__value\">" + format(party.vote_share_median, 1) + "</span><span class=\"ev-unit\">" + NBSP + "%</span>" +
            inlineDelta(voteDelta, VOTE_CHANGE.floor, VOTE_CHANGE.digits) + "</span>" +
          "<span class=\"ev-chart\" aria-hidden=\"true\">" +
            "<span class=\"ev-track\">" +
              "<span class=\"ev-threshold\" style=\"left:" + thresholdLeft.toFixed(3) + "%\"></span>" +
              "<span class=\"ev-band ev-band--90\" style=\"left:" + p05.toFixed(3) + "%;width:" + Math.max(0.4, p95 - p05).toFixed(3) + "%;background:" + color + "\"></span>" +
              "<span class=\"ev-band ev-band--50\" style=\"left:" + p25.toFixed(3) + "%;width:" + Math.max(0.4, p75 - p25).toFixed(3) + "%;background:" + color + "\"></span>" +
              "<span class=\"ev-median-mark\" style=\"left:" + median.toFixed(3) + "%\"></span>" +
            "</span>" +
          "</span>" +
          "<span class=\"ev-threshold-prob\"" + (showChance ? " data-threshold-chance=\"" + escapeHtml(String(thresholdValue)) + "\"" : "") + ">" +
            (showChance ? "<span>" + escapeHtml(headlineProbability(thresholdValue)) + "</span>" : "") +
          "</span>" +
        "</button>" +
        "<div class=\"ev-detail\" id=\"" + detailId + "\" hidden>" +
          "<p class=\"ev-detail__name\">" + escapeHtml(fullName) + "</p>" +
          "<dl class=\"ev-detail__grid\">" +
            "<div><dt>Median röstandel</dt><dd>" + percent(party.vote_share_median, 1) + "</dd></div>" +
            "<div><dt>50 % prognosintervall</dt><dd>" + percentRange(party.vote_share_p25, party.vote_share_p75, 1) + "</dd></div>" +
            "<div><dt>80 % prognosintervall</dt><dd>" + percentRange(party.vote_share_p10, party.vote_share_p90, 1) + "</dd></div>" +
            "<div><dt>90 % prognosintervall</dt><dd>" + percentRange(party.vote_share_p05, party.vote_share_p95, 1) + "</dd></div>" +
            "<div><dt>Sannolikhet att nå 4 %</dt><dd>" + escapeHtml(thresholdKnown ? thresholdLabel : "gäller inte") + "</dd></div>" +
            "<div><dt>Medianmandat</dt><dd>" + format(party.seats_median, 0) + " (" + rangeText(party.seats_p05, party.seats_p95, 0) + ")</dd></div>" +
          "</dl>" +
          (name === "REST"
            ? "<p class=\"ev-detail__note\">”Övriga” är en samlad kategori för små partier. Den kan inte nå spärren eller få mandat på egen hand.</p>"
            : "<p class=\"ev-detail__actions\"><button type=\"button\" class=\"ev-detail__timeline\"" +
              " data-party-timeline=\"" + escapeHtml(name) + "\"" +
              " aria-label=\"Visa " + escapeHtml(fullName) + "s utveckling i Vägen till valdagen\"" +
              " hidden>Visa utveckling <span aria-hidden=\"true\">→</span></button></p>") +
        "</div>";

      track(name, row, "ev-row");
      row.setAttribute("data-party", name);
      var head = row.querySelector(".ev-head");
      var detail = row.querySelector(".ev-detail");
      partyPanels[name] = { head: head, detail: detail };
      if (head && head.addEventListener) {
        head.addEventListener("click", function () { selectParty(name); });
      }
      // Stays hidden until the history artifact turns out to publish the
      // party family, so an older publication never offers a dead action.
      var timelineLink = row.querySelector(".ev-detail__timeline");
      if (timelineLink) {
        partyTimelineLinks[name] = timelineLink;
        timelineLink.hidden = !partyTimelineIsAvailable(name);
        if (timelineLink.addEventListener) {
          timelineLink.addEventListener("click", function () {
            if (typeof showPartyTimeline === "function") showPartyTimeline(name);
          });
        }
      }
      host.appendChild(row);
    });

    var colhead = byId("election-vote-colhead");
    if (colhead) colhead.hidden = !anyChance;
    renderAxis("election-vote-axis", scale, scale > 20 ? 10 : 5, "% av rösterna", { value: 4, label: "4 %-spärr" });
    partiesLegend("election-vote-legend", ["median", "p50", "p90", "threshold"]);
  }

  function axisTick(left, label, emphasised) {
    return "<span class=\"ex-tick" + (emphasised ? " ex-tick--emph" : "") +
      (left > 80 ? " ex-tick--flush" : "") + "\" style=\"left:" + left.toFixed(3) + "%\">" +
      "<span class=\"ex-tick__label\">" + escapeHtml(label) + "</span></span>";
  }

  function renderAxis(id, scale, step, unit, marker) {
    var host = byId(id);
    if (!host) return;
    var ticks = "";
    for (var value = 0; value <= scale + 0.001; value += step) {
      ticks += axisTick(pct(value, scale), String(value), false);
    }
    if (marker) ticks += axisTick(pct(marker.value, scale), marker.label, true);
    host.innerHTML =
      "<span class=\"ex-axis__spacer\" aria-hidden=\"true\"></span>" +
      "<span class=\"ex-axis__track\" aria-hidden=\"true\">" + ticks + "</span>" +
      "<span class=\"ex-axis__unit\" aria-hidden=\"true\">" + escapeHtml(unit) + "</span>";
  }

  // ---------------------------------------------------------------------
  // 3. Seats
  // ---------------------------------------------------------------------
  // A party near the 4 % threshold either gets no seats or clears it with
  // about fourteen or more: a seat count of 1-13 does not occur. A median with
  // one interval across that gap (L: "0", 0-20) shades seat counts that never
  // happen, so such a row is split into the chance of zero seats and the
  // interval among the draws where the party gets in.
  //
  // Read from the published per-party seat distribution, which is checked
  // before use: one bin per seat count from 0 to total_seats, non-negative
  // integer counts that sum to the published total. Anything else returns
  // null and the row keeps the plain interval.
  function seatSplit(distribution, totalSeats) {
    if (!distribution || !Array.isArray(distribution.counts) || !Array.isArray(distribution.bin_edges)) return null;
    var counts = distribution.counts;
    var edges = distribution.bin_edges;
    var total = num(distribution.total);
    if (total === null || total <= 0 || counts.length !== totalSeats || edges.length !== totalSeats + 1) return null;
    var sum = 0;
    for (var i = 0; i < counts.length; i += 1) {
      if (!Number.isInteger(counts[i]) || counts[i] < 0 || edges[i] !== i) return null;
      sum += counts[i];
    }
    if (sum !== total || edges[totalSeats] !== totalSeats) return null;
    var zero = counts[0] / total;
    var inside = total - counts[0];
    if (inside <= 0) return { zero: zero, p05: null, p25: null, p50: null, p75: null, p95: null };
    function quantile(q) {
      var target = q * inside;
      var running = 0;
      for (var k = 1; k < counts.length; k += 1) {
        running += counts[k];
        if (running >= target) return k;
      }
      return counts.length - 1;
    }
    return {
      zero: zero, p05: quantile(0.05), p25: quantile(0.25), p50: quantile(0.5),
      p75: quantile(0.75), p95: quantile(0.95)
    };
  }

  // Split only where the zero is a real possibility either way: the same 1 %
  // and 99 % bounds headlineProbability prints as "<1 %" and ">99 %".
  function seatSplitShown(split) {
    return Boolean(split) && split.zero >= 0.01 && split.zero <= THRESHOLD_NEAR_CERTAIN && split.p50 !== null;
  }

  function renderSeats(seats, requireRepresentative, forecast, resultBaseline) {
    var order = seats.party_order || Object.keys(seats.seat_summary);
    var totalSeats = Number.isInteger(seats.total_seats) ? seats.total_seats : 349;

    // The seat change is published beside the vote change, on the forecast
    // rather than the seat contract.  The seat contract's party_order carries
    // no REST, so unlike the vote rows there is no ineligible aggregate here
    // to explain away: every row that exists can hold a seat median.
    var change = (forecast && forecast.change_since_prior) || {};
    var seatChange = change.status === "AVAILABLE"
      ? (change.seat_median_change || {}) : {};

    // Scaled to the data. A majority line has no place on a single party's
    // row (no party is near 175); the blocs section right below owns it.
    var top = 0;
    order.forEach(function (name) {
      var row = seats.seat_summary[name];
      var high = row ? num(row.p95) : null;
      if (high !== null && high > top) top = high;
    });
    var scale = niceMax(Math.max(25, top * 1.04), 25);
    var anySplit = false;

    var bars = byId("election-seat-bars");
    if (bars) {
      bars.innerHTML = "";
      order.forEach(function (name) {
        var summary = seats.seat_summary[name];
        if (!summary) return;
        var color = partyColors[name] || "#777";
        var split = seatSplit(seats.seat_distributions && seats.seat_distributions[name], totalSeats);
        var splitShown = seatSplitShown(split);
        if (splitShown) anySplit = true;
        var seatDelta = resultBaseline && resultBaseline.parties[name]
          ? summary.median - resultBaseline.parties[name].seats : seatChange[name];
        // The 50 % interval comes from the published distribution's own
        // quantiles (seat_summary carries only the median and p05/p95); a
        // split row uses the interval among the draws where the party gets in.
        var quantiles = (seats.seat_distributions && seats.seat_distributions[name] &&
          seats.seat_distributions[name].quantiles) || {};
        var low = splitShown ? split.p05 : num(summary.p05);
        var high = splitShown ? split.p95 : num(summary.p95);
        var lowMid = splitShown ? split.p25 : num(quantiles.p25);
        var highMid = splitShown ? split.p75 : num(quantiles.p75);
        var mid = splitShown ? split.p50 : num(summary.median);
        var showFifty = lowMid !== null && highMid !== null && low !== null && high !== null &&
          low <= lowMid && lowMid <= highMid && highMid <= high;
        var bandClass = "ep-band es-band" + (splitShown ? " ep-band--if-in" : "");
        var seatBand = function (kind, from, to) {
          return "<span class=\"" + bandClass + " es-band--" + kind + "\" style=\"left:" +
            pct(from, scale).toFixed(3) + "%;width:" + Math.max(0.4, pct(to, scale) - pct(from, scale)).toFixed(3) +
            "%;color:" + color + "\" data-low=\"" + from + "\" data-high=\"" + to + "\"></span>";
        };
        var row = document.createElement("div");
        row.innerHTML =
          "<span class=\"es-abbr\"><span class=\"ev-swatch\" style=\"background:" + color + "\" aria-hidden=\"true\"></span>" + escapeHtml(abbr(name)) + "</span>" +
          "<span class=\"es-median\"><span class=\"es-median__value\">" + format(summary.median, 0) + "</span>" +
            inlineDelta(seatDelta, SEAT_CHANGE.floor, SEAT_CHANGE.digits) + "</span>" +
          "<span class=\"es-chart\" aria-hidden=\"true\">" +
            "<span class=\"es-track\">" +
              (splitShown ? "<span class=\"ep-zero\" style=\"--ep-zero:" + split.zero.toFixed(4) + "\"></span>" : "") +
              seatBand("90", low, high) +
              (showFifty ? seatBand("50", lowMid, highMid) : "") +
              "<span class=\"ev-median-mark es-median-mark\" style=\"left:" + pct(mid, scale).toFixed(3) + "%\" data-median=\"" + mid + "\"></span>" +
            "</span>" +
          "</span>" +
          "<span class=\"es-range-text\">" +
            (splitShown
              ? "<span class=\"es-range-text__zero\">0" + NBSP + "\u00b7" + NBSP + "</span>" + rangeText(split.p05, split.p95, 0)
              : rangeText(summary.p05, summary.p95, 0)) +
          "</span>";
        row.setAttribute("role", "listitem");
        row.setAttribute("data-party", name);
        if (splitShown) {
          row.setAttribute("data-seat-split", "true");
          row.setAttribute("data-zero-probability", String(split.zero));
        }
        row.setAttribute("aria-label", (partyNames[name] || name) + " (" + abbr(name) + "): median " +
          format(summary.median, 0) + " mandat, " +
          (splitShown
            ? headlineProbability(split.zero) + " chans till noll mandat, annars " +
              format(split.p05, 0) + " till " + format(split.p95, 0) + " mandat (90-procentigt prognosintervall)"
            : "90-procentigt prognosintervall " + format(summary.p05, 0) + " till " + format(summary.p95, 0) + " mandat") +
          inlineDeltaLabel(seatDelta, 0.5, 0, "mandat",
            resultBaseline ? "valresultatet " + resultBaseline.year : null) + ".");
        track(name, row, "es-row");
        bars.appendChild(row);
      });
    }

    renderAxis("election-seat-axis", scale, scale > 100 ? 25 : (scale > 50 ? 20 : 10), "mandat");
    partiesLegend("election-seat-legend", ["median", "p50", "p90"]
      .concat(anySplit ? ["zero", "ifIn"] : []));

    // The seat view becomes selectable once it is drawn.
    var seatButton = byId("election-parties-mode-seats");
    if (seatButton) seatButton.hidden = false;
    bindPartyView();
    applyPartyView();

    // Contract call, kept although the simulated chamber is no longer drawn:
    // it throws for a certified publication whose representative joint
    // allocation is missing or not a legal 349-seat chamber, which is a
    // publication fault whether or not a picture of it is on the page. The
    // path it took is recorded on #election-seats, where the simulator's
    // consumer contract test reads it.
    var display = displaySeatAllocation(seats, order, requireRepresentative);
    var seatsSection = byId("election-seats");
    if (seatsSection) seatsSection.setAttribute("data-seat-allocation-source", display.source);
  }

  // Concentric-ring seating geometry for a semicircular chamber.  Ring radii
  // are evenly spaced; seats per ring are proportional to ring radius with a
  // largest-remainder correction so the ring counts sum to the chamber size
  // exactly.  Positions are emitted in left-to-right angular order.
  function parliamentLayout(total, rings, innerFraction) {
    var radii = [];
    var sum = 0;
    var i;
    for (i = 0; i < rings; i += 1) {
      var radius = rings === 1 ? 1 : innerFraction + (1 - innerFraction) * (i / (rings - 1));
      radii.push(radius);
      sum += radius;
    }
    var counts = [];
    var remainders = [];
    var assigned = 0;
    for (i = 0; i < rings; i += 1) {
      var exact = total * radii[i] / sum;
      var whole = Math.floor(exact);
      counts.push(whole);
      assigned += whole;
      remainders.push({ index: i, value: exact - whole });
    }
    remainders.sort(function (a, b) { return b.value - a.value || a.index - b.index; });
    for (i = 0; assigned < total; i += 1) {
      counts[remainders[i % rings].index] += 1;
      assigned += 1;
    }

    var points = [];
    var minArc = Infinity;
    for (i = 0; i < rings; i += 1) {
      var count = counts[i];
      if (count < 1) continue;
      minArc = Math.min(minArc, Math.PI * radii[i] / count);
      for (var j = 0; j < count; j += 1) {
        points.push({ angle: Math.PI * (1 - (j + 0.5) / count), radius: radii[i] });
      }
    }
    points.sort(function (a, b) { return b.angle - a.angle || a.radius - b.radius; });
    var radial = rings > 1 ? (1 - innerFraction) / (rings - 1) : 1;
    return { points: points, spacing: Math.min(radial, minArc) };
  }

  // A 349-seat chamber, one dot per seat in seating order, drawn into
  // ``host`` from a {party: seats} allocation that sums to 349. The last
  // certified result is the only allocation the page draws this way.
  function drawChamber(host, allocation) {
    if (!host) return [];
    host.innerHTML = "";
    var assignment = [];
    var counts = [];
    seatingOrder.forEach(function (name) {
      var count = Math.max(0, Number(allocation[name]) || 0);
      if (count > 0) counts.push({ party: name, seats: count });
      for (var i = 0; i < count; i += 1) assignment.push(name);
    });

    var layout = parliamentLayout(CHAMBER, 10, 0.42);
    var maxRadius = 47;
    var centreY = 51;
    var boxHeight = 53;
    var dotSize = (layout.spacing * maxRadius * 0.8).toFixed(3);
    for (var seatIndex = 0; seatIndex < CHAMBER; seatIndex += 1) {
      var point = layout.points[seatIndex];
      var party = assignment[seatIndex];
      var seat = document.createElement("span");
      seat.className = party ? "election-seat" : "election-seat election-seat--empty";
      if (party) {
        seat.style.backgroundColor = partyColors[party] || "#777";
        seat.setAttribute("data-party", party);
      }
      if (point) {
        seat.style.left = (50 + maxRadius * point.radius * Math.cos(point.angle)).toFixed(3) + "%";
        seat.style.top = (((centreY - maxRadius * point.radius * Math.sin(point.angle)) / boxHeight) * 100).toFixed(3) + "%";
      }
      seat.style.width = dotSize + "%";
      seat.setAttribute("aria-hidden", "true");
      host.appendChild(seat);
    }
    return counts;
  }

  // ---------------------------------------------------------------------
  // Who sits in each seat of the certified result.  results/2026-members.json
  // joins Valmyndigheten (the elected members and the candidate file) with
  // Sveriges riksdag (roles in the chamber); its "sources" list the files,
  // when they were fetched and their sha256.  Fail-closed like the result: a file that does not match
  // the drawn chamber party by party, seat for seat, leaves the chamber as
  // the plain allocation, without hover.
  // ---------------------------------------------------------------------
  var ELECTED_MEMBERS_PATH = "results/2026-members.json";
  // Where each numbered seat is in the plenary hall, read from Riksdagen's
  // seating chart for the session.  Optional: without it the chamber keeps
  // the party view only.
  var SEATING_PLAN_PATH = "results/2026-seating.json";
  // The Prime Minister's place on the government bench, numbered 350 on
  // Riksdagen's seating chart.
  var PRIME_MINISTER_SEAT = CHAMBER + 1;
  var RIKSDAG_STATUS_NOTE = { on_leave: "Ledig från riksdagen", left: "Har lämnat riksdagen" };

  function optionalString(value) {
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  function normalizeElectedMembers(payload, result) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    if (payload.schema_version !== "1.0" || payload.role !== "elected_members") return null;
    if (payload.election_date !== result.electionDate || num(payload.total_seats) !== CHAMBER) return null;
    var source = payload.parties;
    if (!source || typeof source !== "object") return null;
    var parties = {};
    var seatNumbers = {};
    var seatsKnown = true;
    for (var index = 0; index < HISTORY_PARTIES.length; index += 1) {
      var party = HISTORY_PARTIES[index];
      var list = source[party];
      if (!Array.isArray(list) || list.length !== result.parties[party].seats) return null;
      var members = [];
      for (var i = 0; i < list.length; i += 1) {
        var entry = list[i];
        var name = entry ? optionalString(entry.name) : null;
        if (!name) return null;
        var age = entry.age === null ? null : num(entry.age);
        if (entry.age !== null && (age === null || age < 18 || Math.floor(age) !== age)) return null;
        var roles = Array.isArray(entry.riksdag_roles) ? entry.riksdag_roles.map(optionalString).filter(Boolean) : [];
        if (entry.newly_elected !== undefined && entry.newly_elected !== null && typeof entry.newly_elected !== "boolean") return null;
        // The numbered seat in the hall (1..349) or the Speaker's chair (0),
        // one member each, or the seating view is not offered.
        var seat = num(entry.seat);
        if (seat === null || Math.floor(seat) !== seat || seat < 0 || seat > CHAMBER || seatNumbers[seat]) seatsKnown = false;
        else seatNumbers[seat] = true;
        var replaces = entry.replaces && typeof entry.replaces === "object" && optionalString(entry.replaces.name)
          ? { name: optionalString(entry.replaces.name), from: historyDate(entry.replaces.from) } : null;
        var substitute = null;
        if (entry.substitute !== undefined && entry.substitute !== null) {
          substitute = normalizeSubstitute(entry.substitute, entry);
          if (!substitute) return null;
        }
        members.push({
          seat: seat,
          name: name,
          age: age,
          title: optionalString(entry.title),
          municipality: optionalString(entry.municipality),
          constituency: optionalString(entry.constituency),
          constituencyCode: optionalString(entry.constituency_code),
          newlyElected: typeof entry.newly_elected === "boolean" ? entry.newly_elected : null,
          replaces: replaces,
          substitute: substitute,
          roles: roles,
          status: RIKSDAG_STATUS_NOTE[entry.riksdag_status] ? entry.riksdag_status : null
        });
        if (substitute) substitute.standsInFor = { name: name, roles: roles };
      }
      parties[party] = members;
    }
    // The hall as it sits: each numbered seat held once, by a serving member
    // or by the substitute of one on leave. Anything else and the hall view
    // is not offered.
    var hall = {};
    var held = 0;
    HISTORY_PARTIES.forEach(function (name) {
      parties[name].forEach(function (member) {
        var number = member.substitute ? member.substitute.seat : member.seat;
        if (number === null || number < 1) return;
        if (hall[number]) seatsKnown = false;
        hall[number] = true;
        held += 1;
      });
    });
    if (held !== CHAMBER) seatsKnown = false;
    return { parties: parties, seatsKnown: seatsKnown };
  }

  // Who sits in a member's seat while they are on leave: a minister's,
  // the Speaker's, or one on parental or sick leave. Same party and
  // constituency as the member; the role is Riksdagen's ("Statsrådsersättare",
  // "Talmansersättare", "Ersättare").
  function normalizeSubstitute(entry, member) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    var name = optionalString(entry.name);
    var seat = num(entry.seat);
    var age = entry.age === null ? null : num(entry.age);
    if (!name || seat === null || Math.floor(seat) !== seat || seat < 1 || seat > CHAMBER) return null;
    if (entry.age !== null && (age === null || age < 18 || Math.floor(age) !== age)) return null;
    if (typeof entry.newly_elected !== "boolean") return null;
    return {
      seat: seat,
      name: name,
      age: age,
      title: optionalString(entry.title),
      municipality: optionalString(entry.municipality),
      constituency: optionalString(member.constituency),
      constituencyCode: optionalString(member.constituency_code),
      newlyElected: entry.newly_elected,
      replaces: null,
      substitute: null,
      roles: [],
      status: null,
      role: optionalString(entry.role) || "Ersättare",
      from: historyDate(entry.from),
      to: historyDate(entry.to),
      standsInFor: null
    };
  }

  function normalizeSeatingPlan(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    if (payload.schema_version !== "1.0" || payload.role !== "riksdag_seating_plan") return null;
    var aspect = num(payload.aspect_ratio);
    var spacing = num(payload.seat_spacing_pct_of_width);
    if (aspect === null || aspect < 1 || aspect > 4 || spacing === null || spacing <= 0 || spacing > 5) return null;
    var point = function (value) {
      return Array.isArray(value) && value.length === 2 && value.every(function (v) {
        return num(v) !== null && v >= 0 && v <= 100;
      }) ? { x: value[0], y: value[1] } : null;
    };
    var seats = {};
    for (var n = 1; n <= CHAMBER; n += 1) {
      seats[n] = point(payload.seats && payload.seats[String(n)]);
      if (!seats[n]) return null;
    }
    return {
      aspect: aspect,
      spacing: spacing,
      speaker: point(payload.speaker),
      // Seat 350 on the government bench, marked "Statsministern".
      primeMinister: point(payload.prime_minister),
      // The riksmöte the plan is for; the vote overlay only draws that one.
      session: typeof payload.riksmote === "string" ? payload.riksmote : null,
      seats: seats
    };
  }

  function memberLines(party, member) {
    var since = member.replaces && member.replaces.from ? swedishDate(member.replaces.from.iso) : null;
    var standsIn = member.standsInFor;
    // A leave shorter than a year says when it ends; one for the term does not.
    var until = standsIn && member.from && member.to && member.to.time - member.from.time < 365 * 86400000
      ? swedishDate(member.to.iso) : null;
    return {
      meta: (partyNames[party] || party) + (member.age !== null ? " · " + member.age + " år" : "") +
        // A substitute is not elected; new to the chamber all the same.
        (member.newlyElected ? (standsIn ? " · ny i riksdagen" : " · nyinvald") : ""),
      title: member.title,
      home: member.municipality ? "Bor i " + member.municipality : null,
      riksdag: member.roles.concat(member.status ? [RIKSDAG_STATUS_NOTE[member.status]] : [])
        .concat(member.replaces ? ["Ersätter " + member.replaces.name + (since ? " sedan " + since : "")] : [])
        .concat(member.substitute ? ["Ersätts av " + member.substitute.name] : [])
        .concat(standsIn ? [member.role + " för " + standsIn.name +
          (standsIn.roles.length ? " (" + standsIn.roles[0].toLowerCase() + ")" : "") + (until ? " till " + until : "")] : [])
        .join(" · ") || null
    };
  }

  function showChamberMembers(host, result) {
    if (!host || host.getAttribute("data-members") === "true") return;
    Promise.all([
      getJson(ELECTED_MEMBERS_PATH),
      getJson(SEATING_PLAN_PATH).catch(function () { return null; })
    ]).then(function (payloads) {
      var roster = normalizeElectedMembers(payloads[0], result);
      if (!roster) return;
      var seats = Array.prototype.slice.call(host.querySelectorAll(".election-seat[data-party]"));
      if (seats.length !== CHAMBER) return;
      var taken = {};
      seats.forEach(function (seat) {
        var party = seat.getAttribute("data-party");
        taken[party] = (taken[party] || 0) + 1;
        seat.memberParty = party;
        seat.member = roster.parties[party][taken[party] - 1];
      });
      if (seats.some(function (seat) { return !seat.member; })) return;
      var plan = roster.seatsKnown ? normalizeSeatingPlan(payloads[1]) : null;
      bindChamberMembers(host, seats, plan);
    }).catch(function (error) {
      console.warn("Ledamöterna kunde inte visas.", error);
    });
  }

  function bindChamberMembers(host, seats, plan) {
    var frame = host.parentNode;
    var status = byId("election-result-member-status");
    var tip = document.createElement("div");
    tip.className = "ep-tip";
    tip.id = "election-result-member-tip";
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    frame.appendChild(tip);
    // Keyboard order follows the view: the party blocks as drawn, or the
    // numbered seats of the hall.
    var order = seats;
    var seating = false;
    var current = null;
    // The party view draws the 349 elected members. The hall view draws who
    // sits there: a member on leave gives way to their substitute, as a
    // ringed dot in the seat, while the Speaker takes the Speaker's chair
    // and the Prime Minister seat 350 on the government bench.
    var dots = seats.slice();
    seats.forEach(function (seat) {
      var member = seat.member;
      seat.inParty = true;
      seat.partyPlace = { left: seat.style.left, top: seat.style.top, width: seat.style.width };
      if (!plan) return;
      var sub = member.substitute;
      var primeMinister = Boolean(sub && plan.primeMinister && member.roles.indexOf("Statsminister") >= 0);
      seat.hallSeat = primeMinister ? PRIME_MINISTER_SEAT : member.seat === 0 ? 0 : sub ? sub.seat : member.seat;
      seat.inHall = !sub || member.seat === 0 || primeMinister;
      if (!sub) return;
      var stand = document.createElement("span");
      stand.className = "election-seat election-seat--substitute";
      stand.style.backgroundColor = seat.style.backgroundColor;
      stand.style.left = seat.partyPlace.left;
      stand.style.top = seat.partyPlace.top;
      stand.style.width = seat.partyPlace.width;
      stand.setAttribute("aria-hidden", "true");
      stand.memberParty = seat.memberParty;
      stand.member = sub;
      stand.inParty = false;
      stand.inHall = true;
      stand.hallSeat = sub.seat;
      stand.partyPlace = seat.partyPlace;
      host.appendChild(stand);
      dots.push(stand);
    });
    function inView(dot) { return seating ? dot.inHall : dot.inParty; }
    function stage() {
      dots.forEach(function (dot) { dot.classList.toggle("is-offstage", !inView(dot)); });
    }

    function show(seat, announce) {
      if (!seat) return;
      if (current) current.classList.remove("is-current");
      current = seat;
      seat.classList.add("is-current");
      var lines = memberLines(seat.memberParty, seat.member);
      // With a roll-call vote on the hall, the card names who sat there then.
      var card = overlay ? overlay.card(seat) : null;
      if (card) tip.innerHTML = card.html;
      else tip.innerHTML =
        "<span class=\"ep-tip__name\"><span class=\"ev-swatch\" style=\"background:" + (partyColors[seat.memberParty] || "#777") +
          "\" aria-hidden=\"true\"></span>" + escapeHtml(seat.member.name) + "</span>" +
        "<span class=\"ep-tip__meta\">" + escapeHtml(lines.meta) + "</span>" +
        (lines.title ? "<span class=\"ep-tip__line\">" + escapeHtml(lines.title) + "</span>" : "") +
        (lines.home ? "<span class=\"ep-tip__line\">" + escapeHtml(lines.home) + "</span>" : "") +
        (lines.riksdag ? "<span class=\"ep-tip__role\">" + escapeHtml(lines.riksdag) + "</span>" : "");
      tip.hidden = false;
      // Above the seat, kept inside the frame; below it for the top rows.
      var box = frame.getBoundingClientRect();
      var dot = seat.getBoundingClientRect();
      var x = dot.left + dot.width / 2 - box.left;
      var half = tip.offsetWidth / 2;
      tip.style.left = Math.max(half, Math.min(box.width - half, x)) + "px";
      var above = dot.top - box.top - tip.offsetHeight - 8;
      tip.style.top = (above >= 0 ? above : dot.bottom - box.top + 8) + "px";
      if (announce && status) {
        var place = !seating ? "Mandat " + (order.indexOf(seat) + 1) + " av " + CHAMBER + "."
          : seat.hallSeat === 0 ? "Talmansstolen."
          : seat.hallSeat === PRIME_MINISTER_SEAT ? "Statsministerns plats i regeringsbänken."
          : "Plats " + seat.hallSeat + " i kammaren.";
        status.textContent = (card ? card.text : [seat.member.name, lines.meta, lines.title, lines.home, lines.riksdag]
          .filter(Boolean).join(", ")) + ". " + place;
      }
    }

    function hide() {
      if (current) current.classList.remove("is-current");
      current = null;
      tip.hidden = true;
    }

    function seatAt(event) {
      var target = event.target;
      return target && target.classList && target.classList.contains("election-seat") && target.member &&
        !target.classList.contains("is-offstage") ? target : null;
    }

    host.addEventListener("mouseover", function (event) {
      var seat = seatAt(event);
      if (seat) show(seat, false);
    });
    host.addEventListener("mouseleave", function () {
      if (document.activeElement !== host) hide();
    });
    // A tap shows the seat; tapping anywhere else closes it.
    host.addEventListener("click", function (event) {
      var seat = seatAt(event);
      if (seat) show(seat, true);
    });
    document.addEventListener("click", function (event) {
      if (current && !host.contains(event.target)) hide();
    });
    host.addEventListener("focus", function () {
      show(current || order[0], true);
    });
    host.addEventListener("blur", hide);
    host.addEventListener("keydown", function (event) {
      var at = current ? order.indexOf(current) : -1;
      var next = null;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = at + 1;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = at - 1;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = order.length - 1;
      else if (event.key === "Escape") { hide(); return; }
      if (next === null) return;
      event.preventDefault();
      show(order[Math.max(0, Math.min(order.length - 1, next))], true);
    });

    host.setAttribute("data-members", "true");
    host.setAttribute("role", "group");
    host.setAttribute("aria-describedby", "election-result-members-note");
    host.tabIndex = 0;
    var note = byId("election-result-members-note");
    if (note) note.hidden = false;
    stage();
    var refilter = bindMemberFilters(dots, inView);
    // Optional roll-call overlay for the hall (assets/js/riksdag-votes.js).
    // Fail-closed: without it, or if it throws, the chamber is as before.
    var overlay = null;
    if (plan && plan.session && window.RiksdagVotes && typeof window.RiksdagVotes.attachChamberOverlay === "function") {
      try {
        overlay = window.RiksdagVotes.attachChamberOverlay({
          host: host,
          dots: dots,
          session: plan.session,
          refresh: function () { if (current) show(current, false); }
        });
      } catch (error) {
        overlay = null;
        console.warn("Voteringarna kunde inte kopplas till kammaren.", error);
      }
    }
    if (plan) bindSeatingView(host, dots, plan, function (isSeating) {
      seating = isSeating;
      order = isSeating ? dots.filter(inView).sort(function (a, b) { return a.hallSeat - b.hallSeat; }) : seats;
      stage();
      if (refilter) refilter();
      if (overlay) overlay.setSeating(isSeating);
      hide();
    });
  }

  // "Partivis" draws the party blocks of the result; "Som i kammaren" moves
  // the dots to the numbered seats of the plenary hall, so the card, the
  // filters and the keyboard carry over.  A member on leave fades out as
  // their substitute fades in, moving the same way.
  function bindSeatingView(host, dots, plan, onChange) {
    var frame = host.parentNode;
    var toggle = byId("election-result-view");
    var seatingNote = byId("election-result-seating-note");
    if (!toggle) return;
    var buttons = Array.prototype.slice.call(toggle.querySelectorAll("button[data-view]"));
    // The Speaker's chair is place 0; without it in the plan the Speaker
    // has nowhere to sit, so the hall view is not offered.
    if (dots.some(function (dot) { return dot.hallSeat === 0; }) && !plan.speaker) return;
    var dotWidth = (plan.spacing * 0.78).toFixed(3) + "%";
    dots.forEach(function (dot) {
      var point = dot.hallSeat === 0 ? plan.speaker
        : dot.hallSeat === PRIME_MINISTER_SEAT ? plan.primeMinister : plan.seats[dot.hallSeat];
      dot.hallPlace = { left: point.x.toFixed(3) + "%", top: point.y.toFixed(3) + "%", width: dotWidth };
    });
    function label(text, point, side) {
      var node = document.createElement("span");
      node.className = "ep-speaker" + (side === "left" ? " ep-speaker--left" : "");
      node.setAttribute("aria-hidden", "true");
      node.textContent = text;
      node.style.left = (side === "left" ? point.x - plan.spacing : point.x + plan.spacing) + "%";
      node.style.top = point.y + "%";
      host.appendChild(node);
    }
    if (plan.speaker) label("Talman", plan.speaker, "right");
    if (plan.primeMinister && dots.some(function (dot) { return dot.hallSeat === PRIME_MINISTER_SEAT; })) {
      label("Statsminister", plan.primeMinister, "left");
    }

    function setView(view) {
      var hall = view === "seating";
      frame.classList.toggle("is-seating", hall);
      host.style.aspectRatio = hall ? String(plan.aspect) : "";
      dots.forEach(function (dot) {
        var place = hall ? dot.hallPlace : dot.partyPlace;
        dot.style.left = place.left;
        dot.style.top = place.top;
        dot.style.width = place.width;
      });
      buttons.forEach(function (button) {
        button.setAttribute("aria-pressed", button.getAttribute("data-view") === view ? "true" : "false");
      });
      if (seatingNote) seatingNote.hidden = !hall;
      host.setAttribute("aria-label", hall
        ? "Riksdagen som den sitter i plenisalen, 349 platser, valkretsvis, med talmannen och statsministern."
        : host.getAttribute("data-party-label") || host.getAttribute("aria-label"));
      onChange(hall);
    }

    host.setAttribute("data-party-label", host.getAttribute("aria-label") || "");
    buttons.forEach(function (button) {
      button.addEventListener("click", function () { setView(button.getAttribute("data-view")); });
    });
    toggle.hidden = false;
  }

  // Party, constituency, age band and newly elected, combined with AND.  A
  // seat that does not match is faded, not removed, so the chamber keeps its
  // shape and every seat still opens its card.
  function bindMemberFilters(seats, inView) {
    var bar = byId("election-result-filters");
    var party = byId("election-filter-party");
    var constituency = byId("election-filter-constituency");
    var age = byId("election-filter-age");
    var count = byId("election-filter-count");
    var reset = byId("election-filter-reset");
    var newGroup = byId("election-filter-new");
    if (!bar || !party || !constituency || !age || !count || !reset || !newGroup) return null;
    var newButtons = Array.prototype.slice.call(newGroup.querySelectorAll("button[data-new]"));
    newGroup.hidden = !seats.every(function (seat) { return seat.member.newlyElected !== null; });
    var state = { party: "", constituency: "", age: "", newlyElected: "" };

    seatingOrder.forEach(function (name) {
      if (!seats.some(function (seat) { return seat.memberParty === name; })) return;
      party.appendChild(new Option(partyNames[name] || name, name));
    });
    // Constituencies in Valmyndigheten's order, Stockholms kommun to
    // Norrbottens län.
    var constituencies = {};
    seats.forEach(function (seat) {
      var name = seat.member.constituency;
      if (name && !constituencies[name]) constituencies[name] = seat.member.constituencyCode || name;
    });
    Object.keys(constituencies).sort(function (a, b) {
      return constituencies[a] < constituencies[b] ? -1 : constituencies[a] > constituencies[b] ? 1 : a.localeCompare(b, "sv");
    }).forEach(function (name) { constituency.appendChild(new Option(name, name)); });

    function matches(seat) {
      var member = seat.member;
      if (state.party && seat.memberParty !== state.party) return false;
      if (state.constituency && member.constituency !== state.constituency) return false;
      if (state.age) {
        var low = Number(state.age);
        if (member.age === null || member.age < low || member.age > low + 9) return false;
      }
      if (state.newlyElected && String(member.newlyElected) !== state.newlyElected) return false;
      return true;
    }

    function apply() {
      var active = Boolean(state.party || state.constituency || state.age || state.newlyElected);
      var shown = 0;
      var total = 0;
      var partiesShown = {};
      seats.forEach(function (seat) {
        var hit = matches(seat);
        seat.classList.toggle("is-muted", active && !hit);
        if (!inView(seat)) return;
        total += 1;
        if (hit) {
          shown += 1;
          partiesShown[seat.memberParty] = true;
        }
      });
      Array.prototype.forEach.call(document.querySelectorAll("#election-result-legend .ep-legend__item"), function (item) {
        item.classList.toggle("is-muted", active && !partiesShown[item.getAttribute("data-party")]);
      });
      // The party view counts the 349 elected; the hall view everyone in
      // it, substitutes, the Speaker and the Prime Minister included.
      var noun = total === CHAMBER ? " ledamöter" : " i kammaren";
      count.textContent = !active ? "Alla " + total + noun
        : shown === 0 ? (total === CHAMBER ? "Inga ledamöter matchar filtret" : "Ingen i kammaren matchar filtret")
        : shown + " av " + total + noun;
      reset.hidden = !active;
      newButtons.forEach(function (button) {
        button.setAttribute("aria-pressed", button.getAttribute("data-new") === state.newlyElected ? "true" : "false");
      });
    }

    party.addEventListener("change", function () { state.party = party.value; apply(); });
    constituency.addEventListener("change", function () { state.constituency = constituency.value; apply(); });
    age.addEventListener("change", function () { state.age = age.value; apply(); });
    newButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        state.newlyElected = button.getAttribute("data-new");
        apply();
      });
    });
    reset.addEventListener("click", function () {
      state = { party: "", constituency: "", age: "", newlyElected: "" };
      party.value = "";
      constituency.value = "";
      age.value = "";
      apply();
    });
    apply();
    bar.hidden = false;
    return apply;
  }

  // ---------------------------------------------------------------------
  // 4. Build your own government
  //
  // This view is deliberately lookup-only.  The published coalition_builder
  // contains summaries calculated from the simulator's joint seats_matrix;
  // the browser only resolves a selected bitmask and formats those values.
  // Nothing here samples, recombines or assumes independence between
  // parties: a number the panel prints is a number the publication contains.
  // ---------------------------------------------------------------------
  // Two states, never three.  Every party is either in the government or in
  // the opposition, so only the government mask is stored and the opposition
  // is its exact complement.  A party that belongs to neither side, or to
  // both, is not representable rather than merely guarded against.
  var ZONE_GOVERNMENT = "government";
  var ZONE_OPPOSITION = "opposition";
  var ZONE_SEQUENCE = [ZONE_GOVERNMENT, ZONE_OPPOSITION];
  var ZONE_NAMES = {
    government: "Regering",
    opposition: "Opposition"
  };
  // Printed in place of the summary while the government is empty, so the
  // panel says what to do instead of reading as a dead pair of bars.
  var ZONE_HINTS = {
    government: "Dra mandatblock till Regering f\u00f6r att bygga en regering."
  };
  var ZONE_CLASS = "eg-bar";
  // Each side is drawn from its own mask.  Neither bar is cumulative and the
  // two are never added together: only the government mask is evaluated for
  // a majority.
  var BAR_NAMES = { government: "Regering", opposition: "Opposition" };
  // Pointer travel, in CSS pixels, before a press is treated as a drag.
  // Below it the gesture stays a press, so tapping a block never moves it.
  var DRAG_THRESHOLD = 5;
  // Touch only.  A finger that has stayed inside HOLD_SLOP pixels for
  // HOLD_MS is holding the block, not starting to scroll, so the drag begins
  // where the finger already is.
  var HOLD_MS = 320;
  var HOLD_SLOP = 8;
  // A segment shorter than this share of the 349-seat scale cannot hold its
  // own label legibly at 360px, so the label is dropped there.  The blocks
  // are now the only place a party is named -- there is no card list under
  // the chart to fall back on -- so the bar is tall enough that every
  // non-zero party clears this, and a zero-seat party carries its own tab.
  var SEGMENT_LABEL_MIN_SHARE = 6;

  // Party colour is chosen for identity, not for contrast, so label ink
  // inside a segment is picked per party from WCAG relative luminance.
  function readableInk(hex) {
    var value = String(hex === null || hex === undefined ? "" : hex).replace("#", "");
    if (!/^[0-9a-fA-F]{6}$/.test(value)) return "#ffffff";
    function channel(offset) {
      var srgb = parseInt(value.substr(offset, 2), 16) / 255;
      return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
    }
    var luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
    return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#111111" : "#ffffff";
  }

  // The seat value of the nth draw in sorted order, read straight out of the
  // counts.  The histogram is the sorted sample, so no sample list is needed.
  function histogramValueAtOrderIndex(minSeats, counts, index) {
    var remaining = index;
    for (var offset = 0; offset < counts.length; offset += 1) {
      if (remaining < counts[offset]) return minSeats + offset;
      remaining -= counts[offset];
    }
    return null;
  }

  function histogramQuantile(minSeats, counts, quantile, total) {
    var position = (total - 1) * quantile;
    var lowerIndex = Math.floor(position);
    var upperIndex = Math.ceil(position);
    var lower = histogramValueAtOrderIndex(minSeats, counts, lowerIndex);
    var upper = histogramValueAtOrderIndex(minSeats, counts, upperIndex);
    if (lower === null || upper === null) return null;
    // The published summaries use NumPy's default linear percentile and then
    // truncate to integer seats.  Match NumPy's _lerp branch at the halfway
    // point before truncating; the two algebraically equivalent forms can land
    // on opposite sides of an integer in floating-point arithmetic.
    var gamma = position - lowerIndex;
    var difference = upper - lower;
    var interpolated = gamma < 0.5
      ? lower + difference * gamma
      : upper - difference * (1 - gamma);
    return Math.floor(interpolated);
  }

  // A histogram is accepted only if it reproduces the summary fields the
  // publication already prints: the mean, all seven quantiles and the
  // majority probability.  So the chart cannot drift from the numbers beside
  // it -- one of them would have to be wrong for both to be accepted.
  function validCoalitionHistogram(histogram, expectedTotal, entry, mask) {
    if (!histogram || typeof histogram !== "object" || Array.isArray(histogram)) return false;
    var histogramKeys = Object.keys(histogram);
    if (histogramKeys.length !== COALITION_HISTOGRAM_FIELDS.length ||
        !COALITION_HISTOGRAM_FIELDS.every(function (field, index) {
          return histogramKeys[index] === field;
        })) return false;

    var minSeats = histogram.min_seats;
    var counts = histogram.counts;
    if (!Number.isInteger(minSeats) || minSeats < 0 || minSeats > CHAMBER ||
        !Array.isArray(counts) || counts.length < 1 ||
        minSeats + counts.length - 1 > CHAMBER) return false;

    var total = 0;
    for (var index = 0; index < counts.length; index += 1) {
      var count = counts[index];
      if (!Number.isInteger(count) || count < 0) return false;
      total += count;
    }
    if (!Number.isSafeInteger(total) || total <= 0 ||
        (expectedTotal !== null && total !== expectedTotal)) return false;

    // The histogram is a contiguous support encoding.  A zero-count edge is
    // not wrong mathematically, but accepting one would let a malformed
    // min_seats silently disagree with the first observed seat value.  The
    // empty/full invariants below additionally make their support explicit.
    if (counts.length > 1 && (counts[0] === 0 || counts[counts.length - 1] === 0)) return false;
    if (mask === 0 && (minSeats !== 0 || counts.length !== 1 || counts[0] !== total)) return false;
    if (mask === 255 && (minSeats !== CHAMBER || counts.length !== 1 || counts[0] !== total)) return false;

    var weightedSeats = counts.reduce(function (sum, count, index) {
      return sum + (minSeats + index) * count;
    }, 0);
    var meanValue = num(entry && entry.mean_seats);
    if (meanValue === null || Math.abs((weightedSeats / total) - meanValue) > 1e-12) return false;
    var quantileFields = [
      ["p05_seats", 0.05], ["p10_seats", 0.10], ["p25_seats", 0.25],
      ["median_seats", 0.50], ["p75_seats", 0.75], ["p90_seats", 0.90],
      ["p95_seats", 0.95]
    ];
    for (var quantileIndex = 0; quantileIndex < quantileFields.length; quantileIndex += 1) {
      var quantileField = quantileFields[quantileIndex];
      var expectedQuantile = histogramQuantile(minSeats, counts, quantileField[1], total);
      if (expectedQuantile === null || entry[quantileField[0]] !== expectedQuantile) return false;
    }

    var majorityCount = 0;
    for (var seatIndex = Math.max(0, MAJORITY - minSeats); seatIndex < counts.length; seatIndex += 1) {
      majorityCount += counts[seatIndex];
    }
    var probabilityValue = num(entry && entry.prob_majority);
    if (probabilityValue === null || Math.abs((majorityCount / total) - probabilityValue) > 1e-12) return false;
    return total;
  }

  function validCoalitionBuilder(builder, histogramRequired, expectedTotal) {
    var builderFields = ["party_order", "encoding", "majority_threshold", "coalitions"];
    if (!builder || typeof builder !== "object" ||
        Object.keys(builder).length !== builderFields.length ||
        !builderFields.every(function (field, index) {
          return Object.keys(builder)[index] === field;
        }) ||
        builder.encoding !== "bitmask" ||
        builder.majority_threshold !== MAJORITY || !Array.isArray(builder.party_order) ||
        builder.party_order.length !== COALITION_PARTY_ORDER.length ||
        !builder.party_order.every(function (party, index) {
          return party === COALITION_PARTY_ORDER[index];
        })) {
      return false;
    }

    var coalitions = builder.coalitions;
    if (!coalitions || typeof coalitions !== "object" || Array.isArray(coalitions) ||
        Object.keys(coalitions).length !== 256 ||
        !Object.keys(coalitions).every(function (key, index) {
          return key === String(index);
        })) {
      return false;
    }

    // Schema 1.2 entries carry summaries only; 1.3 appends one histogram to
    // every entry, and a 1.3 publication that is missing even one is not
    // partially rendered -- the whole builder stays hidden.
    var entryFields = histogramRequired
      ? COALITION_ENTRY_FIELDS_WITH_HISTOGRAM
      : COALITION_ENTRY_FIELDS;
    var commonTotal = expectedTotal === undefined || expectedTotal === null
      ? null : num(expectedTotal);
    if (commonTotal !== null && (!Number.isInteger(commonTotal) || commonTotal <= 0)) return false;
    if (histogramRequired && (typeof expectedTotal !== "number" ||
        !Number.isInteger(expectedTotal) || expectedTotal <= 0)) return false;
    var histogramTotal = commonTotal;
    var validatedHistograms = {};

    for (var mask = 0; mask < 256; mask += 1) {
      var entry = coalitions[String(mask)];
      if (!entry || typeof entry !== "object" || entry.mask !== mask ||
          !Array.isArray(entry.parties) ||
          Object.keys(entry).length !== entryFields.length ||
          !entryFields.every(function (field, index) {
            return Object.keys(entry)[index] === field;
          })) {
        return false;
      }
      var expectedParties = builder.party_order.filter(function (party, index) {
        return (mask & (1 << index)) !== 0;
      });
      if (entry.parties.length !== expectedParties.length ||
          !entry.parties.every(function (party, index) {
            return party === expectedParties[index];
          })) {
        return false;
      }
      for (var fieldIndex = 0; fieldIndex < COALITION_FIELDS.length; fieldIndex += 1) {
        var field = COALITION_FIELDS[fieldIndex];
        var value = num(entry[field]);
        var validNumber = field === "prob_majority" || field === "mean_seats"
          ? typeof entry[field] === "number" && Number.isFinite(entry[field])
          : Number.isInteger(entry[field]);
        if (!validNumber || value === null || (field === "prob_majority"
          ? value < 0 || value > 1
          : value < 0 || value > CHAMBER)) {
          return false;
        }
      }
      var quantiles = [entry.p05_seats, entry.p10_seats, entry.p25_seats,
        entry.median_seats, entry.p75_seats, entry.p90_seats, entry.p95_seats];
      if (!quantiles.every(function (value, index) {
        return index === 0 || value >= quantiles[index - 1];
      })) {
        return false;
      }
      if (mask === 0 && (entry.mean_seats !== 0 || entry.median_seats !== 0 ||
          entry.p05_seats !== 0 || entry.p10_seats !== 0 || entry.p25_seats !== 0 ||
          entry.p75_seats !== 0 || entry.p90_seats !== 0 || entry.p95_seats !== 0 ||
          entry.prob_majority !== 0)) {
        return false;
      }
      if (mask === 255 && (entry.mean_seats !== CHAMBER || entry.median_seats !== CHAMBER ||
          entry.p05_seats !== CHAMBER || entry.p10_seats !== CHAMBER || entry.p25_seats !== CHAMBER ||
          entry.p75_seats !== CHAMBER || entry.p90_seats !== CHAMBER || entry.p95_seats !== CHAMBER ||
          entry.prob_majority !== 1)) {
        return false;
      }
      if (histogramRequired) {
        var validatedTotal = validCoalitionHistogram(entry.seat_histogram, commonTotal, entry, mask);
        if (!validatedTotal || (histogramTotal !== null && validatedTotal !== histogramTotal)) return false;
        histogramTotal = validatedTotal;
        validatedHistograms[mask] = entry.seat_histogram;
      }
    }
    // Every draw seats all 349, so a combination winning s seats is the same
    // draw as its complement winning 349 - s.  Checking that the two
    // histograms are exact mirrors catches a table assembled from different
    // runs, or from anything but one joint simulation.
    if (histogramRequired) {
      var fullMask = 255;
      for (var coalitionMask = 0; coalitionMask <= fullMask; coalitionMask += 1) {
        var complementMask = fullMask ^ coalitionMask;
        if (coalitionMask > complementMask) continue;
        var histogram = validatedHistograms[coalitionMask];
        var complementHistogram = validatedHistograms[complementMask];
        for (var seats = 0; seats <= CHAMBER; seats += 1) {
          var offset = seats - histogram.min_seats;
          var complementOffset = (CHAMBER - seats) - complementHistogram.min_seats;
          var count = offset >= 0 && offset < histogram.counts.length
            ? histogram.counts[offset] : 0;
          var complementCount = complementOffset >= 0 && complementOffset < complementHistogram.counts.length
            ? complementHistogram.counts[complementOffset] : 0;
          if (count !== complementCount) return false;
        }
      }
    }
    return true;
  }

  function coalitionLookup(builder, mask) {
    return builder.coalitions[String(mask)];
  }

  // A combination is named by its parties; the bitmask is derived from the
  // published party_order.  A name the publication does not carry yields
  // null rather than a silently wrong mask.
  function maskForParties(builder, parties) {
    var mask = 0;
    for (var index = 0; index < parties.length; index += 1) {
      var position = builder.party_order.indexOf(parties[index]);
      if (position === -1) return null;
      mask |= 1 << position;
    }
    return mask;
  }

  function coalitionParties(builder, mask) {
    return builder.party_order.filter(function (party, index) {
      return (mask & (1 << index)) !== 0;
    });
  }

  // The chart takes its colour from the coalition it is drawing: the member
  // with the largest one-party median, so a government reads as the party
  // that dominates it.  Ties fall to the earlier party in the published
  // party_order, which makes the choice stable across renders.
  function coalitionAccentParty(builder, mask) {
    var parties = coalitionParties(builder, mask);
    if (!parties.length) return null;
    var bestParty = parties[0];
    var bestMedian = -Infinity;
    parties.forEach(function (party) {
      var index = builder.party_order.indexOf(party);
      if (index === -1) return;
      var entry = coalitionLookup(builder, 1 << index);
      var median = entry && typeof entry.median_seats === "number" ? entry.median_seats : 0;
      if (median > bestMedian) {
        bestMedian = median;
        bestParty = party;
      }
    });
    return bestParty;
  }

  function hexToRgb(hex) {
    var value = String(hex === null || hex === undefined ? "" : hex).replace("#", "");
    if (!/^[0-9a-fA-F]{6}$/.test(value)) return [120, 120, 120];
    return [
      parseInt(value.substr(0, 2), 16),
      parseInt(value.substr(2, 2), 16),
      parseInt(value.substr(4, 2), 16)
    ];
  }

  function rgbToHex(r, g, b) {
    function clamp(value) {
      return Math.max(0, Math.min(255, Math.round(value)));
    }
    return "#" + [clamp(r), clamp(g), clamp(b)].map(function (value) {
      var text = value.toString(16);
      return text.length === 1 ? "0" + text : text;
    }).join("");
  }

  function mixColors(color1, color2, weight1) {
    var rgb1 = hexToRgb(color1);
    var rgb2 = hexToRgb(color2);
    var w1 = typeof weight1 === "number" ? weight1 : 0.5;
    var w2 = 1 - w1;
    return rgbToHex(
      rgb1[0] * w1 + rgb2[0] * w2,
      rgb1[1] * w1 + rgb2[1] * w2,
      rgb1[2] * w1 + rgb2[2] * w2
    );
  }

  // One accent, mixed down into a restrained set of fills and strokes.  The
  // party colour is never used at full strength behind text.
  function deriveCoalitionTheme(accentHex) {
    var hex = accentHex || "#355f8b";
    return {
      accent: hex,
      belowFill: mixColors(hex, "#f4f5f7", 0.18),
      belowStroke: mixColors(hex, "#768390", 0.45),
      majorityFill: mixColors(hex, "#ffffff", 0.58),
      majorityHatch: mixColors(hex, "#000000", 0.72),
      majorityRegion: mixColors(hex, "#ffffff", 0.08)
    };
  }

  function svgNode(name, attributes, text) {
    var node = typeof document.createElementNS === "function"
      ? document.createElementNS("http://www.w3.org/2000/svg", name)
      : document.createElement(name);
    Object.keys(attributes || {}).forEach(function (attribute) {
      node.setAttribute(attribute, attributes[attribute]);
    });
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function histogramBinLabel(seat, count, total) {
    var share = total > 0 ? (count / total) * 100 : 0;
    return "Exakt " + seat + " mandat: " + grouped(count) +
      " simuleringar (" + percent(share, 2) + ")";
  }

  function summaryRow(metric, term, value) {
    return "<div data-metric=\"" + metric + "\">" +
      "<dt>" + escapeHtml(term) + "</dt>" +
      "<dd>" + escapeHtml(value) + "</dd>" +
      "</div>";
  }

  /** Walk up to the bar containing `node`, if any.  The two bars are the
      drop targets: the mandate blocks inside them are what a pointer grabs,
      so a drop lands on whichever bar sits under the pointer. */
  function zoneHostOf(node) {
    while (node && node !== document.body) {
      if (node.getAttribute && node.getAttribute("data-zone") &&
          String(node.className).indexOf("eg-bar") !== -1 &&
          String(node.className).indexOf("eg-bar__") === -1) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  // ---------------------------------------------------------------------
  // Exact seat histogram (schema 1.3)
  //
  // The chart is a lookup, like everything else in this panel: one bar per
  // seat value, each bar's height the count the publication contains.  There
  // is no binning choice, no kernel and no smoothing -- the bins are the
  // integers the simulation can produce.  The histogram drawn is always the
  // government's own combination; the opposition is never unioned into it.
  // ---------------------------------------------------------------------
  function renderCoalitionHistogram(host, entry, builder, mask, totalSamples) {
    if (!host) return;
    var heading = byId("election-government-histogram-heading");
    var svg = byId("election-government-histogram-svg");
    var context = byId("election-government-histogram-context");
    var majorityResult = byId("election-government-histogram-majority");
    var majorityShareText = byId("election-government-histogram-majority-share");
    var majorityDetailText = byId("election-government-histogram-majority-detail");
    var stats = byId("election-government-histogram-stats");
    var textAlternative = byId("election-government-histogram-text");
    var status = byId("election-government-histogram-status");

    function clear() {
      host.hidden = true;
      host.setAttribute("data-coalition-mask", "");
      host.removeAttribute("data-coalition-accent");
      host.removeAttribute("data-coalition-accent-color");
      host.setAttribute("data-total-count", "0");
      host.setAttribute("data-min-seats", "");
      host.setAttribute("data-max-seats", "");
      if (host.style) {
        if (typeof host.style.removeProperty === "function") {
          host.style.removeProperty("--egh-accent");
          host.style.removeProperty("--egh-below-fill");
          host.style.removeProperty("--egh-below-stroke");
          host.style.removeProperty("--egh-majority-fill");
          host.style.removeProperty("--egh-majority-hatch");
          host.style.removeProperty("--egh-majority-region");
        } else {
          delete host.style["--egh-accent"];
          delete host.style["--egh-below-fill"];
          delete host.style["--egh-below-stroke"];
          delete host.style["--egh-majority-fill"];
          delete host.style["--egh-majority-hatch"];
          delete host.style["--egh-majority-region"];
        }
      }
      if (context) context.textContent = "";
      if (majorityResult) majorityResult.hidden = true;
      if (majorityShareText) majorityShareText.textContent = "";
      if (majorityDetailText) majorityDetailText.textContent = "";
      if (stats) {
        stats.hidden = true;
        stats.innerHTML = "";
      }
      if (textAlternative) textAlternative.textContent = "";
      if (status) {
        status.textContent = "";
        status.hidden = true;
      }
      if (svg) svg.innerHTML = "";
    }

    // No histogram in the publication (schema 1.2) and no government chosen
    // both land here: the figure is removed rather than drawn empty.
    if (!entry || !entry.seat_histogram) {
      clear();
      return;
    }

    var histogram = entry.seat_histogram;
    var minSeats = histogram.min_seats;
    var counts = histogram.counts;
    if (!Number.isInteger(minSeats) || !Array.isArray(counts) || !counts.length) {
      clear();
      return;
    }
    var total = counts.reduce(function (sum, count) { return sum + count; }, 0);
    var expectedTotal = totalSamples === undefined || totalSamples === null ? null : num(totalSamples);
    if (!Number.isSafeInteger(total) || total <= 0 ||
        (expectedTotal !== null && total !== expectedTotal) || !svg) {
      clear();
      return;
    }

    var maxSeats = minSeats + counts.length - 1;
    var parties = coalitionParties(builder, mask);
    var partyLabel = parties.length ? parties.join(" + ") : "Inga partier";
    var accentParty = coalitionAccentParty(builder, mask);
    var accentColor = (accentParty && partyColors[accentParty]) || "#355f8b";
    var theme = deriveCoalitionTheme(accentColor);

    var majorityCount = counts.reduce(function (sum, count, index) {
      return sum + (minSeats + index >= MAJORITY ? count : 0);
    }, 0);
    var majorityShare = total > 0 ? majorityCount / total : 0;
    var patternId = "egh-majority-hatch-" + String(mask);
    // The chart uses a broad publication-style coordinate system.  Text is
    // deliberately sized in SVG units so it remains readable when the same
    // figure scales down to a 360px viewport.
    var plot = { left: 108, top: 60, width: 614, height: 230 };
    plot.right = plot.left + plot.width;
    plot.bottom = plot.top + plot.height;
    var supportSpan = Math.max(1, maxSeats - minSeats + 1);
    var padding = Math.max(2, Math.ceil(supportSpan * 0.06));
    var domainStart = Math.max(0, Math.min(minSeats, MAJORITY) - padding);
    var domainEnd = Math.min(CHAMBER, Math.max(maxSeats, MAJORITY) + padding);
    var domainSpan = Math.max(1, domainEnd - domainStart);
    var binWidth = plot.width / domainSpan;
    var thresholdX = plot.left + (MAJORITY - domainStart) * binWidth;
    var peak = counts.reduce(function (highest, count) {
      return Math.max(highest, count);
    }, 0);

    host.hidden = false;
    host.setAttribute("data-coalition-mask", String(mask));
    if (accentParty) {
      host.setAttribute("data-coalition-accent", accentParty);
      host.setAttribute("data-coalition-accent-color", accentColor);
    } else {
      host.removeAttribute("data-coalition-accent");
      host.removeAttribute("data-coalition-accent-color");
    }
    host.setAttribute("data-total-count", String(total));
    host.setAttribute("data-min-seats", String(minSeats));
    host.setAttribute("data-max-seats", String(maxSeats));
    if (host.style) {
      if (typeof host.style.setProperty === "function") {
        host.style.setProperty("--egh-accent", theme.accent);
        host.style.setProperty("--egh-below-fill", theme.belowFill);
        host.style.setProperty("--egh-below-stroke", theme.belowStroke);
        host.style.setProperty("--egh-majority-fill", theme.majorityFill);
        host.style.setProperty("--egh-majority-hatch", theme.majorityHatch);
        host.style.setProperty("--egh-majority-region", theme.majorityRegion);
      } else {
        host.style["--egh-accent"] = theme.accent;
        host.style["--egh-below-fill"] = theme.belowFill;
        host.style["--egh-below-stroke"] = theme.belowStroke;
        host.style["--egh-majority-fill"] = theme.majorityFill;
        host.style["--egh-majority-hatch"] = theme.majorityHatch;
        host.style["--egh-majority-region"] = theme.majorityRegion;
      }
    }

    // Keep the heading short; the validated sample count is explained once
    // in the context sentence and reused in the result block below.
    if (heading) {
      heading.textContent = "Mandatf\u00f6rdelning";
    }
    if (context) {
      var chipsHtml = parties.map(function (party) {
        return "<span class=\"egh-histogram__party-chip\" style=\"background:" +
          (partyColors[party] || "#777") + "\" aria-hidden=\"true\"></span>";
      }).join("");
      context.innerHTML =
        "<span class=\"egh-histogram__party-chips\" aria-hidden=\"true\">" + chipsHtml + "</span>" +
        "<span class=\"egh-histogram__party-label\">" + escapeHtml(partyLabel) + "</span>" +
        ". Varje stapel visar hur ofta regeringen fick ett visst antal mandat i modellens " +
        grouped(total) + " simuleringar.";
    }
    if (majorityResult) {
      majorityResult.hidden = false;
      if (majorityShareText) majorityShareText.textContent = histogramProbability(entry.prob_majority);
      if (majorityDetailText) {
        majorityDetailText.textContent = grouped(majorityCount) + " av " + grouped(total) +
          " simuleringar gav minst " + MAJORITY + " mandat.";
      }
    }
    // The four summaries the publication already carries for this exact
    // combination, printed beside the chart they describe.  Every value is a
    // lookup on the same entry the histogram was drawn from: nothing here is
    // recomputed from the counts, so the grid and the bars cannot disagree.
    if (stats) {
      stats.hidden = false;
      stats.innerHTML =
        summaryRow("median", "Medianmandat", format(entry.median_seats, 0)) +
        summaryRow("p50", "50\u00a0% prognosintervall", rangeText(entry.p25_seats, entry.p75_seats, 0)) +
        summaryRow("p80", "80\u00a0% prognosintervall", rangeText(entry.p10_seats, entry.p90_seats, 0)) +
        summaryRow("p90", "90\u00a0% prognosintervall", rangeText(entry.p05_seats, entry.p95_seats, 0));
    }
    if (status) {
      status.textContent = "";
      status.hidden = true;
    }

    svg.innerHTML = "";
    // Keep the SVG as a named group so focusable bins remain visible to
    // assistive technology; a root role=img would flatten those descendants
    // in several browser accessibility trees.
    svg.setAttribute("role", "group");
    svg.setAttribute("aria-labelledby", "election-government-histogram-title election-government-histogram-description");
    svg.setAttribute("aria-label", "Mandatf\u00f6rdelning f\u00f6r " + partyLabel + " med majoritetsgr\u00e4nsen vid " + MAJORITY + " mandat");
    svg.setAttribute("data-coalition-mask", String(mask));
    svg.appendChild(svgNode("title", { id: "election-government-histogram-title" },
      "Mandatf\u00f6rdelning f\u00f6r " + partyLabel));
    var description = "Mandatf\u00f6rdelning f\u00f6r " + partyLabel + " fr\u00e5n " + minSeats + " till " + maxSeats +
      " mandat. " + grouped(majorityCount) + " av " + grouped(total) +
      " simuleringar, " + percent(majorityShare * 100, 2) + ", n\u00e5r minst " + MAJORITY + " mandat.";
    svg.appendChild(svgNode("desc", { id: "election-government-histogram-description" }, description));

    var defs = svgNode("defs", {});
    var pattern = svgNode("pattern", {
      id: patternId,
      patternUnits: "userSpaceOnUse",
      width: "8",
      height: "8"
    });
    pattern.appendChild(svgNode("rect", {
      width: "8",
      height: "8",
      fill: theme.majorityFill,
      opacity: "0.82"
    }));
    pattern.appendChild(svgNode("path", {
      d: "M-2,2 L2,-2 M0,8 L8,0 M6,10 L10,6",
      class: "egh-hatch",
      stroke: theme.majorityHatch
    }));
    defs.appendChild(pattern);
    svg.appendChild(defs);

    // Round steps on the share axis (0, 1, 2, 3, 4, 5 % rather than fractions
    // of the tallest bar): the smallest round step that covers the tallest
    // bar in at most five intervals, and the bars scaled to the top tick.
    var peakShare = total > 0 ? 100 * peak / total : 0;
    var shareStep = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50].filter(function (step) {
      return peakShare <= step * 5;
    })[0] || 25;
    var shareTop = Math.max(shareStep, Math.ceil(peakShare / shareStep - 1e-9) * shareStep);
    var shareDigits = shareStep < 1 ? 1 : 0;
    var grid = svgNode("g", { class: "egh-grid", "aria-hidden": "true" });
    for (var share = 0; share <= shareTop + 1e-9; share += shareStep) {
      var y = plot.bottom - plot.height * (share / shareTop);
      grid.appendChild(svgNode("line", {
        x1: plot.left, y1: y, x2: plot.right, y2: y, class: "egh-grid__line"
      }));
      grid.appendChild(svgNode("text", {
        x: plot.left - 8, y: y + 4, class: "egh-axis__tick", "text-anchor": "end"
      }, format(share, shareDigits) + NBSP + "%"));
    }
    svg.appendChild(grid);

    var majorityWidth = Math.max(0, plot.right - thresholdX);
    if (majorityWidth > 0) {
      svg.appendChild(svgNode("rect", {
        x: thresholdX, y: plot.top, width: majorityWidth, height: plot.height,
        class: "egh-majority-region", fill: theme.majorityRegion, "aria-hidden": "true"
      }));
    }
    if (thresholdX > plot.left) {
      svg.appendChild(svgNode("rect", {
        x: plot.left, y: plot.top, width: thresholdX - plot.left, height: plot.height,
        class: "egh-below-region", "aria-hidden": "true"
      }));
    }

    var bins = svgNode("g", { class: "egh-bins" });
    counts.forEach(function (count, index) {
      var seat = minSeats + index;
      var reachesMajority = seat >= MAJORITY;
      var height = total > 0 ? (100 * count / total / shareTop) * plot.height : 0;
      var x = plot.left + (seat - domainStart) * binWidth;
      var gap = Math.min(0.35, binWidth * 0.12);
      var bin = svgNode("g", {
        class: "egh-bin " + (reachesMajority ? "egh-bin--majority" : "egh-bin--below"),
        tabindex: "0",
        role: "img",
        "data-seat": String(seat),
        "data-count": String(count),
        "data-share": (count / total).toFixed(8),
        "data-majority": reachesMajority ? "majority" : "below",
        "data-coalition-mask": String(mask),
        "aria-label": histogramBinLabel(seat, count, total)
      });
      bin.appendChild(svgNode("rect", {
        x: x + gap,
        y: plot.bottom - height,
        width: Math.max(0.2, binWidth - gap * 2),
        height: height,
        class: "egh-bin__bar",
        fill: reachesMajority ? "url(#" + patternId + ")" : theme.belowFill,
        stroke: reachesMajority ? theme.majorityHatch : theme.belowStroke,
        "stroke-width": "0.7",
        "aria-hidden": "true"
      }));
      // A low-frequency bin still needs a usable focus and hover target.  The
      // transparent hit area fills the bin's lane without changing the bar's
      // exact height or its frequency meaning.
      bin.appendChild(svgNode("rect", {
        x: x + gap,
        y: plot.top,
        width: Math.max(0.2, binWidth - gap * 2),
        height: plot.height,
        class: "egh-bin__hit",
        fill: "transparent",
        "aria-hidden": "true"
      }));
      function showBin() {
        if (!status) return;
        status.textContent = histogramBinLabel(seat, count, total);
        status.hidden = false;
      }
      if (bin.addEventListener) {
        bin.addEventListener("mouseenter", showBin);
        bin.addEventListener("focus", showBin);
        bin.addEventListener("click", showBin);
        bin.addEventListener("keydown", function (event) {
          if (event && (event.key === "Enter" || event.key === " ")) {
            if (event.preventDefault) event.preventDefault();
            showBin();
          }
        });
      }
      bins.appendChild(bin);
    });
    svg.appendChild(bins);

    svg.appendChild(svgNode("line", {
      x1: plot.left, y1: plot.bottom, x2: plot.right, y2: plot.bottom,
      class: "egh-axis__line", "aria-hidden": "true"
    }));
    // Labels are sized in SVG units (16 on wide screens, 26 on phones, where
    // the figure scales down), so the spacing they need is fixed in the same
    // units: room for a three-digit label at the phone size plus a gap. The
    // step is the smallest round number of seats that gives that room on this
    // domain -- every 5 seats for a narrow distribution, every 20 or 25 for a
    // wide one -- instead of a fixed 5 that crowded 25 labels into the axis.
    var labelRoom = 64;
    var tickStep = [5, 10, 20, 25, 50, 100].filter(function (step) {
      return step * binWidth >= labelRoom;
    })[0] || 100;
    var axisValues = [MAJORITY];
    for (var tick = Math.ceil(domainStart / tickStep) * tickStep; tick <= domainEnd; tick += tickStep) {
      // 175 is always labelled; a regular tick too close to it gives way.
      if (Math.abs(tick - MAJORITY) * binWidth >= labelRoom) axisValues.push(tick);
    }
    axisValues.sort(function (a, b) { return a - b; });
    axisValues.filter(function (value, index, values) {
      return values.indexOf(value) === index;
    }).forEach(function (value) {
      var x = plot.left + (value - domainStart) * binWidth;
      svg.appendChild(svgNode("line", {
        x1: x, y1: plot.bottom, x2: x, y2: plot.bottom + 6,
        class: "egh-axis__mark", "aria-hidden": "true"
      }));
      svg.appendChild(svgNode("text", {
        x: x, y: plot.bottom + 24, class: "egh-axis__label",
        "text-anchor": value === domainStart ? "start" : (value === domainEnd ? "end" : "middle")
      }, String(value)));
    });
    svg.appendChild(svgNode("text", {
      x: plot.left + plot.width / 2, y: 345, class: "egh-x-axis-label", "text-anchor": "middle"
    }, "Mandat tillsammans"));
    svg.appendChild(svgNode("text", {
      x: plot.left, y: plot.top - 38, class: "egh-y-axis-label", "text-anchor": "start"
    }, "Andel simuleringar"));

    // The majority rule is the one mark that stays neutral: it is a property
    // of the Riksdag, not of the coalition being drawn, so it is never tinted
    // with the accent.
    svg.appendChild(svgNode("line", {
      x1: thresholdX, y1: plot.top, x2: thresholdX, y2: plot.bottom,
      class: "egh-threshold", "stroke-dasharray": "6 5", "data-seat": String(MAJORITY),
      "aria-label": "Majoritetsgr\u00e4ns: 175 mandat"
    }));
    var thresholdText = svgNode("text", {
      x: thresholdX,
      y: plot.top - 17,
      class: "egh-threshold__label",
      "text-anchor": "middle",
      "data-seat": String(MAJORITY)
    }, "Majoritetsgr\u00e4ns: 175 mandat");
    svg.appendChild(thresholdText);

    var textWidth = 0;
    try {
      if (thresholdText.getComputedTextLength) {
        textWidth = thresholdText.getComputedTextLength();
      }
    } catch (_) {}

    var padX = 14;
    var isLargeFont = textWidth > 320;
    var boxWidth = Math.round(textWidth > 30 ? textWidth + padX * 2 : 216);
    var boxHeight = isLargeFont ? 38 : 27;
    var boxY = isLargeFont ? plot.top - 44 : plot.top - 34;
    var halfBox = boxWidth / 2;
    var thresholdLabelX = Math.round(Math.min(plot.right - halfBox, Math.max(plot.left + halfBox, thresholdX + 108)));

    thresholdText.setAttribute("x", String(thresholdLabelX));

    var thresholdBg = svgNode("rect", {
      x: thresholdLabelX - halfBox,
      y: boxY,
      width: boxWidth,
      height: boxHeight,
      rx: 4,
      class: "egh-threshold__label-bg",
      "aria-hidden": "true"
    });
    svg.insertBefore(thresholdBg, thresholdText);

    if (textAlternative) {
      textAlternative.textContent = partyLabel + " fick majoritet i " +
        histogramProbability(entry.prob_majority) + " av simuleringarna." +
        " Utfallet varierade mellan " + minSeats + " och " + maxSeats + " mandat.";
    }
  }

  // The one gate both coalition views pass through.  1.2 publishes the
  // summaries they need; 1.3 additionally requires the exact histograms on
  // every entry.  Anything else -- 1.1 included -- yields null, and every
  // panel built on the coalition table stays hidden.  Validating once and
  // sharing the result keeps the two views on provably the same payload.
  function validatedCoalitionBuilder(groups, totalSamples) {
    // 1.4 is 1.3 plus metadata only (election_noise_law / election_noise_candidate)
    // and 1.5 adds geography.json beside it; groups.json keeps the 1.3 coalition
    // contract, histograms included.  Without accepting them the builder returns
    // null and every panel built on the coalition table silently vanishes from a
    // perfectly valid publication.
    var COALITION_SCHEMAS = ["1.2", "1.3", "1.4", "1.5"];
    var HISTOGRAM_SCHEMAS = ["1.3", "1.4", "1.5"];
    if (!groups || COALITION_SCHEMAS.indexOf(groups.schema_version) === -1) {
      return null;
    }
    var histogramRequired = HISTOGRAM_SCHEMAS.indexOf(groups.schema_version) !== -1;
    if (!validCoalitionBuilder(groups.coalition_builder, histogramRequired, totalSamples)) {
      return null;
    }
    return groups.coalition_builder;
  }

  // The forecast builder: every seat count is a lookup in the published
  // coalition table, and the summary adds the interval, the majority
  // probability and the exact histogram for the chosen government.
  function renderGovernmentBuilder(builder, totalSamples) {
    if (!byId("election-government-builder") || !builder) return;
    var summary = byId("election-government-results");
    var histogram = byId("election-government-histogram");

    function medianOf(mask) {
      var entry = coalitionLookup(builder, mask);
      var value = entry ? num(entry.median_seats) : null;
      return value === null ? 0 : Math.max(0, value);
    }

    // Draws the summary and returns the sentence the live region should
    // carry for the resulting state; the caller prefixes whatever just
    // happened, so a move and its consequence are announced together.
    function renderSummary(governmentMask, opposition) {
      var entry = coalitionLookup(builder, governmentMask);
      var chosen = governmentMask !== 0;
      if (!summary) return "";
      summary.hidden = !chosen;
      summary.setAttribute("data-government-mask", chosen ? String(governmentMask) : "");
      summary.setAttribute("data-opposition-mask", chosen ? String(opposition) : "");
      // The evaluated coalition is the government and nothing else.
      summary.setAttribute("data-coalition-mask", chosen ? String(governmentMask) : "");
      // The histogram is the government's own combination and nothing else:
      // the same mask the summary is looked up with, never a union with the
      // opposition.  An empty government and a 1.2 publication both clear it.
      renderCoalitionHistogram(histogram, chosen ? entry : null, builder,
        governmentMask, totalSamples);
      if (!chosen || !entry) {
        summary.innerHTML = "";
        return ZONE_HINTS.government;
      }

      var governmentSeats = format(entry.median_seats, 0) + " mandat";
      var oppositionSeats = format(medianOf(opposition), 0) + " mandat";
      var range = rangeText(entry.p05_seats, entry.p95_seats, 0) + " mandat";
      var chance = probability(entry.prob_majority);
      // A schema-1.2 entry has no exact histogram to reveal.  Keep its
      // compatibility summary intact, but do not leave a dead link behind.
      var discoverability = entry.seat_histogram && histogram && !histogram.hidden
        ? "<div class=\"eg-summary__discoverability\">" +
            "<span>Median: " + escapeHtml(format(entry.median_seats, 0)) +
            " mandat · Majoritet: " + escapeHtml(histogramProbability(entry.prob_majority)) + " · </span>" +
            "<a class=\"eg-summary__histogram-link\" href=\"#election-government-histogram\">" +
              "Visa mandatfördelningen ↓" +
            "</a>" +
          "</div>"
        : "";
      // The opposition row is its own coalition's median, looked up on its
      // own mask.  It is a contrast, not a second majority claim, so no
      // probability is printed for it.
      summary.innerHTML =
        summaryRow("government", ZONE_NAMES.government, governmentSeats) +
        summaryRow("opposition", ZONE_NAMES.opposition, oppositionSeats) +
        summaryRow("interval", "90 % prognosintervall", range) +
        summaryRow("probability", "Sannolikhet för minst " + MAJORITY + " mandat", chance) +
        discoverability;

      var histogramLink = discoverability
        ? summary.querySelector(".eg-summary__histogram-link") : null;
      if (histogramLink && histogram && histogram.addEventListener) {
        histogramLink.addEventListener("click", function (event) {
          // The href remains a normal anchor fallback for older browsers.  If
          // smooth scrolling is available, use it only after an explicit
          // click; rendering and dragging never move the page.
          if (!histogram.scrollIntoView || typeof histogram.scrollIntoView !== "function") return;
          if (event && event.preventDefault) event.preventDefault();
          try {
            histogram.scrollIntoView({ behavior: "smooth", block: "start" });
          } catch (error) {
            histogram.scrollIntoView();
          }
        });
      }

      var oppositionParties = coalitionParties(builder, opposition);
      return "Regering " + coalitionParties(builder, governmentMask).join(" + ") + ", " +
        governmentSeats + "; 90-procentigt prognosintervall " + range +
        "; sannolikhet för minst " + MAJORITY + " mandat " + chance + ". " +
        (oppositionParties.length
          ? "Opposition " + oppositionParties.join(" + ") + ", " + oppositionSeats + "."
          : "Inga partier i opposition.");
    }

    mountGovernmentBuilder({
      partyOrder: builder.party_order,
      ids: {
        section: "election-government-builder",
        governmentBar: "election-government-bar",
        oppositionBar: "election-opposition-bar",
        governmentColumn: "election-government-column",
        oppositionColumn: "election-opposition-column",
        governmentTotal: "election-government-total",
        oppositionTotal: "election-opposition-total",
        presets: "election-builder-presets",
        reset: "election-builder-reset",
        announcement: "election-government-announcement"
      },
      // A single party's median is the lookup for its own one-bit mask:
      // still the published table, never a browser-side recomputation.
      partySeats: function (party) {
        var index = builder.party_order.indexOf(party);
        return index === -1 ? 0 : medianOf(1 << index);
      },
      coalitionSeats: medianOf,
      blockSeatsText: " mandat i median",
      barTotalText: "Median tillsammans ",
      renderSummary: renderSummary
    });
  }

  // The same builder on the certified result: every seat count is what the
  // parties actually won, so a combination's seats are an exact sum and the
  // only question left is whether it reaches 175.  There is no interval, no
  // probability and no histogram -- nothing here is uncertain.
  function renderResultGovernmentBuilder(result) {
    if (!byId("election-result-builder") || !result) return;
    var order = { party_order: COALITION_PARTY_ORDER };
    var summary = byId("election-result-government-results");

    function partySeats(party) {
      var entry = result.parties[party];
      return entry ? entry.seats : 0;
    }

    function seatsOf(mask) {
      return coalitionParties(order, mask).reduce(function (sum, party) {
        return sum + partySeats(party);
      }, 0);
    }

    function renderSummary(governmentMask, opposition) {
      var chosen = governmentMask !== 0;
      if (!summary) return "";
      summary.hidden = !chosen;
      summary.setAttribute("data-government-mask", chosen ? String(governmentMask) : "");
      summary.setAttribute("data-opposition-mask", chosen ? String(opposition) : "");
      if (!chosen) {
        summary.innerHTML = "";
        return ZONE_HINTS.government;
      }
      var seats = seatsOf(governmentMask);
      var governmentSeats = format(seats, 0) + " mandat";
      var oppositionSeats = format(seatsOf(opposition), 0) + " mandat";
      // The cell is narrow, so it carries the verdict and the margin; the
      // live region spells the margin out.
      var margin = seats - MAJORITY;
      var majorityShort = margin >= 0
        ? "Ja" + (margin > 0 ? ", +" + format(margin, 0) : "")
        : "Nej, −" + format(-margin, 0);
      var majority = margin > 0
        ? "Ja, " + format(margin, 0) + " mandat över gränsen"
        : margin === 0 ? "Ja, precis på gränsen"
          : "Nej, " + format(-margin, 0) + " mandat saknas";
      summary.innerHTML =
        summaryRow("government", ZONE_NAMES.government, governmentSeats) +
        summaryRow("opposition", ZONE_NAMES.opposition, oppositionSeats) +
        summaryRow("majority", "Egen majoritet", majorityShort);

      var oppositionParties = coalitionParties(order, opposition);
      return "Regering " + coalitionParties(order, governmentMask).join(" + ") + ", " +
        governmentSeats + " i valet " + result.year + "; egen majoritet: " + majority + ". " +
        (oppositionParties.length
          ? "Opposition " + oppositionParties.join(" + ") + ", " + oppositionSeats + "."
          : "Inga partier i opposition.");
    }

    setText("election-result-builder-intro", "Dra partierna mellan Opposition och Regering och se " +
      "hur många mandat sidorna fick i valet " + result.year + ".");
    mountGovernmentBuilder({
      partyOrder: COALITION_PARTY_ORDER,
      ids: {
        section: "election-result-builder",
        governmentBar: "election-result-government-bar",
        oppositionBar: "election-result-opposition-bar",
        governmentColumn: "election-result-government-column",
        oppositionColumn: "election-result-opposition-column",
        governmentTotal: "election-result-government-total",
        oppositionTotal: "election-result-opposition-total",
        presets: "election-result-builder-presets",
        reset: "election-result-builder-reset",
        announcement: "election-result-government-announcement"
      },
      partySeats: partySeats,
      coalitionSeats: seatsOf,
      blockSeatsText: " mandat",
      barTotalText: "Tillsammans ",
      renderSummary: renderSummary
    });
  }

  // The drag-and-drop panel itself, shared by the forecast and the result.
  // `spec` supplies where the seat counts come from and what the summary
  // says; the partition, the dragging and the presets are the same for both.
  function mountGovernmentBuilder(spec) {
    var ids = spec.ids;
    var section = byId(ids.section);
    if (!section) return;
    var builder = { party_order: spec.partyOrder };

    // The bars are both the picture and the interaction: the mandate blocks
    // inside them are what a pointer grabs, and the bar a block is dropped
    // on is the side it moves to.  There is no second set of controls.
    var bars = {
      government: byId(ids.governmentBar),
      opposition: byId(ids.oppositionBar)
    };
    var heads = {
      government: byId(ids.governmentColumn),
      opposition: byId(ids.oppositionColumn)
    };
    var totalIds = {
      government: ids.governmentTotal,
      opposition: ids.oppositionTotal
    };
    var resetButton = byId(ids.reset);

    // Every party in the published order, as a single bitmask.  The two sides
    // partition it: government | opposition is always this, and
    // government & opposition is always 0.
    var FULL_MASK = (1 << builder.party_order.length) - 1;
    // The one piece of state in the panel.  Everything else about the
    // partition is derived from it, so the two sides cannot drift apart.
    var governmentMask = 0;
    var drag = null;

    // The stack follows the chamber's left-to-right seating order.
    var stackOrder = seatingOrder.filter(function (party) {
      return builder.party_order.indexOf(party) !== -1;
    });

    // The preset governments, resolved to masks from the published
    // party_order.  A preset naming a party the publication does not carry is
    // dropped rather than guessed at.
    var presets = GOVERNMENT_PRESETS.map(function (parties) {
      var mask = maskForParties(builder, parties);
      return mask === null ? null : { parties: parties, mask: mask };
    }).filter(function (preset) {
      return preset !== null;
    });
    var presetButtons = [];

    function oppositionMask() {
      return FULL_MASK ^ governmentMask;
    }

    function maskOf(zone) {
      return zone === ZONE_GOVERNMENT ? governmentMask : oppositionMask();
    }

    function bitOf(party) {
      var index = builder.party_order.indexOf(party);
      return index === -1 ? 0 : 1 << index;
    }

    function partyMedian(party) {
      return spec.partySeats(party);
    }

    function medianOf(mask) {
      return spec.coalitionSeats(mask);
    }

    function zoneOf(party) {
      return (governmentMask & bitOf(party)) !== 0 ? ZONE_GOVERNMENT : ZONE_OPPOSITION;
    }

    function otherZone(zone) {
      return zone === ZONE_GOVERNMENT ? ZONE_OPPOSITION : ZONE_GOVERNMENT;
    }

    function fullName(party) {
      return (partyNames[party] || party) + " (" + abbr(party) + ")";
    }

    // The only mutation of the state.  Setting or clearing the one bit is the
    // whole move: the opposition follows because it is derived, so the two
    // sides can never disagree about where a party is.
    function move(party, zone) {
      var bit = bitOf(party);
      if (bit === 0) return;
      if (zone === ZONE_GOVERNMENT) governmentMask |= bit;
      else governmentMask &= ~bit;
      render(fullName(party) + " flyttades till " + ZONE_NAMES[zone] + ".");
    }

    function blockLabel(party, zone) {
      return fullName(party) + ", " + format(partyMedian(party), 0) +
        spec.blockSeatsText + ", i " + ZONE_NAMES[zone] + ". Dra till " +
        ZONE_NAMES[otherZone(zone)] + ".";
    }

    // --- Pointer dragging ------------------------------------------------
    // One pointer code path covers mouse, pen and touch, so the primary
    // interaction behaves the same everywhere instead of relying on the
    // HTML5 drag events, which never fire on a touchscreen.

    function paintZones() {
      ZONE_SEQUENCE.forEach(function (zone) {
        var host = bars[zone];
        if (!host) return;
        var cls = ZONE_CLASS;
        if (drag && drag.active) {
          // There is exactly one legal target -- the side the block is not
          // already in -- and it says so for as long as the block is in
          // flight.
          if (zone !== drag.from) cls += " is-droppable";
          if (zone === drag.over) cls += " is-dragover";
        }
        host.className = cls;
      });
    }

    // The ghost is anchored at the viewport origin by the stylesheet and moved
    // with a transform, so a pointer move costs a compositor commit rather
    // than a layout of a fixed-position element on the main thread.  The grab
    // offset is carried through unchanged: the pixel the reader grabbed stays
    // under the pointer for the whole drag.
    function positionGhost(x, y) {
      if (!drag || !drag.ghost) return;
      drag.ghost.style.transform =
        "translate3d(" + (x - drag.offsetX) + "px, " + (y - drag.offsetY) + "px, 0)";
    }

    // Pointer events arrive faster than the screen refreshes.  Each one only
    // records where the pointer now is; the work -- moving the ghost, hit
    // testing for the bar underneath, repainting the zones -- happens once per
    // frame, against the newest position.  Nothing is interpolated: the ghost
    // jumps straight to the latest pointer position every frame.
    function trackPointer() {
      if (!drag || !drag.active) return;
      positionGhost(drag.lastX, drag.lastY);
      var host = document.elementFromPoint
        ? zoneHostOf(document.elementFromPoint(drag.lastX, drag.lastY))
        : null;
      var over = host ? host.getAttribute("data-zone") : null;
      // Rewriting the bar classes restyles both bars, so it only happens when
      // the destination actually changed.
      if (over !== drag.over) {
        drag.over = over;
        paintZones();
      }
    }

    function scheduleTrack() {
      if (!drag || !drag.active || drag.frame !== null) return;
      if (typeof requestAnimationFrame !== "function") {
        trackPointer();
        return;
      }
      drag.frame = requestAnimationFrame(function () {
        if (!drag) return;
        drag.frame = null;
        trackPointer();
      });
    }

    function cancelTrack() {
      if (!drag || drag.frame === null) return;
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(drag.frame);
      drag.frame = null;
    }

    function cancelHold() {
      if (drag && drag.holdTimer !== null) {
        clearTimeout(drag.holdTimer);
        drag.holdTimer = null;
      }
    }

    function activateDrag(x, y) {
      cancelHold();
      var rect = drag.tile.getBoundingClientRect();
      // The ghost is decoration: it is invisible to hit testing, so
      // elementFromPoint still finds the bar underneath, and it is out of the
      // accessibility tree so nothing can reach a copy.  The block's own
      // height is a share of its bar, so the copy is pinned to the pixels the
      // original occupies rather than inheriting a percentage of the body.
      var ghost = drag.tile.cloneNode(true);
      ghost.className = drag.baseClass + " eg-bar__segment--ghost";
      ghost.removeAttribute("data-zone");
      ghost.setAttribute("aria-hidden", "true");
      ghost.removeAttribute("aria-label");
      ghost.style.width = rect.width + "px";
      ghost.style.height = rect.height + "px";
      document.body.appendChild(ghost);
      drag.ghost = ghost;
      drag.active = true;
      drag.tile.className = drag.baseClass + " is-dragging";
      positionGhost(x, y);
    }

    function endDrag(commit) {
      if (!drag) return;
      cancelHold();
      cancelTrack();
      var party = drag.party;
      var target = commit && drag.active ? drag.over : null;
      if (drag.ghost && drag.ghost.parentNode) {
        drag.ghost.parentNode.removeChild(drag.ghost);
      }
      if (drag.tile) {
        drag.tile.className = drag.baseClass;
        if (drag.pointerId !== null && drag.tile.releasePointerCapture) {
          try {
            drag.tile.releasePointerCapture(drag.pointerId);
          } catch (error) { /* the capture was already lost */ }
        }
      }
      drag = null;
      paintZones();
      // Dropping onto the side a block already occupies is a no-op rather
      // than a move, so the reader cannot create a duplicate by wobbling.
      if (target && target !== zoneOf(party)) move(party, target);
    }

    function attachDrag(tile, party, zone) {
      if (!tile.addEventListener) return;

      tile.addEventListener("pointerdown", function (event) {
        if (event.button !== undefined && event.button !== 0) return;
        var rect = tile.getBoundingClientRect();
        drag = {
          party: party, tile: tile, from: zone, over: null, active: false,
          baseClass: tile.className,
          touch: event.pointerType === "touch",
          startX: event.clientX, startY: event.clientY,
          lastX: event.clientX, lastY: event.clientY,
          offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
          ghost: null, holdTimer: null, frame: null,
          pointerId: event.pointerId === undefined ? null : event.pointerId
        };
        if (drag.pointerId !== null && tile.setPointerCapture) {
          try {
            tile.setPointerCapture(drag.pointerId);
          } catch (error) { /* capture unsupported; the keyboard still works */ }
        }
        // A finger that holds still is not scrolling.  The browser has not
        // committed to a pan while the touch is inside its own slop, so the
        // preventDefault on the first move after the hold is what keeps the
        // page still under the drag.
        if (drag.touch) {
          drag.holdTimer = setTimeout(function () {
            if (!drag || drag.active) return;
            drag.holdTimer = null;
            activateDrag(drag.lastX, drag.lastY);
            paintZones();
          }, HOLD_MS);
        }
      });

      tile.addEventListener("pointermove", function (event) {
        if (!drag || drag.tile !== tile) return;
        var dx = event.clientX - drag.startX;
        var dy = event.clientY - drag.startY;
        drag.lastX = event.clientX;
        drag.lastY = event.clientY;
        if (!drag.active) {
          if (drag.touch) {
            // Once the finger leaves the hold radius it is either scrolling
            // or dragging, and the two are told apart by direction.  The block
            // travels sideways to the other bar, so sideways starts a drag;
            // anything more vertical than horizontal is left to the browser,
            // which pans the page and cancels the pointer as it goes.
            if (Math.abs(dx) > HOLD_SLOP || Math.abs(dy) > HOLD_SLOP) cancelHold();
            if (Math.abs(dx) < DRAG_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return;
          } else if (Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) {
            return;
          }
          activateDrag(event.clientX, event.clientY);
          paintZones();
        }
        if (event.cancelable) event.preventDefault();
        scheduleTrack();
      });

      tile.addEventListener("pointerup", function () { endDrag(true); });
      // The browser takes the gesture over when it decides the page is being
      // scrolled.  That is a scroll, not a drag, and it ends here.
      tile.addEventListener("pointercancel", function () { endDrag(false); });
    }

    // --- Rendering -------------------------------------------------------

    // The preset row is built once.  Clicking a preset is the same single
    // state change a drag makes -- it sets the government mask, and the
    // opposition follows because it is derived -- so the two sides cannot
    // drift apart and no scrolling is triggered.
    function buildPresets() {
      var host = byId(ids.presets);
      if (!host) return;
      host.innerHTML = "";
      presets.forEach(function (preset) {
        var button = document.createElement("button");
        button.className = "eg-preset";
        button.setAttribute("type", "button");
        button.setAttribute("aria-pressed", "false");
        button.setAttribute("data-coalition-mask", String(preset.mask));
        var swatches = preset.parties.map(function (party) {
          return "<span class=\"eg-preset__swatch\" style=\"background:" +
            (partyColors[party] || "#777") + "\" aria-hidden=\"true\"></span>";
        }).join("");
        button.innerHTML =
          "<span class=\"eg-preset__swatches\" aria-hidden=\"true\">" + swatches + "</span>" +
          "<span class=\"eg-preset__label\">" + escapeHtml(preset.parties.join(" + ")) + "</span>";
        button.setAttribute("aria-label", "S\u00e4tt regeringen till " +
          preset.parties.join(" plus ") + ".");
        if (button.addEventListener) {
          button.addEventListener("click", function () {
            governmentMask = preset.mask;
            render("Regeringen sattes till " + preset.parties.join(" + ") + ".");
          });
        }
        presetButtons.push({ preset: preset, button: button });
        host.appendChild(button);
      });
    }

    // A preset is pressed exactly when the government is that combination and
    // nothing else.  Because the test is against the one piece of state,
    // dragging a party in or out of a preset clears it with no bookkeeping.
    function paintPresets() {
      presetButtons.forEach(function (item) {
        var active = item.preset.mask === governmentMask;
        item.button.className = "eg-preset" + (active ? " is-active" : "");
        item.button.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    // One mandate block.  The coloured block is the whole control: it is what
    // a pointer grabs and what a drop moves, so nothing else on the page has
    // to carry a duplicate of it.
    function buildSegment(party, zone, share) {
      var segment = document.createElement("span");
      // A party with a median of zero has no height to give, so it is drawn
      // as a small tab sitting on the bar's baseline instead.  The tab is
      // taken out of the flow (see the stylesheet), so it adds nothing to the
      // 0-349 scale -- it is a marker, not a segment.
      var zero = share <= 0;
      segment.className = "eg-bar__segment" + (zero ? " eg-bar__segment--zero" : "");
      if (!zero) segment.style.height = share.toFixed(3) + "%";
      segment.style.backgroundColor = partyColors[party] || "#777";
      segment.style.color = readableInk(partyColors[party]);
      segment.setAttribute("data-party", party);
      segment.setAttribute("data-side", zone);
      segment.setAttribute("aria-label", blockLabel(party, zone));
      // Native HTML5 dragging is switched off deliberately: it cannot reach
      // a touchscreen and would race the pointer handlers on a desktop.
      segment.setAttribute("draggable", "false");
      if (zero) {
        segment.innerHTML = "<span class=\"eg-bar__segment-label\">" +
          escapeHtml(abbr(party)) + "\u00a0\u00b7\u00a00</span>";
      } else if (share >= SEGMENT_LABEL_MIN_SHARE) {
        segment.innerHTML = "<span class=\"eg-bar__segment-label\">" + escapeHtml(abbr(party)) + "</span>";
      }
      attachDrag(segment, party, zone);
      return segment;
    }

    // Each side is drawn from its own mask on the shared 0-349 scale, so the
    // dashed rule can be read against either bar independently.
    function renderBar(key, mask) {
      var host = bars[key];
      var total = medianOf(mask);
      var members = stackOrder.filter(function (party) {
        return (mask & bitOf(party)) !== 0;
      });
      setText(totalIds[key], format(total, 0));
      if (heads[key]) heads[key].setAttribute("data-coalition-mask", String(mask));
      if (!host) return;
      host.innerHTML = "";

      var sum = members.reduce(function (carry, party) {
        return carry + partyMedian(party);
      }, 0);
      // Published medians are per combination, so a coalition's median is not
      // the sum of its parties' medians (they differ by a few seats).  The
      // segments keep the party mix but are scaled to the combination median
      // the panel prints, so the bar top and the printed number cannot
      // disagree on screen.
      var scale = sum > 0 ? total / sum : 0;
      var described = [];
      members.forEach(function (party) {
        var seats = partyMedian(party);
        var share = pct(seats * scale, CHAMBER);
        host.appendChild(buildSegment(party, key, share));
        described.push(abbr(party) + " " + format(seats, 0));
      });
      // Segments are appended bottom-first (the track is column-reverse), but
      // the description is read top-down, the way the stack is seen.
      host.setAttribute("aria-label", members.length
        ? BAR_NAMES[key] + ": " + described.reverse().join(", ") + ". " + spec.barTotalText +
          format(total, 0) + " av " + CHAMBER + " mandat."
        : BAR_NAMES[key] + ": inga partier valda.");
    }

    function render(moved) {
      ZONE_SEQUENCE.forEach(function (zone) {
        renderBar(zone, maskOf(zone));
      });
      var state = spec.renderSummary(governmentMask, oppositionMask());
      setText(ids.announcement,
        moved ? moved + " " + state : state);
      paintZones();
      paintPresets();
    }

    if (resetButton && resetButton.addEventListener) {
      resetButton.addEventListener("click", function () {
        governmentMask = 0;
        render();
        // After render, so the reset message is not immediately overwritten
        // by the empty-government prompt.
        setText(ids.announcement,
          "Alla \u00e5tta partier ligger i Opposition igen.");
        if (typeof resetButton.focus === "function") resetButton.focus();
      });
    }

    // Render before revealing: if a future render throws, the section stays
    // hidden instead of exposing an empty shell.
    buildPresets();
    render();
    section.hidden = false;
  }

  // ---------------------------------------------------------------------
  // 5. Government alternatives
  //
  // The same six combinations the builder offers as presets, drawn as six
  // rows on one shared seat scale.  Every row is a lookup in the published
  // coalition_builder: a combination's median, its intervals and its
  // majority probability are joint quantities of the simulation, so nothing
  // here is assembled from party medians and no party-coloured seat segments
  // are stacked.  The bands are neutral; the swatches carry party identity.
  // ---------------------------------------------------------------------
  function renderAlternatives(builder) {
    var section = byId("election-alternatives");
    var host = byId("election-alternatives-rows");
    if (!section || !host || !builder) return;

    var rows = [];
    GOVERNMENT_PRESETS.forEach(function (parties) {
      var mask = maskForParties(builder, parties);
      if (mask === null) return;
      var entry = coalitionLookup(builder, mask);
      if (!entry) return;
      rows.push({ parties: parties, mask: mask, entry: entry });
    });
    if (rows.length !== GOVERNMENT_PRESETS.length) return;

    // One domain for all six rows.  It is read off the published 90 %
    // intervals, padded a little, snapped to five-seat marks and always
    // widened to contain the majority rule, so every row is read against the
    // same scale and against the same vertical line at 175.
    var low = MAJORITY;
    var high = MAJORITY;
    rows.forEach(function (row) {
      var p05 = num(row.entry.p05_seats);
      var p95 = num(row.entry.p95_seats);
      if (p05 !== null && p05 < low) low = p05;
      if (p95 !== null && p95 > high) high = p95;
    });
    var pad = Math.max(2, Math.round((high - low) * 0.05));
    var domainStart = Math.max(0, Math.floor((low - pad) / 5) * 5);
    var domainEnd = Math.min(CHAMBER, Math.ceil((high + pad) / 5) * 5);
    if (domainEnd <= domainStart) domainEnd = Math.min(CHAMBER, domainStart + 5);
    var span = Math.max(1, domainEnd - domainStart);

    function place(value) {
      var parsed = num(value);
      if (parsed === null) return 0;
      return Math.max(0, Math.min(100, ((parsed - domainStart) / span) * 100));
    }

    var thresholdLeft = place(MAJORITY);

    host.innerHTML = "";
    rows.forEach(function (row) {
      var entry = row.entry;
      var p05 = place(entry.p05_seats);
      var p95 = place(entry.p95_seats);
      var p25 = place(entry.p25_seats);
      var p75 = place(entry.p75_seats);
      var median = place(entry.median_seats);
      var name = row.parties.join(" + ");
      var swatches = row.parties.map(function (party) {
        return "<span class=\"ev-swatch\" style=\"background:" +
          (partyColors[party] || "#777") + "\" aria-hidden=\"true\"></span>";
      }).join("");
      // Two decimals, the same convention the exact histogram prints, so a
      // reader can reconcile a row with the chart above it.
      var chance = histogramProbability(entry.prob_majority);
      var node = document.createElement("div");
      node.className = "ea-row";
      node.setAttribute("role", "listitem");
      node.setAttribute("data-coalition-mask", String(row.mask));
      node.setAttribute("data-median-seats", String(entry.median_seats));
      node.innerHTML =
        "<span class=\"ea-name\">" +
          "<span class=\"ea-name__swatches\" aria-hidden=\"true\">" + swatches + "</span>" +
          "<span class=\"ea-name__text\">" + escapeHtml(name) + "</span>" +
        "</span>" +
        "<span class=\"ea-chart\" aria-hidden=\"true\">" +
          "<span class=\"ea-track\">" +
            "<span class=\"ea-threshold\" style=\"left:" + thresholdLeft.toFixed(3) + "%\"></span>" +
            "<span class=\"ea-band ea-band--90\" style=\"left:" + p05.toFixed(3) +
              "%;width:" + Math.max(0.4, p95 - p05).toFixed(3) + "%\"></span>" +
            "<span class=\"ea-band ea-band--50\" style=\"left:" + p25.toFixed(3) +
              "%;width:" + Math.max(0.4, p75 - p25).toFixed(3) + "%\"></span>" +
            "<span class=\"ea-median-mark\" style=\"left:" + median.toFixed(3) + "%\"></span>" +
          "</span>" +
        "</span>" +
        "<span class=\"ea-prob\"><span class=\"ea-prob__value\">" + escapeHtml(chance) +
          "</span><span class=\"ea-prob__word\">majoritet</span></span>";
      node.setAttribute("aria-label", row.parties.join(" plus ") + ": median " +
        format(entry.median_seats, 0) + " mandat, centralt 50-procentigt prognosintervall " +
        rangeText(entry.p25_seats, entry.p75_seats, 0) +
        " mandat, centralt 90-procentigt prognosintervall " +
        rangeText(entry.p05_seats, entry.p95_seats, 0) +
        " mandat, sannolikhet f\u00f6r minst " + MAJORITY + " mandat " + chance + ".");
      host.appendChild(node);
    });

    // The axis belongs to all six rows at once, so it is drawn from the same
    // domain and carries the majority rule as its one emphasised tick.  The
    // step is chosen so the labels stay apart at phone width.
    var axis = byId("election-alternatives-axis");
    if (axis) {
      var step = 5;
      [5, 10, 20, 25, 50].some(function (candidate) {
        step = candidate;
        return span / candidate <= 6;
      });
      var ticks = "";
      for (var value = Math.ceil(domainStart / step) * step; value <= domainEnd; value += step) {
        // Drop a regular tick that would sit on top of the majority label.
        if (Math.abs(value - MAJORITY) < step * 0.5) continue;
        ticks += axisTick(place(value), String(value), false);
      }
      ticks += axisTick(thresholdLeft, String(MAJORITY), true);
      axis.innerHTML =
        "<span class=\"ea-axis__spacer\" aria-hidden=\"true\"></span>" +
        "<span class=\"ea-axis__track\" aria-hidden=\"true\">" + ticks + "</span>" +
        "<span class=\"ea-axis__unit\" aria-hidden=\"true\">mandat</span>";
    }

    host.setAttribute("data-domain-start", String(domainStart));
    host.setAttribute("data-domain-end", String(domainEnd));
    // Populate before revealing, so a throw leaves the section hidden rather
    // than exposing an empty shell.
    section.hidden = false;
  }

  // ---------------------------------------------------------------------
  // 5. The comparison baseline
  //
  // change_since_prior names its baseline by identity -- a snapshot id and
  // that snapshot's deterministic payload hash -- never by position.  The
  // baseline is therefore not reliably the publication that came out just
  // before this one: an intraday re-run can compare against the previous
  // evening's snapshot with a later publication sitting in between, which is
  // exactly what "föregående prognos" would misreport.  So the page resolves
  // the named snapshot against the generations this build ships, verifies the
  // payload hash before believing it, and prints that snapshot's own
  // generated_at_utc.  When it cannot be resolved the wording falls back to
  // the published prior_as_of date rather than inventing an ordering.
  //
  // The resolved snapshot names the baseline in both change captions.
  // ---------------------------------------------------------------------
  var GENERATION_PATTERN = /^\d{8}T\d{6}Z-[A-Za-z0-9_-]+$/;

  // The publication generations this build ships, enumerated into the page at
  // build time from the published directory itself.  A static site has no
  // directory listing to ask, and no generation is written by hand here.
  function publishedGenerations() {
    var node = byId("election-publication-generations");
    if (!node) return [];
    var parsed;
    try {
      parsed = JSON.parse(node.textContent || "[]");
    } catch (error) {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(function (value) {
      return typeof value === "string" && GENERATION_PATTERN.test(value);
    });
  }

  // ---------------------------------------------------------------------
  // Polling freshness
  //
  // A forecast is re-run without new polling all the time -- an intraday
  // re-publication, or a quiet stretch between houses.  The re-run has a
  // shorter horizon to election day, so the medians and the intervals do move,
  // and a reader who sees only the newer timestamp reads that movement as new
  // opinion data.  It is not; the polling input behind it is the same.  So the
  // page says so, in the one case where it can prove it.
  //
  // "The same" is `input_hashes.poll_data_hash`, which is the identity of the
  // polling input and the only field that answers this exactly.  Neither date
  // does: `as_of` advances on a quiet re-run (so it would stay silent when the
  // note is most needed), and the newest poll date lives outside the frozen
  // bundle.  The hash is byte-exact and is in every publication's metadata.
  //
  // Proving it needs the publication this one followed.  The generations this
  // build ships are enumerated into the page at build time and each directory
  // is named for its own publication instant, so the predecessor is the
  // greatest name below the current one -- an ordering this page can actually
  // establish, unlike the hash-named comparison baseline above.  The fetched
  // metadata is believed only when it agrees with the directory it came from,
  // and anything less than that resolves to null and prints nothing.
  // ---------------------------------------------------------------------
  function generationInstant(generation) {
    return String(generation).split("-")[0];
  }

  function compactInstant(iso) {
    var match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(String(iso || ""));
    return match
      ? match[1] + match[2] + match[3] + "T" + match[4] + match[5] + match[6] + "Z"
      : null;
  }

  function precedingGeneration(current) {
    if (typeof current !== "string") return null;
    var earlier = publishedGenerations().filter(function (generation) {
      return generation < current;
    }).sort();
    return earlier.length ? earlier[earlier.length - 1] : null;
  }

  function loadPrecedingPublication(current) {
    var generation = precedingGeneration(current);
    if (!generation) return Promise.resolve(null);
    return getJson("metadata.json", base + "/versions/" + generation).then(function (metadata) {
      if (!metadata || !pollDataHash(metadata) ||
        compactInstant(metadata.generated_at_utc) !== generationInstant(generation)) {
        return null;
      }
      return metadata;
    }, function () {
      return null;
    });
  }

  function pollDataHash(metadata) {
    return (metadata && metadata.input_hashes &&
      typeof metadata.input_hashes.poll_data_hash === "string")
      ? metadata.input_hashes.poll_data_hash : null;
  }

  // Silence is the default: the line appears only when the preceding
  // publication is resolved, carries a printable instant, and drew on the very
  // same polling input.  Naming that publication by its instant keeps the
  // claim checkable rather than asking the reader to trust an ordering.
  //
  // Two things this deliberately does not say.
  //
  // It does not say the forecast is unchanged, or that it rests on the same
  // inputs.  An equal `poll_data_hash` establishes exactly one thing -- that
  // the poll source behind both publications is byte-identical, so no new
  // individual measurement entered -- and the publication carries four other
  // input hashes this never looks at.  The sentence is therefore scoped to the
  // polls, which is what the hash actually witnesses.
  //
  // And it does not claim a shorter horizon on its own.  The model's horizon
  // runs from `as_of` to election day, so an intraday re-run against an
  // unchanged anchor has exactly the horizon its predecessor had --
  // 20260828T064703Z followed 20260827T205828Z with both anchored on
  // 2026-08-24.  The horizon sentence is added only once the anchor dates have
  // been compared and the anchor has actually moved forward.
  function renderPollFreshness(metadata, preceding) {
    var node = byId("election-hero-poll-freshness");
    if (!node) return;
    var hash = pollDataHash(metadata);
    var stamp = preceding ? stockholmDateTime(preceding.generated_at_utc) : null;
    if (!hash || !stamp || pollDataHash(preceding) !== hash) {
      node.textContent = "";
      node.hidden = true;
      return;
    }
    var anchor = typeof metadata.as_of === "string" ? metadata.as_of : null;
    var priorAnchor = typeof preceding.as_of === "string" ? preceding.as_of : null;
    var anchorMoved = anchor !== null && priorAnchor !== null && anchor > priorAnchor;
    node.textContent = "Inga nya enskilda m\u00e4tningar i underlaget sedan " +
      "f\u00f6reg\u00e5ende prognos (" + stamp.text + ")." +
      (anchorMoved
        ? " Prognosen \u00e4r omr\u00e4knad fr\u00e5n ett senare ankardatum, " +
          "med kortare tid kvar till valdagen."
        : "");
    node.hidden = false;
  }

  function generationSuffix(generation) {
    var dash = generation.indexOf("-");
    return dash === -1 ? "" : generation.slice(dash + 1);
  }

  // Which generations could be the named baseline, most likely first: the one
  // whose directory suffix carries the snapshot id, then anything published on
  // the baseline's own as_of date.  Every candidate is still verified against
  // the payload hash before it is used, so this ordering only decides how few
  // manifests have to be fetched -- normally one.
  function priorCandidates(change) {
    var generations = publishedGenerations().sort().reverse();
    var snapshotPrefix = typeof change.prior_snapshot_id === "string"
      ? change.prior_snapshot_id.slice(0, 8) : "";
    var asOfCompact = typeof change.prior_as_of === "string"
      ? change.prior_as_of.replace(/-/g, "") : "";
    var named = generations.filter(function (generation) {
      return snapshotPrefix !== "" && generationSuffix(generation) === snapshotPrefix;
    });
    var sameDay = generations.filter(function (generation) {
      return asOfCompact !== "" && generation.slice(0, 8) === asOfCompact &&
        named.indexOf(generation) === -1;
    });
    return named.concat(sameDay).slice(0, 4);
  }

  function resolvePriorPublication(forecast) {
    var change = (forecast && forecast.change_since_prior) || {};
    var expected = change.prior_deterministic_payload_sha256;
    if (change.status !== "AVAILABLE" || typeof expected !== "string") {
      return Promise.resolve(null);
    }
    // Sequential on purpose: the first candidate is the snapshot the payload
    // names, so the usual cost is a single extra manifest fetch.  A miss --
    // an archived generation this build no longer ships, a candidate whose
    // payload hash disagrees -- resolves to null and the label degrades.
    return priorCandidates(change).reduce(function (chain, generation) {
      return chain.then(function (found) {
        if (found) return found;
        return getJson("manifest.json", base + "/versions/" + generation).then(function (manifest) {
          if (!manifest || manifest.deterministic_payload_sha256 !== expected) return null;
          var stamp = stockholmDateTime(manifest.generated_at_utc);
          if (!stamp) return null;
          return {
            generation: generation,
            generated_at_utc: manifest.generated_at_utc,
            text: stamp.text
          };
        }, function () {
          return null;
        });
      });
    }, Promise.resolve(null));
  }

  // Name the baseline as precisely as it can be named, and no more precisely.
  function priorLabel(prior, change) {
    if (prior && prior.text) return "prognosen " + prior.text;
    var day = swedishDate(change.prior_as_of);
    return day ? "prognosen " + day : "en tidigare prognos";
  }

  // One definition of each section's noise floor, read by the chip that
  // applies it and by the caption that states it, so the sentence cannot drift
  // from the rule.  Percentage points resolve to 0,05; a seat median moves in
  // whole seats, so its floor is half a seat.
  var VOTE_CHANGE = {
    unit: "i procentenheter", floor: 0.05, digits: 1,
    floorLabel: "0,05 procentenheter",
    field: "vote_share_median_change_pp"
  };
  var SEAT_CHANGE = {
    unit: "i mandat", floor: 0.5, digits: 0,
    floorLabel: "ett halvt mandat",
    field: "seat_median_change"
  };

  // A section's chips each imply a "since when?", and answering it beside
  // every median would be noise.  Each section names its own unit, its own
  // floor and the baseline once, the baseline from the same resolved snapshot,
  // so the two sections cannot disagree about what they are comparing against.
  //
  // The floor is stated rather than left implicit: a reader who sees a dot
  // beside a median otherwise has no way to tell "did not move" from "moved by
  // less than this publication can resolve".
  //
  // "Efter", not "under": the chip stacks below the median on wide screens and
  // sits beside it on narrow ones, and reading order is what both layouts
  // share.
  function renderChangeCaption(id, forecast, prior, kind, resultBaseline) {
    var node = byId(id);
    if (!node) return;
    var change = forecast.change_since_prior || {};
    if (resultBaseline) {
      node.textContent = "Pilarna visar f\u00f6r\u00e4ndringen " + kind.unit +
        " mot valresultatet " + resultBaseline.year + ".";
      node.hidden = false;
      return;
    }
    if (change.status !== "AVAILABLE" || !change[kind.field]) {
      node.textContent = "";
      node.hidden = true;
      return;
    }
    node.textContent = "Pilarna visar f\u00f6r\u00e4ndringen " + kind.unit +
      " mot " + priorLabel(prior, change) +
      ". En punkt: mindre \u00e4n " + kind.floorLabel + ".";
    node.hidden = false;
  }

  // ---------------------------------------------------------------------
  // The change chip
  //
  // One rendering, used beside the medians in sections 2 and 3.  It replaced a
  // separate change table: the same numbers read better next to the level they
  // describe than in a panel three screens away, and one renderer cannot
  // disagree with itself about a noise floor.
  // ---------------------------------------------------------------------
  // One noise-floor rule, one glyph vocabulary and one accessible wording for
  // every change the page prints, in the table and inline in the vote rows.
  // The floor is what keeps a movement smaller than the publication can
  // resolve from reading as news.
  function deltaShape(value, noiseFloor) {
    var parsed = num(value);
    if (parsed === null) return null;
    var direction = Math.abs(parsed) < noiseFloor ? "flat" : (parsed > 0 ? "up" : "down");
    return {
      value: parsed,
      direction: direction,
      glyph: direction === "up" ? "\u2191" : direction === "down" ? "\u2193" : "\u00b7",
      word: direction === "up" ? "upp" : direction === "down" ? "ner" : "ingen tydlig f\u00f6r\u00e4ndring",
      sign: parsed > 0 ? "+" : ""
    };
  }

  // The chip beside a median, in the vote rows and the seat rows alike.  It
  // answers "which way, and roughly how far" inside the median column, which
  // both row kinds and both axes size from the same --ev-cols: a wider or
  // extra column would move all four, so the chip shares the existing cell.
  //
  // The digits match the level it sits beside.  Below the noise floor there is
  // no number at all -- a rounded "+0,0" or "0" would look like a measurement
  // the publication does not claim, and the glyph alone carries "no clear
  // change".  No unit is printed either: the row has no space for
  // "procentenheter", the page does not abbreviate it, and a bare "-0,7" under
  // "27,7 %" would read as percent rather than percentage points.  Each
  // section's caption names the unit once, and the row's own label speaks it.
  function inlineDelta(value, noiseFloor, digits) {
    var shape = deltaShape(value, noiseFloor);
    if (!shape) return "";
    return "<span class=\"ed-delta ed-delta--" + shape.direction + "\" aria-hidden=\"true\">" +
      "<span class=\"ed-delta__glyph\">" + shape.glyph + "</span>" +
      (shape.direction === "flat" ? ""
        : "<span class=\"ed-delta__value\">" + shape.sign + format(shape.value, digits) + "</span>") +
      "</span>";
  }

  // Each row is a single element carrying its own aria-label, so that label --
  // not the chip's markup -- is what a screen reader reads.  The chip is
  // decorative; the change is spoken here, with its unit, in full.
  function inlineDeltaLabel(value, noiseFloor, digits, unit, baselineLabel) {
    var shape = deltaShape(value, noiseFloor);
    if (!shape) return "";
    if (shape.direction === "flat") {
      return ", ingen tydlig f\u00f6r\u00e4ndring " +
        (baselineLabel ? "j\u00e4mf\u00f6rt med " + baselineLabel : "sedan j\u00e4mf\u00f6relseprognosen");
    }
    return ", " + shape.word + " " + format(Math.abs(shape.value), digits) +
      " " + unit + " " + (baselineLabel ? "j\u00e4mf\u00f6rt med " + baselineLabel : "sedan j\u00e4mf\u00f6relseprognosen");
  }

  // ---------------------------------------------------------------------
  // 6. Validation and model information
  // ---------------------------------------------------------------------
  function renderValidation(calibration) {
    reveal("election-validation");
    var sources = calibration.source_files || {};

    var blocks = [];
    blocks.push("<p>Modellen utg\u00e5r fr\u00e5n det aktuella opinionsl\u00e4get och simulerar tre typer av " +
      "os\u00e4kerhet: os\u00e4kerhet i l\u00e4get i dag, f\u00f6r\u00e4ndringar fram till valdagen och historiska " +
      "skillnader mellan slutm\u00e4tningar och valresultat. Partierna simuleras gemensamt. Varje utfall " +
      "f\u00f6rdelas \u00f6ver de 29 valkretsarna och r\u00e4knas om till mandat enligt svenska valregler.</p>");
    blocks.push("<p>De historiska testerna \u00e4r gjorda i efterhand och \u00e4r inte ett oberoende test " +
      "p\u00e5 nya data.</p>");
    // The published calibration evidence was produced under the previous model and is
    // deliberately not regenerated, so the page must say which model it describes.
    // Presenting v1.0-rc1 hindcasts under a v1.1 forecast without that sentence would
    // read as a validation of the adopted election-day error model, which it is not.
    blocks.push("<p>Den h\u00e4r efterhandsutv\u00e4rderingen avser den tidigare modellen " +
      "v1.0-rc1. Den visas som historisk dokumentation och ska inte tolkas som en separat " +
      "utv\u00e4rdering av den nya valdagsfelsmodellen i v1.1.</p>");

    var coverage = coverageRow(sources.vote_share_hindcast);
    if (coverage) {
      blocks.push("<h3 class=\"election-subhead\">Historisk tr\u00e4ffs\u00e4kerhet f\u00f6r prognosintervall</h3>" +
        "<p>Tabellen visar hur ofta valresultatet l\u00e5g inom modellens intervall i " +
        "efterhandsutv\u00e4rderingen av valen 2018 och 2022, ber\u00e4knad med den tidigare " +
        "modellen v1.0-rc1. Det \u00e4r ingen garanti f\u00f6r 2026.</p>" +
        "<table class=\"ev-validation-table\"><thead><tr>" +
        "<th scope=\"col\">Intervall</th><th scope=\"col\">Utfall inom intervallet</th><th scope=\"col\">Genomsnittlig bredd</th>" +
        "</tr></thead><tbody>" +
        coverage.map(function (row) {
          return "<tr><th scope=\"row\">" + row.nominal + NBSP + "%</th><td>" + percent(row.coverage * 100, 1) + "</td><td>" +
            (row.width === null ? "\u2014" : format(row.width, 2) + PP) + "</td></tr>";
        }).join("") +
        "</tbody></table>");
    }

    // The published metadata prose is English and technical; the page states
    // the same two semantics in its own words instead of echoing it.
    blocks.push("<p>Intervallen \u00e4r prognosintervall, inte konfidensintervall. " +
      "\u201d\u00d6vriga\u201d \u00e4r en samlad kategori och kan inte f\u00e5 mandat.</p>");

    setHtml("election-validation-content", blocks.join(""));
  }

  function coverageRow(hindcast) {
    var summary = hindcast && hindcast.summary ? hindcast.summary.summary : null;
    if (!summary) return null;
    var rows = Array.isArray(summary) ? summary : [summary];
    var chosen = null;
    for (var i = 0; i < rows.length; i += 1) {
      if (rows[i] && rows[i].model === "base") { chosen = rows[i]; break; }
    }
    if (!chosen) chosen = rows[0];
    if (!chosen) return null;
    var out = [50, 80, 90].map(function (level) {
      return {
        nominal: level,
        coverage: num(chosen["coverage_" + level]),
        width: num(chosen["mean_width_" + level])
      };
    }).filter(function (row) { return row.coverage !== null; });
    return out.length === 3 ? out : null;
  }

  function renderMetadata(metadata, manifest) {
    reveal("election-meta");
    var certified = isCertified(metadata, manifest);
    var rows = [
      ["Prognosen ber\u00e4knad (UTC)", metadata.generated_at_utc || "\u2014"],
      // Not "senaste opinionsunderlag": this is the day the forecast is
      // anchored at, and it advances on a re-run that saw no new poll.
      ["Prognosens ankardatum", metadata.as_of || "\u2014"],
      ["Valdag", metadata.election_date || "\u2014"],
      // Where the threshold panel's probability comes from. It is provenance,
      // not reader-facing copy: the panel says what the number means, this
      // says which published field it is and that the page does not rebuild
      // it.
      ["Sp\u00e4rrsannolikhet", "parties.json: prob_above_4pct (publicerad, ber\u00e4knas inte om i webbl\u00e4saren)"],
      ["Modell", (metadata.model && metadata.model.version) || "\u2014"],
      ["Valresultatsbrus", metadata.election_noise_law
        ? metadata.election_noise_law + " (kandidat " + (metadata.election_noise_candidate || "\u2014") + ")"
        : "\u2014"],
      ["K\u00e4llkodsversion", metadata.source_git_commit || "\u2014"],
      ["Prognos-hash", metadata.deterministic_payload_sha256 || (manifest && manifest.deterministic_payload_sha256) || "\u2014"],
      ["K\u00e4llkodsl\u00e4ge", metadata.source_worktree_clean === true
        ? "committad version, inga lokala \u00e4ndringar"
        : "lokala eller oregistrerade \u00e4ndringar i k\u00e4llkoden"]
    ];
    var hashes = metadata.input_hashes || {};
    Object.keys(hashes).forEach(function (key) {
      rows.push([key.replace(/_/g, " "), hashes[key]]);
    });
    setHtml("election-meta-list", rows.map(function (row) {
      return "<div><dt>" + escapeHtml(row[0]) + "</dt><dd><code>" + escapeHtml(row[1]) + "</code></dd></div>";
    }).join(""));
    return certified;
  }

  // ---------------------------------------------------------------------
  // The last certified election result
  //
  // A separate, lookup-only file outside the frozen publication bundle,
  // written from Valmyndigheten's certified count.  It is never a forecast
  // quantity: the page prints it, draws it on the chart at its own date, and
  // subtracts it from the published forecast quantiles -- nothing more.
  //
  // Fail-closed like the history artifact: anything that does not validate
  // whole is ignored, and the page renders exactly as it would without it.
  // ---------------------------------------------------------------------
  var ELECTION_RESULT_PATH = "results/2026.json";
  var ELECTION_RESULT_SCHEMA = "1.0";
  var ELECTION_RESULT_ROLE = "official_election_result";
  var ELECTION_RESULT_CERTIFICATION = "FINAL_CERTIFIED";
  var MINUS = "\u2212";

  function normalizeElectionResult(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    if (payload.schema_version !== ELECTION_RESULT_SCHEMA) return null;
    if (payload.role !== ELECTION_RESULT_ROLE) return null;
    if (payload.certification_status !== ELECTION_RESULT_CERTIFICATION) return null;
    if (payload.vote_share_definition !== PARTY_VOTE_DEFINITION) return null;
    var electionDate = historyDate(payload.election_date);
    if (!electionDate) return null;
    var nextDate = payload.next_election_date === undefined ? null : historyDate(payload.next_election_date);
    if (payload.next_election_date !== undefined && (!nextDate || nextDate.time <= electionDate.time)) return null;
    if (num(payload.total_seats) !== CHAMBER) return null;
    if (!Array.isArray(payload.party_order) || payload.party_order.length !== HISTORY_PARTIES.length) return null;
    if (!payload.party_order.every(function (party, index) { return party === HISTORY_PARTIES[index]; })) return null;
    var source = payload.parties;
    if (!source || typeof source !== "object") return null;
    var parties = {};
    var seatTotal = 0;
    var shareTotal = 0;
    for (var index = 0; index < HISTORY_PARTIES.length; index += 1) {
      var party = HISTORY_PARTIES[index];
      var entry = source[party];
      var share = entry ? num(entry.vote_share_pct) : null;
      var seats = entry ? num(entry.seats) : null;
      var votes = entry ? num(entry.votes) : null;
      if (share === null || share < 0 || share > 100) return null;
      if (seats === null || seats < 0 || Math.floor(seats) !== seats) return null;
      if (votes === null || votes < 0) return null;
      parties[party] = { share: share, seats: seats, votes: votes };
      seatTotal += seats;
      shareTotal += share;
    }
    if (seatTotal !== CHAMBER || shareTotal > 100.0001) return null;
    var otherParties = null;
    if (payload.other_parties !== undefined) {
      var other = payload.other_parties;
      var otherShare = other ? num(other.vote_share_pct) : null;
      var otherSeats = other ? num(other.seats) : null;
      var otherVotes = other ? num(other.votes) : null;
      if (otherShare === null || otherShare < 0 || otherShare > 100 ||
        otherSeats === null || otherSeats < 0 || Math.floor(otherSeats) !== otherSeats ||
        otherVotes === null || otherVotes < 0) return null;
      otherParties = { share: otherShare, seats: otherSeats, votes: otherVotes };
    }
    return {
      electionDate: electionDate.iso,
      electionTime: electionDate.time,
      nextElectionDate: nextDate ? nextDate.iso : null,
      year: electionDate.iso.slice(0, 4),
      authority: typeof payload.authority === "string" ? payload.authority : null,
      sourceUrl: typeof payload.source_url === "string" ? payload.source_url : null,
      rawSha256: typeof payload.raw_sha256 === "string" ? payload.raw_sha256 : null,
      retrievedAtUtc: typeof payload.retrieved_at_utc === "string" ? payload.retrieved_at_utc : null,
      retrievedAtInstant: parseInstant(payload.retrieved_at_utc),
      turnout: num(payload.turnout_pct),
      validVotes: num(payload.valid_national_votes),
      parties: parties,
      otherParties: otherParties
    };
  }

  // A completed result is a useful baseline only for a later election's
  // forecast. A pinned forecast for the election that produced the result
  // keeps its original published comparison semantics.
  function resultBaselineForForecast(result, forecast) {
    var generatedInstant = parseInstant(publicationContext.generatedAtUtc);
    if (!result || !forecast || !publicationContext.generationDay ||
      publicationContext.generationDay < result.electionDate ||
      !publicationContext.electionDate || publicationContext.electionDate <= result.electionDate ||
      result.retrievedAtInstant === null || generatedInstant === null ||
      generatedInstant <= result.retrievedAtInstant) return null;
    var parties = {};
    Object.keys(result.parties).forEach(function (party) {
      parties[party] = result.parties[party];
    });
    if (result.otherParties) parties.REST = result.otherParties;
    return { year: result.year, parties: parties };
  }

  // The result on the chart's own scale for one series.  A party is its share
  // of the whole electorate, as in parties.json; a coalition is renormalized
  // over the eight parliamentary parties, exactly as the coalition series
  // are.  Seats become a share of the 349-seat chamber, as the seat mode is.
  function electionResultValue(result, definition, metric) {
    if (!result || !definition) return null;
    var members = definition.kind === "party" ? [definition.party || definition.id] : definition.parties;
    if (!members || !members.length) return null;
    var seats = 0;
    var share = 0;
    var votes = 0;
    for (var index = 0; index < members.length; index += 1) {
      var entry = result.parties[members[index]];
      if (!entry) return null;
      seats += entry.seats;
      share += entry.share;
      votes += entry.votes;
    }
    if (metric === "seats") return { value: 100 * seats / CHAMBER, seats: seats };
    if (definition.kind === "party") return { value: share, seats: seats };
    var parliamentary = 0;
    HISTORY_PARTIES.forEach(function (party) { parliamentary += result.parties[party].votes; });
    return parliamentary > 0 ? { value: 100 * votes / parliamentary, seats: seats } : null;
  }

  function signedFormat(value, digits) {
    var rounded = Number(Number(value).toFixed(digits));
    if (rounded === 0) return format(0, digits);
    return (rounded > 0 ? "+" : MINUS) + format(Math.abs(rounded), digits);
  }

  function renderElectionOutcome(result) {
    var generationDay = publicationContext.generationDay;
    // A publication computed before the election never meets its result: a
    // pinned pre-election generation renders exactly as it was published.
    if (!result || !generationDay || generationDay < result.electionDate) return;
    electionOutcome.result = result;
    electionOutcome.decided = publicationContext.electionDate === result.electionDate;
    renderResultHero(result);
    // "Sista prognosen mot valresultatet" is always the last forecast made
    // for the decided election. While that is the publication on screen, it
    // is already loaded; once the forecast has moved on to the next election
    // it is read from the frozen generation the archive index names.
    if (electionOutcome.decided) {
      renderResultDelta(result, publicationContext.forecast);
    } else {
      loadFinalForecast(result).then(function (finalForecast) {
        if (finalForecast) renderResultDelta(result, finalForecast);
      });
    }
    renderPollingInput();
  }

  function loadFinalForecast(result) {
    return getJson(HISTORY_ARCHIVE_INDEX).then(function (index) {
      var cycle = (index && Array.isArray(index.cycles) ? index.cycles : []).filter(function (entry) {
        return entry && entry.election_date === result.electionDate &&
          typeof entry.frozen_from_generation === "string" &&
          /^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{8}$/.test(entry.frozen_from_generation);
      })[0];
      if (!cycle) return null;
      return getJson("versions/" + cycle.frozen_from_generation + "/forecast.json").then(function (forecast) {
        return forecast && forecast.election_date === result.electionDate && forecast.parties ? forecast : null;
      });
    }).catch(function () { return null; });
  }

  function renderResultHero(result) {
    var decided = electionOutcome.decided;
    var forecastYear = publicationContext.electionDate ? publicationContext.electionDate.slice(0, 4) : null;
    // The forecast's own header names the forecast; the result has a view of
    // its own under "Valet <year>".
    setText("election-hero-kicker", "Sverige \u00b7 Riksdagen \u00b7 " + (decided || !forecastYear
      ? "sista prognosen f\u00f6re valet " + result.year
      : "valprognos " + forecastYear));
    if (decided) {
      var hero = byId("election-hero");
      // The polling-freshness note compares the last forecast with the one
      // before it; once the election is decided that is no longer news.
      if (hero) hero.setAttribute("data-election-decided", "true");
      var updated = byId("election-hero-updated");
      if (updated && updated.firstChild && updated.firstChild.nodeType === 3) {
        updated.firstChild.nodeValue = "Sista prognosen ber\u00e4knad ";
      }
      // The countdown cell would otherwise count to a day that has passed.
      setText("election-hero-countdown-label", "N\u00e4sta val");
      setText("election-hero-countdown", swedishDate(result.nextElectionDate) || "Valet \u00e4r genomf\u00f6rt");
    }

    setText("election-result-title", "Valresultatet " + result.year);
    setText("election-result-meta", "Slutligt resultat " + (swedishDate(result.electionDate) || result.electionDate) +
      (result.authority ? " \u00b7 " + result.authority : "") +
      (result.turnout !== null ? " \u00b7 valdeltagande " + percent(result.turnout, 1) : ""));

    // Vote share: one bar per party, ranked, on a scale that starts at zero.
    // Only the result: how opinion has moved since is the forecast's subject,
    // and it is shown there.
    var ranked = HISTORY_PARTIES.slice().sort(function (left, right) {
      return result.parties[right].share - result.parties[left].share;
    });
    var top = 0;
    ranked.forEach(function (party) { top = Math.max(top, result.parties[party].share); });
    var scale = niceMax(top * 1.04, 5);
    var threshold = pct(NATIONAL_THRESHOLD_PCT, scale);
    setText("election-result-bars-title", "R\u00f6standel");
    setHtml("election-result-bars", ranked.map(function (party) {
      var entry = result.parties[party];
      var color = partyColors[party] || "#777";
      var label = (partyNames[party] || party) + ": valresultat " + format(entry.share, 2) + " procent";
      return "<li class=\"erb-row\" data-party=\"" + party + "\"" +
        " data-share=\"" + entry.share + "\"" +
        " aria-label=\"" + escapeHtml(label) + "\">" +
        "<span class=\"ev-abbr\" aria-hidden=\"true\"><span class=\"ev-swatch\" style=\"background:" + color + "\"></span>" +
          escapeHtml(abbr(party)) + "</span>" +
        "<span class=\"erb-track\" aria-hidden=\"true\">" +
          "<span class=\"erb-bar\" style=\"width:" + pct(entry.share, scale).toFixed(3) + "%;background:" + color + "\"></span>" +
          "<span class=\"ev-threshold\" style=\"left:" + threshold.toFixed(3) + "%\"></span>" +
        "</span>" +
        "<span class=\"erb-value\" aria-hidden=\"true\">" + percent(entry.share, 1) + "</span></li>";
    }).join(""));
    var barsKey = byId("election-result-bars-key");
    if (barsKey) {
      barsKey.innerHTML = "<span class=\"election-key\"><span class=\"election-key__mark election-key__mark--threshold\" aria-hidden=\"true\"></span>4\u00a0%-sp\u00e4rren</span>";
    }

    // Seats: the certified allocation as a chamber, with the bloc totals.
    var blocs = HISTORY_COALITIONS.filter(function (definition) { return definition.defaultOn; });
    setHtml("election-result-blocs", blocs.map(function (definition) {
      var seats = definition.parties.reduce(function (sum, party) { return sum + result.parties[party].seats; }, 0);
      return "<span class=\"election-result__bloc\" data-coalition=\"" + definition.id + "\">" +
        "<span class=\"election-result__bloc-name\">" + escapeHtml(definition.label) + "</span> " +
        "<strong>" + seats + " mandat</strong>" +
        (seats >= MAJORITY ? " <span class=\"election-result__bloc-flag\">egen majoritet</span>" : "") + "</span>";
    }).join("<span aria-hidden=\"true\"> \u00b7 </span>"));
    var allocation = {};
    HISTORY_PARTIES.forEach(function (party) { allocation[party] = result.parties[party].seats; });
    var parliament = byId("election-result-parliament");
    var counts = drawChamber(parliament, allocation);
    if (parliament) {
      parliament.setAttribute("aria-label", "Riksdagen efter valet " + result.year + ", 349 mandat: " +
        counts.map(function (entry) { return entry.party + " " + entry.seats; }).join(", ") + ".");
    }
    setHtml("election-result-legend", counts.map(function (entry) {
      return "<li class=\"ep-legend__item\" data-party=\"" + entry.party + "\"" +
        " aria-label=\"" + escapeHtml((partyNames[entry.party] || entry.party) + ": " + entry.seats + " mandat") + "\">" +
        "<span class=\"ep-legend__swatch\" style=\"background:" + (partyColors[entry.party] || "#777") + "\" aria-hidden=\"true\"></span>" +
        "<span class=\"ep-legend__abbr\">" + escapeHtml(abbr(entry.party)) + "</span>" +
        "<span class=\"ep-legend__seats\">" + entry.seats + "</span></li>";
    }).join(""));
    reveal("election-result");
    showChamberMembers(parliament, result);
    renderResultGovernmentBuilder(result);

    var divider = byId("election-forecast-divider");
    if (divider && decided) {
      var calculated = swedishDate(publicationContext.generationDay);
      divider.textContent = "J\u00e4mf\u00f6relsen nedan anv\u00e4nder den sista prognosen f\u00f6re valet" +
        (calculated ? ", ber\u00e4knad " + calculated : "") +
        ". Den st\u00e5r kvar som den publicerades tills prognosen f\u00f6r n\u00e4sta val tar vid.";
      divider.hidden = false;
    }
  }

  // Forecast minus result, party by party.  Zero is the result; a band to the
  // right means the forecast is higher than the party got.
  function renderResultDelta(result, forecast) {
    var host = byId("election-result-delta-rows");
    if (!host || !forecast || !forecast.parties) return;
    // Always the last forecast before the election (see renderElectionOutcome).
    var rows = [];
    var extent = 0;
    for (var index = 0; index < HISTORY_PARTIES.length; index += 1) {
      var party = HISTORY_PARTIES[index];
      var published = forecast.parties[party];
      var actual = result.parties[party];
      if (!published) return;
      var quantiles = {};
      var complete = ["p05", "p25", "median", "p75", "p95"].every(function (key) {
        var value = num(published["vote_share_" + key]);
        if (value === null) return false;
        quantiles[key] = value - actual.share;
        return true;
      });
      if (!complete) return;
      extent = Math.max(extent, Math.abs(quantiles.p05), Math.abs(quantiles.p95));
      rows.push({
        party: party,
        actual: actual,
        forecastMedian: num(published.vote_share_median),
        seatsMedian: num(published.seats_median),
        d: quantiles,
        inside90: quantiles.p05 <= 0 && quantiles.p95 >= 0,
        inside50: quantiles.p25 <= 0 && quantiles.p75 >= 0
      });
    }
    var scale = Math.max(2, niceMax(extent * 1.05, 1));
    var position = function (value) {
      return Math.max(0, Math.min(100, 50 + 50 * value / scale));
    };
    var forecastLabel = "den sista prognosen";

    setText("election-result-delta-title", "Sista prognosen mot valresultatet");
    setText("election-result-delta-intro", "Den sista prognosen" +
      (forecast.as_of ? " (" + (swedishDate(forecast.as_of) || forecast.as_of) + ")" : "") +
      " mot valresultatet, som \u00e4r nollan: till h\u00f6ger l\u00e5g prognosen h\u00f6gre, till v\u00e4nster l\u00e4gre.");

    host.innerHTML = "";
    rows.forEach(function (row) {
      var color = partyColors[row.party] || "#777";
      var seatDelta = row.seatsMedian === null ? null : row.seatsMedian - row.actual.seats;
      var node = document.createElement("div");
      node.className = "erd-row" + (row.inside90 ? "" : " is-outside");
      node.setAttribute("role", "listitem");
      node.setAttribute("data-party", row.party);
      node.setAttribute("data-result-share", String(row.actual.share));
      node.setAttribute("data-delta-median", row.d.median.toFixed(4));
      node.setAttribute("data-inside-90", row.inside90 ? "true" : "false");
      var direction = Math.abs(row.d.median) < 0.05 ? "i niv\u00e5 med resultatet"
        : format(Math.abs(row.d.median), 1) + " procentenheter " + (row.d.median > 0 ? "h\u00f6gre" : "l\u00e4gre");
      node.setAttribute("aria-label", (partyNames[row.party] || row.party) + " (" + abbr(row.party) + "): valresultat " +
        format(row.actual.share, 1) + " procent, " + forecastLabel + "s median " + format(row.forecastMedian, 1) +
        " procent, " + direction + ". Resultatet ligger " + (row.inside90 ? "inom" : "utanf\u00f6r") +
        " prognosens 90-procentiga intervall. Mandat: " + row.actual.seats + " i valet, " + forecastLabel + "s median " +
        format(row.seatsMedian, 0) + ".");
      node.innerHTML =
        "<span class=\"ev-abbr\" aria-hidden=\"true\"><span class=\"ev-swatch\" style=\"background:" + color + "\"></span>" +
          escapeHtml(abbr(row.party)) + "</span>" +
        "<span class=\"erd-actual\" aria-hidden=\"true\"><span class=\"erd-actual__value\">" + format(row.actual.share, 1) +
          "</span><span class=\"ev-unit\">" + NBSP + "%</span></span>" +
        "<span class=\"ev-chart\" aria-hidden=\"true\"><span class=\"ev-track erd-track\">" +
          "<span class=\"ev-band ev-band--90\" style=\"left:" + position(row.d.p05).toFixed(3) + "%;width:" +
            Math.max(0.4, position(row.d.p95) - position(row.d.p05)).toFixed(3) + "%;background:" + color + "\"></span>" +
          "<span class=\"ev-band ev-band--50\" style=\"left:" + position(row.d.p25).toFixed(3) + "%;width:" +
            Math.max(0.4, position(row.d.p75) - position(row.d.p25)).toFixed(3) + "%;background:" + color + "\"></span>" +
          "<span class=\"ev-median-mark\" style=\"left:" + position(row.d.median).toFixed(3) + "%\"></span>" +
          "<span class=\"erd-zero\"></span>" +
        "</span></span>" +
        "<span class=\"erd-delta\" aria-hidden=\"true\"><span class=\"erd-delta__value\">" + signedFormat(row.d.median, 1) + "</span>" +
          (seatDelta === null ? "" : "<span class=\"erd-delta__seats\">" + signedFormat(seatDelta, 0) + " mandat</span>") +
        "</span>";
      host.appendChild(node);
    });

    var ticks = "";
    var step = scale / 2;
    for (var value = -scale; value <= scale + 0.001; value += step) {
      ticks += axisTick(position(value), value === 0 ? "0" : signedFormat(value, Number.isInteger(value) ? 0 : 1), value === 0);
    }
    setHtml("election-result-delta-axis",
      "<span class=\"ex-axis__spacer\"></span>" +
      "<span class=\"ex-axis__track\">" + ticks + "</span>" +
      "<span class=\"ex-axis__unit\"></span>");

    var summary = byId("election-result-delta-summary");
    if (summary) {
      var inside90 = rows.filter(function (row) { return row.inside90; });
      var inside50 = rows.filter(function (row) { return row.inside50; });
      var outside = rows.filter(function (row) { return !row.inside90; }).map(function (row) { return abbr(row.party); });
      summary.textContent = "Inom 90\u00a0%-intervallet: " + inside90.length + " av " + rows.length + " partier" +
        (outside.length ? " (utanf\u00f6r: " + outside.join(", ") + ")" : "") +
        ". Inom 50\u00a0%: " + inside50.length + ". V\u00e4ntat med bra intervall: ungef\u00e4r nio av tio respektive h\u00e4lften.";
      summary.hidden = false;
    }
    setText("election-result-delta-source", "Staplarna: prognosens intervall minus valresultatet, i procentenheter. Mandat: median minus valets mandat." +
      (result.authority ? " Valresultat: " + result.authority + "." : ""));
    reveal("election-result-delta");
  }

  // ---------------------------------------------------------------------
  // Röstandel per valkrets (publication schema 1.5)
  //
  // geography.json summarizes, per constituency and party, the same local
  // draws the seat allocation used: vote-share quantiles and how often the
  // party was the largest. It is believed only when its bytes match the
  // manifest and it names this forecast's own simulation payload and sample
  // count; the outlines only when they name the same 29 constituencies in the
  // same order. Anything less leaves the panel hidden, exactly as an older
  // generation without the file does.
  //
  // The local step is deterministic: each simulated national result is
  // spread over the constituencies along the previous election's pattern.
  // The intervals therefore carry the national uncertainty only, and the
  // page says so beside the map rather than letting them read as local
  // forecasts.
  // ---------------------------------------------------------------------
  var GEOGRAPHY_FILE = "geography.json";
  var GEOGRAPHY_BOUNDARIES = "geography/constituency-boundaries.json";
  var GEOGRAPHY_PARTY_ORDER = COALITION_PARTY_ORDER.concat(["REST"]);
  var GEOGRAPHY_QUANTILES = ["p05", "p25", "p50", "p75", "p95"];
  var GEOGRAPHY_FIELDS = ["schema_version", "party_order", "sample_count", "baseline_year",
    "constituencies", "deterministic_payload_sha256"];
  var GEOGRAPHY_CONSTITUENCY_FIELDS = ["code", "name", "baseline_actual_vote_share", "parties"];
  var SVG_NS = "http://www.w3.org/2000/svg";
  // The three single-municipality constituencies are a few pixels on the
  // national map, so each is drawn again at a readable scale.
  var GEOGRAPHY_INSETS = [
    { code: "01", label: "Stockholm" },
    { code: "16", label: "Göteborg" },
    { code: "11", label: "Malmö" }
  ];
  // The map is drawn in the shown party's own colour: share runs from a pale
  // tint of it to the full colour and a shade darker; change keeps that ramp
  // for gains and a greyed, darker version of the same hue for losses, meeting
  // at one pale grey at exactly zero, so a party that loses everywhere still
  // reads as itself. The legend is signed and the table carries every number,
  // so no reading rests on telling two tints apart.
  var GEOGRAPHY_PALE = "#f0efec";
  var GEOGRAPHY_LOSS = "#6f6960";

  function geographyRamp(party) {
    var color = partyColors[party] || "#777777";
    return [mixHex(GEOGRAPHY_PALE, color, 0.12), mixHex(GEOGRAPHY_PALE, color, 0.4),
      mixHex(GEOGRAPHY_PALE, color, 0.7), color, mixHex(color, "#111111", 0.3)];
  }

  function geographyChangeRamp(party) {
    var gains = geographyRamp(party);
    var loss = mixHex(GEOGRAPHY_LOSS, partyColors[party] || "#777777", 0.3);
    return [loss, mixHex(GEOGRAPHY_PALE, loss, 0.5), GEOGRAPHY_PALE, gains[1], gains[3]];
  }

  var geographyView = null;

  function hasExactKeys(value, keys) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    var own = Object.keys(value);
    return own.length === keys.length && keys.every(function (key, index) { return own[index] === key; });
  }

  function isShare(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
  }

  function constituencyCode(index) {
    return (index < 9 ? "0" : "") + String(index + 1);
  }

  function validGeography(geography, forecast, manifest) {
    if (!hasExactKeys(geography, GEOGRAPHY_FIELDS) || geography.schema_version !== "1.5") return false;
    if (!Array.isArray(geography.party_order) ||
        geography.party_order.join(",") !== GEOGRAPHY_PARTY_ORDER.join(",")) return false;
    if (!forecast || !Number.isInteger(geography.sample_count) || geography.sample_count <= 0 ||
        geography.sample_count !== forecast.total_samples) return false;
    if (!manifest || typeof manifest.deterministic_payload_sha256 !== "string" ||
        geography.deterministic_payload_sha256 !== manifest.deterministic_payload_sha256) return false;
    if (!Number.isInteger(geography.baseline_year) || geography.baseline_year < 1900) return false;
    var rows = geography.constituencies;
    if (!Array.isArray(rows) || rows.length !== 29) return false;
    return rows.every(function (row, index) {
      if (!hasExactKeys(row, GEOGRAPHY_CONSTITUENCY_FIELDS) || row.code !== constituencyCode(index) ||
          typeof row.name !== "string" || !row.name ||
          !hasExactKeys(row.baseline_actual_vote_share, GEOGRAPHY_PARTY_ORDER) ||
          !hasExactKeys(row.parties, GEOGRAPHY_PARTY_ORDER)) return false;
      var total = 0;
      var valid = GEOGRAPHY_PARTY_ORDER.every(function (party) {
        var entry = row.parties[party];
        if (!isShare(row.baseline_actual_vote_share[party]) ||
            !hasExactKeys(entry, ["vote_share_quantiles", "prob_largest"]) ||
            !hasExactKeys(entry.vote_share_quantiles, GEOGRAPHY_QUANTILES)) return false;
        var previous = 0;
        var ordered = GEOGRAPHY_QUANTILES.every(function (field) {
          var value = entry.vote_share_quantiles[field];
          var fine = isShare(value) && value >= previous;
          previous = value;
          return fine;
        });
        var chance = entry.prob_largest;
        if (!ordered || typeof chance !== "number" || !Number.isFinite(chance) ||
            chance < 0 || chance > 1 || (party === "REST" && chance !== 0)) return false;
        total += chance;
        return true;
      });
      return valid && Math.abs(total - 1) <= 1e-9;
    });
  }

  function validBoundaries(boundaries, geography) {
    if (!boundaries || boundaries.schema_version !== "1.0" ||
        boundaries.role !== "riksdag_constituency_boundaries") return false;
    var box = boundaries.view_box;
    if (!Array.isArray(box) || box.length !== 4 ||
        !box.every(function (value) { return typeof value === "number" && Number.isFinite(value); }) ||
        box[2] <= 0 || box[3] <= 0) return false;
    var shapes = boundaries.constituencies;
    return Array.isArray(shapes) && shapes.length === geography.constituencies.length &&
      shapes.every(function (shape, index) {
        var row = geography.constituencies[index];
        return Boolean(shape) && shape.code === row.code && shape.name === row.name &&
          typeof shape.path === "string" && /^(M[-0-9.,L]+Z)+$/.test(shape.path);
      });
  }

  // Resolves to null for a publication that does not advertise the file;
  // rejects when it advertises one that does not verify.
  function loadGeography(publication) {
    var data = publication.files;
    var manifest = data[6] || {};
    var hashes = manifest.publication_files;
    if (!hashes || typeof hashes !== "object" ||
        !Object.prototype.hasOwnProperty.call(hashes, GEOGRAPHY_FILE)) {
      return Promise.resolve(null);
    }
    return getText(GEOGRAPHY_FILE, publication.root).then(function (text) {
      return sha256Hex(text).then(function (digest) {
        if (digest !== hashes[GEOGRAPHY_FILE]) {
          throw new Error("geography.json does not match its manifest hash");
        }
        var geography = JSON.parse(text);
        if (!validGeography(geography, data[0], manifest)) {
          throw new Error("geography.json is not a valid constituency summary for this forecast");
        }
        return getJson(GEOGRAPHY_BOUNDARIES).then(function (boundaries) {
          if (!validBoundaries(boundaries, geography)) {
            throw new Error("Constituency boundaries do not match geography.json");
          }
          return { geography: geography, boundaries: boundaries };
        });
      });
    });
  }

  function mixHex(from, to, weight) {
    var out = "#";
    for (var offset = 1; offset < 7; offset += 2) {
      var a = parseInt(from.substr(offset, 2), 16);
      var b = parseInt(to.substr(offset, 2), 16);
      var channel = Math.round(a + (b - a) * weight).toString(16);
      out += channel.length < 2 ? "0" + channel : channel;
    }
    return out;
  }

  function rampColor(colors, position) {
    var scaled = Math.max(0, Math.min(1, position)) * (colors.length - 1);
    var index = Math.min(colors.length - 2, Math.floor(scaled));
    return mixHex(colors[index], colors[index + 1], scaled - index);
  }

  // Bounds of an absolute M/L/Z path, which is all the boundary file holds.
  function pathBounds(path) {
    var numbers = path.match(/-?[0-9.]+/g).map(Number);
    var bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (var i = 0; i + 1 < numbers.length; i += 2) {
      bounds.minX = Math.min(bounds.minX, numbers[i]);
      bounds.maxX = Math.max(bounds.maxX, numbers[i]);
      bounds.minY = Math.min(bounds.minY, numbers[i + 1]);
      bounds.maxY = Math.max(bounds.maxY, numbers[i + 1]);
    }
    return bounds;
  }

  function renderGeography(geography, boundaries) {
    var section = byId("election-geography");
    var map = byId("election-geography-map");
    var insetHost = byId("election-geography-insets");
    var partyHost = byId("election-geography-parties");
    var modeHost = byId("election-geography-modes");
    if (!section || !map || !insetHost || !partyHost || !modeHost) return;

    var rows = geography.constituencies;
    var year = geography.baseline_year;
    var parties = COALITION_PARTY_ORDER.slice();
    var byCode = {};
    rows.forEach(function (row) { byCode[row.code] = row; });
    var bounds = {};
    boundaries.constituencies.forEach(function (shape) { bounds[shape.code] = pathBounds(shape.path); });

    function median(row, party) {
      return row.parties[party].vote_share_quantiles.p50;
    }
    function change(row, party) {
      return median(row, party) - row.baseline_actual_vote_share[party];
    }
    // Opens on the party with the largest typical constituency share; the
    // choice is the data's, not a fixed party.
    function meanMedian(party) {
      return rows.reduce(function (sum, row) { return sum + median(row, party); }, 0) / rows.length;
    }
    var state = {
      party: parties.reduce(function (best, party) {
        return meanMedian(party) > meanMedian(best) ? party : best;
      }, parties[0]),
      mode: "share",
      hovered: null,
      chosen: null,
      sortKey: "code",
      sortDirection: 1
    };

    function value(row) {
      return state.mode === "share" ? median(row, state.party) : change(row, state.party);
    }

    // The scale is fixed per party and measure, so hovering or choosing a
    // constituency never repaints the others.
    function colorScale() {
      var values = rows.map(value);
      var ramp = geographyRamp(state.party);
      var diverging = geographyChangeRamp(state.party);
      if (state.mode === "share") {
        var low = Math.floor(Math.min.apply(null, values));
        var high = Math.max(low + 2, Math.ceil(Math.max.apply(null, values)));
        return {
          low: low, high: high, colors: ramp,
          color: function (v) { return rampColor(ramp, (v - low) / (high - low)); }
        };
      }
      var reach = Math.max(0.5, Math.ceil(Math.max.apply(null, values.map(Math.abs)) * 2) / 2);
      return {
        low: -reach, high: reach, colors: diverging,
        color: function (v) { return rampColor(diverging, (v + reach) / (2 * reach)); }
      };
    }

    function drawShapes(target, box) {
      boundaries.constituencies.forEach(function (shape) {
        var b = bounds[shape.code];
        if (box && (b.maxX < box[0] || b.minX > box[0] + box[2] ||
            b.maxY < box[1] || b.minY > box[1] + box[3])) return;
        var node = document.createElementNS(SVG_NS, "path");
        node.setAttribute("d", shape.path);
        node.setAttribute("fill-rule", "evenodd");
        node.setAttribute("class", "egeo-shape");
        node.setAttribute("data-code", shape.code);
        target.appendChild(node);
      });
    }

    map.setAttribute("viewBox", boundaries.view_box.join(" "));
    // The stylesheet sizes the map by height; its width follows the outlines.
    map.style.setProperty("--egeo-aspect", (boundaries.view_box[2] / boundaries.view_box[3]).toFixed(4));
    drawShapes(map, null);
    GEOGRAPHY_INSETS.forEach(function (inset) {
      var b = bounds[inset.code];
      var side = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 2.6;
      var box = [(b.minX + b.maxX - side) / 2, (b.minY + b.maxY - side) / 2, side, side];
      var wrap = document.createElement("div");
      wrap.className = "egeo-inset";
      var svg = document.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", box.map(function (n) { return n.toFixed(1); }).join(" "));
      svg.setAttribute("class", "egeo-inset__map");
      svg.setAttribute("data-inset", inset.code);
      drawShapes(svg, box);
      var focus = svg.querySelector(".egeo-shape[data-code=\"" + inset.code + "\"]");
      focus.setAttribute("data-inset-focus", "true");
      svg.appendChild(focus);
      var label = document.createElement("span");
      label.className = "egeo-inset__label";
      label.textContent = inset.label;
      wrap.appendChild(svg);
      wrap.appendChild(label);
      insetHost.appendChild(wrap);
    });

    var partyButtons = parties.map(function (party) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "egeo-control egeo-party";
      button.setAttribute("data-party", party);
      button.setAttribute("aria-controls", "election-geography-map");
      button.setAttribute("aria-label", partyNames[party]);
      button.innerHTML = "<span class=\"ev-swatch\" style=\"background:" + (partyColors[party] || "#777") +
        "\" aria-hidden=\"true\"></span>" + escapeHtml(abbr(party));
      button.addEventListener("click", function () { setParty(party); });
      partyHost.appendChild(button);
      return button;
    });
    var modeButtons = Array.prototype.slice.call(modeHost.querySelectorAll("[data-mode]"));
    modeButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        state.mode = button.getAttribute("data-mode");
        update();
      });
    });
    setText("election-geography-mode-change", "Förändring sedan " + year);

    function shapes() {
      return section.querySelectorAll(".egeo-shape");
    }

    function paintMap(scale) {
      Array.prototype.forEach.call(shapes(), function (node) {
        var code = node.getAttribute("data-code");
        node.setAttribute("fill", scale.color(value(byCode[code])));
        var classes = "egeo-shape";
        if (node.hasAttribute("data-inset-focus")) classes += " is-inset-focus";
        if (code === state.chosen) classes += " is-chosen";
        if (code === state.hovered) classes += " is-hovered";
        node.setAttribute("class", classes);
      });
      // Painted last, so a neighbour drawn after it cannot cover its outline.
      [state.chosen, state.hovered].forEach(function (code) {
        if (!code) return;
        Array.prototype.forEach.call(section.querySelectorAll(".egeo-shape[data-code=\"" + code + "\"]"),
          function (node) { node.parentNode.appendChild(node); });
      });
    }

    function renderLegend(scale) {
      var stops = scale.colors.map(function (color, index) {
        return color + " " + format(100 * index / (scale.colors.length - 1), 0).replace(",", ".") + "%";
      }).join(", ");
      var labels = state.mode === "share"
        ? [percent(scale.low, 0), percent(scale.high, 0)]
        : [signedFormat(scale.low, 1), "0", signedFormat(scale.high, 1)];
      setHtml("election-geography-legend",
        "<div class=\"egeo-legend__bar\" style=\"background:linear-gradient(to right, " + stops + ")\"></div>" +
        "<div class=\"egeo-legend__labels\">" + labels.map(function (label) {
          return "<span>" + escapeHtml(label) + "</span>";
        }).join("") + "</div>" +
        (state.mode === "change" ? "<div class=\"egeo-legend__unit\">procentenheter</div>" : ""));
    }

    function largestParties(row) {
      return GEOGRAPHY_PARTY_ORDER.map(function (party) {
        return { party: party, chance: row.parties[party].prob_largest };
      }).filter(function (entry) { return entry.chance > 0; })
        .sort(function (a, b) { return b.chance - a.chance; }).slice(0, 3);
    }

    function swatch(party) {
      return "<span class=\"ev-swatch\" style=\"background:" + (partyColors[party] || "#777") +
        "\" aria-hidden=\"true\"></span>";
    }

    function renderDetail() {
      var code = state.hovered || state.chosen;
      var party = state.party;
      var html;
      if (!code) {
        var ranked = rows.slice().sort(function (a, b) { return median(b, party) - median(a, party); });
        html = "<p class=\"egeo-detail__kicker\">" + swatch(party) + escapeHtml(partyNames[party]) + "</p>" +
          "<dl class=\"egeo-facts\">" +
          "<div><dt>Högst</dt><dd>" + escapeHtml(ranked[0].name) + ", " + percent(median(ranked[0], party), 1) + "</dd></div>" +
          "<div><dt>Lägst</dt><dd>" + escapeHtml(ranked[ranked.length - 1].name) + ", " +
            percent(median(ranked[ranked.length - 1], party), 1) + "</dd></div>" +
          "</dl><p class=\"egeo-detail__hint election-muted\">Peka på eller välj en valkrets för detaljer.</p>";
      } else {
        var row = byCode[code];
        var q = row.parties[party].vote_share_quantiles;
        html = "<h3 class=\"egeo-detail__name\">" + escapeHtml(row.name) + "</h3>" +
          "<p class=\"egeo-detail__kicker\">" + swatch(party) + escapeHtml(partyNames[party]) + "</p>" +
          "<dl class=\"egeo-facts\">" +
          "<div><dt>Median</dt><dd>" + percent(q.p50, 1) + "</dd></div>" +
          "<div><dt>50 % intervall</dt><dd>" + percentRange(q.p25, q.p75, 1) + "</dd></div>" +
          "<div><dt>90 % intervall</dt><dd>" + percentRange(q.p05, q.p95, 1) + "</dd></div>" +
          "<div><dt>Valet " + year + "</dt><dd>" + percent(row.baseline_actual_vote_share[party], 1) + "</dd></div>" +
          "<div><dt>Förändring</dt><dd>" + signedFormat(change(row, party), 1) + PP + "</dd></div>" +
          "</dl><p class=\"egeo-detail__subhead\">Chans att bli störst i valkretsen</p>" +
          "<ul class=\"egeo-largest\">" + largestParties(row).map(function (entry) {
            return "<li>" + swatch(entry.party) + "<span class=\"egeo-largest__name\">" + escapeHtml(partyNames[entry.party]) +
              "</span><span class=\"egeo-largest__value\">" + headlineProbability(entry.chance) + "</span></li>";
          }).join("") + "</ul>";
      }
      var detail = setHtml("election-geography-detail", html);
      if (detail) detail.setAttribute("data-constituency", code || "");
    }

    var COLUMNS = [
      { key: "code", label: "Valkrets", sort: function (row) { return row.code; } },
      { key: "baseline", label: "Valet " + year, sort: function (row) { return row.baseline_actual_vote_share[state.party]; } },
      { key: "median", label: "Median", sort: function (row) { return median(row, state.party); } },
      { key: "interval", label: "90 % intervall", sort: null },
      { key: "change", label: "Förändring", sort: function (row) { return change(row, state.party); } },
      { key: "largest", label: "Chans störst", sort: function (row) { return row.parties[state.party].prob_largest; } }
    ];

    function renderTable() {
      var table = byId("election-geography-table");
      if (!table) return;
      var column = COLUMNS.filter(function (c) { return c.key === state.sortKey; })[0];
      var sorted = rows.slice().sort(function (a, b) {
        var x = column.sort(a);
        var y = column.sort(b);
        return (x < y ? -1 : x > y ? 1 : 0) * state.sortDirection;
      });
      var head = COLUMNS.map(function (c) {
        var sort = c.key === state.sortKey ? (state.sortDirection > 0 ? "ascending" : "descending") : "none";
        var label = escapeHtml(c.label);
        return "<th scope=\"col\"" + (c.sort ? " aria-sort=\"" + sort + "\"" : "") + ">" +
          (c.sort ? "<button type=\"button\" class=\"egeo-sort\" data-sort=\"" + c.key + "\">" + label + "</button>" : label) +
          "</th>";
      }).join("");
      var body = sorted.map(function (row) {
        var q = row.parties[state.party].vote_share_quantiles;
        return "<tr data-code=\"" + row.code + "\"" + (row.code === state.chosen ? " class=\"is-chosen\"" : "") + ">" +
          "<th scope=\"row\"><button type=\"button\" class=\"egeo-pick\" data-code=\"" + row.code + "\" aria-pressed=\"" +
            (row.code === state.chosen ? "true" : "false") + "\">" + escapeHtml(row.name) + "</button></th>" +
          "<td>" + percent(row.baseline_actual_vote_share[state.party], 1) + "</td>" +
          "<td>" + percent(q.p50, 1) + "</td>" +
          "<td>" + percentRange(q.p05, q.p95, 1) + "</td>" +
          "<td>" + signedFormat(change(row, state.party), 1) + "</td>" +
          "<td>" + headlineProbability(row.parties[state.party].prob_largest) + "</td></tr>";
      }).join("");
      table.innerHTML = "<caption class=\"visually-hidden\">" + escapeHtml(partyNames[state.party]) +
        ": röstandel per valkrets, förändring i procentenheter</caption>" +
        "<thead><tr>" + head + "</tr></thead><tbody>" + body + "</tbody>";
    }

    function update() {
      var scale = colorScale();
      paintMap(scale);
      renderLegend(scale);
      partyButtons.forEach(function (button) {
        button.setAttribute("aria-pressed", button.getAttribute("data-party") === state.party ? "true" : "false");
      });
      modeButtons.forEach(function (button) {
        button.setAttribute("aria-pressed", button.getAttribute("data-mode") === state.mode ? "true" : "false");
      });
      setText("election-geography-caption", partyNames[state.party] + " (" + abbr(state.party) + "): " +
        (state.mode === "share"
          ? "prognosens median för röstandelen i varje valkrets."
          : "prognosens median minus valresultatet " + year + ", i procentenheter."));
      section.setAttribute("data-party", state.party);
      section.setAttribute("data-mode", state.mode);
      renderDetail();
      renderTable();
    }

    function setParty(party) {
      if (parties.indexOf(party) === -1 || party === state.party) return;
      state.party = party;
      update();
    }

    function choose(code) {
      state.chosen = state.chosen === code ? null : code;
      update();
    }

    function shapeCode(event) {
      var node = event.target;
      return node && node.getAttribute && node.getAttribute("data-code");
    }
    [map, insetHost].forEach(function (host) {
      host.addEventListener("mouseover", function (event) {
        var code = shapeCode(event);
        if (code && code !== state.hovered) {
          state.hovered = code;
          paintMap(colorScale());
          renderDetail();
        }
      });
      host.addEventListener("mouseleave", function () {
        if (!state.hovered) return;
        state.hovered = null;
        paintMap(colorScale());
        renderDetail();
      });
      host.addEventListener("click", function (event) {
        var code = shapeCode(event);
        if (code) choose(code);
      });
    });
    var tableHost = byId("election-geography-table");
    if (tableHost) {
      tableHost.addEventListener("click", function (event) {
        var target = event.target && event.target.closest ? event.target.closest("button") : null;
        if (!target) return;
        if (target.hasAttribute("data-code")) {
          var code = target.getAttribute("data-code");
          choose(code);
          // The table is rebuilt; keep the keyboard on the same constituency.
          var picked = tableHost.querySelector(".egeo-pick[data-code=\"" + code + "\"]");
          if (picked) picked.focus();
          return;
        }
        var key = target.getAttribute("data-sort");
        if (!key) return;
        state.sortDirection = state.sortKey === key ? -state.sortDirection : (key === "code" ? 1 : -1);
        state.sortKey = key;
        renderTable();
        var again = tableHost.querySelector("[data-sort=\"" + key + "\"]");
        if (again) again.focus();
      });
    }

    setText("election-geography-note", "Intervallen visar bara os\u00e4kerheten i riksresultatet; lokala avvikelser fr\u00e5n m\u00f6nstret i valet " +
      year + " ing\u00e5r inte. Valkretsar enligt vallagen; kommungr\u00e4nser fr\u00e5n Valmyndigheten via okfse/sweden-geojson.");

    geographyView = { setParty: setParty };
    if (selectedParty) state.party = parties.indexOf(selectedParty) !== -1 ? selectedParty : state.party;
    update();
    reveal("election-geography");
  }

  // Requested once and shared: the hero and the delta panel wait for it with
  // the publication, the chart with the history artifact.  A missing or
  // invalid file resolves to null and changes nothing on the page.
  var electionResultPromise = getJson(ELECTION_RESULT_PATH).then(normalizeElectionResult)
    .catch(function () { return null; });

  loadPublication()
    .then(function (publication) {
      var data = publication.files;
      validatePublicationBundle(data, publication.pointer, publication.manifest_sha256);
      renderHeader(data[0], data[5], data[6], publication.pointer);
      // Above the chart, and before anything that needs the coalition table:
      // it reads the published bloc summaries directly.
      renderBlocSummary(data[3]);
      // Threshold triage reads the same party contract the vote rows render.
      renderThresholdPanel(data[1]);
      // The seat opacity enhancement observes the original party rows once.
      // Resolve the certified result before creating those rows so a late
      // result cannot force a destructive second render after enhancement.
      var resultBaselinePromise = electionResultPromise.then(function (result) {
        return resultBaselineForForecast(result, data[0]);
      });
      resultBaselinePromise.then(function (resultBaseline) {
        renderVotes(data[0], data[1], resultBaseline);
        renderSeats(data[2], Boolean(publication.pointer), data[0], resultBaseline);
      });
      var coalitionTable = validatedCoalitionBuilder(data[3], data[0] && data[0].total_samples);
      renderGovernmentBuilder(coalitionTable, data[0] && data[0].total_samples);
      renderAlternatives(coalitionTable);
      renderValidation(data[4]);
      // Independent of every other panel: a geography file that fails to load
      // or verify hides this one view and nothing else.
      loadGeography(publication).then(function (loaded) {
        if (loaded) renderGeography(loaded.geography, loaded.boundaries);
      }).catch(function (error) {
        console.warn("Valkretskartan kunde inte visas.", error);
      });
      renderValidation(data[4]);
      var certified = renderMetadata(data[5], data[6]);
      electionResultPromise.then(renderElectionOutcome).catch(function (error) {
        console.warn("Valresultatet kunde inte visas.", error);
      });
      // The chips are drawn straight from the payload; only the two captions
      // that name the baseline need a lookup against an earlier publication's
      // manifest, so they alone land on a promise.  A failed lookup costs
      // precision in those two sentences and nothing else.  Hiding the load
      // status last keeps "loaded" honest.
      // Two independent lookups against earlier publications: the hash-named
      // comparison baseline the captions cite, and the publication this one
      // immediately followed, which is what "did any new poll arrive?" is
      // about.  They answer different questions and are allowed to resolve to
      // different generations -- or to nothing.
      return Promise.all([
        resolvePriorPublication(data[0]).catch(function () { return null; }),
        loadPrecedingPublication(publication.pointer &&
          publication.pointer.publication_generation).catch(function () { return null; }),
        resultBaselinePromise
      ])
        .then(function (resolved) {
          var prior = resolved[0];
          var resultBaseline = resolved[2];
          renderPollFreshness(data[5], resolved[1]);
          renderChangeCaption("election-vote-change-note", data[0], prior, VOTE_CHANGE, resultBaseline);
          renderChangeCaption("election-seat-change-note", data[0], prior, SEAT_CHANGE, resultBaseline);
          // The status strings stay in the DOM as the published load contract,
          // but a successful load has no news for the reader, so it is hidden.
          status.textContent = certified ? "Certified forecast loaded." : "Forecast loaded, but it is not certified.";
          status.hidden = true;
        });
    })
    .catch(function (error) {
      status.hidden = false;
      status.className += " election-status--error";
      status.textContent = "Forecast unavailable: " + error.message;
    });

  // The history artifact is deliberately outside the frozen publication
  // bundle.  Its absence must not make the certified current forecast fail;
  // when it is present, the section validates and renders it independently.
  if (byId("election-timeseries")) {
    getJson("history/coalition-timeseries.json", base).then(function (history) {
      // Provenance first, and independently: the polling date is read from the
      // raw artifact whether or not the chart can be drawn from it.
      readHistoryPollingInput(history);
      return Promise.all([electionResultPromise, loadHistoryArchive(history), loadArchivedResults()]).then(function (loaded) {
        if (!renderForecastHistory(history, loaded[0], loaded[1], loaded[2])) {
          var invalidSection = byId("election-timeseries");
          if (invalidSection) invalidSection.setAttribute("data-history-state", "invalid");
        }
      });
    }).catch(function () {
      var missingSection = byId("election-timeseries");
      if (missingSection) missingSection.setAttribute("data-history-state", "unavailable");
    });
  }
}());
