---
title: "Göteborg röstar"
permalink: /goteborg-roster/
layout: single
author_profile: false
classes: wide
excerpt: "Hur partierna och ledamöterna röstar i Göteborgs kommunfullmäktige: samstämmighet mellan partierna, en karta över röstmönstren, röster mot partilinjen och alla omröstningar."
---

<!-- Everything on this page is drawn by assets/js/riksdag-votes.js
     (data-body="kf") from files/goteborg-kf/ (the kf_votes pipeline in the
     election-simulator repository, which writes the riksdag files' schema). The page loads index.json and one summary first; a
     session's votes.json is fetched only when the vote browser, or a
     member's list of votes, needs it. -->
<div id="riksdag-app" class="election-app riksdag-app" data-body="kf" data-riksdag-base="{{ site.baseurl }}/files/goteborg-kf">
  <noscript>
    <div class="notice--warning rv-noscript">
      <p><strong>Sidan behöver JavaScript</strong> för att rita kommunfullmäktiges omröstningar. Datafilerna: <a href="{{ site.baseurl }}/files/goteborg-kf/index.json">index.json</a> och <a href="https://github.com/edvinli/election-simulator/blob/main/docs/kf_votes.md">dokumentationen</a>.</p>
    </div>
  </noscript>
  <header class="election-hero">
    <dl class="election-hero__facts">
      <div class="election-hero__fact">
        <dt>Period</dt>
        <dd id="rv-fact-scope">—</dd>
      </div>
      <div class="election-hero__fact">
        <dt>Omröstningar i analysen</dt>
        <dd id="rv-fact-votes">—</dd>
      </div>
      <div class="election-hero__fact">
        <dt>Senaste omröstning</dt>
        <dd id="rv-fact-latest">—</dd>
      </div>
    </dl>
    <p class="election-hero__updated" id="rv-updated"></p>
    <div class="rv-controls" id="rv-controls" hidden>
      <label class="ep-filter rv-scope">
        <span class="ep-filter__label">Period</span>
        <select class="ep-filter__select" id="rv-scope"></select>
      </label>
      <button type="button" class="ep-filters__reset rv-copy" id="rv-copy-link">Kopiera länk</button>
      <span class="election-muted rv-copy-status" id="rv-copy-status" role="status" aria-live="polite"></span>
    </div>
    <p class="election-status" id="rv-status" role="status" aria-live="polite">Läser in omröstningar …</p>
  </header>

  <section class="election-panel rv-panel" id="rv-agreement" aria-labelledby="rv-agreement-title" hidden>
    <div class="election-panel__head">
      <h2 id="rv-agreement-title">Partiernas samstämmighet</h2>
      <p>Andel omröstningar där två partier hade samma linje: det som flest av partiets ledamöter röstade. Klicka på en ruta för omröstningarna.</p>
      <p><strong>Bara Ja/Nej</strong> utesluter omröstningar där något av partierna avstod. Färre än 10 omröstningar visas som –.</p>
    </div>
    <div class="rv-matrix-controls">
      <div class="ep-filter">
        <span class="ep-filter__label" id="rv-mode-label">Räkna</span>
        <div class="ep-filter__segments" id="rv-mode" role="group" aria-labelledby="rv-mode-label">
          <button type="button" class="election-timeseries__control" data-mode="three_way" aria-pressed="true">Ja/Nej/Avstår</button>
          <button type="button" class="election-timeseries__control" data-mode="ja_nej" aria-pressed="false">Bara Ja/Nej</button>
        </div>
      </div>
      <label class="ep-filter" hidden>
        <span class="ep-filter__label">Utskott</span>
        <select class="ep-filter__select" id="rv-committee"></select>
      </label>
    </div>
    <p class="rv-callout" id="rv-acklamation">Bara omstridda beslut: de flesta fattas utan omröstning.</p>
    <p class="rv-empty" id="rv-matrix-empty" role="status" hidden></p>
    <div class="rv-table-wrap">
      <table class="rv-matrix" id="rv-matrix"></table>
    </div>
    <p class="rv-matrix-detail" id="rv-matrix-detail" role="status" aria-live="polite"></p>
  </section>

  <section class="election-panel rv-panel" id="rv-map-section" aria-labelledby="rv-map-title" hidden>
    <div class="election-panel__head">
      <h2 id="rv-map-title">Karta över kommunfullmäktige</h2>
      <p>Ju närmare, desto oftare samma röst. Stora märken är partier, prickar ledamöter. Axlarna sammanfattar röstmönstren statistiskt; de är ingen vänster–högerskala.</p>
      <p class="rv-map-orientation" id="rv-map-orientation"></p>
    </div>
    <p class="rv-empty rv-map-unavailable" id="rv-map-unavailable" role="status" hidden></p>
    <div class="rv-matrix-controls rv-map-controls" id="rv-map-controls">
      <label class="ep-filter">
        <span class="ep-filter__label">Ledamot</span>
        <input type="search" class="ep-filter__select" id="rv-map-search" list="rv-map-names" autocomplete="off" placeholder="Namn">
      </label>
      <datalist id="rv-map-names"></datalist>
      <p class="ep-filters__count rv-map-count" id="rv-map-count" role="status" aria-live="polite" hidden></p>
    </div>
    <div class="rv-map-frame" id="rv-map-frame">
      <svg class="rv-map" id="rv-map" role="img" tabindex="0" aria-describedby="rv-map-help" preserveAspectRatio="xMidYMid meet"></svg>
      <div class="ep-tip rv-map-tip" id="rv-map-tip" role="tooltip" hidden></div>
    </div>
    <ul class="rv-map-axes" id="rv-map-axes"></ul>
    <p class="election-muted" id="rv-map-help"><span class="visually-hidden">Peka på en prick eller använd piltangenterna.</span> <span id="rv-map-unplaced"></span></p>
    <p id="rv-map-status" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></p>
  </section>

  <section class="election-panel rv-panel" id="rv-against" aria-labelledby="rv-against-title" hidden>
    <div class="election-panel__head">
      <h2 id="rv-against-title">Röster mot partilinjen</h2>
      <p>Ett ja, nej eller avstår som skiljer sig från partiets linje. Jämförbara röster är alla röster när partiet hade en linje. Enstaka kan vara feltryckningar.</p>
    </div>
    <div class="rv-table-wrap">
      <table class="rv-table" id="rv-against-parties"></table>
    </div>
    <h3 class="election-subhead">Ledamöter</h3>
    <div class="rv-member-controls" role="group" aria-label="Sök bland ledamöterna">
      <label class="ep-filter">
        <span class="ep-filter__label">Sök ledamot</span>
        <input type="search" class="ep-filter__select" id="rv-against-search" autocomplete="off" placeholder="Namn">
      </label>
      <label class="ep-filter">
        <span class="ep-filter__label">Parti</span>
        <select class="ep-filter__select" id="rv-against-party"></select>
      </label>
      <label class="ep-filter">
        <span class="ep-filter__label">Sortera</span>
        <select class="ep-filter__select" id="rv-against-sort">
          <option value="namn">Namn A–Ö</option>
          <option value="antal">Flest röster mot partilinjen</option>
          <option value="andel">Störst andel av jämförbara röster</option>
        </select>
      </label>
      <label class="rv-check">
        <input type="checkbox" id="rv-against-only" checked>
        <span>Bara de med röster mot partilinjen</span>
      </label>
    </div>
    <p class="ep-filters__count" id="rv-members-count" role="status" aria-live="polite"></p>
    <ul class="rv-members" id="rv-members"></ul>
    <button type="button" class="ep-filters__reset rv-more" id="rv-members-more" hidden>Visa fler</button>
  </section>

  <section class="election-panel rv-panel" id="rv-browser" aria-labelledby="rv-browser-title" hidden>
    <div class="election-panel__head">
      <h2 id="rv-browser-title">Omröstningar</h2>
      <p>Senaste först. <em>Jämnaste</em>: minst skillnad mellan ja och nej. <em>Med avvikande röster</em>: någon röstade mot partilinjen.</p>
    </div>
    <div class="rv-browser-controls" role="group" aria-label="Sök bland omröstningarna">
      <label class="ep-filter">
        <span class="ep-filter__label">År</span>
        <select class="ep-filter__select" id="rv-browser-session"></select>
      </label>
      <label class="ep-filter">
        <span class="ep-filter__label">Sök</span>
        <input type="search" class="ep-filter__select" id="rv-browser-search" autocomplete="off" placeholder="Rubrik, paragraf eller datum">
      </label>
      <label class="ep-filter" hidden>
        <span class="ep-filter__label">Utskott</span>
        <select class="ep-filter__select" id="rv-browser-committee"><option value="">Alla utskott</option></select>
      </label>
    </div>
    <div class="rv-chips" id="rv-chips" role="group" aria-label="Snabbfilter">
      <button type="button" class="election-timeseries__control rv-chip" data-chip="close" aria-pressed="false">Jämnaste</button>
      <button type="button" class="election-timeseries__control rv-chip" data-chip="cross" aria-pressed="false" hidden>Blocköverskridande</button>
      <button type="button" class="election-timeseries__control rv-chip" data-chip="dissent" aria-pressed="false">Med avvikande röster</button>
    </div>
    <p class="election-muted rv-blocs-note" id="rv-blocs-note" hidden></p>
    <div class="rv-cell-filter" id="rv-cell-filter" role="group" aria-label="Partipar från samstämmigheten" hidden>
      <span class="rv-cell-filter__text" id="rv-cell-filter-text"></span>
      <span class="ep-filter__segments">
        <button type="button" class="election-timeseries__control" data-rel="same" aria-pressed="true">Samma linje</button>
        <button type="button" class="election-timeseries__control" data-rel="diff" aria-pressed="false">Olika linje</button>
      </span>
      <button type="button" class="rv-cell-filter__clear" id="rv-cell-filter-clear" aria-label="Ta bort partiparet">Rensa ×</button>
    </div>
    <p class="ep-filters__count" id="rv-votes-count" role="status" aria-live="polite"></p>
    <div class="rv-browser">
      <ul class="rv-votes" id="rv-votes"></ul>
      <div class="rv-vote-detail" id="rv-vote-detail" aria-live="polite" hidden></div>
    </div>
    <button type="button" class="ep-filters__reset rv-more" id="rv-votes-more" hidden>Visa fler</button>
  </section>

  <section class="election-panel election-disclosure rv-panel rv-methods" id="rv-methods" aria-labelledby="rv-methods-title" hidden>
    <details id="rv-methods-details">
      <summary><h2 class="election-disclosure__title" id="rv-methods-title">Metod och källor<span class="election-disclosure__hint" aria-hidden="true">acklamation, regler, källfiler och kontrollsummor</span></h2></summary>
      <div class="election-disclosure__body">
        <ul class="rv-rules">
          <li><strong>Omröstningar är ett urval.</strong> De flesta beslut fattas utan omröstning; det blir omröstning bara när en ledamot begär det. Samstämmigheten och röster mot partilinjen gäller därför de omstridda frågorna.</li>
          <li><strong>Källa.</strong> Kommunfullmäktiges protokoll på <a href="https://goteborg.se/wps/portal/start/kommun-och-politik/handlingar-och-protokoll/namndhandlingar/valj-namnd-och-ar/">goteborg.se</a>. Varje omröstning har en bilaga med alla 81 platser. En bilaga används när raderna stämmer med dess egna summor eller med resultatet i protokollet. Portalen börjar 2023, så hösten 2022 saknas.</li>
          <li><strong>År</strong> räknas från 15 oktober, när ett nyvalt fullmäktige tillträder: 2025/26 är 15 oktober 2025 till 14 oktober 2026.</li>
          <li><strong>Vilka omröstningar.</strong> Samstämmighet, karta och röster mot partilinjen bygger på huvudvoteringar i sakfrågan. Omröstningar om att avgöra ett ärende i dag, återremiss, bordläggning och om en fråga får ställas, och omröstningen om vilket motförslag som ska ställas mot huvudförslaget, finns med i listan nedan.</li>
          <li><strong>Avstår är ett ställningstagande.</strong> Partilinjen är det som flest av partiets ledamöter röstade bland ja, nej och avstår. Lika många ger ingen linje.</li>
          <li><strong>Frånvarande</strong> omfattar kvittning. Ersättare räknas som sig själva, på den plats de tjänstgör.</li>
          <li><strong>Kartan</strong> är en principalkomponentanalys av partiernas linjer i omröstningar där minoriteten är minst 2,5 % och alla partier har en linje. Ledamöter placeras med sina egna avlagda röster (minst 50, eller hälften av kartans omröstningar när de är färre), aldrig med gissade röster för frånvaro.</li>
        </ul>
        <p class="election-muted" id="rv-origin"></p>
        <p class="election-muted" id="rv-code"></p>
        <details class="rv-details">
          <summary>Källfiler med kontrollsummor</summary>
          <ul class="rv-sources" id="rv-sources"></ul>
          <p class="election-muted">Publicerade filer för perioden:</p>
          <ul class="rv-sources" id="rv-files"></ul>
        </details>
        <p class="election-muted">Hela metoden: <a id="rv-docs" href="https://github.com/edvinli/election-simulator/blob/main/docs/kf_votes.md">dokumentationen av datapipelinen</a>. Alla data: <a href="{{ site.baseurl }}/files/goteborg-kf/index.json">files/goteborg-kf/</a>.</p>
      </div>
    </details>
  </section>
</div>

<script src="{{ site.baseurl }}/assets/js/riksdag-votes.js?v={{ site.time | date: '%s' }}"></script>
