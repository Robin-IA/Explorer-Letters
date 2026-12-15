/* Build your own (#2204): choose letters from the published spreadsheets, then
   take away a web page, code for a WordPress page, or a smaller spreadsheet.
   Everything happens in the reader's browser; nothing is sent anywhere. */
(function () {
'use strict';

const MAX = 1000;          // letters one page can hold and still open quickly
const SHOWN = 10;          // letters listed under "Your letters"
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const count = n => n.toLocaleString('en-US') + (n === 1 ? ' letter' : ' letters');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

/* Where this site lives, for the credit line. A copy opened from disk or a
   test server credits the published home page instead. */
const HOME = location.protocol === 'https:' ? new URL('./', location.href).href
  : 'https://internetarchivecanada.github.io/congressional-letters/';

let congresses = [];
const loaded = new Map();  // Congress number -> letters
let found = [];

/* ---------- reading the spreadsheets ---------- */

function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows.filter(r => r.length === head.length)
    .map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

/* The spreadsheet has one row for each member a letter is listed under. Here
   each letter appears once, with all of those members. */
function toLetters(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!/^https:\/\/web\.archive\.org\//.test(r.pdf_url)) continue;
    let l = by.get(r.digest);
    if (!l) {
      l = { title: r.subject, date: r.letter_date, basis: r.date_basis, to: r.recipient,
        topics: [r.topic_1, r.topic_2, r.topic_3].filter(Boolean), direction: r.direction,
        url: r.pdf_url, members: [], states: [] };
      by.set(r.digest, l);
    }
    if (!l.members.some(m => m.name === r.member_name))
      l.members.push({ name: r.member_name, chamber: r.chamber, state: r.state });
    if (!l.states.includes(r.state)) l.states.push(r.state);
  }
  return [...by.values()];
}

async function load(number) {
  if (loaded.has(number)) return loaded.get(number);
  const c = congresses.find(x => x.number === number);
  const res = await fetch(c.download);
  if (!res.ok) throw new Error(c.label);
  const letters = toLetters(parseCSV(await res.text()));
  loaded.set(number, letters);
  return letters;
}

function chosen() {
  const a = +$('from').value, b = +$('to').value;
  return congresses.filter(c => c.number >= Math.min(a, b) && c.number <= Math.max(a, b));
}

async function loadChosen() {
  const all = [];
  for (const c of chosen()) {
    if (!loaded.has(c.number)) $('status').textContent = `Reading the ${c.label}…`;
    all.push(...await load(c.number));
  }
  fillLists(all);
  return all;
}

function fillLists(letters) {
  const options = values => [...new Set(values)].filter(Boolean)
    .sort((a, b) => a.localeCompare(b)).map(v => `<option value="${esc(v)}">`).join('');
  $('members').innerHTML = options(letters.flatMap(l => l.members.map(m => m.name)));
  $('topics').innerHTML = options(letters.flatMap(l => l.topics));
}

/* ---------- finding letters ---------- */

function matches(l, q) {
  const has = (text, words) => words.every(w => text.includes(w));
  return (!q.member.length || l.members.some(m => has(plain(m.name), q.member)))
    && (!q.topic.length || l.topics.some(t => has(plain(t), q.topic)))
    && (!q.state || l.states.includes(q.state))
    && (!q.to.length || has(plain(l.to), q.to))
    && (!q.words.length || has(plain(l.title), q.words));
}

function shownDate(l) {
  const [y, m, d] = l.date.split('-');
  const when = [d && +d, m && MONTHS[+m - 1], y].filter(Boolean).join(' ');
  return /^not stated/.test(l.basis) ? `no later than ${when}` : when;
}

function people(l) {
  const names = l.members.slice(0, 3).map(m => `${m.name} (${m.chamber}, ${m.state})`);
  const more = l.members.length - names.length;
  const list = names.join('; ') + (more ? ` and ${more} more` : '');
  return l.direction === 'from_congress' ? `From ${list}` : `Posted by ${list}`;
}

const titleOf = l => l.title || `Letter, ${shownDate(l)}`;

async function find(e) {
  if (e) e.preventDefault();
  const words = id => plain($(id).value).split(/\s+/).filter(Boolean);
  const q = { member: words('member'), topic: words('topic'), to: words('sentto'),
    words: words('words'), state: $('state').value };
  $('find').disabled = true;
  try {
    const all = await loadChosen();
    found = all.filter(l => matches(l, q)).sort((a, b) => a.date.localeCompare(b.date));
    if ($('order').value === 'new') found.reverse();
    showFound();
  } catch (err) {
    found = []; showFound();
    $('status').textContent = 'The letters could not be read just now. Check your connection and try again.';
  }
  $('find').disabled = false;
}

function showFound() {
  const ok = found.length > 0 && found.length <= MAX;
  $('status').textContent = !found.length ? 'No letters match. Try fewer words, or more Congresses.'
    : found.length > MAX ? `${count(found.length)} found. A page can hold up to ${MAX.toLocaleString('en-US')}, so add a member, topic, state or word to narrow them down.`
    : `${count(found.length)} found.`;
  $('found').innerHTML = found.slice(0, SHOWN).map(l =>
    `<li><a href="${esc(l.url)}">${esc(titleOf(l))}</a><span class="by">${esc(people(l))}, ${esc(shownDate(l))}</span></li>`).join('');
  $('foundmore').textContent = found.length > SHOWN ? `These are the first ${SHOWN}. Your page will have ${found.length > MAX ? 'only what you narrow them to' : 'all ' + found.length.toLocaleString('en-US')}.` : '';
  $('take').hidden = !ok;
  $('needletters').hidden = ok;
  $('previewbox').hidden = true;
  $('done').textContent = '';
}

/* ---------- what the reader takes away ---------- */

function page() {
  const today = new Date();
  return {
    title: $('title').value.trim() || 'My letters from Congress',
    intro: $('intro').value.trim(),
    author: $('author').value.trim(),
    made: `${MONTHS[today.getMonth()]} ${today.getDate()}, ${today.getFullYear()}`,
    years: (() => {
      const y = found.map(l => l.date.slice(0, 4)).sort();
      return y[0] === y[y.length - 1] ? y[0] : `${y[0]} to ${y[y.length - 1]}`;
    })(),
  };
}

const paragraphs = text => text.split(/\n\s*\n/).filter(s => s.trim())
  .map(s => `<p>${esc(s.trim()).replace(/\n/g, '<br>')}</p>`).join('\n');

function years() {
  const groups = [];
  for (const l of found) {
    const y = l.date.slice(0, 4);
    if (!groups.length || groups[groups.length - 1].y !== y) groups.push({ y, list: [] });
    groups[groups.length - 1].list.push(l);
  }
  return groups;
}

const item = l => `<li><a href="${esc(l.url)}">${esc(titleOf(l))}</a><br>${esc(people(l))}, ${esc(shownDate(l))}</li>`;

function about(p) {
  return `<p>This page has ${count(found.length)}, dated ${esc(p.years)}. They were chosen from `
    + `<a href="${esc(HOME)}">Letters from Congress</a>, a collection of letters published on Congress `
    + `members&#39; websites and preserved by the <a href="https://web.archive.org/">Wayback Machine</a> at the `
    + `<a href="https://archive.org/">Internet Archive</a>. Each link opens the preserved PDF.</p>\n`
    + `<p>It is not every letter Congress wrote: only letters that a website published and the Wayback Machine `
    + `saved are included. The list was made on ${p.made}. `
    + `This is not an official U.S. government publication.</p>`;
}

function webPage() {
  const p = page();
  const list = years().map(g => `<section><h2>${esc(g.y)}</h2>\n<ul>\n${g.list.map(item).join('\n')}\n</ul></section>`).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<style>
/* Colors: change these to make the page your own. Keep text dark on light. */
:root { --accent: #1f4682; --ink: #2a2526; --page: #ffffff; --line: #d9d2cb; }
* { box-sizing: border-box; }
body { margin: 0 auto; max-width: 48rem; padding: 1.5rem; background: var(--page); color: var(--ink); font: 1.0625rem/1.55 Georgia, serif; overflow-wrap: break-word; }
h1 { line-height: 1.2; } h2 { border-bottom: 1px solid var(--line); margin-top: 2rem; }
a { color: var(--accent); } a:focus-visible, input:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
ul { padding-left: 1.2rem; } li { margin: 0 0 1rem; }
label { display: block; font-weight: bold; }
input { font: inherit; width: 100%; max-width: 28rem; padding: .5rem; border: 1px solid #6b6264; border-radius: 4px; }
footer { border-top: 1px solid var(--line); margin-top: 3rem; }
</style>
</head>
<body>
<header>
<h1>${esc(p.title)}</h1>
${paragraphs(p.intro)}${p.author ? `\n<p>By ${esc(p.author)}</p>` : ''}
</header>
<main>
<label for="q">Search these letters</label>
<input id="q" type="search" autocomplete="off">
<p id="n" role="status">${count(found.length)}</p>
${list}
</main>
<footer>
<h2>About this page</h2>
${about(p)}
</footer>
<script>
(function () {
  var q = document.getElementById('q'), n = document.getElementById('n');
  var items = Array.prototype.slice.call(document.querySelectorAll('main li'));
  q.addEventListener('input', function () {
    var words = q.value.toLowerCase().split(/\\s+/).filter(Boolean), shown = 0;
    items.forEach(function (li) {
      var text = li.textContent.toLowerCase();
      li.hidden = !words.every(function (w) { return text.indexOf(w) >= 0; });
      if (!li.hidden) shown++;
    });
    document.querySelectorAll('main section').forEach(function (s) {
      s.hidden = !s.querySelector('li:not([hidden])');
    });
    n.textContent = shown + (shown === 1 ? ' letter' : ' letters');
  });
})();
</script>
</body>
</html>
`;
}

/* WordPress.com's free plans remove scripts, styles and search boxes, so this
   uses only headings, paragraphs, lists and links. The page's title is typed
   into WordPress itself, so it is not repeated here. */
function wordpress() {
  const p = page();
  return [paragraphs(p.intro), p.author ? `<p>By ${esc(p.author)}</p>` : '',
    ...years().map(g => `<h2>${esc(g.y)}</h2>\n<ul>\n${g.list.map(item).join('\n')}\n</ul>`),
    '<h2>About this page</h2>', about(p)].filter(Boolean).join('\n') + '\n';
}

function spreadsheet() {
  const cell = v => `"${String(v == null ? '' : v).replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
  const rows = [['title', 'date', 'date_note', 'direction', 'members', 'sent_to', 'topics', 'link'],
    ...found.map(l => [l.title, l.date, l.basis, l.direction, l.members.map(m => `${m.name} (${m.chamber}, ${m.state})`).join('; '),
      l.to, l.topics.join('; '), l.url])];
  return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

function save(text, name, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function copy() {
  const box = $('wpcode');
  box.value = wordpress();
  $('wpbox').hidden = false;
  try {
    await navigator.clipboard.writeText(box.value);
    $('done').textContent = 'Copied. Paste it into a Custom HTML block on your WordPress page.';
  } catch (err) {
    box.focus(); box.select();
    $('done').textContent = 'Your browser did not allow copying. The code is selected below: copy it with your keyboard.';
  }
}

/* ---------- start ---------- */

async function start() {
  try {
    const res = await fetch('hub.json', { cache: 'no-cache' });
    congresses = (await res.json()).congresses.filter(c => c.download);
  } catch (err) { congresses = []; }
  if (!congresses.length) {
    $('status').textContent = 'The list of Congresses could not be read just now. Try again in a few minutes.';
    $('find').disabled = true;
    return;
  }
  const options = [...congresses].reverse().map(c =>
    `<option value="${c.number}">${esc(c.label)}: ${1789 + 2 * (c.number - 1)}–${1790 + 2 * (c.number - 1)}</option>`).join('');
  $('from').innerHTML = options;
  $('to').innerHTML = options;

  // Suggestions for the member and topic boxes come from the chosen Congresses,
  // so they are read the first time someone goes to type in one.
  const suggest = () => loadChosen().then(() => { if (/^Reading/.test($('status').textContent)) $('status').textContent = ''; }).catch(() => {});
  ['member', 'topic'].forEach(id => $(id).addEventListener('focus', suggest));

  $('choose').addEventListener('submit', find);
  $('preview').addEventListener('click', () => {
    $('previewbox').hidden = false;
    $('frame').srcdoc = webPage();
    $('done').textContent = 'Your page is shown below.';
  });
  $('getpage').addEventListener('click', () => {
    save(webPage(), 'index.html', 'text/html;charset=utf-8');
    $('done').textContent = 'Saved as index.html. Open it from your downloads folder to see your page.';
  });
  $('getwp').addEventListener('click', copy);
  $('getcsv').addEventListener('click', () => {
    save(spreadsheet(), 'my-letters.csv', 'text/csv;charset=utf-8');
    $('done').textContent = 'Saved as my-letters.csv.';
  });
}
start();
})();
