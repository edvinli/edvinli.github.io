---
title: "Valprognos för riksdagen"
permalink: /election-simulator/
layout: single
author_profile: false
classes: wide
excerpt: "Valresultatet 2026 och en öppen prognos för nästa riksdagsval, med prognosintervall, mandatfördelning och utvärdering."
---

<!-- Two parts, kept apart on purpose: the forecast -- what the next election
     could bring -- and the 2026 election -- what happened. The 2026 part has
     its own views: the result, the voter flows and the demographic analysis.
     Each view sits beside the forecast container rather than inside it, so
     the forecast's own section order and DOM stay as they were. Every view
     carries .election-app for the shared tokens. -->
<div class="election-app election-modes" role="tablist" aria-label="Del av sidan" id="election-tabs">
  <button type="button" role="tab" class="election-modes__tab" id="election-tab-forecast" aria-controls="election-simulator-app" aria-selected="true" data-tab-hash=""><span class="election-modes__name">Prognos 2030</span><span class="election-modes__hint">Hur nästa val kan sluta</span></button>
  <button type="button" role="tab" class="election-modes__tab" id="election-tab-outcome" aria-controls="election-outcome" aria-selected="false" tabindex="-1" data-tab-hash="valet-2026"><span class="election-modes__name">Valet 2026</span><span class="election-modes__hint">Så röstade Sverige</span></button>
</div>

<div id="election-simulator-app" class="election-app" role="tabpanel" aria-labelledby="election-tab-forecast" data-publication-base="{{ site.baseurl }}/files/election-simulator">
  <noscript>
    <p class="notice--warning">Prognosen behöver JavaScript för att läsa in sina data. JSON-filerna finns kvar för nedladdning i publiceringskatalogen.</p>
  </noscript>
  <!-- Which publication generations this build actually ships, enumerated at
       build time from the published directory itself. The page needs it to
       resolve the comparison baseline named in change_since_prior: that
       baseline is identified by snapshot, not by position, so its own
       publication timestamp has to be looked up rather than guessed from the
       ordering. Nothing here is a forecast value, and no generation is
       written by hand -- a forecast sync that adds a directory changes this
       list on the next build. -->
  <script type="application/json" id="election-publication-generations">{% assign election_version_root = '/files/election-simulator/versions/' %}{% assign election_generations = '' %}{% for election_file in site.static_files %}{% if election_file.name == 'manifest.json' and election_file.path contains election_version_root %}{% assign election_tail = election_file.path | split: election_version_root | last %}{% assign election_generation = election_tail | split: '/' | first %}{% if election_generations == '' %}{% assign election_generations = election_generation %}{% else %}{% assign election_generations = election_generations | append: ',' | append: election_generation %}{% endif %}{% endif %}{% endfor %}{{ election_generations | split: ',' | sort | jsonify }}</script>
  <header class="election-hero" id="election-hero">
    <p class="election-hero__kicker" id="election-hero-kicker">Sverige · Riksdagen · valprognos</p>
    <dl class="election-hero__facts">
      <div class="election-hero__fact">
        <dt>Senaste opinionsunderlag</dt>
        <dd id="election-hero-asof">—</dd>
      </div>
      <div class="election-hero__fact">
        <dt id="election-hero-election-label">Valdag</dt>
        <dd id="election-hero-election">—</dd>
      </div>
      <div class="election-hero__fact">
        <dt id="election-hero-countdown-label">Dagar kvar</dt>
        <dd id="election-hero-countdown">—</dd>
      </div>
    </dl>
    <p class="election-hero__updated" id="election-hero-updated" hidden></p>
    <!-- Only rendered when the preceding publication was built on the same
         polling input, so a recalculation is never left looking like news. -->
    <p class="election-hero__freshness" id="election-hero-poll-freshness" hidden></p>
    <p class="election-status" id="election-app-status" role="status" aria-live="polite">Läser in den senaste prognosen…</p>
  </header>
  <p id="election-selection-note" class="visually-hidden" role="status" aria-live="polite"></p>
  <section id="election-timeseries" class="election-panel election-timeseries" hidden>
    <div class="election-panel__head">
      <h2>Vägen till valdagen</h2>
      <p class="election-muted" id="election-timeseries-intro">Så skulle dagens modell ha bedömt läget vid olika tidpunkter. Historiken är rekonstruerad i efterhand; den sista punkten är den aktuella publicerade prognosen.</p>
    </div>
    <div class="election-timeseries__controls">
      <div class="election-timeseries__view" id="election-timeseries-view" role="group" aria-label="Vad diagrammet visar" hidden>
        <button type="button" class="election-timeseries__control election-timeseries__view-button" id="election-timeseries-view-coalitions" data-view="coalitions" aria-pressed="true" aria-controls="election-timeseries-svg">Koalitioner</button>
        <button type="button" class="election-timeseries__control election-timeseries__view-button" id="election-timeseries-view-parties" data-view="parties" aria-pressed="false" aria-controls="election-timeseries-svg">Partier</button>
      </div>
      <div class="election-timeseries__mode" role="group" aria-label="Mått i diagrammet">
        <button type="button" class="election-timeseries__control election-timeseries__mode-button" id="election-timeseries-vote" aria-pressed="true">Röstandel</button>
        <button type="button" class="election-timeseries__control election-timeseries__mode-button" id="election-timeseries-seats" aria-pressed="false">Mandatandel</button>
      </div>
      <div class="election-timeseries__uncertainty" role="group" aria-label="Osäkerhet i diagrammet">
        <button type="button" class="election-timeseries__control election-timeseries__uncertainty-button" id="election-timeseries-uncertainty" aria-pressed="false" aria-controls="election-timeseries-svg" hidden>Osäkerhet</button>
      </div>
      <div class="election-timeseries__range" id="election-timeseries-range" role="group" aria-label="Tidsintervall">
        <button type="button" class="election-timeseries__control election-timeseries__range-button" id="election-timeseries-range-full" data-range="full" aria-pressed="true" aria-controls="election-timeseries-svg">Sedan 2022</button>
        <button type="button" class="election-timeseries__control election-timeseries__range-button" id="election-timeseries-range-short" data-range="short" aria-pressed="false" aria-controls="election-timeseries-svg">Senaste 30 dagarna</button>
      </div>
      <div class="election-timeseries__coalitions" id="election-timeseries-coalitions" role="group" aria-label="Välj koalitioner"></div>
      <div class="election-timeseries__party-actions" id="election-timeseries-party-actions" hidden></div>
      <div class="election-timeseries__coalitions election-timeseries__parties" id="election-timeseries-parties" role="group" aria-label="Välj parti" hidden></div>
    </div>
    <div class="election-timeseries__frame" id="election-timeseries-frame">
      <svg id="election-timeseries-svg" class="election-timeseries__svg" role="group" tabindex="0" aria-labelledby="election-timeseries-title election-timeseries-description" viewBox="0 0 960 430" preserveAspectRatio="xMidYMid meet">
        <title id="election-timeseries-title">Vår simulerade valprognos över tid för valda koalitioner</title>
        <desc id="election-timeseries-description">Vår simulering visas med median och prognosintervall samt enskilda mätningar som jämförelse.</desc>
      </svg>
    </div>
    <p id="election-timeseries-status" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true">Välj en punkt i diagrammet för detaljer.</p>
    <div id="election-timeseries-readout" class="visually-hidden" role="region" aria-live="off" aria-label="Prognosintervall för valt datum"></div>
    <p class="election-timeseries__key election-muted">
      <span class="election-timeseries__key-item"><span class="election-timeseries__key-mark election-timeseries__key-mark--median-only" aria-hidden="true"></span><span id="election-timeseries-key-forecast-label">Historisk prognos · median</span></span>
      <span class="election-timeseries__key-item" id="election-timeseries-key-polls"><span class="election-timeseries__key-mark election-timeseries__key-mark--polls" aria-hidden="true"></span>Enskilda mätningar</span>
      <span class="election-timeseries__key-item" id="election-timeseries-key-current"><span class="election-timeseries__key-mark election-timeseries__key-mark--current" aria-hidden="true"></span>Senaste prognos</span>
      <span class="election-timeseries__key-item" id="election-timeseries-key-result" hidden><span class="election-timeseries__key-mark election-timeseries__key-mark--result" aria-hidden="true"></span><span id="election-timeseries-key-result-label">Valresultat</span></span>
    </p>
    <p class="election-timeseries__note election-muted" id="election-timeseries-provenance-note">Linjen visar historiska rekonstruktioner med dagens modell. Rekonstruktionerna är gjorda i efterhand med ett opinionsunderlag byggt enbart på SwedishPolls, där varje datum bara använder mätningar som var publicerade då, och är därför inte äkta prospektiva prognoser. Koalitionernas röstandelar beräknas över de åtta riksdagspartierna.</p>
    <p class="election-timeseries__note election-muted" id="election-timeseries-party-note" hidden>Ett partis röstandel är dess andel av hela valmanskåren, med övriga partier i nämnaren. Det är samma definition som valdagsprognosen och som 4&#160;%-spärren.</p>
    <p class="election-timeseries__note election-muted" id="election-timeseries-dynamics-note">Före 24 maj 2026 använder modellen sin maximalt empiriskt understödda rörelsedel på 112 dagar, inte en modellering av hela den återstående tiden till valet.</p>
    <p class="election-timeseries__note election-muted" id="election-timeseries-source-attribution">Opinionsunderlag: vår egen sammanvägning av mätningar från <a href="https://github.com/MansMeg/SwedishPolls" target="_blank" rel="noopener noreferrer">SwedishPolls</a>. Prognos och intervall: vår modell.</p>
  </section>
  <!-- The current forecast against the last certified result, party by
       party. Every number is read from forecast.json and results/<year>.json;
       nothing is simulated here. -->
  <section id="election-result-delta" class="election-panel election-result-delta" hidden aria-labelledby="election-result-delta-title">
    <div class="election-panel__head">
      <h2 id="election-result-delta-title">Prognosen mot valresultatet</h2>
      <p class="election-muted" id="election-result-delta-intro"></p>
    </div>
    <div id="election-result-delta-rows" class="erd-rows" role="list"></div>
    <div id="election-result-delta-axis" class="erd-axis" aria-hidden="true"></div>
    <p class="election-legend-note election-muted erd-legend"><span class="election-key"><span class="election-key__mark election-key__mark--median" aria-hidden="true"></span>prognosens median</span><span class="election-key"><span class="election-key__mark election-key__mark--p50" aria-hidden="true"></span>50 % prognosintervall</span><span class="election-key"><span class="election-key__mark election-key__mark--p90" aria-hidden="true"></span>90 % prognosintervall</span><span class="election-key"><span class="election-key__mark erd-key__result" aria-hidden="true"></span>valresultatet</span></p>
    <p class="election-muted erd-summary" id="election-result-delta-summary" hidden></p>
    <p class="election-muted erd-source" id="election-result-delta-source"></p>
  </section>
  <!-- Stated only while the forecast on screen is the one made for an
       election that has since been decided. -->
  <p id="election-forecast-divider" class="election-forecast-divider" hidden></p>
  <!-- The parliamentary headline of the forecast panels: what the current
       forecast says about a majority. Rendered from the publication's own
       named blocs; hidden until one resolves. -->
  <section id="election-blocs" class="election-panel election-blocs" hidden aria-labelledby="election-blocs-title">
    <div class="election-panel__head">
      <h2 id="election-blocs-title">Chansen till egen majoritet</h2>
      <p class="election-muted" id="election-blocs-intro">Sannolikheten att blocket får minst 175 av riksdagens 349 mandat.</p>
    </div>
    <div id="election-blocs-rows" class="eb-rows" role="list"></div>
    <p class="eb-disclaimer" id="election-blocs-disclaimer">Sannolikheten avser att blockets partier tillsammans får minst 175 mandat – inte sannolikheten att de bildar regering. Ett block utan egen majoritet kan ändå hamna i regeringsställning.</p>
  </section>
  <section id="election-alternatives" class="election-panel" hidden>
    <div class="election-panel__head">
      <h2>Regeringsalternativ</h2>
      <p class="election-muted">Sex möjliga regeringar: gemensamt mandatintervall och chansen till minst 175 mandat.</p>
    </div>
    <div id="election-alternatives-rows" class="ea-rows" role="list"></div>
    <div id="election-alternatives-axis" class="ea-axis" aria-hidden="true"></div>
    <p class="election-legend-note election-muted ea-legend"><span class="election-key"><span class="election-key__mark election-key__mark--median" aria-hidden="true"></span>median</span><span class="election-key"><span class="election-key__mark election-key__mark--p50" aria-hidden="true"></span>50 % prognosintervall</span><span class="election-key"><span class="election-key__mark election-key__mark--p90" aria-hidden="true"></span>90 % prognosintervall</span><span class="election-key"><span class="election-key__mark election-key__mark--threshold" aria-hidden="true"></span>175 mandat = majoritet</span></p>
    <p class="ea-disclaimer">Sannolikheten avser att partierna tillsammans får minst 175 mandat i valdagsprognosen – inte sannolikheten att de faktiskt bildar regering.</p>
  </section>
  <section id="election-government-builder" class="election-panel" hidden>
    <div class="election-panel__head">
      <h2>Bygg din egen regering – enligt prognosen</h2>
      <p class="election-muted">Dra partierna mellan Opposition och Regering och se sidornas mandat i prognosen för nästa val. Mandaten är medianer från simuleringarna, inte ett valresultat. Vill du utgå från hur det faktiskt blev finns samma verktyg under <a href="#valet-2026">Valet 2026</a>.</p>
    </div>
    <div class="eg-builder">
      <div class="eg-presets" role="group" aria-labelledby="election-builder-presets-label">
        <p class="eg-presets__label" id="election-builder-presets-label">Färdiga alternativ</p>
        <div class="eg-presets__list" id="election-builder-presets"></div>
      </div>
      <div class="eg-builder__head">
        <button type="button" id="election-builder-reset" class="eg-reset">Återställ</button>
      </div>
      <div class="eg-chart">
        <div class="eg-chart__row eg-chart__row--heads">
          <div class="eg-chart__gutter" aria-hidden="true"></div>
          <div class="eg-chart__head" id="election-government-column" data-coalition-mask="0">
            <h3 class="eg-chart__title" id="election-government-title">Regering</h3>
            <p class="eg-chart__total"><span class="eg-chart__total-value" id="election-government-total">0</span> mandat</p>
          </div>
          <div class="eg-chart__head" id="election-opposition-column" data-coalition-mask="0">
            <h3 class="eg-chart__title" id="election-opposition-title">Opposition</h3>
            <p class="eg-chart__total"><span class="eg-chart__total-value" id="election-opposition-total">0</span> mandat</p>
          </div>
        </div>
        <div class="eg-chart__plot">
          <div class="eg-chart__axis" aria-hidden="true">
            <span class="eg-chart__tick eg-chart__tick--max">349</span>
            <span class="eg-chart__tick eg-chart__tick--zero">0</span>
          </div>
          <div class="eg-bar" id="election-government-bar" role="img" data-zone="government" aria-label="Regering: inga partier valda"></div>
          <div class="eg-bar" id="election-opposition-bar" role="img" data-zone="opposition" aria-label="Opposition: inga partier valda"></div>
          <div class="eg-chart__majority" aria-hidden="true"><span class="eg-chart__majority-label">Majoritetsgräns: 175 mandat</span></div>
        </div>
      </div>
      <dl id="election-government-results" class="eg-summary" hidden data-coalition-mask="" data-government-mask="" data-opposition-mask=""></dl>
      <div id="election-government-histogram" class="egh-histogram" hidden data-coalition-mask="" data-total-count="0" data-min-seats="" data-max-seats="">
        <h3 id="election-government-histogram-heading" class="egh-histogram__title">Mandatfördelning</h3>
        <p id="election-government-histogram-context" class="egh-histogram__context"></p>
        <div id="election-government-histogram-majority" class="egh-majority-result" hidden>
          <h4 class="egh-majority-result__label">Majoritet</h4>
          <p id="election-government-histogram-majority-share" class="egh-majority-result__value"></p>
          <p id="election-government-histogram-majority-detail" class="egh-majority-result__detail"></p>
        </div>
        <dl id="election-government-histogram-stats" class="egh-stats" hidden></dl>
        <div class="egh-histogram__key" aria-label="Diagramförklaring">
          <span class="egh-histogram__key-item"><span class="egh-histogram__key-mark egh-histogram__key-mark--below" aria-hidden="true"></span>under 175 mandat</span>
          <span class="egh-histogram__key-item"><span class="egh-histogram__key-mark egh-histogram__key-mark--majority" aria-hidden="true"></span>175 mandat eller fler</span>
        </div>
        <div class="egh-histogram__frame">
          <svg id="election-government-histogram-svg" class="egh-histogram__svg" role="group" aria-labelledby="election-government-histogram-title election-government-histogram-description" viewBox="0 0 760 360" preserveAspectRatio="xMidYMid meet">
            <title id="election-government-histogram-title">Mandatfördelning för den valda regeringen</title>
            <desc id="election-government-histogram-description"></desc>
          </svg>
          <p id="election-government-histogram-status" class="egh-histogram__status" role="status" aria-live="polite" aria-atomic="true" hidden></p>
        </div>
        <p id="election-government-histogram-text" class="egh-histogram__text"></p>
      </div>
    </div>
    <p id="election-government-announcement" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></p>
    <p class="eg-builder__disclaimer">Det här visar sannolikheten att de valda regeringspartierna tillsammans får minst 175 mandat i valdagsprognosen – inte sannolikheten att de faktiskt bildar regering.</p>
  </section>
  <!-- Threshold triage, immediately before the full vote-share list: which
       parties the 4 % rule is actually deciding. Rendered only for parties the
       publication marks eligible with a defined threshold probability, and
       only while at least one of them is close enough to matter; hidden
       otherwise. Every number is read from parties.json. -->
  <section id="election-threshold" class="election-panel election-threshold" hidden aria-labelledby="election-threshold-title">
    <div class="election-panel__head">
      <h2 id="election-threshold-title">4&#160;%-spärren</h2>
      <p class="election-muted" id="election-threshold-intro">Huvudregeln är 4&#160;% av rösterna i hela landet. Här visas partierna nära gränsen.</p>
    </div>
    <div id="election-threshold-rows" class="et-rows" role="list" aria-labelledby="election-threshold-title"></div>
    <p class="et-note election-muted" id="election-threshold-discontinuity">Spärren gör utfallet hoppigt: några tiondelar åt endera hållet är skillnaden mellan noll mandat och ett tjugotal. Osäkerheten i röstandelen blir därför inte en jämn osäkerhet i mandat.</p>
    <p class="et-note election-muted" id="election-threshold-zero-seats" hidden></p>
    <!-- The 4 % rule is the main rule, not the only one: a party with at least
         12 % in a single constituency takes part in that constituency's fixed
         seat allocation. The panel's column is the national rule, so the
         exception is stated rather than left to imply that 4 % is absolute.
         No probability is attached to it: the publication carries the local
         exception in a field of its own, and this page does not speak for it. -->
    <p class="et-note election-muted" id="election-threshold-exception">Undantag: ett parti med minst 12&#160;% av rösterna i en enskild valkrets deltar i fördelningen av den valkretsens fasta mandat, även utan 4&#160;% i hela landet. Sannolikheten i tabellen gäller huvudregeln.</p>
  </section>
  <!-- One section for the forecast per party, Röstandel or Mandat. The seat
       view keeps the id election-seats (now a container, not a section): the
       simulator's consumer contract harness renders into #election-seats,
       #election-seat-bars, #election-headline and #election-party-cards and
       reads data-seat-allocation-source from #election-seats. -->
  <section id="election-headline" class="election-panel election-parties" hidden aria-labelledby="election-headline-title">
    <div class="election-panel__head">
      <h2 id="election-headline-title">Opinionsläget</h2>
      <p class="election-muted">Modellens bästa skattning av partiernas stöd: median med 50- och 90-procentigt prognosintervall för valdagen (inte konfidensintervall). Tryck på ett parti för detaljer.</p>
      <p class="election-muted" id="election-seats-intro">Mandat: 175 av 349 ger majoritet. Medianerna och förändringarna beräknas var för sig och summerar därför inte till 349 respektive 0.</p>
      <p class="election-muted" id="election-vote-change-note" hidden></p>
      <p class="election-muted" id="election-seat-change-note" hidden></p>
    </div>
    <div class="election-parties__controls">
      <div class="election-timeseries__mode election-parties__mode" id="election-parties-mode" role="group" aria-label="Visa som">
        <button type="button" class="election-timeseries__control" id="election-parties-mode-vote" data-party-view="vote" aria-pressed="true" aria-controls="election-vote-view">Röstandel</button>
        <button type="button" class="election-timeseries__control" id="election-parties-mode-seats" data-party-view="seats" aria-pressed="false" aria-controls="election-seats" hidden>Mandat</button>
      </div>
      <p class="election-parties__horizon" id="election-parties-horizon" hidden></p>
    </div>
    <div id="election-vote-view" class="election-parties__view">
      <div class="ev-colhead" id="election-vote-colhead" aria-hidden="true" hidden><span class="ev-colhead__thr">Chans att nå 4&#160;%</span></div>
      <div id="election-party-cards" class="election-vote-rows"></div>
      <div id="election-vote-axis" class="ev-axis"></div>
      <p class="election-legend-note election-muted" id="election-vote-legend"></p>
    </div>
    <div id="election-seats" class="election-parties__view" hidden>
      <div id="election-seat-bars" class="election-seat-bars" role="list"></div>
      <div id="election-seat-axis" class="es-axis"></div>
      <p class="election-legend-note election-muted" id="election-seat-legend"></p>
    </div>
  </section>
  <!-- Constituency view. Rendered only for a publication that carries a
       geography.json (schema 1.5) which verifies against its manifest and
       forecast, together with a boundary file that names the same 29
       constituencies; anything else leaves it hidden. Every number is read
       from geography.json, which summarizes the same simulations as the rest
       of the page. -->
  <section id="election-geography" class="election-panel election-geography" hidden aria-labelledby="election-geography-title">
    <div class="election-panel__head">
      <h2 id="election-geography-title">Modellprognos: röstandel per valkrets</h2>
      <p class="election-muted" id="election-geography-intro">Partiets röstandel i varje valkrets i simuleringarna: median, 50- och 90-procentigt prognosintervall. Valkretsarna följer det geografiska mönstret från förra valet, anpassat till varje simulerat riksresultat. Kartan fördelar alltså riksprognosen; den bygger inte på lokala opinionsmätningar.</p>
    </div>
    <div class="egeo-controls">
      <div class="egeo-toggle egeo-parties" id="election-geography-parties" role="group" aria-label="Parti på kartan"></div>
      <div class="egeo-toggle" id="election-geography-modes" role="group" aria-label="Mått på kartan">
        <button type="button" class="egeo-control" data-mode="share" aria-pressed="true" aria-controls="election-geography-map">Röstandel</button>
        <button type="button" class="egeo-control" data-mode="change" aria-pressed="false" aria-controls="election-geography-map" id="election-geography-mode-change">Förändring</button>
      </div>
    </div>
    <div class="egeo-body">
      <figure class="egeo-figure">
        <!-- Pointer enhancement only: the table below carries the same numbers
             and a button per constituency for keyboard and screen readers. -->
        <svg id="election-geography-map" class="egeo-map" aria-hidden="true" focusable="false"></svg>
        <div class="egeo-insets" id="election-geography-insets" aria-hidden="true"></div>
        <figcaption id="election-geography-caption" class="egeo-caption"></figcaption>
        <div class="egeo-legend" id="election-geography-legend" aria-hidden="true"></div>
      </figure>
      <div class="egeo-detail" id="election-geography-detail" aria-live="polite"></div>
    </div>
    <details class="egeo-table-wrap" id="election-geography-table-wrap">
      <summary>Alla valkretsar som tabell</summary>
      <div class="egeo-table-scroll">
        <table class="egeo-table" id="election-geography-table"></table>
      </div>
    </details>
    <p class="election-muted egeo-note" id="election-geography-note"></p>
  </section>
  <section id="election-how-it-works" class="election-panel election-disclosure">
    <details id="election-model">
      <summary><h2 class="election-disclosure__title">Så fungerar modellen<span class="election-disclosure__hint" aria-hidden="true">opinionsläge, osäkerhet, mandat och sannolikheter</span></h2></summary>
      <div class="election-disclosure__body">
        <p>Prognosen simulerar valdagen, inte bara en felmarginal runt dagens opinionsmätningar. Modellen skapar 100&#160;000 möjliga valresultat. Intervall och sannolikheter på sidan beräknas direkt från dessa simuleringar.</p>
        <h3 class="election-subhead">1. Opinionsläget i dag</h3>
        <p>Utgångspunkten är vår egen dagliga sammanvägning av enskilda mätningar från SwedishPolls. Varje dag använder bara mätningar som var publicerade då, och nivån motsvarar ett urvalsviktat genomsnitt av de institut som mäter. För att uppskatta osäkerheten runt dagens läge jämför modellen historiska enskilda mätningar med sammanvägningen.</p>
        <p>Röstandelar kan inte behandlas som vanliga oberoende tal eftersom de tillsammans måste summera till 100&#160;%. Därför arbetar modellen med log-kvoter. För parti <var>j</var>:</p>
        <div class="election-equation">\[ z_j = \log\!\left(\frac{p_j}{p_{\mathrm{övr}}}\right) \]</div>
        <p>där <var>p_j</var> är partiets röstandel och <var>p_övr</var> är den samlade andelen för övriga partier.</p>
        <p>Historiska avvikelser används för att skatta en gemensam kovariansmatris, <var>Σ_res</var>. Osäkerheten i dagens läge minskar när det finns fler färska mätningar:</p>
        <div class="election-equation">\[ \Sigma_{\mathrm{dag}} = \frac{\Sigma_{\mathrm{res}}}{n_{\mathrm{eff}}} \]</div>
        <p>Färska mätningar väger mer än äldre. Urvalsstorleken påverkar också vikten:</p>
        <div class="election-equation">\[\begin{aligned}
          w_i &amp;= 2^{-\mathrm{ålder}_i / 21}
                 \times \operatorname{clip}\!\left(\sqrt{\tfrac{N_i}{1000}},\; 0{,}7,\; 1{,}5\right) \\[6pt]
          n_{\mathrm{eff}} &amp;= \frac{\left(\sum_i w_i\right)^{2}}{\sum_i w_i^{2}}
        \end{aligned}\]</div>
        <p>Det effektiva antalet mätningar begränsas till högst 8. Ett simulerat opinionsläge i dag dras sedan runt sammanvägningen med denna gemensamma osäkerhet.</p>
        <h3 class="election-subhead">2. Vad kan hända fram till valdagen?</h3>
        <p>Osäkerheten beror på hur många dagar som återstår. Om det är <var>h</var> dagar kvar tittar modellen på hur hela opinionsläget historiskt har förändrats över <var>h</var> dagar.</p>
        <p>För den delen används en symmetrisk log-kvotstransformation, CLR. En historisk förändring i den dagliga sammanvägningen <var>O</var> definieras som:</p>
        <div class="election-equation">\[ \Delta_{s,h} = \operatorname{CLR}\!\left(\mathrm{O}_{s+h}\right) - \operatorname{CLR}\!\left(\mathrm{O}_{s}\right) \]</div>
        <p>Hela vektorn med partiernas förändringar sparas tillsammans. Modellen drar sedan en sådan historisk förändring och använder den med slumpmässigt tecken:</p>
        <div class="election-equation">\[\begin{aligned}
          \operatorname{CLR}(p_{\mathrm{val}}) &amp;= \operatorname{CLR}(p_{\mathrm{idag}}) + S \times \Delta_{s,h} \\[6pt]
          S &amp;\in \{-1,\, +1\}, \qquad P(S = +1) = P(S = -1) = 0{,}5
        \end{aligned}\]</div>
        <p>Det betyder två saker. Partiernas rörelser simuleras gemensamt, inte oberoende. Och modellen antar inte att en historisk trend fortsätter i samma riktning 2026.</p>
        <p>Om M historiskt har tappat samtidigt som vissa andra partier har ökat, finns den samvariationen med i den dragna förändringen. Däremot finns ingen separat modell som säger att en väljare går från exempelvis M till SD eller S.</p>
        <h3 class="election-subhead">3. Fel som kan finnas kvar på valdagen</h3>
        <p>Även nära valdagen kan opinionsmätningarna missa det faktiska resultatet. Modellen använder därför historiska skillnader mellan mätläget kvällen före valet och valresultatet. Mätläget är en vägd sammanvägning av varje instituts senaste mätning under de sista 14 dagarna, med fältarbete och publicering före valdagen. Mätningar som görs eller publiceras på valdagen, till exempel vallokalsundersökningar, räknas inte:</p>
        <div class="election-equation">\[\begin{aligned}
          r_e &amp;= \text{valresultat}_e - \text{mätläge kvällen före valet}_e \\[6pt]
          \tilde{r}_e &amp;= r_e - \operatorname{medel}(r)
        \end{aligned}\]</div>
        <p>Från modellversion 1.2.1 (prognoser för valet 2030) räknas de historiska felen på det sättet. Tidigare kom några mätningar från själva valdagen med, medan mätningar som saknade urvalsstorlek eller startdatum föll bort. Rättelsen gör valdagsfelet något större.</p>
        <p>De centrerade felen används inte ett i taget. I stället skattas en gemensam kovariansmatris för hur partiernas fel samvarierar:</p>
        <div class="election-equation">\[ S_P = \frac{1}{K}\sum_{e} \tilde{r}_e\,\tilde{r}_e^{\top} \]</div>
        <p>Med bara en handfull historiska val blir en sådan skattning instabil och kan bli starkt beroende av ett enskilt val. Därför dras den mot ett neutralt mål <var>T</var>, som lägger lika stor osäkerhet i alla riktningar där partiernas fel tar ut varandra:</p>
        <div class="election-equation">\[\begin{aligned}
          T &amp;= \tau^{2}\left(I - \tfrac{1}{9}\mathbf{1}\mathbf{1}^{\top}\right) \\[6pt]
          \tilde{\Sigma} &amp;= \frac{K}{K-1}\left[\delta\,T + (1-\delta)\,S_P\right]
        \end{aligned}\]</div>
        <p>Vikten <var>δ</var> ligger mellan 0 och 1 och räknas fram direkt ur de historiska felen. Den är alltså inte en inställning som kan justeras för hand.</p>
        <p>Valdagsfelet dras sedan gemensamt och kontinuerligt ur en flerdimensionell normalfördelning:</p>
        <div class="election-equation">\[ r \sim \mathcal{N}\!\left(0,\; \tilde{\Sigma}\right) \]</div>
        <p>Partierna får alltså inte oberoende fel. Har två partier historiskt missbedömts åt samma håll följer den samvariationen med i draget, och felen summerar alltid till noll så att röstandelarna fortfarande går ihop. Centreringen innebär att modellen använder felens historiska storlek och samvariation utan att anta att tidigare fel i en viss riktning upprepas.</p>
        <p>För att ingen röstandel ska bli negativ skalas felet vid behov:</p>
        <div class="election-equation">\[ p' = p + \lambda\,r, \qquad 0 \le \lambda \le 1 \]</div>
        <p>I praktiken är <var>λ</var> nästan alltid 1. Skalningen används bara när ett drag annars skulle pressa ett litet parti under noll.</p>
        <p>Den här osäkerheten försvinner därför inte helt bara för att valdagen närmar sig.</p>
        <h3 class="election-subhead">4. Från nationella röster till 29 valkretsar</h3>
        <p>Varje simulerat nationellt resultat måste därefter fördelas geografiskt. Modellen utgår från partiernas geografiska mönster i föregående val och använder deterministisk biproportionell raking, även kallad IPF.</p>
        <p>Om <var>B_c,p</var> är tidigare röster för parti <var>p</var> i valkrets <var>c</var>, söker modellen faktorer <var>a_c</var> och <var>b_p</var> så att:</p>
        <div class="election-equation">\[ X_{c,p} = a_c \times B_{c,p} \times b_p \]</div>
        <p>samtidigt som:</p>
        <div class="election-equation">\[\begin{aligned}
          \sum_p X_{c,p} &amp;= \text{röster i valkrets } c \\[6pt]
          \sum_c X_{c,p} &amp;= \text{partiets nationella röster}
        \end{aligned}\]</div>
        <p>Resultatet behåller alltså tidigare geografiska skillnader så långt det går, men måste exakt stämma med det simulerade nationella valresultatet och valkretsarnas röstvolymer.</p>
        <p>Det läggs ingen extra slumpmässig geografisk variation ovanpå detta i dagens modell.</p>
        <h3 class="election-subhead">5. Från röster till mandat</h3>
        <p>De simulerade rösterna i de 29 valkretsarna skickas sedan genom en implementation av de svenska mandatreglerna.</p>
        <p>Den hanterar bland annat:</p>
        <ul class="election-list">
          <li>4-procentsspärren nationellt;</li>
          <li>12-procentsregeln i en enskild valkrets;</li>
          <li>310 fasta valkretsmandat;</li>
          <li>39 utjämningsmandat;</li>
          <li>den jämkade uddatalsmetoden;</li>
          <li>återföring av mandat.</li>
        </ul>
        <p>Varje simulering slutar med exakt 349 mandat.</p>
        <h3 class="election-subhead">6. Vad betyder sannolikheterna?</h3>
        <p>Det finns ingen separat formel som uppskattar sannolikheten för exempelvis en majoritet. Den räknas helt enkelt som andelen simuleringar där utfallet inträffar.</p>
        <div class="election-equation">\[\begin{aligned}
          &amp;P(\text{minst 175 mandat}) \\[6pt]
          &amp;\qquad = \frac{\begin{gathered}\text{antal simuleringar} \\ \text{med minst 175 mandat}\end{gathered}}{100\,000}
        \end{aligned}\]</div>
        <p>Samma princip används för prognosintervallen. Ett 90-procentigt prognosintervall går från den 5:e till den 95:e percentilen bland de simulerade utfallen.</p>
        <h3 class="election-subhead">7. Fler mandat i median är inte samma sak som större chans till majoritet</h3>
        <p>Två kombinationer kan byta inbördes ordning beroende på vad man jämför. En kombination kan ligga högre i median och ändå nå 175 mandat i färre simuleringar. Det är inget räknefel, utan en följd av att sannolikheten för majoritet inte avgörs av var fördelningen ligger i mitten, utan av hur ofta den hamnar över gränsen.</p>
        <p>Hur bred fördelningen blir beror på hur partierna rör sig i förhållande till varandra. Spridningen för en kombination är inte bara summan av partiernas egna varianser, utan innehåller också deras samvariation:</p>
        <div class="election-equation">\[ \operatorname{Var}(A + B) = \operatorname{Var}(A) + \operatorname{Var}(B) + 2\operatorname{Cov}(A, B) \]</div>
        <p>Om två partier i de historiska mönstren tenderar att gå upp när det andra går ned är kovariansen negativ. Deras rörelser tar då delvis ut varandra, och kombinationens fördelning blir smalare. En smal fördelning strax under 175 mandat når sällan över gränsen. Går partierna i stället ofta upp och ned samtidigt är kovariansen positiv, fördelningen blir bredare, och den kan nå 175 mandat oftare trots ett lägre medianvärde.</p>
        <p>Samvariationen är inte ett eget antagande om väljarflöden mellan enskilda partier. Den följer av att varje simulering drar hela opinionsläget gemensamt i steg 2 och 3, så att historiska mönster i hur partierna rört sig i förhållande till varandra finns kvar hela vägen fram till mandaten.</p>
        <p>Jämför man därför två kombinationer är medianen och sannolikheten två olika frågor, och de behöver inte peka åt samma håll.</p>
        <h3 class="election-subhead">Viktigaste antagandena</h3>
        <p>Modellen bygger framför allt på fyra antaganden:</p>
        <ol class="election-list">
          <li>En urvalsviktad sammanvägning av mätningarna i SwedishPolls är ett rimligt ankare för opinionsläget i dag.</li>
          <li>Historiska svenska opinionsrörelser är informativa om hur mycket opinionen kan röra sig fram till valet 2026.</li>
          <li>Historiska skillnader mellan mätläget kvällen före valet och valresultatet är informativa om den osäkerhet som finns kvar på valdagen.</li>
          <li>Partiernas relativa geografiska styrka är tillräckligt stabil för att tidigare val ska vara användbara när nationella röster fördelas över valkretsarna.</li>
        </ol>
        <p>Modellen har ingen separat modell för ekonomin, valkampanjshändelser, individuella väljarflöden, taktisk röstning eller vilka partier som faktiskt bildar regering. Sådana saker kan påverka prognosen indirekt genom de historiska opinionsrörelser som modellen använder, men de läggs inte in som egna politiska antaganden.</p>
      </div>
    </details>
  </section>
  <section id="election-validation" class="election-panel election-disclosure" hidden>
    <details id="election-methodology">
      <summary><h2 class="election-disclosure__title">Metod och utvärdering<span class="election-disclosure__hint" aria-hidden="true">efterhandsutvärdering, träffsäkerhet och begränsningar</span></h2></summary>
      <div id="election-validation-content" class="election-disclosure__body"></div>
    </details>
  </section>
  <section id="election-meta" class="election-panel election-disclosure election-meta" hidden>
    <details id="election-technical">
      <summary><h2 class="election-disclosure__title">Teknisk information<span class="election-disclosure__hint" aria-hidden="true">ursprung, hashar och modellversion</span></h2></summary>
      <dl id="election-meta-list" class="election-disclosure__body"></dl>
    </details>
  </section>
</div>

<!-- The 2026 election: what happened. -->
<div id="election-outcome" class="election-outcome" role="tabpanel" aria-labelledby="election-tab-outcome" hidden>
<div class="election-app election-tabs" role="tablist" aria-label="Valet 2026" id="election-outcome-tabs">
  <button type="button" role="tab" class="election-tabs__tab" id="election-tab-result" aria-controls="election-outcome-result" aria-selected="true" data-tab-hash="valet-2026">Resultat</button>
  <button type="button" role="tab" class="election-tabs__tab" id="election-tab-flows" aria-controls="election-flows" aria-selected="false" tabindex="-1" data-tab-hash="valjarfloden">Väljarflöden</button>
  <button type="button" role="tab" class="election-tabs__tab" id="election-tab-demographics" aria-controls="election-demographics" aria-selected="false" tabindex="-1" data-tab-hash="demografi">Demografi</button>
</div>

<div id="election-outcome-result" class="election-app" role="tabpanel" aria-labelledby="election-tab-result">
    <!-- The certified result of the last election. Rendered by the forecast
         app once the publication on screen postdates that election; hidden
         otherwise, so a pinned pre-election generation reads exactly as it did. -->
    <section id="election-result" class="election-panel election-result" hidden aria-labelledby="election-result-title">
      <div class="election-panel__head">
        <h2 id="election-result-title">Valresultatet 2026</h2>
        <p class="election-muted" id="election-result-meta"></p>
      </div>
      <h3 class="election-subhead" id="election-result-bars-title">Röstandel</h3>
      <ol id="election-result-bars" class="erb-rows" aria-label="Röstandel per parti"></ol>
      <p class="election-legend-note erb-legend" id="election-result-bars-key"></p>
      <h3 class="election-subhead">Mandat</h3>
      <p class="election-result__blocs" id="election-result-blocs"></p>
      <!-- Offered once the members file and the seating plan both validate. -->
      <div class="ep-view" id="election-result-view" role="group" aria-label="Hur riksdagen ritas" hidden>
        <button type="button" class="election-timeseries__control" data-view="party" aria-pressed="true" aria-controls="election-result-parliament">Partivis</button>
        <button type="button" class="election-timeseries__control" data-view="seating" aria-pressed="false" aria-controls="election-result-parliament">Som i kammaren</button>
      </div>
      <!-- Riksdagen röstar: colours the hall by one roll-call vote of the
           session the seating plan is for. Offered only in "Som i kammaren",
           and only once files/riksdag/ validates (assets/js/riksdag-votes.js);
           until a vote is picked the chamber is exactly as above. -->
      <div class="rv-overlay" id="election-result-votes" data-riksdag-base="{{ site.baseurl }}/files/riksdag" hidden>
        <div class="rv-overlay__controls">
          <label class="ep-filter rv-overlay__pick">
            <span class="ep-filter__label">Votering i kammaren</span>
            <select class="ep-filter__select" id="election-votes-pick"><option value="">Ingen – visa partifärger</option></select>
          </label>
          <button type="button" class="election-timeseries__control rv-overlay__against" id="election-votes-against" aria-pressed="false" aria-controls="election-result-parliament" disabled>Röstade mot partilinjen</button>
        </div>
        <ul class="ep-legend rv-overlay__legend" id="election-votes-legend" aria-label="Röster i voteringen" hidden></ul>
        <p class="election-muted rv-overlay__summary" id="election-votes-summary" role="status" aria-live="polite"></p>
        <p class="election-muted rv-overlay__note">Välj en votering för att färga varje plats efter hur den som satt där röstade; peka på en plats för att se vem det var, även en ersättare. Talmannen och statsministern röstar inte. Frånvarande omfattar kvittning, och en enstaka röst mot partilinjen kan vara en feltryckning. Fler voteringar, partiernas samstämmighet och en karta över röstmönstren: <a id="election-votes-link" href="{{ site.baseurl }}/riksdagen-roster/">Riksdagen röstar</a>.</p>
      </div>
      <div class="election-parliament-frame">
        <div id="election-result-parliament" class="election-parliament" role="img" aria-label="Riksdagen med 349 mandat"></div>
        <span class="election-parliament__centre" aria-hidden="true"><span class="election-parliament__centre-label">175:e mandatet</span></span>
      </div>
      <ul id="election-result-legend" class="ep-legend"></ul>
      <p class="election-muted ep-seating-note" id="election-result-seating-note" hidden>Så sitter ledamöterna i plenisalen under riksmötet 2026/27: valkretsvis, och inom varje valkrets efter tid i riksdagen. Talmannen sitter i talmansstolen överst och de tre vice talmännen på podiet bredvid; statsministern har plats 350 i regeringsbänken. En ring är en ersättare som sitter i stället för en ledamot som är ledig: talmannen, statsråden eller den som har längre ledighet, till exempel föräldraledighet. Övriga statsråd sitter i regeringsbänken när de deltar och visas inte här. Källa: Sveriges riksdag, Placering i kammaren och ledamotslistan.</p>
      <!-- Shown once results/2026-members.json has matched the chamber seat for
           seat; until then the chamber is the plain allocation. The filters
           fade the seats that do not match; every seat keeps its card. -->
      <div class="ep-filters" id="election-result-filters" role="group" aria-label="Filtrera ledamöterna i riksdagen" hidden>
        <label class="ep-filter">
          <span class="ep-filter__label">Parti</span>
          <select class="ep-filter__select" id="election-filter-party"><option value="">Alla</option></select>
        </label>
        <label class="ep-filter">
          <span class="ep-filter__label">Valkrets</span>
          <select class="ep-filter__select" id="election-filter-constituency"><option value="">Alla</option></select>
        </label>
        <label class="ep-filter">
          <span class="ep-filter__label">Ålder</span>
          <select class="ep-filter__select" id="election-filter-age">
            <option value="">Alla</option>
            <option value="20">20–29</option>
            <option value="30">30–39</option>
            <option value="40">40–49</option>
            <option value="50">50–59</option>
            <option value="60">60–69</option>
            <option value="70">70–79</option>
          </select>
        </label>
        <div class="ep-filter" id="election-filter-new">
          <span class="ep-filter__label" id="election-filter-new-label">Nyinvald</span>
          <div class="ep-filter__segments" role="group" aria-labelledby="election-filter-new-label">
            <button type="button" class="election-timeseries__control" data-new="" aria-pressed="true">Alla</button>
            <button type="button" class="election-timeseries__control" data-new="true" aria-pressed="false">Ja</button>
            <button type="button" class="election-timeseries__control" data-new="false" aria-pressed="false">Nej</button>
          </div>
        </div>
        <div class="ep-filters__summary">
          <p class="ep-filters__count" id="election-filter-count" role="status" aria-live="polite" aria-atomic="true"></p>
          <button type="button" class="ep-filters__reset" id="election-filter-reset" hidden>Rensa filter</button>
        </div>
      </div>
      <p class="election-muted ep-members-note" id="election-result-members-note" hidden>Peka på eller tryck på ett mandat för att se vem som sitter där: namn, ålder på valdagen, titel enligt valsedeln och bostadsort. Med tangentbordet går du mellan mandaten med piltangenterna. Nyinvald betyder att ledamoten inte har suttit i riksdagen tidigare, varken som ledamot eller ersättare. En ledamot som har lämnat riksdagen visas med sin efterträdare; i vyn Som i kammaren visas också ersättarna för dem som är lediga. Källor: Sveriges riksdag och Valmyndigheten.</p>
      <p id="election-result-member-status" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></p>
    </section>
    <!-- The government builder on the certified seats: the same panel as the
         forecast's, without the uncertainty, since the seats are known. -->
    <section id="election-result-builder" class="election-panel" hidden>
      <div class="election-panel__head">
        <h2>Bygg din egen regering – enligt valresultatet</h2>
        <p class="election-muted" id="election-result-builder-intro">Dra partierna mellan Opposition och Regering och se hur många mandat sidorna fick i valet.</p>
      </div>
      <div class="eg-builder">
        <div class="eg-presets" role="group" aria-labelledby="election-result-builder-presets-label">
          <p class="eg-presets__label" id="election-result-builder-presets-label">Färdiga alternativ</p>
          <div class="eg-presets__list" id="election-result-builder-presets"></div>
        </div>
        <div class="eg-builder__head">
          <button type="button" id="election-result-builder-reset" class="eg-reset">Återställ</button>
        </div>
        <div class="eg-chart">
          <div class="eg-chart__row eg-chart__row--heads">
            <div class="eg-chart__gutter" aria-hidden="true"></div>
            <div class="eg-chart__head" id="election-result-government-column" data-coalition-mask="0">
              <h3 class="eg-chart__title">Regering</h3>
              <p class="eg-chart__total"><span class="eg-chart__total-value" id="election-result-government-total">0</span> mandat</p>
            </div>
            <div class="eg-chart__head" id="election-result-opposition-column" data-coalition-mask="0">
              <h3 class="eg-chart__title">Opposition</h3>
              <p class="eg-chart__total"><span class="eg-chart__total-value" id="election-result-opposition-total">0</span> mandat</p>
            </div>
          </div>
          <div class="eg-chart__plot">
            <div class="eg-chart__axis" aria-hidden="true">
              <span class="eg-chart__tick eg-chart__tick--max">349</span>
              <span class="eg-chart__tick eg-chart__tick--zero">0</span>
            </div>
            <div class="eg-bar" id="election-result-government-bar" role="img" data-zone="government" aria-label="Regering: inga partier valda"></div>
            <div class="eg-bar" id="election-result-opposition-bar" role="img" data-zone="opposition" aria-label="Opposition: inga partier valda"></div>
            <div class="eg-chart__majority" aria-hidden="true"><span class="eg-chart__majority-label">Majoritetsgräns: 175 mandat</span></div>
          </div>
        </div>
        <dl id="election-result-government-results" class="eg-summary" hidden data-government-mask="" data-opposition-mask=""></dl>
      </div>
      <p id="election-result-government-announcement" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></p>
      <p class="eg-builder__disclaimer">Mandaten är de som partierna fick i valet. Det här visar om de valda partierna tillsammans har minst 175 mandat – inte vilken regering som faktiskt bildades.</p>
    </section>
</div>

<!-- Net voter flows between the 2022 and 2026 elections. Static data from
     the SVT/Valu exit poll, drawn by election-voter-flows.js. -->
<div id="election-flows" class="election-app election-flows" role="tabpanel" aria-labelledby="election-tab-flows" hidden>
  <header class="election-hero">
    <p class="election-hero__kicker">Sverige · Riksdagen · vallokalsundersökning 2026</p>
    <h2 class="evf-title">Vart väljarna gick mellan valen 2022 och 2026</h2>
    <p class="election-hero__lede">Kalibrerade nettoflöden mellan partierna, i tusentals väljare. Varje pil går från partiet som tappade väljare till partiet som vann dem, och tjockleken visar hur stort nettoflödet är. Välj ett parti för att se dess väljarbalans.</p>
  </header>
  <div class="election-panel evf-main">
    <div class="evf-chart" id="election-flows-chart">
      <div class="evf-controls">
        <label class="evf-threshold" for="election-flows-threshold">Dölj flöden under
          <input type="range" id="election-flows-threshold" min="1" max="40" step="1" value="4">
          <output id="election-flows-threshold-value" for="election-flows-threshold">4 000</output>
        </label>
        <span class="evf-hint election-muted">Klicka på ett parti för att låsa vyn</span>
      </div>
      <svg id="election-flows-svg" class="evf-svg" viewBox="0 0 820 680" role="group" aria-labelledby="election-flows-svg-title">
        <title id="election-flows-svg-title">Nettoflöden av väljare mellan riksdagspartierna 2022–2026</title>
      </svg>
      <div class="evf-tip" id="election-flows-tip" aria-hidden="true"></div>
    </div>
    <div class="evf-panel" id="election-flows-panel" aria-live="polite"></div>
  </div>
  <div class="election-panel">
    <div class="election-panel__head">
      <h2>Nettoresultat per parti</h2>
      <p class="election-muted">Summan av varje partis inflöden och utflöden, med förändringen i röstandel. Klicka på ett parti för att visa det i hjulet.</p>
    </div>
    <div class="evf-net" id="election-flows-net" role="list"></div>
  </div>
  <div class="election-panel evf-source">
    <p class="election-muted">Källa: SVT/Valus vallokalsundersökning 2026, Valforskningsprogrammet vid Göteborgs universitet. Nettoflödena är skattade ur den viktade 9×9-matrisen över partibyten och kalibrerade med iterativ proportionell anpassning (raking), så att partiernas summor stämmer med de officiella valresultaten 2022 och 2026.</p>
    <p class="election-muted">Ett nettoflöde är skillnaden mellan de två motriktade bruttoflödena mellan ett par partier, så det faktiska antalet väljare som bytt parti åt vardera hållet är större. Rörelser till och från soffan går inte att observera i en vallokalsundersökning och ingår inte. Summorna kan avvika något från summan av flödena på grund av avrundning.</p>
  </div>
</div>

<!-- How groups of voters voted in 2026, and since 1991: SVT/Valu's exit
     poll, pages 20-34 of the 15 September 2026 seminar, transcribed into
     files/election-simulator/valu/2026-demografi.json and drawn by
     election-demographics.js. -->
<div id="election-demographics" class="election-app election-demographics" role="tabpanel" aria-labelledby="election-tab-demographics" data-source="{{ site.baseurl }}/files/election-simulator/valu/2026-demografi.json" data-pdf="{{ site.baseurl }}/files/election-simulator/valu/valu-2026-seminarium-260915.pdf" data-result="{{ site.baseurl }}/files/election-simulator/results/2026.json" hidden>
  <header class="election-hero">
    <p class="election-hero__kicker">Sverige · Riksdagen · vallokalsundersökning 2026</p>
    <h2 class="evf-title">Hur olika väljargrupper röstade</h2>
    <p class="election-hero__lede">Partival efter kön, ålder, yrke, utbildning, uppväxt och mer i riksdagsvalet 2026, hur grupperna har röstat sedan 1991 och hur många som lät den egna ekonomin avgöra. Välj analys nedan.</p>
  </header>
  <div class="edm-nav" role="group" aria-label="Välj analys">
    <button type="button" class="election-timeseries__control" data-analysis="groups" aria-pressed="true" aria-controls="edm-view">Partival per grupp</button>
    <button type="button" class="election-timeseries__control" data-analysis="gender" aria-pressed="false" aria-controls="edm-view">Kvinnor mot män</button>
    <button type="button" class="election-timeseries__control" data-analysis="trends" aria-pressed="false" aria-controls="edm-view">Utveckling 1991–2026</button>
    <button type="button" class="election-timeseries__control" data-analysis="wallet" aria-pressed="false" aria-controls="edm-view">Plånboksröstning</button>
  </div>
  <div class="election-panel edm-panel" id="edm-view" aria-live="polite">
    <p class="election-status" id="edm-status">Läser in undersökningen…</p>
  </div>
  <div class="election-panel evf-source">
    <p class="election-muted" id="edm-source">Källa: SVT/Valu, vallokalsundersökningen vid riksdagsvalet 2026, sidorna 20–34 i <a href="{{ site.baseurl }}/files/election-simulator/valu/valu-2026-seminarium-260915.pdf">presentationen från seminariet den 15 september 2026</a> (PDF, 1 MB; <a href="https://omoss.svt.se/download/18.c7d6c981a0a583535d1535/1789484134179/Valu%202026%20seminarium%20260915.pdf">originalet hos SVT</a>). Undersökningen bygger på enkätsvar från 13 709 väljare vid 93 vallokaler och 68 förtida röstningslokaler mellan 26 augusti och 13 september 2026. Resultaten är vägda mot valresultaten 1991–2022 och det preliminära valnattsresultatet 2026.</p>
    <p class="election-muted">Andelarna är procent av gruppens röster. Varje parti är avrundat för sig, så en rad kan summera till mellan 97 och 102. Referenslinjerna för valresultatet kommer från Valmyndighetens slutliga resultat.</p>
  </div>
</div>
</div>

<script src="{{ site.baseurl }}/assets/js/riksdag-votes.js?v={{ site.time | date: '%s' }}"></script>
<script src="{{ site.baseurl }}/assets/js/election-simulator.js?v={{ site.time | date: '%s' }}"></script>
<script src="{{ site.baseurl }}/assets/js/election-voter-flows.js?v={{ site.time | date: '%s' }}"></script>
<script src="{{ site.baseurl }}/assets/js/election-demographics.js?v={{ site.time | date: '%s' }}"></script>
<script src="{{ site.baseurl }}/assets/js/election-tabs.js?v={{ site.time | date: '%s' }}"></script>
<script src="{{ site.baseurl }}/assets/js/election-info.js?v={{ site.time | date: '%s' }}"></script>

<!-- Equation typesetting for "Så fungerar modellen". MathJax 3.2.2 is pinned
     and loaded on this page only; the LaTeX sits in the markup as plain text,
     so if the CDN is unreachable the source stays visible instead of the
     equations vanishing. -->
<script>
  window.MathJax = {
    tex: {
      inlineMath: [['\\(', '\\)']],
      displayMath: [['\\[', '\\]']]
    },
    chtml: {
      displayAlign: 'left',
      displayIndent: '0'
    },
    options: {
      /* Confine MathJax to the equation blocks. Nothing else on the page is
         math, and the forecast app rewrites large parts of the DOM. */
      ignoreHtmlClass: '.*',
      processHtmlClass: 'election-equation'
    },
    startup: {
      /* The equations live inside a collapsed <details>. CHTML cannot measure
         a display:none subtree, so typesetting is deferred until the section
         is first opened. */
      typeset: false,
      pageReady: function () {
        return window.MathJax.startup.defaultPageReady().then(function () {
          window.electionTypesetEquations();
        });
      }
    }
  };

  (function () {
    var details = document.getElementById('election-model');
    var done = false;

    function typeset() {
      if (done) return;
      if (!window.MathJax || !window.MathJax.typesetPromise) return;
      if (details && !details.open) return;
      done = true;
      window.MathJax.typesetPromise().catch(function (error) {
        done = false;
        console.warn('MathJax kunde inte typsätta ekvationerna.', error);
      });
    }

    window.electionTypesetEquations = typeset;
    if (details) details.addEventListener('toggle', typeset);
  })();
</script>
<script id="MathJax-script" async
        src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js"
        integrity="sha384-AHAnt9ZhGeHIrydA1Kp1L7FN+2UosbF7RQg6C+9Is/a7kDpQ1684C2iH2VWil6r4"
        crossorigin="anonymous"></script>
