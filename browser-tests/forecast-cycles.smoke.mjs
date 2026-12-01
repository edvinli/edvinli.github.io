// Every election from 2006 on one chart: the frozen histories of the 2010,
// 2014, 2018, 2022 and 2026 elections to the left, the live history for the
// next election to the right of them.
//
// The live history artifact covers one election. Once it targets a later one,
// the page joins every archived cycle named in history/cycles.json -- verified
// by SHA-256 -- onto the same axis, and draws every certified result the index
// lists on its election day. What this suite guards:
//
// * the join is exact: every plotted point of every file is on the chart, and
//   nothing else;
// * a line for one election never joins the next one's: every series breaks
//   on each election day, and only the last 2026 forecast -- the only archived
//   point that was ever published -- is labelled as a final one;
// * each result sits on its election day, the 2006 result opens the axis, and
//   "Sedan valet 2026" still opens the window on the last election;
// * it fails closed: an archive or a result that does not verify is left out
//   and the rest of the chart is unchanged, and an archive is never joined to
//   a live history for its own election.
//
// The live side is a synthetic 2030 fixture (fixtures/next-cycle-2030.json,
// built by fixtures/make-next-cycle-fixture.mjs) whose points are copies of the
// final 2026 point. The suite overrides the live history and pins the
// publication, so no forecast publication can change its outcome: it is
// selected by the archive files, the app and the page, not by the paths a
// publication writes.
//
// Usage:
//   jekyll build --config _config.yml,_config.dev.yml
//   node browser-tests/forecast-cycles.smoke.mjs [path/to/_site]

import { launch } from './cdp.mjs';
import { serve, pointerFor, historyFixture } from './server.mjs';
import { readFile, cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = resolve(process.argv[2] || './_site');
const PAGE = '/election-simulator/';
const DESKTOP = { width: 1280, height: 1000 };
const MOBILE = { width: 360, height: 800 };
const PUBLICATION = 'files/election-simulator';
const ARCHIVE = `${PUBLICATION}/history/2026/coalition-timeseries.json`;
const INDEX = `${PUBLICATION}/history/cycles.json`;
const FIXTURE = join(HERE, 'fixtures', 'next-cycle-2030.json');
const GENERATION = '20260913T054241Z-496dd879';
const MONTHS = ['jan', 'feb', 'mars', 'apr', 'maj', 'juni',
  'juli', 'aug', 'sep', 'okt', 'nov', 'dec'];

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
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const appErrors = (browser) => browser.consoleErrors.filter(
  (entry) => !/favicon|images\/manifest\.json/.test(entry.text));
const readJson = async (...parts) => JSON.parse(await readFile(join(...parts), 'utf8'));
const swedishDay = (iso) => {
  const [year, month, day] = iso.split('-');
  return `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`;
};
const offset = (iso, days) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
// The chart's own rule: archived prospective points are not plotted, and one
// vertex per date and provenance.
const plotted = (history) => new Set(history.series
  .filter((point) => point.provenance !== 'prospective_archived')
  .map((point) => `${point.date}|${point.provenance}`)).size;

async function open(viewport, { root = SITE, history = null } = {}) {
  const pointer = await pointerFor(SITE, GENERATION);
  const server = await serve(root, { port: 4000, pointer, history });
  const browser = await launch(viewport);
  await browser.goto(`http://localhost:${server.port}${PAGE}`);
  const ready = await browser.waitFor(() => {
    const svg = document.getElementById('election-timeseries-svg');
    const status = document.getElementById('election-app-status');
    return Boolean(svg) && svg.childElementCount > 2 && Boolean(status) &&
      (status.hidden || status.className.includes('error'));
  }, 25000);
  if (!ready) throw new Error('the forecast page never finished loading');
  await settle(400);
  return { server, browser };
}

function readChart(browser) {
  return browser.evaluate(() => {
    const section = document.getElementById('election-timeseries');
    const svg = document.getElementById('election-timeseries-svg');
    const cycle = document.getElementById('election-timeseries-range-cycle');
    return {
      cycles: section.getAttribute('data-history-cycles'),
      pointCount: Number(section.getAttribute('data-history-point-count')),
      xMin: svg.getAttribute('data-x-axis-min'),
      xMax: svg.getAttribute('data-x-axis-max'),
      range: svg.getAttribute('data-range'),
      cycleButton: cycle ? { hidden: cycle.hidden, text: cycle.textContent.trim(),
        pressed: cycle.getAttribute('aria-pressed') } : null,
      groups: Array.from(svg.querySelectorAll('.election-timeseries__series-group')).map((group) => ({
        id: group.getAttribute('data-coalition'),
        segments: Number(group.getAttribute('data-curve-segments')),
        medianSubpaths: (group.querySelector('.election-timeseries__median')?.getAttribute('d')
          .match(/M/g) || []).length,
        bridges: Array.from(group.querySelectorAll('[data-cycle-bridge="true"]')).map((node) => ({
          from: node.getAttribute('data-from-date'),
          to: node.getAttribute('data-to-date'),
          medianOnly: node.getAttribute('data-median-only'),
        })),
        current: Array.from(group.querySelectorAll('.election-timeseries__current'))
          .map((node) => node.getAttribute('data-date')),
        finals: Array.from(group.querySelectorAll('[data-provenance="final_production"]'))
          .map((node) => node.getAttribute('data-date')),
        between: Array.from(group.querySelectorAll('[data-forecast-point="true"]'))
          .map((node) => node.getAttribute('data-date'))
          .filter((date) => date > '2026-09-13' && date < '2026-09-20').length,
      })),
      results: svg.getAttribute('data-election-results'),
      latestResult: svg.getAttribute('data-election-result'),
      resultLines: Array.from(svg.querySelectorAll('[data-election-line]'))
        .map((node) => node.getAttribute('data-election-line')),
      fullButton: (document.getElementById('election-timeseries-range-full')?.textContent || '').trim(),
      // The long ranges as one button and a menu of periods.
      rangeMenu: (() => {
        const trigger = document.getElementById('election-timeseries-range-menu-button');
        const menu = document.getElementById('election-timeseries-range-menu');
        if (!trigger || !menu) return null;
        return {
          trigger: trigger.textContent.replace('\u25be', '').trim(),
          active: trigger.classList.contains('is-active'),
          expanded: trigger.getAttribute('aria-expanded'),
          open: !menu.hidden && getComputedStyle(menu).display !== 'none',
          group: Array.from(document.getElementById('election-timeseries-range').querySelectorAll('button'))
            .map((button) => button.id),
          items: Array.from(menu.querySelectorAll('button')).map((button) =>
            `${button.textContent.trim()}:${button.getAttribute('aria-pressed')}`),
          focused: document.activeElement?.id || null,
        };
      })(),
      marks: svg.querySelectorAll('.election-timeseries__result').length,
      syntheticPolls: svg.querySelectorAll('[data-poll-point="true"][data-date="2026-10-15"]').length,
      // Past the mark budget each party's dots are a few merged paths; the
      // group then reports how many polls it drew.
      pollMarks: svg.getAttribute('data-poll-marks'),
      forecastPoints: svg.getAttribute('data-forecast-points'),
      pollGroups: Array.from(svg.querySelectorAll('.election-timeseries__poll-group')).map((group) => ({
        id: group.getAttribute('data-coalition'),
        count: Number(group.getAttribute('data-poll-count')),
        paths: group.querySelectorAll('.election-timeseries__poll--merged').length,
        dots: Array.from(group.querySelectorAll('.election-timeseries__poll--merged'))
          .reduce((sum, node) => sum + (node.getAttribute('d').match(/M/g) || []).length, 0),
      })),
      intro: (document.getElementById('election-timeseries-intro')?.textContent || '').trim(),
      dynamics: (document.getElementById('election-timeseries-dynamics-note')?.textContent || '').trim(),
      view: svg.getAttribute('data-view-mode'),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

const click = (browser, id) => browser.evaluate((wanted) => {
  const node = document.getElementById(wanted);
  if (!node || node.hidden) return false;
  node.click();
  return true;
}, id);

const index = await readJson(SITE, INDEX);
const archives = await Promise.all([...index.cycles]
  .sort((a, b) => (a.election_date < b.election_date ? -1 : 1))
  .map((cycle) => readJson(SITE, PUBLICATION, cycle.path)));
const archive = archives.find((history) => history.election_date === '2026-09-13');
const earlier = archives.filter((history) => history !== archive);
const results = [...(index.results || [])].sort((a, b) => (a.election_date < b.election_date ? -1 : 1));
const live = JSON.parse(await readFile(FIXTURE, 'utf8'));
const liveLatest = live.series.at(-1).date;
const opening = results.find((result) => result.election_date < archives[0].series[0].date &&
  JSON.parse(readFileSync(join(SITE, PUBLICATION, result.path), 'utf8')).next_election_date ===
    archives[0].election_date);
const elections = (histories) => histories.map((history) => history.election_date).join(' ');
const plottedAll = (histories) => histories.reduce((sum, history) => sum + plotted(history), 0);
const years = (histories) => histories.map((history) => history.election_date.slice(0, 4));
const allResults = [...results.map((result) => result.election_date), archive.election_date].sort();

// --- 1. the joined chart ----------------------------------------------------

async function joined(viewport, name) {
  console.log(`\n[every election since 2006] ${name}`);
  const { server, browser } = await open(viewport, { history: await historyFixture(FIXTURE) });
  try {
    let chart = await readChart(browser);
    equal('every election is on the axis', chart.cycles, elections([...archives, live]));
    equal('every plotted point of every file, and nothing else',
      chart.pointCount, plottedAll(archives) + plotted(live));
    equal('the chart opens on the whole history', chart.range, 'full');
    equal('the axis ends at the latest live forecast', chart.xMax, liveLatest);
    equal('the axis starts on the election the first cycle starts from', chart.xMin, opening.election_date);
    equal('the whole-history range is named by that year', chart.fullButton, `Sedan ${opening.election_date.slice(0, 4)}`);
    check('every series breaks on every election day',
      chart.groups.length > 0 && chart.groups.every((g) => g.segments >= archives.length + 1 &&
        g.medianSubpaths >= archives.length + 1), chart.groups);
    // Each cycle starts a week or more after the election before it. Even with
    // no omittedDates entry, that is not an adjacent observed boundary and
    // must remain visibly unjoined.
    check('a non-adjacent cycle start does not receive a median bridge',
      chart.groups.length > 0 && chart.groups.every((g) => g.bridges.length === 0), chart.groups);
    check('no forecast is drawn between election day and the first live point',
      chart.groups.every((g) => g.between === 0), chart.groups);
    check('only the live forecast is the current one',
      chart.groups.every((g) => JSON.stringify(g.current) === JSON.stringify([liveLatest])), chart.groups);
    check('only the last published 2026 forecast is labelled as a final one',
      chart.groups.every((g) => JSON.stringify(g.finals) === JSON.stringify([archive.election_date])), chart.groups);
    equal('every result is on its election day', chart.results, allResults.join(' '));
    equal('one election line per result', chart.resultLines, allResults);
    equal('the latest result is still the 2026 one', chart.latestResult, archive.election_date);
    equal('one result mark per drawn series and election', chart.marks, chart.groups.length * allResults.length);
    // Every cycle since 2006 is far past the mark budget: the interior
    // forecast points give way to the plot's hit target, and the poll dots
    // are merged -- every poll of every cycle, live ones included.
    equal('only the endpoints remain as forecast marks', chart.forecastPoints, 'endpoints');
    equal('the poll dots are merged', chart.pollMarks, 'merged');
    const pollsWith = (payload, party) => (payload.polls || [])
      .filter((poll) => Number.isFinite(poll.parties?.[party])).length;
    equal('every archived and live poll is drawn for every party',
      chart.pollGroups.map((group) => [group.id, group.count, group.dots]),
      chart.pollGroups.map((group) => {
        const expected = [...earlier, archive, live].reduce((sum, payload) => sum + pollsWith(payload, group.id), 0);
        return [group.id, expected, expected];
      }));
    check('the live polls are among them', live.polls.some((poll) => poll.publication_date >= '2026-10-01'),
      live.polls.map((poll) => poll.publication_date));
    const archivedYears = years(archives);
    check('the intro names every election',
      chart.intro.startsWith(`Till vänster prognoserna inför valen ${archivedYears.slice(0, -1).join(', ')} och ${archivedYears.at(-1)}`) &&
      chart.intro.includes(`inför valet ${live.election_date.slice(0, 4)}`) &&
      chart.intro.includes('Romberna på valdagarna visar valresultaten'), chart.intro);
    check('the intro says when the first cycle starts',
      chart.intro.includes(`inför valet ${archivedYears[0]} börjar den i januari 2007`), chart.intro);
    check('the dynamics note dates the 112-day cap for the live election',
      chart.dynamics.includes(`före ${swedishDay(offset(live.election_date, -112))}`), chart.dynamics);
    equal('the since-the-election range is offered',
      chart.cycleButton, { hidden: false, text: `Sedan valet ${archive.election_date.slice(0, 4)}`, pressed: 'false' });
    check('no horizontal scroll', chart.overflow <= 0, chart.overflow);

    // ---- the period menu --------------------------------------------------
    const periods = [`Sedan ${opening.election_date.slice(0, 4)}`, `Sedan valet ${archive.election_date.slice(0, 4)}`,
      ...archivedYears.slice().reverse().map((year) => `Inför valet ${year}`)];
    equal('the long ranges are one button beside the 30-day one', chart.rangeMenu?.group,
      ['election-timeseries-range-menu-button', 'election-timeseries-range-short']);
    equal('the button names the whole history and is closed',
      [chart.rangeMenu?.trigger, chart.rangeMenu?.active, chart.rangeMenu?.expanded, chart.rangeMenu?.open],
      [periods[0], true, 'false', false]);
    await click(browser, 'election-timeseries-range-menu-button');
    await settle();
    chart = await readChart(browser);
    equal('it opens a menu of every period, newest election first',
      [chart.rangeMenu.expanded, chart.rangeMenu.open, chart.rangeMenu.items],
      ['true', true, periods.map((label, index) => `${label}:${index === 0}`)]);
    equal('focus moves to the period on screen', chart.rangeMenu.focused, 'election-timeseries-range-full');
    await browser.evaluate(() => document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle();
    chart = await readChart(browser);
    equal('Escape closes it and returns focus to the button',
      [chart.rangeMenu.open, chart.rangeMenu.expanded, chart.rangeMenu.focused],
      [false, 'false', 'election-timeseries-range-menu-button']);
    const middle = archives[Math.floor(archives.length / 2)];
    const middleIndex = archives.indexOf(middle);
    const middleYear = middle.election_date.slice(0, 4);
    await click(browser, 'election-timeseries-range-menu-button');
    await click(browser, `election-timeseries-range-election-${middleYear}`);
    await settle();
    chart = await readChart(browser);
    equal(`"Inför valet ${middleYear}" runs from the election before it to its own`,
      [chart.range, chart.xMin, chart.xMax], ['election', archives[middleIndex - 1].election_date, middle.election_date]);
    equal('both elections\' results are on screen', chart.results,
      [archives[middleIndex - 1].election_date, middle.election_date].join(' '));
    equal('the menu closes and the button names the period',
      [chart.rangeMenu.open, chart.rangeMenu.trigger, chart.rangeMenu.active, chart.rangeMenu.focused],
      [false, `Inför valet ${middleYear}`, true, 'election-timeseries-range-menu-button']);
    check('only that period is pressed',
      chart.rangeMenu.items.filter((item) => item.endsWith(':true')).join() === `Inför valet ${middleYear}:true`,
      chart.rangeMenu.items);
    await click(browser, `election-timeseries-range-election-${archivedYears[0]}`);
    await settle();
    chart = await readChart(browser);
    equal('the first election\'s period opens on the result before it',
      [chart.xMin, chart.xMax, chart.results], [opening.election_date, earlier[0].election_date,
        [opening.election_date, earlier[0].election_date].join(' ')]);
    await click(browser, 'election-timeseries-range-short');
    await settle();
    chart = await readChart(browser);
    equal('with the 30-day window on, the button offers the whole history again',
      [chart.rangeMenu.trigger, chart.rangeMenu.active], [periods[0], false]);
    await click(browser, 'election-timeseries-range-full');
    await settle();

    await click(browser, 'election-timeseries-range-cycle');
    await settle();
    chart = await readChart(browser);
    equal('"Sedan valet" opens on election day', [chart.xMin, chart.xMax], [archive.election_date, liveLatest]);
    equal('and says it is pressed', chart.cycleButton.pressed, 'true');
    equal('only that result is on screen', [chart.results, chart.marks],
      [archive.election_date, chart.groups.length]);

    await click(browser, 'election-timeseries-range-full');
    if (await click(browser, 'election-timeseries-view-parties')) {
      await settle();
      chart = await readChart(browser);
      equal('the party view spans every election', chart.view, 'parties');
      check('party series break on every election day too',
        chart.groups.length > 0 && chart.groups.every((g) => g.segments >= archives.length + 1), chart.groups);
      equal('the party view keeps the whole axis', chart.xMin, opening.election_date);
    } else {
      check('the party view is offered across every election', false);
    }
    equal('no console errors', appErrors(browser).map((e) => e.text), []);
  } finally {
    await browser.close();
    await server.close();
  }
}

// --- 2. fails closed ---------------------------------------------------------

async function sameElection() {
  console.log('\n[live history for the archived election] desktop');
  // The state deployed until the first publication for the next election: the
  // live history is the 2026 one, an election the index has archived. It is
  // drawn alone, exactly as it was then: no archive is joined -- neither its
  // own nor the elections before it. Served explicitly rather than read from
  // the deployed file, which stopped being the 2026 history on that
  // publication.
  const { server, browser } = await open(DESKTOP, { history: await historyFixture(join(SITE, ARCHIVE)) });
  try {
    const chart = await readChart(browser);
    equal('no archive is joined', chart.cycles, null);
    equal('the chart is exactly the live history', chart.pointCount, plotted(archive));
    equal('the since-the-election range is not offered', chart.cycleButton, null);
    equal('nor the period menu', chart.rangeMenu, null);
    equal('no earlier result is drawn', chart.results, archive.election_date);
    equal('no console errors', appErrors(browser).map((e) => e.text), []);
  } finally {
    await browser.close();
    await server.close();
  }
}

async function tamperedArchive() {
  console.log('\n[archive and result that do not verify] desktop');
  const root = await mkdtemp(join(tmpdir(), 'forecast-cycles-site-'));
  try {
    await cp(SITE, root, { recursive: true });
    const bytes = await readFile(join(root, ARCHIVE), 'utf8');
    await writeFile(join(root, ARCHIVE), bytes.replace('"schema_version":"1.1"', '"schema_version": "1.1"'));
    const tamperedResult = results.find((result) => result.election_date === earlier[0].election_date);
    const resultPath = join(root, PUBLICATION, tamperedResult.path);
    await writeFile(resultPath, (await readFile(resultPath, 'utf8')) + ' ');
    const { server, browser } = await open(DESKTOP, { root, history: await historyFixture(FIXTURE) });
    try {
      const chart = await readChart(browser);
      equal('the archive is left out and the others stay', chart.cycles, elections([...earlier, live]));
      equal('the chart is the verified archives and the live history',
        chart.pointCount, plottedAll(earlier) + plotted(live));
      check('the result is left out and the others stay',
        !chart.results.split(' ').includes(tamperedResult.election_date) &&
        chart.results.split(' ').length === allResults.length - 1, chart.results);
      equal('the since-the-election range opens on the last verified election',
        chart.cycleButton?.text, `Sedan valet ${earlier.at(-1).election_date.slice(0, 4)}`);
      equal('no console errors', appErrors(browser).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// The index itself, against the files it names: a stale hash would silently
// drop an election from the chart.
const { createHash } = await import('node:crypto');
const sha256 = async (path) => createHash('sha256').update(await readFile(join(SITE, PUBLICATION, path))).digest('hex');
console.log('\n[archive index]');
equal('the index names every frozen history, oldest first',
  archives.map((history) => [history.election_date, `history/${history.election_date.slice(0, 4)}/coalition-timeseries.json`]),
  [...index.cycles].sort((a, b) => (a.election_date < b.election_date ? -1 : 1))
    .map((cycle) => [cycle.election_date, cycle.path]));
check('the first archived election is 2010', archives[0].election_date === '2010-09-19', archives[0].election_date);
for (const cycle of index.cycles) {
  equal(`the ${cycle.election_date} hash is the served file's`, cycle.sha256, await sha256(cycle.path));
}
equal('the index lists every earlier result',
  results.map((result) => [result.election_date, result.path]),
  ['2006-09-17', '2010-09-19', '2014-09-14', '2018-09-09', '2022-09-11']
    .map((day) => [day, `results/${day.slice(0, 4)}.json`]));
for (const result of results) {
  equal(`the ${result.election_date} result hash is the served file's`, result.sha256, await sha256(result.path));
}

await joined(DESKTOP, 'desktop');
await joined(MOBILE, 'mobile');
await sameElection();
await tamperedArchive();

console.log(`\n${failures ? `FAIL (${failures})` : 'PASS'} ${checks} checks`);
process.exit(failures ? 1 : 0);
