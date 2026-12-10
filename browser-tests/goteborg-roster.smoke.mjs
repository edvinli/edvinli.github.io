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
    const listed = await browser.evaluate(() => Array.from(document.querySelectorAll('#rv-votes .rv-vote__button')).map((b) => b.dataset.vote));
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

await main(DESKTOP, 'desktop');
await main(MOBILE, 'mobile');
await missingIndex();

console.log(`\n${failures ? `FAIL (${failures})` : 'PASS'} ${checks} checks`);
process.exit(failures ? 1 : 0);
