# Real-browser tests

These tests drive the **built** site in headless Chrome over the Chrome DevTools
Protocol. They exist because nothing else covers layout.

## Why they exist

The election forecast's Node contract tests in the
[election-simulator](https://github.com/edvinli/election-simulator) repository —
`tests.test_actual_browser_consumer` and its neighbours — run
`assets/js/election-simulator.js` against **stub DOM objects**. That harness
verifies the publication/lookup contract: which files are fetched, how a
coalition bitmask resolves, what strings are formatted. It is genuinely useful
and should be kept.

What it **cannot** see:

- computed style, box size or layout;
- whether the stylesheet actually honours the `hidden` attribute;
- whether an element the code believes is hidden is in fact painted.

A passing `test_actual_browser_consumer` is therefore *not* evidence that the
visual UI works. The regression these tests were written for
(`_sass/_reset.scss` shadowing the user-agent `[hidden] { display: none }`, so
`section.hidden = true` stopped hiding anything and the government builder
leaked an empty shell) passes every stub-DOM test and is invisible without a
real browser.

## Running

```sh
jekyll build --config _config.yml,_config.dev.yml
node browser-tests/government-builder.smoke.mjs            # defaults to ./_site
node browser-tests/builder-blocks.smoke.mjs
node browser-tests/alternatives.smoke.mjs
node browser-tests/forecast-timeseries.smoke.mjs
node browser-tests/histogram-copy.smoke.mjs
node browser-tests/equations.smoke.mjs
node browser-tests/party-timeseries.smoke.mjs              # fixture mode
node browser-tests/party-timeseries.smoke.mjs _site --real-artifact
node browser-tests/party-timeseries.contract.mjs    # static, no browser
node browser-tests/changes-baseline.smoke.mjs
node browser-tests/bloc-summary.smoke.mjs
node browser-tests/threshold-panel.smoke.mjs
node browser-tests/election-result.smoke.mjs
node browser-tests/forecast-cycles.smoke.mjs
node browser-tests/demographics.smoke.mjs
node browser-tests/constituency-map.smoke.mjs
node browser-tests/riksdag-roster.smoke.mjs
node browser-tests/riksdag-chamber.smoke.mjs
node browser-tests/goteborg-roster.smoke.mjs
```

Requirements: Node >= 22 (for the built-in `WebSocket`) and a local
Chrome/Chromium. Set `CHROME_BIN` to point at a different binary. **No packages
are installed** — `cdp.mjs` is a ~150-line CDP client over Node built-ins, which
is why there is no Puppeteer/Playwright dependency here.

The harness must serve on port **4000**: `_config.dev.yml` sets
`url: http://localhost:4000`, so the built pages carry absolute asset URLs and
the stylesheet only loads on that host and port. A run that serves on another
port still renders the markup but with no CSS, which silently invalidates every
layout assertion.

The same trap has a subtler form. `server.mjs` binds the name `localhost`, not
`127.0.0.1`, and the tests navigate to `localhost` too. On a machine where
`localhost` resolves to `::1` first, a `127.0.0.1` binding leaves `::1:4000`
free — and any other process squatting there (a stray `python -m http.server`
from a second worktree, say) answers the stylesheet request instead. The page
under test then renders with a *stranger's* CSS and every layout assertion
still passes, because the two stylesheets mostly agree. Binding the name turns
that collision into a loud `EADDRINUSE` before a single check runs.

## Test suite overview

### 1. `government-builder.smoke.mjs` — cross-schema integration

Tests the coalition builder across all published schema generations:

- **Schema 1.2 compatibility**:
  - Initial state: empty government bar (`0`), opposition holding all eight
    parties (`349` total seats, mask `255`), summary hidden (`display: none`).
  - Colored `.eg-bar__segment` mandate blocks are draggable controls; the two bars
    are drop targets.
  - `L` (0 median seats) is drawn as a zero-height draggable baseline marker.
  - 349-seat scale and dashed 175 majority rule (`Majoritetsgräns: 175 mandat`)
    positioned at 175/349 of the plot height.
  - Dragging parties (e.g. `C + S + MP`, mask 84) evaluates the published
    coalition numbers (median, 90% interval, majority probability) from
    `groups.json`.
  - Adding `V` (mask 116, median 190) lifts the government bar above the 175 line.
  - Under schema 1.2 (no `seat_histogram`), histogram remains cleanly hidden.
  - Two-state partition invariant: `government & opposition === 0` and
    `government | opposition === 255` after every move and after reset.
  - `Återställ` returns all parties to opposition and hides the summary.
  - Asserted at desktop (1280px) and mobile (360px) viewports with no horizontal
    overflow and zero console errors.

- **Schema 1.3 histogram integration**:
  - Selecting a government renders the discoverability link (`Visa mandatfördelningen ↓`)
    and the exact seat histogram (`#election-government-histogram`).
  - Histogram displays 1-seat bins matching the published simulation distribution.
  - Reset cleanly clears the histogram and hides the summary.

- **Schema 1.1 fail-closed contract**:
  - Earlier publications without `coalition_builder` keep the section hidden
    (`hidden === true`, `display: none`).

- **Preset governments and summary statistics**:
  - Six preset buttons — `S + V + MP`, `S + C + MP`, `S + C + MP + V`,
    `S + KD + C + MP`, `SD + L + M + KD`, `S + M + C` — as native `<button>`
    controls, each with one party swatch per member.
  - Clicking a preset sets the government to exactly that mask (derived from
    `party_order`, never hard-coded) and leaves the complement in opposition.
  - Exactly one preset carries `is-active` / `aria-pressed="true"` at a time;
    dragging a party out of it clears the state, dragging back restores it, and
    `Återställ` clears it along with the government.
  - Manual dragging still works after a preset has been used.
  - The `Mandatfördelning` view prints the four published summaries for the
    same entry it drew: `median_seats`, `p25–p75`, `p10–p90`, `p05–p95`.
  - Page section order starts with Vägen till valdagen → Opinionsläget
    (votes and seats behind one toggle); the result comparison follows the
    methodology and technical disclosures.

### 2. `builder-blocks.smoke.mjs` — mandate block interaction

Dedicated smoke test for the colored mandate-block interaction:

- Mouse drag in both directions (Opposition → Regering and Regering → Opposition).
- Touch drag (horizontal movement claims the gesture).
- Native vertical scrolling passthrough (`touch-action: pan-y`).
- Zero-seat marker dragging (`L`).
- Smooth compositor tracking without layout interpolation lag.
- Same-side drop no-op.

### 3. `alternatives.smoke.mjs` — the Regeringsalternativ comparison

Covers the section that replaced the old Majoritetsscenarier pill selector:

- Exactly six rows, one per named coalition, masks derived from `party_order`.
- **One shared x-axis**: every track has the same box, and the 175 rule lands
  on the same pixel in every row. Each band edge is checked against where its
  published quantile falls on that one domain.
- The domain covers all six published 90 % intervals, is padded on both sides,
  snaps to five-seat marks, and always contains 175.
- Thin/light 90 % band, thicker/darker 50 % band, median marker; both inks
  neutral and identical across rows.
- **No stacked party segments** inside a bar — a coalition's quantiles are
  joint, not a sum of party medians.
- Every printed number is the `coalition_builder` lookup for that mask.
- Renders under schema 1.2 (summaries suffice) and fails closed under 1.1.
- Desktop (1280px) and mobile (360px), no overflow, zero console errors.

### 4. `histogram-copy.smoke.mjs` — histogram discoverability and copy

Dedicated smoke test for reader-facing histogram copy and discoverability:

- Summary line discoverability link (`Visa mandatfördelningen ↓`) targeting `#election-government-histogram`.
- Smooth scroll navigation to histogram on link click.
- Single dynamic denominator explanation.
- Majority probability and exact draw count matching published simulation results.
- Interactive hover on exact seat bins (e.g. 175-seat bin).

### 5. `equations.smoke.mjs` — KaTeX / MathJax typesetting

Verifies the mathematical documentation layout:

- LaTeX rendering inside collapsed `<details>`.
- Equation container scrolling without page-level horizontal overflow.
- Source fallback preservation if the CDN fails.

### 6. `forecast-timeseries.smoke.mjs` — historical forecast chart

Exercises `Vägen till valdagen` at desktop and 360 px mobile widths: section
order, accessible coalition and metric toggles, joint quantile bands, raw-poll
points, the 112-day marker, the 175-seat reference, pointer/touch/keyboard
inspection, provenance copy, horizontal overflow, and browser errors. It uses
the built history artifact when present and otherwise installs its dedicated
fixture only in a temporary copy of `_site`.

It also owns the chart's single claim — **each point is the forecast as it was
known on its date, and the last point is the forecast today**:

- `assertNoForwardView` is run in both metrics and both ranges. It requires
  that no forward-view control is in the page, that neither the section nor the
  SVG carries a `data-future-*` / `data-campaign-*` attribute, that none of the
  mark kinds the chart used to draw past today is present, that the x-axis ends
  on a published date no later than election day, and that no copy explains a
  removed forward view;
- `Sedan 2022` is the opening range and `Senaste 30 dagarna` is the 30 days up
  to the latest published forecast — not the 30 days before election day, which
  would leave a third of the plot empty;
- Röstandel gets a data-driven window in the short range
  (`data-y-domain-mode="adaptive-short-window"`); Mandatandel stays anchored on
  the 175-seat rule in both ranges;
- `exerciseUnusedForwardArtifacts` is the load-bearing one. The publication
  still carries `future_projection` and `future_campaign_paths` — dropping them
  is a simulator change the website change deliberately did not make — so the
  contract is not "the objects are gone" but "the page does not read them": a
  publication carrying both must render an identical
  `historicalFingerprint` to one carrying neither.

### 7. `party-timeseries.smoke.mjs` — the per-party view

Owns the `Koalitioner | Partier` switch and everything behind it, at desktop
and 360 px mobile widths:

- party mode is the opening view whenever the party family is published, with
  all eight parties on. Coalition mode is one click away and is asserted
  **unchanged** — same series, same y-domain, same poll cloud — before and
  after a round trip through party mode;
- one party at a time, every pill tab-reachable, exactly one `aria-pressed`,
  and the deterministic default being the largest party in the certified
  forecast;
- party poll dots equal to the **published** party number, not a
  renormalization — the check that catches the ~2 % denominator error that
  would otherwise move every party away from the 4 % line;
- the last drawn party point being the certified `current_production` forecast,
  value for value;
- the adaptive party y-domain: tighter in `Senaste 30 dagarna` than in
  `Sedan 2022`, readable tick counts, and every drawn forecast point and poll
  dot inside the visible domain;
- the 4 %-spärr drawn for a threshold-near party and **absent** for a large
  one, with the scale not stretched to reach it;
- `Mandatandel` drawing the historical party mandate series and nothing beyond
  the latest forecast;
- party selection surviving a metric change and a range change;
- `Visa utveckling →` routing: scroll, switch to `Partier`, select that party,
  and land focus on the chart's own party pill;
- pointer, touch and chart-level arrow-key inspection naming the selected
  party;
- no horizontal overflow and zero console errors in both modes.

### Fixture mode vs real-artifact mode — read this before wiring a gate

`party-timeseries.smoke.mjs` has two modes, and confusing them produces a
green run that proves nothing.

**Fixture mode (default)** overlays `fixtures/coalition-timeseries.json` onto a
throwaway copy of the built site. That overwrite is deliberate: it is what
makes the mutation and fail-closed matrix deterministic, since every scenario
is a controlled edit of a known artifact. It must stay exactly as it is.

The consequence is that in fixture mode the suite **ignores the history the
site you pass it actually ships**. So

```sh
node browser-tests/party-timeseries.smoke.mjs _site     # validates the FIXTURE
```

looks like it validates a freshly generated production history and does not.

**Real-artifact mode** is the one that does:

```sh
node browser-tests/party-timeseries.smoke.mjs _site --real-artifact
```

It copies nothing and overwrites nothing. It reads the history the site ships,
and refuses to drive the browser at all unless that artifact passes every
precondition for exposing the party view: `parties_view` present and valid;
**every plotted non-archived history point** carrying all eight parties with
integral seats; exactly one certified `current_production` point; no
intermediate party mandate trajectory declared; and every published party
endpoint quantile equal to the publication's own `parties.json`.

That last check resolves `parties.json` **through `current.json`, with no
fallback**. The flat `files/election-simulator/parties.json` at the publication
root is a frozen pre-versioning artifact from a different forecast — it still
reports M at 18.621 where the pointer-resolved generation reports 18.087 — so
falling back to it would compare a fresh history against the wrong numbers.
A missing or malformed pointer is an error.

It also compares the history's `publication_generation` against the pointer's,
so a history generated from a different run than the live publication fails
with `the artifact and the publication are out of step` rather than passing on
numbers that happen to be close.

Two consequences worth stating:

- **The publication gate must use the real-artifact form.** The fixture-mode
  command would gate every future publication against a committed fixture.
- **Real-artifact mode fails today, correctly.** The currently published
  history carries no party family, so it reports `parties_view is absent: … A
  full history regeneration (without --resume) is what creates it.` and exits
  non-zero. That is the signal that the backfill has not happened yet.

The mode is self-tested on every default run: `selfTestRealArtifactMode()`
breaks each precondition in turn and requires the matching finding, proves the
reader returns the site's history rather than the fixture, proves a missing
pointer is an error rather than a flat-file fallback, and then drives the real
browser happy path from a site whose genuine history is a complete artifact.

### The fallback and fail-closed matrix

Fixture mode owns this. A publication with **no**
party family renders exactly the old page with the switch absent and the
`Visa utveckling` action hidden. A publication whose party family is declared
but broken — a renormalized denominator, uncertainty declared as reconstructed
from coalitions, or the plotted history not carrying the family end to end —
refuses party mode outright and leaves the coalition view untouched. It also
owns `runUnreadForwardArtifact`: a malformed or absent `future_campaign_paths`
is inert, since the chart no longer reads it, so party mode stays available and
no mark appears.

### 8. `party-timeseries.contract.mjs` — static per-party contract

Runs without a browser. Asserts that the fail-closed rules are present in
`assets/js/election-simulator.js` (the nine-category denominator, the refusal
to reconstruct party uncertainty from coalition data, the all-or-nothing party
family, the bounded threshold nudge), that there is exactly **one** chart
renderer and one definition namespace rather than a second pipeline, that the
page markup puts the view switch first in the control order, that no
forward-looking artifact is read and no forward view control remains in the
markup, and that the committed fixture publishes a well-formed party family
whose party ids never leak into the coalition `groups`.

#### Regenerating the history fixture

`fixtures/coalition-timeseries.json` is the real published artifact with a
`future_campaign_paths` object built by the simulator repository, so the
browser test consumes authentic 100 000-draw numbers.

The chart no longer draws that object — the timeline ends at the latest
certified forecast — and the fixture keeps it on purpose. It is what lets
`exerciseUnusedForwardArtifacts` and `runUnreadForwardArtifact` prove the
published-but-unread contract: a publication carrying both forward artifacts
must render exactly what one carrying neither renders. Drop it from the fixture
and those checks pass vacuously.

Regenerate it from an `edvinli/election-simulator` checkout:

```python
# run from the election-simulator repository root
import json
from pathlib import Path
from scripts.forecast_history.campaign_paths_contract import (
    build_future_campaign_paths, mark_secondary_projection,
)
from scripts.forecast_history.contract import deterministic_history_sha256

FIX = Path("../edvinli.github.io/browser-tests/fixtures/coalition-timeseries.json")
history = json.loads(FIX.read_text())
anchor = next(p for p in history["series"] if p["provenance"] == "current_production")
history["future_campaign_paths"] = build_future_campaign_paths(
    origin_date=anchor["date"], election_date=history["election_date"],
    anchor_point=anchor, seed=12345, data_dir=Path("data/processed"),
    coalitions={k: tuple(v) for k, v in history["coalitions"].items()},
)
history["future_projection"] = mark_secondary_projection(history["future_projection"])
history["deterministic_content_sha256"] = deterministic_history_sha256(history)
FIX.write_text(json.dumps(history, ensure_ascii=False, separators=(",", ":")) + "\n")
```

The builder refuses to produce an object whose election-day endpoint is not
bitwise identical to the canonical production draws, so a fixture that exists
is a fixture that passed the scientific gate.

#### The party family in the fixture

The same fixture carries the additive party family (`parties_view`,
`series[].parties`, and — inside the unread forward object —
`bands[].parties`, `paths.series[].party_values`, `election_day.parties`).
Only `parties_view` and `series[].parties` reach the chart. Backfilling party data into the historical points is
a full `scripts.forecast_history.generate` run — the resume cache keeps old
points byte-for-byte, party block or not — so regenerating it means:

```bash
# from the election-simulator repository root, about 15 minutes on 9 workers
uv run python -m scripts.forecast_history.generate --output /tmp/history.json --workers 9
```

then rolling one certified 100 000-draw production result into it with
`scripts.forecast_history.future_projection.update_history_with_production_result`,
exactly as the publication automation does. The party quantiles at the
certified point are asserted against that run's own `parties.json` values by
`scripts.forecast_history.party_contract.assert_election_day_party_parity`, so
a fixture that exists is one whose party election-day values are the published
forecast.

### 9. `changes-baseline.smoke.mjs` — publication provenance in the copy

Owns the provenance claims the page makes in prose, all of which were
previously vague in a way no layout assertion could catch:

- **The hero's calculation instant.** `as_of` is a date, and two forecasts
  published five hours apart share it. The hero also prints `generated_at_utc`
  converted to `Europe/Stockholm` — `Prognosen beräknad 4 sep 13:08` — inside a
  `<time datetime>` carrying the published instant verbatim. The suite checks
  the rendered wall clock against the pinned generation's own `metadata.json`,
  that the conversion goes through the zone database rather than a fixed
  `+02:00`, and that any relative age is an addition to the absolute timestamp
  rather than a replacement for it.
- **Polling freshness versus calculation time.** The two are different clocks
  and used to be printed as one: a fact labelled `Underlag t.o.m.` carrying
  `as_of`, with `Uppdaterad <instant>` directly beneath it. `as_of` is not a
  data-freshness fact at all — it is the day the forecast is anchored at, and
  it advances on a re-run that saw no new poll. `20260904T110809Z`,
  `20260905T075636Z` and `20260906T081926Z` carry `as_of` 4, 5 and 6 September
  over a byte-identical `poll_data_hash`, above a newest poll published on
  4 September.

  So the hero's `Senaste opinionsunderlag` is the newest poll date, read from
  the history artifact and used only when its `poll_source_sha256` is the
  publication's own `poll_data_hash`; when it is not, the cell prints `—`
  rather than falling back to the anchor day. `as_of` survives in the technical
  table as `Prognosens ankardatum`.

  Whether new polling arrived is a separate question with a separate answer:
  `input_hashes.poll_data_hash` against the preceding publication's, from the
  frozen bundle alone. When they match, the hero says `Inga nya enskilda
  mätningar i underlaget sedan föregående prognos (5 sep 09:56)`. The
  predecessor is the greatest generation below the current one in the page's
  build-time generation index, believed only when its `generated_at_utc`
  matches the directory it was fetched from.

  **The sentence is scoped to exactly what the hash witnesses.** An equal hash
  means the poll source is byte-identical, so no new individual measurement
  entered — not that the forecast is unchanged, and not that the four other
  published input hashes agree. A second sentence, *"omräknad från ett senare
  ankardatum, med kortare tid kvar till valdagen"*, is a separate claim earned
  separately: the model's horizon runs from `as_of`, so it is appended only
  after comparing anchor dates and finding the anchor moved forward.
  `20260828T064703Z-1da59168` is pinned for the case where it did not — an
  intraday re-run whose predecessor shares both its polling and its 24 August
  anchor, and which therefore has exactly the horizon that predecessor had.

  Four generations are pinned, one per corner: `20260906T081926Z-92521273`
  (quiet re-run, poll date verifiable — the live case);
  `20260904T082721Z-af776460` (quiet re-run whose poll date is *not*
  verifiable, so the note fires while the cell stays `—`, which is what keeps
  the two claims from being wired together); `20260904T110809Z-2edab481` (new
  polling arrived, note silent); and `20260831T170410Z-1f5e0506`, where the
  polling input changed while `as_of` stood still — the mirror image, and the
  second reason a date cannot answer this question.
- **The countdown.** `Dagar kvar` sits beside `Valdag` and is read as a
  countdown to election day, but was measured from `as_of`. On
  `20260831T170410Z-1f5e0506` — calculated 31 August against an anchor day of
  24 August — that printed `20 dagar` beside a 13 September election day. It is
  now measured from the Stockholm calendar day of `generated_at_utc`, and the
  suite asserts both the correct count and that the stale one is gone.
- **The noise floor, stated per section.** Each change caption names the floor
  its own chip applies — `mindre än 0,05 procentenheter`, `mindre än ett halvt
  mandat` — from the same constant the chip reads, so the sentence cannot drift
  from the rule. The suite asserts both captions and the shared constants.
- **The comparison baseline.** `change_since_prior` names its baseline by
  snapshot id and deterministic payload hash, never by position, so
  *föregående prognos* was a claim the payload does not make. On the pinned
  generation it is a false one: the baseline is `20260903T163419Z-fe0d69d8`
  and `20260904T082721Z-af776460` was published in between. The page resolves
  the named snapshot against the generations the build ships, verifies the
  payload hash, and prints that snapshot's own `generated_at_utc` —
  `Jämfört med prognosen 3 sep 18:34`. The suite asserts the resolved label,
  and separately asserts that the intervening publication's instant appears
  nowhere in the copy.

**The change chip.** The separate `Förändring` table is gone; its numbers are
read beside the medians they describe, in both views of `Opinionsläget`
(Röstandel and Mandat; the seat rows are measured with the Mandat view shown).
The suite pins the four decisions that make that work:

- **Digits matching the level, and no number below the noise floor.** At one
  decimal three of this publication's nine vote changes round to a signed
  zero, and six of eight seat changes are exactly `0`, so a parenthesised
  `(+0,0)` or `(0)` would read as a measurement rather than as "smaller than
  this publication can resolve". Below the floor — `0,05` pp, half a seat —
  the chip is the `·` glyph alone. `deltaShape` is the single source of the
  floor, the glyph vocabulary and the accessible wording for both row kinds,
  and `inlineDelta` is the single renderer; the suite asserts there is one of
  each and that the two callers differ only in floor and precision.
- **The chip is decorative; the change is spoken in the row's own label.**
  Both `.ev-head` and `.es-row` carry a full `aria-label`, so nothing inside
  them is announced — a `visually-hidden` unit in the chip would be silently
  dropped. The label speaks `ner 0,7 procentenheter` / `ner 2 mandat`
  `sedan jämförelseprognosen`; the chip prints no unit, because the row has no
  width for it, the page does not abbreviate `procentenheter`, and a bare
  `-0,7` under `27,7 %` would read as percent rather than percentage points.
- **Two arrangements, one for each layout.** `.ev-head`, `.es-row`,
  `.ev-axis` and `.es-axis` are all sized from one `--ev-cols`, so widening a
  median column — or adding one — would move the other row kind and pull the
  axis ticks off the chart track. Wide screens stack the chip inside the
  existing 4.6rem cell (`display: flex`, below the median's own box); below
  46em the median gets a flexible column and the chip sits beside it
  (`inline-flex`), which is where it belongs when vertical space is the
  scarce thing. The suite measures both from bounding boxes.
- **The chip costs its row no height.** Stated as "the tallest unmoved row is
  no taller than the shortest moved one", which is exactly the regression it
  was written for — `.ed-delta` is `inline-flex`, so an override that loses on
  source order puts the chip on the median's line, where it wraps inside the
  narrow column and makes rows that moved taller than rows that did not. The
  formulation also tolerates a row that is tall for an unrelated reason, such
  as `Övr.`'s wrapping `gäller inte` threshold label.

Each section's caption names its unit and the baseline once, both resolved
from the same snapshot lookup, so seventeen chips cannot each imply a
different "since when" and the two sections cannot disagree about what they
compare against. The suite asserts they cite the same label, and that the
change table left nothing behind — no `renderChanges`, `deltaCell`, `.ec-table`
or `.ec-delta` anywhere in the source, and no `#election-changes` in the
markup or the hero nav.

`Övr.` is the one asymmetry, and it is the payload's: it has a published vote
change and no seat median at all. The vote rows show its chip; the seat
contract's own `party_order` omits `REST`, so there is no seat row to explain
away. The suite asserts both halves of that.

Non-additivity moved into the sentence the seats section already had about
medians not summing to 349 — *"…och förändringarna inte till 0. Varje
simulerat valresultat innehåller ändå exakt 349 mandat."* — asserted against a
publication whose own `seat_median_change` really does not sum to zero. That
sentence (`#election-seats-intro`) is static markup; no script rewrites it.

Two generations are pinned, because the fallback is half the contract:

- `20260904T110809Z-2edab481`, whose baseline resolves to an instant;
- `20260831T170410Z-1f5e0506`, whose baseline snapshot predates the versioned
  publication directory and cannot be resolved at all. There the label must
  degrade to the published `prior_as_of` date and invent no time, while the
  table renders unchanged.

Every expectation is derived from the pinned generations' artifacts on disk
rather than typed out, so a re-pin fails loudly instead of asserting a
transcription into existence. Two of them are additionally pinned to the
literal strings above, which is what makes a wrong-field regression — reading
`as_of` where `generated_at_utc` was meant — fail rather than pass on a
plausible-looking date.

**Where the generation list comes from.** A static site has no directory
listing to ask, so `_pages/election_simulator.md` enumerates the shipped
`files/election-simulator/versions/` directories from `site.static_files` at
build time into a `<script type="application/json">` block. It is
build-generated, never hand-written: the suite checks that no generation id
appears literally in the page source, and that the block matches the
directories the built site actually ships.

### 10. `bloc-summary.smoke.mjs` — the parliamentary headline and the opening range

Owns the bloc panel, which opens the forecast panels below the chart, and the
chart's opening view and range.

**The panel is a rendering, not a calculation.** Every number in it already
exists in `groups.json`: each named bloc carries a joint `prob_majority`,
`median_seats` and quantiles over the same 100 000 draws as the rest of the
page. The suite reads its expectations out of that file and compares them to
the DOM, so a frontend that started deriving its own probability — summing
party medians, counting a histogram — would disagree with the artifact rather
than with a constant someone typed into a test. A source guard backs that up
by slicing out `renderBlocSummary` and asserting it mentions no
`seat_histogram`, no `total_samples` and no reduction.

**Rounding, and why the bounds are checked before it.** The headline is whole
percent: at a glance the reader is deciding *likely / unlikely / too close to
call*, and a second decimal there is precision the eye cannot use. But
rounding must never manufacture certainty, so anything strictly inside the
interval that would round to 0 or 100 prints as `<1 %` or `>99 %` instead.
Three generations are pinned to cover that rule against real payloads:

| generation | published | printed | why it is pinned |
|---|---|---|---|
| `20260906T081926Z-92521273` | 0.97944 / 0.02056 | `98 %` / `2 %` | the ordinary case, and the live publication |
| `20260827T205828Z-e6c6ee97` | 0.99714 / 0.00286 | `>99 %` / `<1 %` | both bounds in one publication |
| `20260903T110151Z-68041c74` | 0.98945 / 0.01055 | `99 %` / `1 %` | the boundary: 98.945 rounds **up** to 99 and 1.055 rounds **down** to 1, so a bound test written against the *rounded* figure would wrongly print `>99 %` and `<1 %` here |

The exact published frequency stays on the tile in `data-prob-majority`, and
the suite asserts both that it is the published value and that it is *not*
what the tile prints — the rounding is presentation, and the record has to
remain recoverable from the page.

**The majority claim.** The panel talks in seats, never in a share of the
chamber: 175 of 349 is the rule the reader is being asked about. The suite
checks that the intro names both numbers, that the disclaimer says this is not
a probability of forming a government, and that each tile's `aria-label`
speaks the same rounded figure the tile prints — two readers of one page
should not come away with different probabilities.

**The opening view and range.** The chart opens on *Partier* and on *Sedan
2022* — in the final week as at any other time; `data-opening-view` records
the view it opened on. Both range controls stay, and *Senaste 30 dagarna* is
selected only by its own button. This suite's other checks are about the
coalition chart, so it switches to *Koalitioner* after load, as
`forecast-timeseries.smoke.mjs` does.

**The endpoint stays the endpoint.** The chart still ends at the latest
published forecast, and nothing is drawn past election day. On election day
itself those are the same date -- the forecast for election day is published
that morning -- so the bound is *no later than* election day rather than
strictly before it. The suite asserts the x-domain ends on the latest
published point, that no axis tick reaches past it, that both drawn series end on a marked current point drawn
heavier than the interior points, and that the key names it *Senaste prognos*.

`party-timeseries.smoke.mjs` remembers the range it opened in rather than
assuming it, because the y-domain it compares is derived from the visible
window.

### 11. `threshold-panel.smoke.mjs` — the 4 % threshold panel

Owns the compact threshold section above the vote-share list. Its numbers are
not the risk — median, 90 % interval and `prob_above_4pct` are all published
per party — the **selection** is. A panel whose membership drifts with whoever
last looked at the numbers is a panel that editorialises, so the rule is fixed
in code and pinned here:

```
eligible_for_national_threshold && threshold_probability_defined
&& ( prob_above_4pct <= 0.99 || vote_share_p05 <= 4 <= vote_share_p95 )
```

**Both limbs are load-bearing, and two real generations show why.**

| generation | L's interval | L's probability | selected by |
|---|---|---|---|
| `20260906T081926Z-92521273` | 1,2–4,4 % | `10 %` | both limbs — the interval straddles 4 |
| `20260827T205828Z-e6c6ee97` | 1,06–3,29 % | `<1 %` | the probability limb **only** |

The second is the argument for the probability limb: a party at a 0,01 % chance
of clearing the threshold is maximally threshold-relevant and its 90 % interval
sits entirely *below* the line, so an interval-only rule would drop precisely
the party most at risk. The probability limb's bound is not a new constant — it
is where `headlineProbability` stops printing a figure and starts printing
`>99 %`, so the panel can never show a row whose own headline says there is
nothing to worry about.

**The remaining corners are synthetic**, because no published generation
exercises them: the 0.99 boundary in *both* directions (0.99 included, 0.9901
excluded), the interval limb rescuing a high-probability party, each of the two
eligibility flags on its own, and the empty panel. A throwaway copy of the
built site gets a rewritten `parties.json` — `deterministic_payload_sha256`
untouched, so the publication still validates — with one corner mapped onto
each real party code. It is a fixture for the rule and **never a release
gate**; the two published runs are what assert real numbers. Four mutation
probes confirm it bites: moving the bound, ignoring an eligibility flag, and
deleting either limb each fail 5–9 checks.

**REST is excluded by the published flags, not by name.** REST carries a
`prob_above_4pct` of its own — 0.1382 in the live generation — which is
meaningless, since it is aggregate vote mass for parties modelled as
ineligible. The suite asserts both that REST is absent *and* that it publishes
a non-zero probability, so the exclusion is shown to be doing work; a source
guard checks the renderer tests the flags rather than matching the string
`REST`.

**Empty state.** When no party qualifies the section hides itself rather than
rendering an empty table or a panel announcing it has nothing to say — every
party's threshold probability is on its own card regardless. The suite asserts
`hidden`, zero rows, `display: none`, and that the other nine party cards still
render.

**What it explains.** That 4 % is the *main* rule — `Huvudregeln är minst 4 %
av rösterna i hela landet` — with the constituency exception stated beside it:
a party with at least 12 % in a single constituency takes part in that
constituency's fixed seat allocation. The note is deliberately qualitative. The
publication carries the local exception in a field of its own
(`prob_local_12pct_exception_sub_4pct`) and this page does not speak for it, so
the suite asserts the note contains exactly the two statutory percentages and
no third figure that could read as an estimate.

It also explains that the threshold makes seat outcomes discontinuous, and that
a zero seat median is not a zero chance of representation — claimed only when a
shown party actually has `seats_median === 0` with a non-zero probability, so
the page never explains a situation it is not displaying.

**Provenance is not reader copy.** `prob_above_4pct` and "this is not
recomputed here" are facts about the pipeline, not something a visitor needs
mid-sentence, so they live in the technical-information rows as
`Spärrsannolikhet`. The suite asserts the panel contains no field name, no
`parties.json`, and no "räknas inte om", *and* that the technical row states
both. A source guard checks the renderer mentions no histogram, no draw count,
no distribution maths, and nothing about the local 12 % exception.

**Mobile.** Four columns do not fit a phone, so the row stacks: the party takes
a line of its own and each number brings back its own caption in place of the
header strip, which is `aria-hidden` decoration and `display: none` at that
width. The rows are a list of `listitem`s rather than a table, precisely
because a table whose headers disappear at phone width is worse than no table.

### 12. `election-result.smoke.mjs` — the certified result and the forecast against it

After an election the page shows Valmyndigheten's certified result in its own
part, "Valet 2026", apart from the forecast. It is read
from `files/election-simulator/results/2026.json` — a lookup file outside the
frozen publication bundle, like the history artifact. The suite pins the
election-day generation and checks, against the files on disk:

- **The layout.** "Valresultatet" sits in the "Valet 2026" part, not among the
  forecast's sections; the forecast leads with the chart, its hero navigation
  does not link the result, and the comparison with the result closes it. The
  simulated riksdag outcome is gone from the page.
- **The hero.** The countdown cell becomes "Nästa val", the lede says the
  election is decided, the calculation stamp says "Sista prognosen", and the
  polling-freshness note is not shown.
- **Valresultatet.** The vote-share bars are ranked, and their lengths are
  proportional to the certified shares. They show the result alone, never the
  forecast, whichever forecast is on screen. The chamber draws all 349 certified
  seats in seating order, and the legend and bloc totals are sums of certified
  seats.
- **The members.** Each seat names its member from
  `files/election-simulator/results/2026-members.json` (Valmyndigheten's
  elected members and candidate file, with roles from Sveriges riksdag): a
  party's seats are its list in file order. Hovering a seat shows the card for that member, focus and End announce
  the first and last seat, and the sources are named under the chamber. The
  filters (party, constituency, age band, newly elected) light exactly the
  seats the file says match, combined, and fade legend parties with none; reset
  lights all 349. A member who has left is shown as the successor in the same
  seat, and the card says whom they replace; a member on leave's card names
  their substitute. "Som i kammaren" draws who sits in the hall, at the places
  in `results/2026-seating.json` (Riksdagen's seating chart for 2026/27): every
  seat 1-349 held exactly once, by a serving member or, for a member on leave
  (minister, Speaker, parental leave), by their substitute as a ringed dot
  whose card says whom they sit in for; the Speaker in the Speaker's chair
  (place 0) and the Prime Minister at seat 350; other members on leave step
  out. The count reads everyone in the hall, keyboard order follows the
  places, and "Partivis" restores the 349 elected. A members file that does
  not match the chamber seat for seat leaves the chamber as the plain
  allocation, without filters; a seating plan that does not validate, or
  substitutes that leave a seat held twice or empty, only hide the toggle.
- **Prognosen mot valresultatet.** One row per parliamentary party. Each delta
  is `forecast.json`'s median minus the certified share, and whether the result
  lies inside the 90 % interval is computed from `vote_share_p05`/`p95`, as is
  the summary's count.
- **The chart.** A dashed line at election day, never past the axis end, and
  one diamond per drawn series. They are not `current` endpoints. Coalition vote
  marks are renormalized over the eight parties, exactly as the coalition series
  are. Seat marks are a share of the chamber, and party marks are the certified
  shares.

**With a 2030 forecast on screen.** No real 2030 generation exists yet, so
`fixtures/generation-2030/` holds a synthetic one. It was built by the
simulator's own publication pipeline, with 2,000 draws on the 2026-09-11
polls. The suite copies it into a scratch site and pins it:

- The kicker names only the forecast, and the result's bars stay the result
  alone: the change since the election is the forecast's subject and is shown
  in its own vote and seat captions.
- "Sista prognosen mot valresultatet" still compares the **final 2026
  forecast**. The page reads that forecast from the generation
  `history/cycles.json` names as `frozen_from_generation`.

It also checks two ways the result must stay off the page. A publication
computed before the election (`20260906T081926Z-92521273`) renders exactly as
it was published. A result file that does not validate whole (one seat short)
changes nothing and logs no error.

**Where the other suites meet it.** The forecast's DOM always contains the
comparison section, last, so the section-order checks list it; the result
section is in the "Valet 2026" part and is not among the forecast's sections. `forecast-timeseries` reads the
hero's `data-election-decided` and asserts the decided lede and labels when the
live pointer is the election-day generation.

### 13. `forecast-cycles.smoke.mjs` — two elections on one chart

The live history artifact covers a single election. Once it targets a later
election than an archived cycle, the page joins that archive onto the same
axis. Archives are listed in `files/election-simulator/history/cycles.json`
and each is verified by SHA-256; today the only one is the frozen 2026
history. The 2026 line stops on election day, the result diamonds sit on the
break, and the next election's line starts after it. "Sedan valet 2026" opens
the window at the break.

No 2030 history exists yet, so the live side is a synthetic fixture,
`fixtures/next-cycle-2030.json`. Regenerate it with
`node browser-tests/fixtures/make-next-cycle-fixture.mjs`. Its points are
copies of the final 2026 point re-dated to after the election, and its polls
are labelled "Syntetisk".

The suite checks four things:

- **The join is exact.** Every plotted point of both files is on the chart,
  and nothing else.
- **Every series breaks on election day.** No point falls between election
  day and the first live point.
- **Forecast labels are correct.** Only the live forecast is marked
  `current`, and the last 2026 forecast becomes `final_production`.
- **It fails closed.** An archive whose bytes do not match the index, or a
  live history for the archived election itself (today's deployed state),
  leaves the chart exactly the live one.

**Not in the publication gate, on purpose.** The suite pins the publication
and overrides the live history, so nothing a forecast publication writes can
change its outcome. The selector therefore picks it for the archive files,
the app and the page, but not for `current.json` or the live history. The
selector's self-test pins that, because the simulator's gate has to equal
exactly that selection.

**`bloc-summary` serves its pinned history.** It used to read the live
history while pinning the 6 September generation. The first history for the
next election would then have failed its final-week checks for reasons that
have nothing to do with the panel. It now serves
`fixtures/history/20260906T081926Z-92521273.json`, as `changes-baseline`
does. `election-result` reads which election the live history targets. It
asserts "nothing past election day" only while that is the decided election;
otherwise it asserts that the axis runs on to the latest forecast.

### 14. `demographics.smoke.mjs` — the SVT/Valu dashboard and the tabs

"Demografisk analys" draws SVT/Valu's exit poll for 2026 (pages 20–34 of the
15 September seminar), transcribed into
`files/election-simulator/valu/2026-demografi.json`, against the certified
result in `results/2026.json`. The suite reads both files and checks:

- **The tabs.** The page has two parts, "Prognos 2030" and "Valet 2026", and
  the 2026 part has three views. `#valet-2026`, `#demografi` and
  `#valjarfloden` open their views with their part; only one view shows at a
  time; the 2026 part reopens on the view last open; a link into the forecast
  or into the result brings that part back; and Home/End move within a row of
  tabs.
- **Partival per grupp.** Every published table and group is drawn, each
  party's segment is as wide as its share of the row and is spoken in the bar's
  label. With one party chosen, every bar is at the party's share on one scale
  and the reference line is at its election result.
- **Kvinnor mot män.** For every age band on page 21, a butterfly row per bloc
  (V + S + MP, M + SD) and per party: women's and men's shares as published,
  every bar on one scale, the larger side in bold, the gap in the middle and
  the summary sentence. The 18–30 band is pinned to the slide's 53 / 34 % and
  32 / 49 %. A file whose page-21 table does not pair women with men leaves
  this analysis out while the rest still draws.
- **Utveckling 1991–2026.** One line per party, the legend hides and shows
  them, the crosshair names the nearest election, and the other mode draws one
  line per group.
- **Plånboksröstning.** Every published figure, against the overall line.
- **The presentation.** The copy in `valu/` has the SHA-256 recorded in the
  data file's `source`, is served as a PDF, and the source note and each
  analysis's "SVT/Valu, sidan N" link to it (at that page).
- **A data file that does not validate** shows an error and draws nothing.

It does not pin a forecast generation: nothing it asserts depends on one.

### 15. `constituency-map.smoke.mjs` — Röstandel per valkrets

Publication schema 1.5 adds `geography.json`: per constituency and party, the
vote-share quantiles and largest-party probability from the same local draws
the seat allocation used. The page draws it as a map over
`geography/constituency-boundaries.json`. No published generation carries the
file yet, so `geography-fixture.mjs` builds a **synthetic** 1.5 generation in a
temporary copy of the site: the pinned 1.4 generation relabelled, plus a
`geography.json` invented from its national quantiles. The local numbers mean
nothing; the hashes, payload identity and sample count are real, so the page
verifies the file exactly as it would a published one. The suite checks:

- **Compatibility.** The pinned 1.4 generation shows no map and every coalition
  panel; under 1.5 the coalition panels still render.
- **The map.** All 29 constituencies in order, the Stockholm, Göteborg and
  Malmö insets each outlining their own constituency, the fill in the shown
  party's own colour (a greyed shade of it for losses in the change view), a larger median
  never drawn lighter, the legend's range, the caption, the "Modellprognos"
  heading, and the opening party (the largest typical constituency share).
- **Interaction.** Hover and leave, click to choose, choosing from the table,
  sorting the table both ways, the party chips, the change measure and its
  symmetric legend, and a party chosen in the vote rows carrying over.
- **Fails closed.** Bytes that do not match the manifest, another sample count
  or payload, largest-party chances that do not sum to one, and a name the
  outlines do not carry each hide the panel for the reason named, with the rest
  of the page intact; a 1.5 publication without the file reports nothing.
- **360 px.** No horizontal overflow, and legible insets.

Once a real 1.5 generation is published, pin one here beside the synthetic
fixture.

### 16. `riksdag-roster.smoke.mjs` — Riksdagen röstar

The page `/riksdagen-roster/` (`assets/js/riksdag-votes.js`) draws the
roll-call outputs of the simulator repository's `riksdag_votes` pipeline,
published under `files/riksdag/` exactly as `python -m
scripts.riksdag_votes.site` exports them (its `index.json` included). Every expectation is read from those files,
so the page can only pass by printing what they say:

- **Period.** It opens on the newest term once that term has 100 analysis
  votes, otherwise on the last complete term with a note giving the current
  session's n; the first load is `index.json` and one summary, nothing else.
- **Agreement.** Both counting modes and a committee, cell for cell against
  the summary, `–` with `n=` under the pipeline's minimum, one tab stop and
  arrow-key navigation.
- **Map.** One dot per placed member, eight parties, axis ends labelled by
  each axis's top-loading pattern (and no axis text saying left or right),
  explained variance, member hover and keyboard, and the "no map yet" state.
- **Against the line.** The party table, the member search, and a member's
  against-line votes, which fetch only the sessions holding them.
- **Participation** appears only inside a member's card, always with the
  kvittning caveat; there is nothing to sort.
- **Vote browser.** `votes.json` is fetched only once the browser is near the
  screen; search; a vote is named by its `title`, punkt and `punkt_title` and
  links its document through the `encoding.dok_id` URL template; its party
  lines equal the summary's — and the browser's party-line rule equals the
  pipeline's `party_lines` on every vote of every published session.
- **A session too young to compare** (2026/27 at the time of writing): the
  matrix says "För få voteringar än" with the largest n and the minimum, the
  map is replaced by the same notice, and the browser lists every vote by
  title.
- **Fails closed** without `index.json` or with an invalid summary.

### 17. `riksdag-chamber.smoke.mjs` — votes on "Som i kammaren"

The overlay on the result chamber colours each numbered seat by its occupant's
ballot in one vote of the session the seating plan is for. It pins the
election-day generation, as the result suite does. Nothing is fetched until
the hall view opens and nothing changes until a vote is picked; every seat
shows its bench's ballot; the card names the occupant from the vote's own
roster (a substitute in a ringed seat included); the picker offers every vote
by its title or punkt title; "Röstade mot partilinjen" marks exactly whom
the pipeline's summary lists; "Ingen" and "Partivis" restore the chamber
exactly. Without `files/riksdag/`, with an invalid `votes.json`, with no
session for the seating plan, or without `riksdag-votes.js` at all, the hall
view is exactly as before.

### 18. `goteborg-roster.smoke.mjs` — Göteborg röstar

The same page code (`riksdag-votes.js`, `data-body="kf"`) draws Göteborgs
kommunfullmäktige from `files/goteborg-kf/`: 81-seat votes in the riksdag
files' schema. Expectations are read from those files. The suite checks what
differs from the riksdag page: the newest term opens; periods are called
"Mandatperioden" and "Året"; nine parties, Demokraterna included, sit in
seating order; there are no committee filters and no bloc chip; a vote's
detail shows the paragraph and the approved proposition and links only its
protocol on www4.goteborg.se; the method links `docs/kf_votes.md`. A missing
`index.json` draws nothing; no console errors; no overflow at 360 px.

## Determinism: pin the generation you assert against

A suite that asserts published numbers — a median, a majority probability, an
exact histogram count — must pin the publication generation it reads, or the
next forecast sync moves the numbers underneath it.

`serve()` takes a `pointer`, and `pointerFor(siteRoot, generation)` builds a
valid one for any directory under `files/election-simulator/versions/`. Those
directories are immutable, so a pinned suite is deterministic without
regenerating anything:

```js
import { serve, pointerFor } from './server.mjs';

const TARGET_GENERATION = '20260831T170410Z-1f5e0506';
const TARGET_POINTER = await pointerFor(SITE, TARGET_GENERATION);
const server = await serve(SITE, { port: 4000, pointer: TARGET_POINTER });
```

`builder-blocks`, `histogram-copy`, `government-builder`, `alternatives` and
`changes-baseline` all do this. `forecast-timeseries` uses the built history artifact when present and
its own committed fixture otherwise.

**Also assert that the pointer took effect.** `histogram-copy` previously
declared `TARGET_GENERATION`, printed it as provenance on success, and never
passed a pointer to `serve()` — so it silently tested the live forecast against
stale numbers and failed on every sync. Both pinned suites now read
`current.json` back through the serving harness and check the served generation
matches, which turns that mistake into a named failure.

Re-pinning is a deliberate act: bump `TARGET_GENERATION` and update the
expectations from that generation's `groups.json` in the same change.

## Continuous integration

`.github/workflows/pr.yml` builds the site once and runs the browser suites a
change can affect; `.github/workflows/full.yml` runs all of them on pushes to
`master`.

Each suite gets its own runner. That is required, not preferred: `server.mjs`
binds port 4000 by name because `_config.dev.yml` gives the built pages
absolute `http://localhost:4000` asset URLs, so two suites cannot share a
runner. Wall-clock is therefore the slowest single suite (~30 s) rather than
the ~90 s serial total.

`browser-tests/select-suites.mjs` decides what is affected and carries its own
checks:

```sh
node browser-tests/select-suites.mjs --self-test
node browser-tests/select-suites.mjs --changed assets/js/election-simulator.js
```

The rules fail toward running more. A change to a single suite file selects
that suite; a change to `cdp.mjs`, `server.mjs`, `_sass/**`, `_includes/**`,
`_data/**`, `.github/workflows/**` or `election-simulator.js` selects every
suite; a change under `files/election-simulator/` selects every suite that
reads published artifacts, `changes-baseline` included — a sync that only adds
a generation directory moves that suite's baseline resolution even when no
rendered number changes; an unrecognised path selects every suite. Adding a suite means adding it
to `SUITES` — the self-test compares that table against the directory, so a
suite present on disk but missing from the table fails rather than quietly
never running.

Two of those entries are there for reasons worth stating, because both were
initially classified as affecting nothing:

- **`.github/workflows/**`** — in CI the workflows *are* the harness. They build
  the site, move it between jobs, locate Chrome and run the suites. A change
  that broke any of that would otherwise select nothing, the browser matrix
  would be skipped, and `Website PR required checks` would accept the skip and
  pass.
- **`_data/**`** — Jekyll data is rendered-site input, not inert configuration.
  `navigation.yml` drives the masthead and `ui-text.yml` the chrome around every
  page, both of which appear on the election page and both of which the suites
  measure — including the no-horizontal-overflow checks at 360 px. The selector
  cannot prove a given key is unused, so it does not try.
