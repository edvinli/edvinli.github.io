// Göteborg röstar (/goteborg-roster/): kommunfullmäktige's roll-call votes,
// drawn by assets/js/riksdag-votes.js with data-body="kf" from
// files/goteborg-kf/ (the election-simulator kf_votes pipeline, which writes
// the riksdag files' schema with 81 seats).
//
// Every expectation is read from the shipped files. It guards what differs
// from the riksdag page (riksdag-roster/riksdag-browse cover the shared
// drawing code):
//
//   * 81-seat votes validate; the default period is the newest term; the
//     periods are named "Mandatperioden" and "Året";
//   * nine parties, Demokraterna (D) included, in the matrix and on the map,
//     one dot per placed member;
//   * no committee filters, no bloc chip (there is no prime-minister vote);
//   * a vote's detail shows the approved proposition and links its protocol
//     on www4.goteborg.se, never data.riksdagen.se;
//   * the method links docs/kf_votes.md and files/goteborg-kf/;
//   * "Kopiera länk" with a search and an open vote reopens both (a
//     municipal vote id such as 2024-12-12-b14, not a riksdag UUID);
//   * fail-closed on a missing index; no console errors; no horizontal
//     overflow at 360px.
//
// Usage:
//   jekyll build --config _config.yml,_config.dev.yml
//   node browser-tests/goteborg-roster.smoke.mjs [path/to/_site]

import { launch } from './cdp.mjs';
import { serve } from './server.mjs';
import { readFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SITE = resolve(process.argv[2] || './_site');
const PAGE = '/goteborg-roster/';
const DATA = 'files/goteborg-kf';
const DESKTOP = { width: 1280, height: 1000 };
const MOBILE = { width: 360, height: 800 };
const SEATING = ['V', 'S', 'MP', 'C', 'L', 'KD', 'M', 'D', 'SD'];
// The vote browser's first page (browserState.limit in riksdag-votes.js).
const VOTE_PAGE = 30;

// Clicks "Visa fler" until the whole list is shown; returns the listed ids.
async function listAllVotes(browser) {
  for (let i = 0; i < 100; i += 1) {
    const more = await browser.evaluate(() => {
      const button = document.getElementById('rv-votes-more');
      if (button.hidden) return false;
      button.click();
      return true;
    });
    if (!more) break;
    await settle(50);
  }
  return browser.evaluate(() => Array.from(document.querySelectorAll('#rv-votes .rv-vote__button')).map((b) => b.dataset.vote));
}

let failures = 0;
let checks = 0;
function check(label, condition, detail) {
  checks += 1;
  if (condition) {
    console.log(`  ok   ${label}`);
    return;
  }
  failures += 1;
  console.log(`  FAIL ${label}${detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 600)}`}`);
}
function equal(label, actual, expected) {
  check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const readJson = async (...parts) => JSON.parse(await readFile(join(...parts), 'utf8'));
const appErrors = (browser, allowed = []) => browser.consoleErrors.filter(
  (entry) => !/favicon|images\/manifest\.json/.test(entry.text) && !allowed.some((re) => re.test(entry.text)));

const index = await readJson(SITE, DATA, 'index.json');
const terms = index.terms.slice().sort((a, b) => a.label.localeCompare(b.label));
const newest = terms.at(-1);
const newestSummary = await readJson(SITE, DATA, newest.files.summary.path);
const current = index.sessions.slice().sort((a, b) => a.rm.localeCompare(b.rm)).at(-1);
const currentVotes = await readJson(SITE, DATA, current.files.votes.path);

async function open(viewport, root = SITE, query = '') {
  const server = await serve(root, { port: 4000 });
  const browser = await launch(viewport);
  await browser.goto(`http://localhost:${server.port}${PAGE}${query}`);
  return { server, browser };
}

async function main(viewport, name) {
  console.log(`\n[${name}]`);
  const { server, browser } = await open(viewport);
  try {
    const loaded = await browser.waitFor(() =>
      document.querySelectorAll('#rv-matrix td.rv-matrix__cell').length > 0 && document.getElementById('rv-status').hidden, 20000);
    check('the page loads', loaded);
    await settle(300);

    const top = await browser.evaluate(() => ({
      scope: document.getElementById('rv-scope').value,
      fact: document.getElementById('rv-fact-scope').textContent,
      options: Array.from(document.getElementById('rv-scope').options).map((o) => o.text),
      header: Array.from(document.querySelectorAll('#rv-matrix thead th[data-party], #rv-matrix thead th')).map((th) => th.textContent.trim()).filter(Boolean),
      committeeHidden: document.getElementById('rv-committee').closest('label').hidden,
      browserCommitteeHidden: document.getElementById('rv-browser-committee').closest('label').hidden,
    }));
    check('opens on the newest term', top.fact === newest.label.replace('-', '–'), top);
    const sessions = index.sessions.map((s) => s.rm);
    check('sessions are named "Året", terms "Mandatperioden"',
      sessions.every((rm) => top.options.some((o) => o.startsWith(`Året ${rm}`))) &&
      terms.every((t) => top.options.some((o) => o.startsWith(`Mandatperioden ${t.label.replace('-', '–')}`))) &&
      !top.options.some((o) => /riksmöte/i.test(o)), top.options);
    const parties = SEATING.filter((p) => newestSummary.agreement.parties.includes(p));
    equal('the matrix has the parties in seating order, D next to M', top.header.slice(0, parties.length), parties);
    check('nine parties including Demokraterna', parties.length === 9 && parties.includes('D'), parties);
    check('no committee filters', top.committeeHidden && top.browserCommitteeHidden, top);

    if (newestSummary.map.available) {
      await browser.waitFor(() => document.querySelectorAll('#rv-map .rv-map__mp').length > 0, 10000);
      const map = await browser.evaluate(() => ({
        dots: document.querySelectorAll('#rv-map .rv-map__mp').length,
        label: document.getElementById('rv-map').getAttribute('aria-label'),
        dColor: Array.from(document.querySelectorAll('#rv-map .rv-map__parties [data-party="D"], #rv-map [data-party="D"]')).length,
      }));
      const placed = newestSummary.members.filter((m) => m.map && typeof m.map.x === 'number').length;
      equal('one dot per placed member', map.dots, placed);
      check('the map is "Karta över kommunfullmäktige"', map.label.startsWith('Karta över kommunfullmäktige'), map.label);
    }

    // The vote browser on the newest session.
    await browser.evaluate(() => document.getElementById('rv-browser').scrollIntoView({ block: 'start' }));
    await browser.waitFor(() => document.querySelectorAll('#rv-votes .rv-vote__button').length > 0, 15000);
    const chips = await browser.evaluate(() => ({
      cross: document.querySelector('#rv-chips [data-chip="cross"]').hidden,
      dissent: document.querySelector('#rv-chips [data-chip="dissent"]').hidden,
    }));
    equal('no bloc chip; the dissent chip stays', chips, { cross: true, dissent: false });
    // The list shows VOTE_PAGE votes and "Visa fler (n till)" for the rest;
    // page through it before comparing with the session's votes.
    const total = currentVotes.votes.length;
    const firstPage = await browser.evaluate(() => {
      const more = document.getElementById('rv-votes-more');
      return { shown: document.querySelectorAll('#rv-votes .rv-vote__button').length, moreHidden: more.hidden, more: more.textContent };
    });
    equal(`${current.rm}: the first page shows ${Math.min(total, VOTE_PAGE)} votes and "Visa fler" for the rest`, firstPage,
      total > VOTE_PAGE
        ? { shown: VOTE_PAGE, moreHidden: false, more: `Visa fler (${total - VOTE_PAGE} till)` }
        : { shown: total, moreHidden: true, more: firstPage.more });
    const listed = await listAllVotes(browser);
    equal(`${current.rm}: every vote is listed`, listed.slice().sort(), currentVotes.votes.map((v) => v.id).sort());

    const vote = currentVotes.votes.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '') || 0)[0];
    await browser.evaluate((id) => document.querySelector(`#rv-votes .rv-vote__button[data-vote="${id}"]`).click(), vote.id);
    await browser.waitFor(() => !document.getElementById('rv-vote-detail').hidden, 10000);
    await settle(200);
    const detail = await browser.evaluate(() => {
      const panel = document.getElementById('rv-vote-detail');
      return {
        title: panel.querySelector('.rv-vote-detail__title').textContent,
        point: panel.querySelector('.rv-vote-detail__point')?.textContent || null,
        links: Array.from(panel.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]),
        rows: panel.querySelectorAll('.rv-lines tbody tr').length,
      };
    });
    equal('the detail is titled by the paragraph', detail.title, vote.title);
    equal('the detail shows the paragraph and the approved proposition', detail.point,
      vote.punkt_title ? `${vote.beteckning}: ${vote.punkt_title}` : vote.beteckning);
    equal('the detail links the protocol, and nothing on data.riksdagen.se', detail.links, [['Protokollet', vote.document_url]]);
    check('the protocol is on www4.goteborg.se', /^https:\/\/www4\.goteborg\.se\/.*\.pdf$/i.test(vote.document_url), vote.document_url);

    const method = await browser.evaluate(() => ({
      docs: document.getElementById('rv-docs').href,
      data: Array.from(document.querySelectorAll('#rv-methods a')).map((a) => a.getAttribute('href')),
    }));
    check('the method links docs/kf_votes.md', method.docs.endsWith('/docs/kf_votes.md'), method.docs);
    check('the method links files/goteborg-kf/', method.data.some((h) => h.endsWith('/files/goteborg-kf/index.json')), method.data);
    check('nothing links files/riksdag', !method.data.some((h) => h.includes('files/riksdag')), method.data);

    const overflow = await browser.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`no horizontal overflow (${overflow}px)`, overflow <= 0, overflow);
    equal('no console errors', appErrors(browser).map((e) => e.text), []);
    equal('no exceptions', browser.exceptions.map((e) => e.text || String(e)), []);
  } finally {
    await browser.close();
    await server.close();
  }
}

async function missingIndex() {
  console.log('\n[index.json missing]');
  const root = await mkdtemp(join(tmpdir(), 'goteborg-roster-site-'));
  try {
    await cp(SITE, root, { recursive: true });
    await rm(join(root, DATA, 'index.json'));
    const { server, browser } = await open(DESKTOP, root);
    try {
      await browser.waitFor(() => Boolean(document.getElementById('rv-status')?.className.includes('error')), 15000);
      await settle(300);
      const state = await browser.evaluate(() => ({
        error: document.getElementById('rv-status').className.includes('election-status--error'),
        panels: Array.from(document.querySelectorAll('.rv-panel')).filter((p) => !p.hidden).map((p) => p.id),
      }));
      equal('an error and no panels', state, { error: true, panels: [] });
      equal('no console errors beyond the missing file', appErrors(browser, [/files\/goteborg-kf\/index\.json/]).map((e) => e.text), []);
    } finally {
      await browser.close();
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// "Kopiera länk" copies the address with the search and the open vote, and
// that address opens the same vote with the same search. The clipboard is
// stubbed: headless Chrome has no clipboard permission.
async function copyAndReopen({ name, query, vote, search, expectTitle }) {
  console.log(`\n[copy link and reopen] ${name}`);
  let copied = null;
  {
    const server = await serve(SITE, { port: 4000 });
    const browser = await launch(DESKTOP);
    try {
      await browser.goto(`http://localhost:${server.port}${PAGE}${query}`);
      await browser.waitFor(() => document.getElementById('rv-status')?.hidden &&
        document.querySelectorAll('#rv-matrix td.rv-matrix__cell').length > 0, 20000);
      await browser.evaluate(() => document.getElementById('rv-browser').scrollIntoView({ block: 'start' }));
      await browser.waitFor(() => document.querySelectorAll('#rv-votes .rv-vote__button').length > 0, 15000);
      await browser.evaluate((text) => {
        const input = document.getElementById('rv-browser-search');
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, search);
      const listed = await browser.waitFor((id) => Boolean(document.querySelector(`#rv-votes .rv-vote__button[data-vote="${id}"]`)), 10000, vote);
      check('the searched vote is listed', listed, { vote, search });
      await browser.evaluate((id) => document.querySelector(`#rv-votes .rv-vote__button[data-vote="${id}"]`).click(), vote);
      await browser.waitFor(() => !document.getElementById('rv-vote-detail').hidden, 10000);
      await settle(200);
      await browser.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: (text) => { window.__copied = text; return Promise.resolve(); } },
        });
        document.getElementById('rv-copy-link').click();
      });
      await browser.waitFor(() => document.getElementById('rv-copy-status').textContent === 'Länken är kopierad.', 5000);
      copied = await browser.evaluate(() => window.__copied || null);
      const params = copied ? new URL(copied).searchParams : new URLSearchParams();
      check('the copied link has the search and the vote', params.get('sok') === search && params.get('votering') === vote, copied);
    } finally {
      await browser.close();
      await server.close();
    }
  }
  if (!copied) return;
  const server = await serve(SITE, { port: 4000 });
  const browser = await launch(DESKTOP);
  try {
    const url = new URL(copied);
    await browser.goto(`http://localhost:${server.port}${url.pathname}${url.search}`);
    const opened = await browser.waitFor(() => !document.getElementById('rv-vote-detail')?.hidden &&
      Boolean(document.querySelector('#rv-vote-detail .rv-vote-detail__title')), 20000);
    await settle(300);
    const view = await browser.evaluate(() => ({
      title: document.querySelector('#rv-vote-detail:not([hidden]) .rv-vote-detail__title')?.textContent || null,
      search: document.getElementById('rv-browser-search').value,
      url: location.search,
    }));
    check('the reopened link opens the vote', opened && view.title === expectTitle, { ...view, expectTitle });
    equal('the reopened link keeps the search', view.search, search);
    equal('the reopened URL is the copied one', view.url, url.search);
    equal('no console errors', appErrors(browser).map((e) => e.text), []);
    equal('no exceptions', browser.exceptions.map((e) => e.text || String(e)), []);
  } finally {
    await browser.close();
    await server.close();
  }
}

// The reported case when the data has it (Dec 12 2024, § 548, enskilda
// vägar); otherwise a vote of an older session found by part of its title.
{
  const REPORTED = '2024-12-12-b14';
  const sorted = index.sessions.slice().sort((a, b) => a.rm.localeCompare(b.rm));
  let older = sorted.find((s) => s.rm === '2024/25') || sorted.at(-2) || current;
  let votes = (await readJson(SITE, DATA, older.files.votes.path)).votes;
  if (!votes.length) { older = current; votes = currentVotes.votes; }
  const vote = votes.find((v) => v.id === REPORTED) || votes[0];
  const search = vote.id === REPORTED ? 'enskilda vägar' : vote.title;
  await copyAndReopen({ name: `${older.rm}, ${vote.id}`, query: `?period=${encodeURIComponent(older.rm)}`,
    vote: vote.id, search, expectTitle: vote.title });
}

await main(DESKTOP, 'desktop');
await main(MOBILE, 'mobile');
await missingIndex();

console.log(`\n${failures ? `FAIL (${failures})` : 'PASS'} ${checks} checks`);
process.exit(failures ? 1 : 0);
