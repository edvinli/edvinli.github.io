// The certified election result: the hero that leads with it, the panel that
// sets the forecast against it, and its marks on "Vägen till valdagen".
//
// The result is a separate lookup file (files/election-simulator/results/),
// outside the frozen publication bundle. What this suite guards is that the
// page only *prints* it and subtracts it from published quantiles: every
// expectation is read from results/2026.json and the pinned generation's
// forecast.json on disk, so a frontend that started rounding, re-deriving or
// transcribing numbers would disagree with the files rather than with a
// constant written here.
//
// It also guards the two ways the result must stay off the page: a
// publication computed before the election never meets its result, and a
// result file that does not validate whole changes nothing.
//
// Usage:
//   jekyll build --config _config.yml,_config.dev.yml
//   node browser-tests/election-result.smoke.mjs [path/to/_site]

import { launch } from './cdp.mjs';
import { serve, pointerFor, historyFixture } from './server.mjs';
import { readFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SITE = resolve(process.argv[2] || './_site');
const PAGE = '/election-simulator/';
const DESKTOP = { width: 1280, height: 1000 };
const MOBILE = { width: 360, height: 800 };
const VERSIONS = 'files/election-simulator/versions';
const RESULT = 'files/election-simulator/results/2026.json';
const MEMBERS = 'files/election-simulator/results/2026-members.json';
const SEATING = 'files/election-simulator/results/2026-seating.json';

// The election-day publication: the last forecast made for 2026, computed on
// the morning of the election. Its result is the one the page compares to.
const DECIDED_GENERATION = '20260913T054241Z-496dd879';
// A week before the election. The page must render it exactly as published.
const PRE_ELECTION_GENERATION = '20260906T081926Z-92521273';
// A synthetic forecast for the next election, built by the simulator's own
// publication pipeline (2,000 draws, as_of 2026-09-11) and kept as a test
// fixture only: no real 2030 generation exists yet. With it on screen the
// bars show today's forecast against the result, and the comparison panel
// keeps showing the final 2026 forecast.
const NEXT_GENERATION = '20261005T040000Z-1ba3b530';
const NEXT_GENERATION_DIR = new URL(`./fixtures/generation-2030/${NEXT_GENERATION}/`, import.meta.url);
const NEXT_HISTORY = new URL('./fixtures/next-cycle-2030.json', import.meta.url);

const PARTIES = ['M', 'L', 'C', 'KD', 'S', 'V', 'MP', 'SD'];
const CHAMBER = 349;
const MONTHS = ['jan', 'feb', 'mars', 'apr', 'maj', 'juni',
  'juli', 'aug', 'sep', 'okt', 'nov', 'dec'];
const BLOCS = [
  { id: 'red_green_center', parties: ['V', 'MP', 'S', 'C'] },
  { id: 'tido', parties: ['L', 'KD', 'M', 'SD'] },
];

let failures = 0;
let checks = 0;
function check(label, condition, detail) {
  checks += 1;
  if (condition) {
    console.log(`  ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${label}${detail === undefined ? '' : ` -- ${JSON.stringify(detail)}`}`);
}
function equal(label, actual, expected) {
  check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}
const near = (a, b, tolerance = 1e-3) => Math.abs(Number(a) - Number(b)) <= tolerance;

const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const appErrors = (browser) => browser.consoleErrors.filter(
  (entry) => !/favicon|images\/manifest\.json/.test(entry.text));
const readJson = async (...parts) => JSON.parse(await readFile(join(...parts), 'utf8'));
const swedishDay = (iso) => {
  const [year, month, day] = iso.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
};

async function waitForApp(browser) {
  const settled = await browser.waitFor(() => {
    const status = document.getElementById('election-app-status');
    const svg = document.getElementById('election-timeseries-svg');
    return Boolean(status) && (status.hidden || status.className.includes('error')) &&
      Boolean(svg) && svg.childElementCount > 2;
  }, 25000);
  if (!settled) throw new Error('the forecast page never finished loading');
  await settle(400);
}

async function open(viewport, { root = SITE, pointer = null, history = null, delayResultMs = 0 } = {}) {
  const server = await serve(root, { port: 4000, pointer, history, delayResultMs });
  const browser = await launch(viewport);
  await browser.goto(`http://localhost:${server.port}${PAGE}`);
  await waitForApp(browser);
  return { server, browser };
}

function readPage(browser) {
  return browser.evaluate(() => {
    const text = (id) => (document.getElementById(id)?.textContent || '').replace(/\s+/g, ' ').trim();
    const hidden = (id) => {
      const node = document.getElementById(id);
      return !node || node.hidden || getComputedStyle(node).display === 'none';
    };
    return {
      resultHidden: hidden('election-result'),
      resultInOutcome: Boolean(document.querySelector('#election-outcome #election-outcome-result > #election-result')),
      deltaHidden: hidden('election-result-delta'),
      dividerHidden: hidden('election-forecast-divider'),
      freshnessHidden: hidden('election-hero-poll-freshness'),
      kicker: text('election-hero-kicker'),
      countdownLabel: text('election-hero-countdown-label'),
      countdown: text('election-hero-countdown'),
      updated: text('election-hero-updated'),
      // The chamber's dots in drawing order, run-length encoded by party.
      chamber: Array.from(document.querySelectorAll('#election-result-parliament .election-seat:not(.election-seat--substitute)'))
        .reduce((runs, node) => {
          const party = node.dataset.party || null;
          const last = runs[runs.length - 1];
          if (last && last.party === party) last.seats += 1;
          else runs.push({ party, seats: 1 });
          return runs;
        }, []),
      legend: Array.from(document.querySelectorAll('#election-result-legend .ep-legend__item'))
        .map((node) => [node.dataset.party, node.querySelector('.ep-legend__seats')?.textContent.trim()]),
      order: Array.from(document.querySelectorAll('#election-simulator-app > section')).map((node) => node.id),
      simulatedChamber: Boolean(document.getElementById('election-parliament')) ||
        /simulerat riksdagsutfall/i.test(document.getElementById('election-simulator-app').textContent),
      blocs: Array.from(document.querySelectorAll('#election-result-blocs .election-result__bloc'))
        .map((node) => ({ id: node.dataset.coalition, text: node.textContent.replace(/\s+/g, ' ').trim() })),
      opinionChange: document.getElementById('election-result-bars')?.getAttribute('data-opinion-change'),
      voteChangeCaption: text('election-vote-change-note'),
      seatChangeCaption: text('election-seat-change-note'),
      // The change is no longer a chip on the row: it is in each vote row's
      // detail (vote share and seats) and in every row's aria-label, and the
      // last result is a rhombus on the track.
      voteDeltas: Array.from(document.querySelectorAll('#election-party-cards .ev-row')).map((node) => ({
        party: node.querySelector('.ev-abbr')?.textContent.trim(),
        chip: Boolean(node.querySelector('.ed-delta')),
        value: node.querySelector('[data-detail-change="vote"] dd')?.textContent.trim() || '',
        seatValue: node.querySelector('[data-detail-change="seats"] dd')?.textContent.trim() || '',
        resultShare: node.querySelector('.ep-result')?.getAttribute('data-result-share') ?? null,
        label: node.querySelector('.ev-head')?.getAttribute('aria-label') || '',
      })),
      seatDeltas: Array.from(document.querySelectorAll('#election-seat-bars .es-row')).map((node) => ({
        party: node.querySelector('.es-abbr')?.textContent.trim(),
        chip: Boolean(node.querySelector('.ed-delta')),
        resultSeats: node.querySelector('.ep-result')?.getAttribute('data-result-seats') ?? null,
        label: node.getAttribute('aria-label') || '',
      })),
      seatView: {
        rows: document.querySelectorAll('#election-seat-bars .es-row').length,
        bands: document.querySelectorAll('#election-seat-bars .es-row .es-band').length,
        medians: document.querySelectorAll('#election-seat-bars .es-row .es-median-mark').length,
        results: document.querySelectorAll('#election-seat-bars .es-row .ep-result').length,
        legendNamesResult: /valet 2026/.test(document.getElementById('election-seat-legend')?.textContent || ''),
      },
      thresholdLabels: Array.from(document.querySelectorAll('.ev-threshold-prob__label'))
        .map((node) => node.textContent.trim()),
      thresholdHeader: document.querySelector('#election-headline .ev-colhead__thr')?.textContent.trim() ?? null,
      barsTitle: text('election-result-bars-title'),
      barsKey: text('election-result-bars-key'),
      deltaIntro: text('election-result-delta-intro'),
      bars: Array.from(document.querySelectorAll('#election-result-bars .erb-row'))
        .map((node) => ({
          change: node.dataset.change === undefined ? null : Number(node.dataset.change),
          forecastMedian: node.dataset.forecastMedian === undefined ? null : Number(node.dataset.forecastMedian),
          printedChange: node.querySelector('.erb-change')?.textContent.trim() || null,
          party: node.dataset.party,
          value: node.querySelector('.erb-value')?.textContent.trim(),
          width: parseFloat(node.querySelector('.erb-bar')?.style.width || 'NaN'),
        })),
      rows: Array.from(document.querySelectorAll('#election-result-delta-rows .erd-row'))
        .map((node) => ({
          party: node.dataset.party,
          result: Number(node.dataset.resultShare),
          delta: Number(node.dataset.deltaMedian),
          // dataset cannot name data-inside-90: a digit after the dash is not camel-cased.
          inside90: node.getAttribute('data-inside-90') === 'true',
          printed: node.querySelector('.erd-delta__value')?.textContent.trim(),
          label: node.getAttribute('aria-label') || '',
        })),
      summary: text('election-result-delta-summary'),
      summaryHidden: hidden('election-result-delta-summary'),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

// The marks of this result; any earlier election's result is drawn in a
// layer of its own and is the archive suites' subject.
const ownMarks = (chart) => chart.marks.filter((mark) => mark.date === result.election_date);

function readChart(browser) {
  return browser.evaluate(() => {
    const svg = document.getElementById('election-timeseries-svg');
    const line = svg.querySelector('[data-election-line]');
    return {
      metric: svg.getAttribute('data-metric'),
      view: svg.getAttribute('data-view-mode'),
      electionAttr: svg.getAttribute('data-election-result'),
      xMax: svg.getAttribute('data-x-axis-max'),
      line: line ? line.getAttribute('data-election-line') : null,
      // Every election day drawn: the archived elections before 2026 have
      // their results on the chart too, each in a layer of its own.
      lines: Array.from(svg.querySelectorAll('[data-election-line]'))
        .map((node) => node.getAttribute('data-election-line')),
      results: (svg.getAttribute('data-election-results') || '').split(' ').filter(Boolean),
      marks: Array.from(svg.querySelectorAll('.election-timeseries__result')).map((node) => ({
        date: node.closest('[data-election-result-layer]')?.getAttribute('data-election-date') ?? null,
        series: node.getAttribute('data-result-series'),
        value: Number(node.getAttribute('data-result-value')),
        seats: Number(node.getAttribute('data-result-seats')),
      })),
      drawnSeries: Array.from(svg.querySelectorAll('.election-timeseries__series-group'))
        .map((node) => node.getAttribute('data-coalition')),
      currentPoints: svg.querySelectorAll('.election-timeseries__current').length,
      keyHidden: document.getElementById('election-timeseries-key-result')?.hidden !== false,
      intro: (document.getElementById('election-timeseries-intro')?.textContent || '').trim(),
      description: svg.querySelector('desc')?.textContent || '',
      bridges: Array.from(svg.querySelectorAll('[data-cycle-bridge="true"]')).map((node) => ({
        from: node.getAttribute('data-from-date'),
        to: node.getAttribute('data-to-date'),
        medianOnly: node.getAttribute('data-median-only'),
      })),
    };
  });
}

const click = (browser, id) => browser.evaluate((wanted) => {
  const node = document.getElementById(wanted);
  if (!node) return false;
  node.click();
  return true;
}, id);

// --- expectations from the files ------------------------------------------

const result = await readJson(SITE, RESULT);
const members = await readJson(SITE, MEMBERS);
const seatingPlan = await readJson(SITE, SEATING);
// The live history is replaced by every sync. Until the first history for the
// next election it ends on the decided election day; after that the page
// joins the archived 2026 history to its left and the chart runs on past the
// result (forecast-cycles.smoke.mjs owns that join).
const liveHistory = await readJson(SITE, 'files/election-simulator/history/coalition-timeseries.json');
const archivedHistory = await readJson(SITE, 'files/election-simulator/history/2026/coalition-timeseries.json');
const historyIsDecided = liveHistory.election_date === result.election_date;
const liveLatest = liveHistory.series.at(-1).date;
const decidedForecast = await readJson(SITE, VERSIONS, DECIDED_GENERATION, 'forecast.json');
const parliamentaryVotes = PARTIES.reduce((sum, party) => sum + result.parties[party].votes, 0);

function expectedChartValue(members, metric, kind) {
  const seats = members.reduce((sum, party) => sum + result.parties[party].seats, 0);
  if (metric === 'seats') return { value: 100 * seats / CHAMBER, seats };
  if (kind === 'party') return { value: result.parties[members[0]].vote_share_pct, seats };
  const votes = members.reduce((sum, party) => sum + result.parties[party].votes, 0);
  return { value: 100 * votes / parliamentaryVotes, seats };
}

// --- the members in the result chamber ------------------------------------
//
// Each seat of the certified chamber names its member from
// results/2026-members.json: seats of a party are that party's list in file
// order, parties in seating order. Hover and the keyboard both show it.

async function checkMembers(browser) {
  // The chamber is in the other part of the page; a reader opens it first.
  await browser.evaluate(() => document.getElementById('election-tab-result').click());
  await settle(150);
  const bound = await browser.waitFor(() =>
    document.getElementById('election-result-parliament')?.getAttribute('data-members') === 'true', 10000);
  check('the chamber knows its members', bound);
  const seating = ['V', 'S', 'MP', 'C', 'L', 'KD', 'M', 'SD'];
  const expected = seating.flatMap((party) => members.parties[party].map((member) => member.name));
  equal('one member per certified seat', expected.length, CHAMBER);
  const seen = await browser.evaluate((indices) => {
    const host = document.getElementById('election-result-parliament');
    const seats = host.querySelectorAll('.election-seat');
    const tip = () => document.getElementById('election-result-member-tip');
    const hovered = indices.map((index) => {
      seats[index].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      return {
        name: tip().querySelector('.ep-tip__name')?.textContent.trim(),
        shown: !tip().hidden,
        current: seats[index].classList.contains('is-current'),
      };
    });
    host.dispatchEvent(new MouseEvent('mouseleave'));
    const afterLeave = tip().hidden;
    host.focus();
    const first = document.getElementById('election-result-member-status').textContent;
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    const last = document.getElementById('election-result-member-status').textContent;
    host.blur();
    const note = document.getElementById('election-result-members-note');
    return { hovered, afterLeave, first, last, noteShown: !note.hidden, note: note.textContent, focusable: host.tabIndex === 0 };
  }, [0, 174, 348]);
  equal('hovering a seat names its member', seen.hovered.map((seat) => seat.name),
    [expected[0], expected[174], expected[348]]);
  check('the hovered seat is marked and its card shown', seen.hovered.every((seat) => seat.shown && seat.current));
  check('leaving the chamber hides the card', seen.afterLeave);
  check('the chamber is focusable', seen.focusable);
  check('focus announces the first seat', seen.first.startsWith(expected[0] + ',') && /Mandat 1 av 349/.test(seen.first), seen.first);
  check('End announces the last seat', seen.last.startsWith(expected[348] + ',') && /Mandat 349 av 349/.test(seen.last), seen.last);
  check('the sources are named under the chamber',
    seen.noteShown && seen.note.includes('Källor: Sveriges riksdag och Valmyndigheten.'), seen.note);

  // The filters fade every seat that does not match, combined with AND.
  const flat = seating.flatMap((party) => members.parties[party].map((member) => ({ party, ...member })));
  const count = (test) => flat.filter(test).length;
  const filtered = await browser.evaluate(() => {
    const $ = (id) => document.getElementById(id);
    const lit = () => document.querySelectorAll('#election-result-parliament .election-seat:not(.is-muted):not(.is-offstage)').length;
    const select = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change')); };
    const newButton = (value) => document.querySelector(`#election-filter-new button[data-new="${value}"]`);
    const read = () => ({ lit: lit(), count: $('election-filter-count').textContent, reset: !$('election-filter-reset').hidden });
    const out = {
      shown: !$('election-result-filters').hidden,
      constituencies: Array.from($('election-filter-constituency').options).slice(1).map((o) => o.value),
      initial: read(),
    };
    select('election-filter-party', 'M'); out.party = read();
    select('election-filter-age', '30'); out.partyAge = read();
    newButton('true').click(); out.partyAgeNew = { ...read(), pressed: newButton('true').getAttribute('aria-pressed') };
    out.mutedLegend = Array.from(document.querySelectorAll('#election-result-legend .ep-legend__item.is-muted'))
      .map((item) => item.dataset.party);
    $('election-filter-reset').click(); out.reset = { ...read(), party: $('election-filter-party').value };
    select('election-filter-constituency', 'Göteborgs kommun'); newButton('false').click(); out.constituencyReturning = read();
    $('election-filter-reset').click();
    return out;
  });
  check('the filter bar is shown', filtered.shown);
  equal('constituencies are offered in Valmyndigheten order',
    filtered.constituencies, [...new Map(flat.slice().sort((a, b) => a.constituency_code.localeCompare(b.constituency_code))
      .map((member) => [member.constituency, true])).keys()]);
  equal('no filter lights every seat', filtered.initial, { lit: CHAMBER, count: `Alla ${CHAMBER} ledamöter`, reset: false });
  const nM = count((m) => m.party === 'M');
  equal('a party lights its seats', filtered.party, { lit: nM, count: `${nM} av ${CHAMBER} ledamöter`, reset: true });
  const nMAge = count((m) => m.party === 'M' && m.age >= 30 && m.age <= 39);
  equal('party and age band combine', filtered.partyAge.lit, nMAge);
  const nMAgeNew = count((m) => m.party === 'M' && m.age >= 30 && m.age <= 39 && m.newly_elected);
  equal('and newly elected on top', [filtered.partyAgeNew.lit, filtered.partyAgeNew.pressed], [nMAgeNew, 'true']);
  equal('parties with no match are faded in the legend',
    filtered.mutedLegend, seating.filter((party) => party !== 'M'));
  equal('reset clears every filter', filtered.reset, { lit: CHAMBER, count: `Alla ${CHAMBER} ledamöter`, reset: false, party: '' });
  equal('constituency and returning members combine', filtered.constituencyReturning.lit,
    count((m) => m.constituency === 'Göteborgs kommun' && m.newly_elected === false));

  // A member who has left is shown as the successor in the same seat.
  check('nobody who has left is shown', flat.every((m) => m.riksdag_status !== 'left'));
  const successor = flat.find((m) => m.replaces);
  if (successor) {
    const card = await browser.evaluate((name) => {
      const seat = Array.from(document.querySelectorAll('#election-result-parliament .election-seat'))
        .find((node) => node.member && node.member.name === name);
      seat.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const text = document.getElementById('election-result-member-tip').innerText;
      document.getElementById('election-result-parliament').dispatchEvent(new MouseEvent('mouseleave'));
      return text;
    }, successor.name);
    check('a successor\'s card names the member they replace',
      card.includes(`Ersätter ${successor.replaces.name}`), card);
  }

  // A minister's card says who sits in for them.
  const minister = flat.find((m) => m.substitute && m.riksdag_roles.length);
  if (minister) {
    const card = await browser.evaluate((name) => {
      const seat = Array.from(document.querySelectorAll('#election-result-parliament .election-seat'))
        .find((node) => node.member && node.member.name === name && !node.classList.contains('is-offstage'));
      seat.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const text = document.getElementById('election-result-member-tip').innerText;
      document.getElementById('election-result-parliament').dispatchEvent(new MouseEvent('mouseleave'));
      return text;
    }, minister.name);
    check('a member on leave names their substitute', card.includes(`Ersätts av ${minister.substitute.name}`), card);
  }

  // "Som i kammaren" draws who sits in the hall: every numbered seat held
  // once, by a serving member or, for a member on leave (minister, Speaker,
  // parental leave), by their substitute as a ringed dot; the Speaker in the
  // Speaker's chair and the Prime Minister at seat 350 on the government
  // bench. Keyboard order follows the places; "Partivis" restores the 349.
  const PM_SEAT = CHAMBER + 1;
  const isPrimeMinister = (m) => Boolean(m.substitute && seatingPlan.prime_minister && m.riksdag_roles.includes('Statsminister'));
  const inHall = [];
  flat.forEach((m) => {
    if (m.seat === 0) inHall.push({ name: m.name, place: 0, ring: false });
    else if (isPrimeMinister(m)) inHall.push({ name: m.name, place: PM_SEAT, ring: false });
    else if (!m.substitute) inHall.push({ name: m.name, place: m.seat, ring: false });
    if (m.substitute) inHall.push({ name: m.substitute.name, place: m.substitute.seat, ring: true });
  });
  inHall.sort((a, b) => a.place - b.place);
  const hall = await browser.evaluate(async () => {
    const host = document.getElementById('election-result-parliament');
    const dots = Array.from(host.querySelectorAll('.election-seat'));
    const before = dots.map((dot) => [dot.style.left, dot.style.top, dot.classList.contains('is-offstage')]);
    const button = (view) => document.querySelector(`#election-result-view [data-view="${view}"]`);
    const toggleShown = !document.getElementById('election-result-view').hidden;
    const partyView = dots.filter((dot) => !dot.classList.contains('is-offstage')).length;
    button('seating').click();
    const placed = dots.filter((dot) => !dot.classList.contains('is-offstage')).map((dot) => ({
      name: dot.member.name,
      place: dot.hallSeat,
      ring: dot.classList.contains('election-seat--substitute'),
      left: parseFloat(dot.style.left),
      top: parseFloat(dot.style.top),
    }));
    const offstage = dots.filter((dot) => dot.classList.contains('is-offstage')).map((dot) => dot.member.name);
    const state = {
      pressed: button('seating').getAttribute('aria-pressed'),
      noteShown: !document.getElementById('election-result-seating-note').hidden,
      centreHidden: getComputedStyle(document.querySelector('.election-parliament__centre')).display === 'none',
      count: document.getElementById('election-filter-count').textContent,
      labels: Array.from(host.querySelectorAll('.ep-speaker')).map((node) => node.textContent),
    };
    const tipFor = (name) => {
      const dot = dots.find((node) => node.member.name === name && !node.classList.contains('is-offstage'));
      dot.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const text = document.getElementById('election-result-member-tip').innerText;
      host.dispatchEvent(new MouseEvent('mouseleave'));
      return text;
    };
    const ring = dots.find((dot) => dot.classList.contains('election-seat--substitute') && dot.member.standsInFor.roles.includes('Talman'))
      || dots.find((dot) => dot.classList.contains('election-seat--substitute'));
    const ringCard = ring ? { name: ring.member.name, text: tipFor(ring.member.name) } : null;
    host.focus();
    const first = document.getElementById('election-result-member-status').textContent;
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    const last = document.getElementById('election-result-member-status').textContent;
    host.blur();
    button('party').click();
    const restored = dots.every((dot, index) => dot.style.left === before[index][0] && dot.style.top === before[index][1] &&
      dot.classList.contains('is-offstage') === before[index][2]);
    return { toggleShown, partyView, placed, offstage, state, ringCard, first, last, restored };
  });
  check('the seating toggle is shown', hall.toggleShown);
  equal('the party view shows the 349 elected, no substitutes', hall.partyView, CHAMBER);
  equal('the hall shows who sits there: members, substitutes, Speaker and Prime Minister',
    hall.placed.map(({ name, place, ring }) => ({ name, place, ring })).sort((a, b) => a.place - b.place), inHall);
  const numbered = hall.placed.map((dot) => dot.place).filter((n) => n >= 1 && n <= CHAMBER).sort((a, b) => a - b);
  equal('every numbered seat 1-349 is held exactly once', numbered, Array.from({ length: CHAMBER }, (_, i) => i + 1));
  const pointFor = (place) => place === 0 ? seatingPlan.speaker : place === PM_SEAT ? seatingPlan.prime_minister : seatingPlan.seats[String(place)];
  const misplaced = hall.placed.filter((dot) => {
    const [x, y] = pointFor(dot.place);
    return Math.abs(dot.left - x) > 0.01 || Math.abs(dot.top - y) > 0.01;
  });
  equal('everyone sits at their place in the hall', misplaced, []);
  equal('members on leave step out of the hall, apart from the Speaker and the Prime Minister',
    hall.offstage.sort(), flat.filter((m) => m.substitute && m.seat !== 0 && !isPrimeMinister(m)).map((m) => m.name).sort());
  const speakers = flat.filter((m) => m.riksdag_roles.includes('Talman'));
  equal('the Speaker sits in the Speaker\'s chair', speakers.map((m) => m.seat), speakers.length ? [0] : []);
  equal('the hall view is marked, explained and counted', hall.state, {
    pressed: 'true', noteShown: true, centreHidden: true,
    count: `Alla ${inHall.length} i kammaren`,
    labels: ['Talman'].concat(inHall.some((d) => d.place === PM_SEAT) ? ['Statsminister'] : []),
  });
  if (hall.ringCard) {
    const holder = flat.find((m) => m.substitute && m.substitute.name === hall.ringCard.name);
    check('a substitute\'s card says whom they sit in for',
      hall.ringCard.text.includes(`${holder.substitute.role} för ${holder.name}`), hall.ringCard.text);
  }
  const at = (place) => inHall.find((d) => d.place === place).name;
  const firstPlace = inHall[0].place;
  check('focus starts at the first place', hall.first.startsWith(at(firstPlace) + ',') &&
    (firstPlace === 0 ? /Talmansstolen\./ : /Plats 1 i kammaren/).test(hall.first), hall.first);
  const lastPlace = inHall.at(-1).place;
  check('End reaches the last place', hall.last.startsWith(at(lastPlace) + ',') &&
    (lastPlace === PM_SEAT ? /Statsministerns plats i regeringsbänken\./ : /Plats 349 i kammaren/).test(hall.last), hall.last);
  check('Partivis restores the party blocks', hall.restored);
  await browser.evaluate(() => document.getElementById('election-tab-forecast').click());
  await settle(150);
}

// --- 1. decided: the election-day publication against its result ---------

async function decided(viewport, name) {
  console.log(`\n[decided] ${name}`);
  const pointer = await pointerFor(SITE, DECIDED_GENERATION);
  const { server, browser } = await open(viewport, { pointer });
  try {
    const page = await readPage(browser);
    check('the result section is shown', !page.resultHidden);
    equal('the forecast panels follow the chart; the result is not among them',
      page.order.slice(0, 4),
      ['election-timeseries', 'election-headline', 'election-blocs', 'election-alternatives']);
    check('the result lives in its own part of the page, under Valet 2026', page.resultInOutcome);
    equal('the result comparison is last after the disclosures', page.order.at(-1), 'election-result-delta');
    check('the simulated parliament is gone from the page', !page.simulatedChamber);
    equal('the kicker names the last forecast', page.kicker,
      `Sverige · Riksdagen · sista prognosen före valet ${result.election_date.slice(0, 4)}`);
    equal('the countdown cell names the next election', [page.countdownLabel, page.countdown],
      ['Nästa val', swedishDay(result.next_election_date)]);
    check('the calculation stamp names the last forecast', page.updated.startsWith('Sista prognosen beräknad'), page.updated);
    check('the polling-freshness note is not shown', page.freshnessHidden);
    check('the divider over the forecast panels is shown', !page.dividerHidden);

    const seating = ['V', 'S', 'MP', 'C', 'L', 'KD', 'M', 'SD'];
    equal('the chamber draws every certified seat, in seating order',
      page.chamber, seating.map((party) => ({ party, seats: result.parties[party].seats })));
    equal('the chamber holds 349 seats', page.chamber.reduce((sum, run) => sum + run.seats, 0), CHAMBER);
    equal('the legend prints the certified seats',
      page.legend, seating.map((party) => [party, String(result.parties[party].seats)]));
    equal('the bloc totals are the sums of the certified seats',
      page.blocs.map((bloc) => bloc.id + ':' + /(\d+) mandat/.exec(bloc.text)?.[1]),
      BLOCS.map((bloc) => bloc.id + ':' + bloc.parties.reduce((sum, p) => sum + result.parties[p].seats, 0)));
    const ranked = PARTIES.slice().sort((a, b) => result.parties[b].vote_share_pct - result.parties[a].vote_share_pct);
    equal('the vote-share bars are ranked by vote share', page.bars.map((bar) => bar.party), ranked);
    equal('each bar prints its certified share', page.bars.map((bar) => bar.value),
      ranked.map((party) => `${result.parties[party].vote_share_pct.toFixed(1).replace('.', ',')}\u00a0%`));
    check('the result bars carry no forecast',
      page.bars.every((bar) => bar.change === null && bar.forecastMedian === null), page.bars);
    check('the key names the threshold line', page.barsKey.includes('spärren'), page.barsKey);
    check('bar lengths are proportional to the shares',
      page.bars.every((bar) => near(bar.width / page.bars[0].width,
        result.parties[bar.party].vote_share_pct / result.parties[ranked[0]].vote_share_pct, 1e-3)),
      page.bars);

    check('the forecast-against-result panel is shown', !page.deltaHidden);
    equal('one row per parliamentary party', page.rows.map((row) => row.party), PARTIES);
    const deltas = PARTIES.map((party) => {
      const forecast = decidedForecast.parties[party];
      const actual = result.parties[party].vote_share_pct;
      return {
        party,
        delta: forecast.vote_share_median - actual,
        inside90: forecast.vote_share_p05 <= actual && forecast.vote_share_p95 >= actual,
      };
    });
    check('each delta is the published median minus the result',
      page.rows.every((row, index) => near(row.delta, deltas[index].delta)),
      page.rows.map((row, index) => [row.party, row.delta, deltas[index].delta]));
    equal('each row knows whether the result was inside the 90 % interval',
      page.rows.map((row) => row.inside90), deltas.map((d) => d.inside90));
    const inside = deltas.filter((d) => d.inside90).length;
    check('the summary counts the 90 % hits', !page.summaryHidden &&
      page.summary.includes(`90-procentiga intervall för ${inside} av ${PARTIES.length} partier`), page.summary);
    check('every row is spoken with its result and direction',
      page.rows.every((row) => /valresultat \d+,\d procent/.test(row.label) && /(högre|lägre|i nivå)/.test(row.label)));
    await checkMembers(browser);
    check('no horizontal scroll', page.overflow <= 0, page.overflow);

    // The chart: the result sits on the last day of the 2026 series, never
    // beyond it, and each mark is on the chart's own scale for its series.
    let chart = await readChart(browser);
    check('the election line is at election day', chart.lines.includes(result.election_date), chart.lines);
    if (historyIsDecided) {
      check('nothing is drawn past election day', chart.xMax <= result.election_date, chart.xMax);
      check('the intro says the last point is the last forecast', /romberna visar valresultatet/.test(chart.intro), chart.intro);
    } else {
      equal('the axis runs on to the latest forecast for the next election', chart.xMax, liveLatest);
      check('the intro points to the result', /Romberna på valdag(en|arna) visar valresultat(et|en)/.test(chart.intro), chart.intro);
    }
    check('the result key is shown', !chart.keyHidden);
    equal('one result mark per drawn series', ownMarks(chart).map((m) => m.series), chart.drawnSeries);
    equal('every result on the chart has one mark per drawn series', chart.marks.length,
      chart.drawnSeries.length * chart.results.length);
    const archiveLastDate = archivedHistory.series
      .filter((point) => point.provenance !== 'prospective_archived').at(-1)?.date;
    const liveFirstDate = liveHistory.series
      .filter((point) => point.provenance !== 'prospective_archived')[0]?.date;
    const adjacentCycleStart = Date.parse(`${liveFirstDate}T00:00:00Z`) -
      Date.parse(`${archiveLastDate}T00:00:00Z`) === 86400000;
    check('only adjacent election-cycle endpoints receive a median bridge',
      adjacentCycleStart
        ? chart.bridges.length === chart.drawnSeries.length && chart.bridges.every((bridge) =>
          bridge.from === archiveLastDate && bridge.to === liveFirstDate && bridge.medianOnly === 'true')
        : chart.bridges.length === 0,
      { archiveLastDate, liveFirstDate, bridges: chart.bridges });
    if (adjacentCycleStart) {
      check('the accessible chart description explains the median-only cycle bridge',
        /streckade bryggan/.test(chart.description) && /prognosintervallen förblir åtskilda/.test(chart.description),
        chart.description);
    }
    check('the result marks are not forecast endpoints', chart.currentPoints === chart.drawnSeries.length,
      { current: chart.currentPoints, series: chart.drawnSeries.length });
    // The chart opens on Partier: the party marks are the certified shares.
    equal('the chart opens on the party view', chart.view, 'parties');
    check('party marks are the certified shares',
      ownMarks(chart).length === PARTIES.length && ownMarks(chart).every((mark) =>
        near(mark.value, result.parties[mark.series].vote_share_pct, 1e-3)), ownMarks(chart));

    await click(browser, 'election-timeseries-view-coalitions');
    await settle();
    chart = await readChart(browser);
    equal('Koalitioner shows the two default blocs', chart.drawnSeries, BLOCS.map((bloc) => bloc.id));
    const coalition = (id) => BLOCS.find((bloc) => bloc.id === id).parties;
    check('coalition vote marks are renormalized over the eight parties',
      ownMarks(chart).length === BLOCS.length &&
      ownMarks(chart).every((mark) => near(mark.value, expectedChartValue(coalition(mark.series), 'vote').value, 1e-3)),
      ownMarks(chart));

    await click(browser, 'election-timeseries-seats');
    await settle();
    chart = await readChart(browser);
    check('coalition seat marks are a share of the chamber',
      ownMarks(chart).length > 0 && ownMarks(chart).every((mark) => {
        const expected = expectedChartValue(coalition(mark.series), 'seats');
        return near(mark.value, expected.value, 1e-3) && mark.seats === expected.seats;
      }), ownMarks(chart));
    equal('no console errors', appErrors(browser).map((e) => e.text), []);
  } finally {
    await browser.close();
    await server.close();
  }
}

// --- 2. a publication from before the election ----------------------------

async function preElection() {
  console.log('\n[pre-election publication] desktop');
  const pointer = await pointerFor(SITE, PRE_ELECTION_GENERATION);
  const { server, browser } = await open(DESKTOP, { pointer });
  try {
    const page = await readPage(browser);
    check('the result is not shown', page.resultHidden);
    check('the comparison is not shown', page.deltaHidden);
    check('the divider is not shown', page.dividerHidden);
    equal('the countdown cell is the countdown', page.countdownLabel, 'Dagar kvar');
    equal('no console errors', appErrors(browser).map((e) => e.text), []);
  } finally {
    await browser.close();
    await server.close();
  }
}

// --- 3. a forecast for the next election on screen ------------------------

async function nextElection(viewport, name) {
  console.log(`\n[2030 forecast on screen] ${name}`);
  const root = await mkdtemp(join(tmpdir(), 'election-result-2030-'));
  try {
    await cp(SITE, root, { recursive: true });
    await cp(NEXT_GENERATION_DIR, join(root, VERSIONS, NEXT_GENERATION), { recursive: true });
    const next = JSON.parse(await readFile(new URL('forecast.json', NEXT_GENERATION_DIR), 'utf8'));
    const nextSeats = JSON.parse(await readFile(new URL('seats.json', NEXT_GENERATION_DIR), 'utf8'));
    const pointer = await pointerFor(root, NEXT_GENERATION);
    const { server, browser } = await open(viewport, {
      root, pointer, history: await historyFixture(NEXT_HISTORY), delayResultMs: 800,
    });
    try {
      const page = await readPage(browser);
      equal('the fixture forecasts the next election', next.election_date, result.next_election_date);
      equal('the kicker names the forecast', page.kicker,
        `Sverige · Riksdagen · valprognos ${result.next_election_date.slice(0, 4)}`);
      equal('the result bars are only the result', page.barsTitle, 'Röstandel');
      check('party summaries immediately follow the timeline',
        page.order.slice(0, 3).join('|') === 'election-timeseries|election-headline|election-blocs', page.order);
      equal('the result comparison follows technical disclosures and ends the page',
        page.order.at(-1), 'election-result-delta');
      // One section shows both views, so one caption names the baseline for
      // both and the seat caption stays empty.
      check('the caption names the certified 2026 result baseline once, for both views',
        page.voteChangeCaption.includes('valresultatet 2026') && page.seatChangeCaption === '',
        [page.voteChangeCaption, page.seatChangeCaption]);
      equal('a delayed result lookup still draws every seat row with its interval, median and 2026 result',
        page.seatView, {
          rows: PARTIES.length, bands: PARTIES.length, medians: PARTIES.length,
          results: PARTIES.length, legendNamesResult: true,
        });
      const UNIT = { 1: 'procentenheter', 0: 'mandat' };
      const formatChange = (delta, floor, digits) => Math.abs(delta) < floor ? 'ingen tydlig förändring' :
        `${delta > 0 ? '+' : '-'}${Math.abs(delta).toFixed(digits).replace('.', ',')} ${UNIT[digits]}`;
      const expectedVotes = Object.entries(next.parties).map(([party, published]) => {
        const resultShare = party === 'REST'
          ? result.other_parties?.vote_share_pct : result.parties[party]?.vote_share_pct;
        return [party === 'REST' ? 'Övr.' : party,
          resultShare === undefined ? null : published.vote_share_median - resultShare];
      });
      check('every vote median delta uses the certified result, including Övriga when published',
        expectedVotes.every(([party, delta]) => {
          const row = page.voteDeltas.find((candidate) => candidate.party === party);
          return delta === null ? !row?.value : row && !row.chip &&
            row.value === formatChange(delta, 0.05, 1) &&
            row.resultShare !== null &&
            row.label.includes('jämfört med valresultatet 2026');
        }), { expectedVotes, actual: page.voteDeltas });
      check('every seat median delta uses the certified result',
        page.seatDeltas.length === PARTIES.length && page.seatDeltas.every((row) => {
          const delta = nextSeats.seat_summary[row.party].median - result.parties[row.party].seats;
          const voteRow = page.voteDeltas.find((candidate) => candidate.party === row.party);
          return !row.chip && voteRow?.seatValue === formatChange(delta, 0.5, 0) &&
            Number(row.resultSeats) === result.parties[row.party].seats &&
            row.label.includes('jämfört med valresultatet 2026');
        }), { seats: page.seatDeltas, votes: page.voteDeltas });
      check('one column header labels passing probability and the rows do not repeat it',
        /^Chans att nå 4\s*%$/.test(page.thresholdHeader ?? '') &&
        !page.thresholdLabels.some((label) => /Chans att nå/.test(label)),
        { header: page.thresholdHeader, rows: page.thresholdLabels });
      // The threshold column carries a figure only where it decides
      // something; no row labels itself, Övriga included.
      equal('no row repeats a threshold label', page.thresholdLabels, []);
      check('the result bars carry no forecast, even with one for the next election on screen',
        page.bars.length === PARTIES.length &&
          page.bars.every((bar) => bar.change === null && bar.forecastMedian === null && bar.printedChange === null),
        page.bars);
      check('the bars still show the result', page.bars.every((bar) =>
        bar.value === `${result.parties[bar.party].vote_share_pct.toFixed(1).replace('.', ',')}\u00a0%`));

      // The comparison is the final forecast for 2026, not today's.
      check('the comparison panel is shown', !page.deltaHidden);
      check('it names the final forecast\'s date', page.deltaIntro.includes('(13 sep 2026)'), page.deltaIntro);
      check('its deltas are the final 2026 forecast minus the result',
        page.rows.length === PARTIES.length && page.rows.every((row, index) => {
          const party = PARTIES[index];
          return near(row.delta, decidedForecast.parties[party].vote_share_median - result.parties[party].vote_share_pct);
        }), page.rows.map((row) => [row.party, row.delta]));
      check('the divider is not shown: the panels below are the 2030 forecast', page.dividerHidden);
      check('no horizontal scroll', page.overflow <= 0, page.overflow);
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function resultNotYetAvailable() {
  console.log('\n[certified result retrieved after forecast] desktop');
  const root = await mkdtemp(join(tmpdir(), 'election-result-not-yet-available-'));
  try {
    await cp(SITE, root, { recursive: true });
    await cp(NEXT_GENERATION_DIR, join(root, VERSIONS, NEXT_GENERATION), { recursive: true });
    const notYetAvailable = structuredClone(result);
    notYetAvailable.retrieved_at_utc = '2026-10-06T00:00:00Z';
    await writeFile(join(root, RESULT), `${JSON.stringify(notYetAvailable)}\n`);
    const pointer = await pointerFor(root, NEXT_GENERATION);
    const { server, browser } = await open(DESKTOP, {
      root, pointer, history: await historyFixture(NEXT_HISTORY),
    });
    try {
      const page = await readPage(browser);
      const next = JSON.parse(await readFile(new URL('forecast.json', NEXT_GENERATION_DIR), 'utf8'));
      check('the election result remains available for its result panel', !page.resultHidden);
      check('a future-retrieved result does not become the forecast delta baseline',
        !page.voteChangeCaption.includes('jämfört med valresultatet 2026') &&
        !page.seatChangeCaption.includes('jämfört med valresultatet 2026'),
        [page.voteChangeCaption, page.seatChangeCaption]);
      check('no unavailable published-prior values are replaced by the future result',
        next.change_since_prior.status !== 'AVAILABLE' &&
        page.voteDeltas.every((row) => !row.direction && !row.value && !row.label.includes('valresultatet 2026')),
        { status: next.change_since_prior.status, deltas: page.voteDeltas });
      equal('the later result comparison panel stays visible independently', page.deltaHidden, false);
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// --- 4. a result file that does not validate ------------------------------

async function invalidResult() {
  console.log('\n[invalid result file] desktop');
  const root = await mkdtemp(join(tmpdir(), 'election-result-site-'));
  try {
    await cp(SITE, root, { recursive: true });
    const broken = structuredClone(result);
    broken.parties.M.seats -= 1;
    await writeFile(join(root, RESULT), `${JSON.stringify(broken)}\n`);
    const pointer = await pointerFor(SITE, DECIDED_GENERATION);
    const { server, browser } = await open(DESKTOP, { root, pointer });
    try {
      const page = await readPage(browser);
      const chart = await readChart(browser);
      check('the result is not shown', page.resultHidden);
      check('the comparison is not shown', page.deltaHidden);
      equal('no marks for the refused result', ownMarks(chart).length, 0);
      check('no election line for the refused result', !chart.lines.includes(result.election_date), chart.lines);
      // Earlier elections' results are their own files and still verify.
      equal('the result key is shown exactly when another result is drawn', chart.keyHidden, chart.marks.length === 0);
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// --- 5. a members file that does not match the chamber ----------------------

async function invalidMembers() {
  console.log('\n[invalid members file] desktop');
  const root = await mkdtemp(join(tmpdir(), 'election-result-site-'));
  try {
    await cp(SITE, root, { recursive: true });
    const broken = structuredClone(members);
    broken.parties.M.pop();
    await writeFile(join(root, MEMBERS), `${JSON.stringify(broken)}\n`);
    const pointer = await pointerFor(SITE, DECIDED_GENERATION);
    const { server, browser } = await open(DESKTOP, { root, pointer });
    try {
      await settle(800);
      const page = await readPage(browser);
      const state = await browser.evaluate(() => {
        const host = document.getElementById('election-result-parliament');
        return {
          bound: host.getAttribute('data-members'),
          tabIndex: host.tabIndex,
          tip: Boolean(document.getElementById('election-result-member-tip')),
          noteHidden: document.getElementById('election-result-members-note').hidden,
          filtersHidden: document.getElementById('election-result-filters').hidden,
        };
      });
      check('the result is still shown', !page.resultHidden);
      equal('the chamber still draws every certified seat', page.chamber.reduce((sum, run) => sum + run.seats, 0), CHAMBER);
      equal('the chamber is left without members', state,
        { bound: null, tabIndex: -1, tip: false, noteHidden: true, filtersHidden: true });
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// --- 6. a seating plan that does not validate --------------------------------

async function invalidSeating() {
  console.log('\n[invalid seating plan] desktop');
  const root = await mkdtemp(join(tmpdir(), 'election-result-site-'));
  try {
    await cp(SITE, root, { recursive: true });
    const broken = structuredClone(seatingPlan);
    delete broken.seats['200'];
    await writeFile(join(root, SEATING), `${JSON.stringify(broken)}\n`);
    const pointer = await pointerFor(SITE, DECIDED_GENERATION);
    const { server, browser } = await open(DESKTOP, { root, pointer });
    try {
      await browser.waitFor(() =>
        document.getElementById('election-result-parliament')?.getAttribute('data-members') === 'true', 10000);
      const state = await browser.evaluate(() => ({
        members: document.getElementById('election-result-parliament').getAttribute('data-members'),
        filters: !document.getElementById('election-result-filters').hidden,
        toggle: !document.getElementById('election-result-view').hidden,
      }));
      equal('members and filters stay, the seating toggle does not appear', state,
        { members: 'true', filters: true, toggle: false });
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// --- 7. substitutes that do not fill the hall ------------------------------

async function incompleteHall() {
  console.log('\n[a seat held twice] desktop');
  const root = await mkdtemp(join(tmpdir(), 'election-result-site-'));
  try {
    await cp(SITE, root, { recursive: true });
    const broken = structuredClone(members);
    const all = Object.values(broken.parties).flat();
    const onLeave = all.find((m) => m.substitute && m.seat !== 0);
    const other = all.find((m) => !m.substitute && m.seat > 0);
    // The substitute moved onto a seat a serving member holds.
    onLeave.substitute.seat = other.seat;
    await writeFile(join(root, MEMBERS), `${JSON.stringify(broken)}\n`);
    const pointer = await pointerFor(SITE, DECIDED_GENERATION);
    const { server, browser } = await open(DESKTOP, { root, pointer });
    try {
      await browser.waitFor(() =>
        document.getElementById('election-result-parliament')?.getAttribute('data-members') === 'true', 10000);
      const state = await browser.evaluate(() => ({
        members: document.getElementById('election-result-parliament').getAttribute('data-members'),
        toggle: !document.getElementById('election-result-view').hidden,
        rings: document.querySelectorAll('#election-result-parliament .election-seat--substitute').length,
      }));
      equal('members stay, the hall view is not offered', state, { members: 'true', toggle: false, rings: 0 });
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

await decided(DESKTOP, 'desktop');
await decided(MOBILE, 'mobile');
await preElection();
await nextElection(DESKTOP, 'desktop');
await nextElection(MOBILE, 'mobile');
await resultNotYetAvailable();
await invalidResult();
await invalidMembers();
await invalidSeating();
await incompleteHall();

console.log(`\n${failures ? `FAIL (${failures})` : 'PASS'} ${checks} checks`);
process.exit(failures ? 1 : 0);
