(function () {
  "use strict";

  // Page-order and legend touch-ups for the forecast page. (The name is
  // historical: this file used to redraw the seat rows with 50/90 % bands.
  // The seat view is now drawn whole by renderSeats in election-simulator.js,
  // from the publication data that file has already verified.)

  var app = document.getElementById("election-simulator-app");
  if (!app) return;

  // Keep the DOM order aligned with the reading sequence. The timeline is
  // followed immediately by "Opinionsläget" (votes and seats in one section);
  // the comparison with the final result closes the forecast panels.
  function placeElectionSections() {
    var ids = [
      "election-timeseries", "election-headline",
      "election-blocs", "election-alternatives",
      "election-government-builder", "election-threshold", "election-geography"
    ];
    var disclosure = document.getElementById("election-how-it-works");
    if (!disclosure) return;
    var cursor = disclosure;
    ids.forEach(function (id) {
      var section = document.getElementById(id);
      if (!section || section.parentNode !== app) return;
      app.insertBefore(section, cursor);
      cursor = section.nextSibling;
    });
    // Keep the result comparison as the page's final section, after the
    // methodology and technical disclosures.
    var meta = document.getElementById("election-meta");
    var delta = document.getElementById("election-result-delta");
    var divider = document.getElementById("election-forecast-divider");
    if (delta && delta.parentNode === app) {
      var afterDisclosures = meta ? meta.nextSibling : null;
      app.insertBefore(delta, afterDisclosures);
      if (divider) app.insertBefore(divider, delta);
    }
  }

  placeElectionSections();

  var style = document.createElement("style");
  // The legend symbol should resemble the deliberately faded poll points,
  // not read as a standalone black observation in the chart.
  style.textContent = ".election-timeseries__key-mark--polls{opacity:.28}";
  document.head.appendChild(style);
})();
