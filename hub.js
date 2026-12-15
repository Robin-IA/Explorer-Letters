// Letters from Congress: the page over every per-Congress explorer.
//
// It lists the Congresses and searches across them. Every figure on the page
// is computed from the explorers' own index.json files as they load, never
// typed here or carried over from another source (EXPLORERS.md, "The
// federated explorer"). hub.json only says which explorers exist and where.
//
// Search reads each explorer's payload/search.json, newest Congress first,
// and shows each Congress's matches as they arrive. It matches what the
// explorers' own search matches -- subject, recipient, topics -- plus member
// names, which are gathered across Congresses into one card per person.

const $ = s => document.querySelector(s);
// replaceChildren prints null as the word "null"; el() skips it, this does too.
const fill = (node, ...kids) => node.replaceChildren(...kids.flat().filter(k => k != null && k !== false));
const num = n => Number(n || 0).toLocaleString('en-US');
const PER_CONGRESS = 25;   // matches shown per Congress before "all N"
const CAP = 4000;          // matches counted per Congress, as the explorers do

const fold = s => (s || '').toLowerCase().normalize('NFKD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Dotted initials count as one word, so "A.I." and "U.S." fold to the same
// word as "AI" and "US" (#1461): a single letter and a period, immediately
// followed by another letter, loses its period before the usual fold().
const foldInitials = s => (s || '').replace(/\b([A-Za-z])\.(?=[A-Za-z])/g, '$1');
const words = s => fold(foldInitials(s)).split(' ').filter(Boolean);

// A name or a piece of text matches a search term only as a whole word or
// phrase ("ai" is not inside Daines, Kaine or McCain, any more than "Robin"
// is named "Bin"; "bernie sanders" still matches the whole name), unless the
// term ends in "*", which asks for a word that starts with it instead
// ("clai*" finds Claire). #1461.
function wordMatch(text, rawNeedle) {
  const s = (rawNeedle || '').trim();
  if (!s) return false;
  const prefix = s.endsWith('*');
  const core = fold(foldInitials(prefix ? s.slice(0, -1) : s));
  if (!core) return false;
  const hay = words(text).join(' ');
  const esc = core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = prefix ? new RegExp(`(^| )${esc}`) : new RegExp(`(^| )${esc}( |$)`);
  return re.test(hay);
}

// A topic matches a search only as a whole word or phrase, like everything
// else (#1461): "ai" is not Air Force, Foreign aid or Aviation. One allowance:
// a plain plural is the same word, as topics.py's tagging already treats it,
// so "vaccine" finds Vaccines and "tariffs" finds Tariff. A trailing "*" still
// asks for a prefix.
function topicMatch(name, rawNeedle) {
  const s = (rawNeedle || '').trim();
  if (wordMatch(name, s)) return true;
  if (s.endsWith('*')) return false;
  const core = fold(foldInitials(s));
  if (core.length < 3) return false;
  const forms = core.endsWith('es') ? [core.slice(0, -2), core.slice(0, -1)]
    : core.endsWith('s') ? [core.slice(0, -1)] : [`${core}s`, `${core}es`];
  return forms.some(f => wordMatch(name, f));
}

// "artificial intelligence" -> "Artificial Intelligence", for a heading; the
// small words stay small ("Immigration and Customs Enforcement").
const titleCase = s => (s || '').replace(/\S+/g, (w, i) =>
  i && /^(and|of|the|for|on|in|to|a|an|or|at|by)$/i.test(w) ? w.toLowerCase()
    : w[0].toUpperCase() + w.slice(1));

// The search heading: "Results for AI (Artificial Intelligence)" when the
// search is an acronym (Robin, #1461), else "Search results for "...""
function resultsHeading(query, acro) {
  return acro ? `Results for ${acro.key} (${titleCase(acro.list[0].meaning)})`
    : `Search results for “${(query || '').trim()}”`;
}

// What a short query might stand for, across every Congress's own acronyms
// (search.json's `acronyms`, from vocabulary/acronyms.csv and the
// vocabulary's abbreviations -- see build_site.py's search_acronyms, #1448).
// Each Congress only lists an acronym its own letters use, so this merges
// what every already-loaded Congress says, rather than picking one.
function acronymLookup(perCongressData, query) {
  const q = (query || '').trim();
  if (!/^[A-Za-z&]{2,8}$/.test(q)) return null;
  const key = q.toUpperCase();
  const byMeaning = new Map();   // meaning.toLowerCase() -> {meaning, tag, forms, n}
  for (const data of perCongressData) {
    const meanings = data && data.acronyms && data.acronyms[key];
    if (!meanings) continue;
    for (const [meaning, tag, forms] of meanings) {
      const k = meaning.toLowerCase();
      const m = byMeaning.get(k) || { meaning, tag, forms: new Set(forms), n: 0 };
      forms.forEach(f => m.forms.add(f));
      byMeaning.set(k, m);
    }
  }
  if (!byMeaning.size) return null;
  const word = new RegExp(`(^|[^a-z0-9])${key.toLowerCase().replace('&', '\\&')}($|[^a-z0-9])`);
  const list = [...byMeaning.values()].map(m => ({ ...m, forms: [...m.forms], n: 0 }));
  const rank = (subject, recipient, topics) => {
    const tags = topics ? topics.split(',') : [];
    if (list.some(m => m.tag && tags.includes(m.tag))) return 0;
    const text = `${subject} ${recipient}`.toLowerCase();
    if (word.test(text) || list.some(m => m.forms.some(f => text.includes(f)))) return 1;
    return 2;
  };
  for (const data of perCongressData) {
    if (!data || !Array.isArray(data.rows)) continue;
    for (const row of data.rows) {
      const recipient = row[1] >= 0 ? data.recipients[row[1]] : '';
      const text = `${row[4]} ${recipient}`.toLowerCase();
      const tags = row[6] ? row[6].split(',') : [];
      for (const m of list) {
        if ((m.tag && tags.includes(m.tag)) || m.forms.some(f => text.includes(f))) m.n++;
      }
    }
  }
  list.sort((a, b) => b.n - a.n);
  return { key, list, rank };
}

// Says what the acronym stands for and how many letters use it in that sense
// (#1448). Since #1461 a search no longer finds the acronym inside other
// words, so there is no "other" group to describe (Robin, #1461).
function acronymNote(acro) {
  // The heading says what it stands for; this names any other meanings.
  const others = acro.list.slice(1);
  return others.length ? el('div', { class: 'panel acro-note' },
    el('p', {}, `${acro.key} can also stand for `,
      ...others.flatMap((m, i) => [i ? ', ' : '',
        el('a', { href: `?q=${encodeURIComponent(m.meaning)}` }, m.meaning)]), '.')) : null;
}

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

// Wraps each occurrence of the query in <mark>, as text nodes, never HTML.
function marked(text, needle) {
  if (!needle) return text;
  const out = [];
  const low = text.toLowerCase();
  let at = 0;
  for (let i = low.indexOf(needle); i >= 0; i = low.indexOf(needle, at)) {
    out.push(text.slice(at, i), el('mark', {}, text.slice(i, i + needle.length)));
    at = i + needle.length;
  }
  out.push(text.slice(at));
  return out;
}

let HUB = null;
const INDEXES = new Map();   // number -> index.json, or {failed}
const SEARCHES = new Map();  // number -> Promise of search.json

// Shared dataviz tokens (#42): the same categorical palette as topics.html,
// one SVG helper (hub.js otherwise only builds HTML nodes with el()), and a
// single shared tooltip element for every chart on this page.
const SERIES_COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)',
                        'var(--series-5)', 'var(--series-6)', 'var(--series-7)'];
const OTHER_COLOR = 'var(--series-other)';
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) node.setAttribute(k, v);
  return node;
}
let TOOLTIP = null;
function tooltip() {
  if (!TOOLTIP) {
    TOOLTIP = el('div', { id: 'tooltip', hidden: true });
    document.body.append(TOOLTIP);
  }
  return TOOLTIP;
}
function showTooltip(x, y, kids) {
  fill(tooltip(), kids);
  tooltip().style.left = `${x + 14}px`;
  tooltip().style.top = `${y + 14}px`;
  tooltip().hidden = false;
}
function hideTooltip() { if (TOOLTIP) TOOLTIP.hidden = true; }
function tooltipRow(color, label, value) {
  return el('div', {}, el('span', { class: 'key', style: `background:${color}` }),
    el('span', { class: 'val' }, `${value} `), el('span', { class: 'lbl' }, label));
}
function attachSegTooltip(node, label, color, html) {
  const show = evt => {
    const [x, y] = evt.type === 'focus'
      ? (r => [r.left, r.top])(node.getBoundingClientRect()) : [evt.clientX, evt.clientY];
    showTooltip(x, y, html);
  };
  node.addEventListener('pointermove', show);
  node.addEventListener('pointerenter', show);
  node.addEventListener('focus', show);
  node.addEventListener('pointerleave', hideTooltip);
  node.addEventListener('blur', hideTooltip);
}

const base = c => c.path.endsWith('/') ? c.path : `${c.path}/`;
const stampOf = n => (INDEXES.get(n) || {}).stamp || '';
const congressLink = (c, qs = '') => `${base(c)}${qs ? `?${qs}` : ''}`;

async function loadIndex(c) {
  try {
    // Revalidated, as each explorer does: a stale index states wrong numbers.
    const r = await fetch(`${base(c)}index.json`, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    INDEXES.set(c.number, await r.json());
  } catch (err) {
    INDEXES.set(c.number, { failed: String(err.message || err) });
  }
}

function loadSearch(c) {
  if (!SEARCHES.has(c.number)) {
    const idx = INDEXES.get(c.number) || {};
    const url = `${base(c)}${idx.search_url || 'payload/search.json'}?v=${stampOf(c.number)}`;
    SEARCHES.set(c.number, fetch(url)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .catch(err => ({ failed: String(err.message || err) })));
  }
  return SEARCHES.get(c.number);
}

// ------------------------------------------------------------- the list

const YEAR = d => (d || '').slice(0, 4);

// One picture of a real letter: its first page, linking to the letter on the
// Wayback Machine. The alt text says whose letter and to whom, because the
// picture is the letter and should be described as one.
function shot(c, s, caption) {
  const alt = `First page of a letter from ${s.member}${s.to ? ` to ${s.to}` : ''}`
    + `${YEAR(s.date) ? `, ${YEAR(s.date)}` : ''}`;
  return el('a', { href: s.url, title: `${alt}. Opens the letter on the Wayback Machine.` },
    el('img', { src: `${base(c)}${s.thumb}?v=${stampOf(c.number)}`, alt, loading: 'lazy',
                width: 170, height: 220 }),
    caption ? el('span', {}, `${s.member}${YEAR(s.date) ? ` · ${YEAR(s.date)}` : ''}`) : null);
}

function renderList() {
  const loaded = [...HUB.congresses].sort((a, b) => b.number - a.number)
    .map(c => [c, INDEXES.get(c.number)]);
  const ok = loaded.filter(([, i]) => i && !i.failed);
  const max = Math.max(1, ...ok.map(([, i]) => i.letters || 0));

  fill($('#congresses'), loaded.map(([c, idx]) => {
    if (!idx) return el('div', { class: 'congress missing' }, el('div', { class: 'nm' }, c.label || `${c.number}th`), el('div', { class: 'dt' }, 'Loading…'));
    if (idx.failed) {
      return el('div', { class: 'congress missing' },
        el('div', { class: 'nm' }, c.label || `Congress ${c.number}`),
        el('div', { class: 'dt' }, `Could not load (${idx.failed})`));
    }
    const k = idx.congress || {};
    // A card, not one big link, so the pictures sit beside the explorer link
    // rather than inside it.
    return el('div', { class: 'congress' },
      el('a', { class: 'nm', href: congressLink(c) }, `${k.ordinal || c.number} Congress`),
      el('div', { class: 'dt' }, k.dates || ''),
      el('div', { class: 'ct tab' }, el('b', {}, num(idx.letters)), ' letters · ',
        num(idx.members_with_letters), ' of ', num(idx.members_total), ' members'),
      el('div', { class: 'bar' }, el('i', { style: `width:${Math.max(2, (idx.letters / max) * 100)}%` })),
      (c.samples || []).length
        ? el('div', { class: 'shots' }, ...(c.samples || []).map(s => shot(c, s, false)))
        : null,
      // About and data is reached from the home page's About (?view=about),
      // which lists every Congress with a link to its own About and download.
      el('div', { class: 'acts' },
        el('a', { href: congressLink(c) }, 'Open the explorer')));
  }));

  // Letters by Congress, oldest to newest, so the growth reads left to right.
  const chrono = [...ok].sort((a, b) => a[0].number - b[0].number);
  fill($('#chart'),
    el('div', { class: 'bars', role: 'list' }, ...chrono.map(([c, i]) => {
      const k = i.congress || {};
      return el('a', { href: congressLink(c), role: 'listitem',
                       'aria-label': `${k.ordinal} Congress, ${k.dates || ''}: ${num(i.letters)} letters` },
        el('span', { class: 'v' }, num(i.letters)),
        // 85% at most, leaving room above the tallest bar for its number.
        el('i', { style: `height:${Math.max(1.5, (i.letters / max) * 85)}%` }));
    })),
    el('div', { class: 'axis', 'aria-hidden': 'true' }, ...chrono.map(([c, i]) => {
      const k = i.congress || {};
      return el('span', {}, k.ordinal || c.number, el('small', {}, (k.start || '').slice(0, 4)));
    })));

  // The opening pictures: one letter from each of the four newest Congresses,
  // by four different members.
  const used = new Set();
  const picks = [];
  for (const [c, i] of loaded) {
    if (!i || i.failed || picks.length >= 4) continue;
    const s = (c.samples || []).find(x => !used.has(x.member_id));
    if (s) { used.add(s.member_id); picks.push([c, s]); }
  }
  fill($('#pages'), picks.map(([c, s]) => shot(c, s, true)));

  if (ok.length) {
    const letters = ok.reduce((s, [, i]) => s + (i.letters || 0), 0);
    const people = new Set();
    for (const [, i] of ok) for (const m of i.members || []) if (m.letters) people.add(m.id);
    const years = ok.map(([, i]) => i.congress || {}).filter(k => k.start);
    const first = years.length ? Math.min(...years.map(k => +k.start.slice(0, 4))) : '';
    const last = years.length ? Math.max(...ok.map(([, i]) => (i.span || [])[1] || 0)) : '';
    fill($('#stats'),
      el('div', { class: 'stat' }, el('b', {}, num(letters)), el('span', {}, 'letters')),
      el('div', { class: 'stat' }, el('b', {}, num(people.size)), el('span', {}, 'members who wrote them')),
      el('div', { class: 'stat' }, el('b', {}, String(ok.length)), el('span', {}, `Congresses, ${first}–${last}`)));
    $('#totals').textContent = `${num(letters)} letters from ${num(people.size)} members, `
      + `across ${ok.length} Congresses${first ? `, ${first}–${last}` : ''}.`
      + (ok.length < HUB.congresses.length ? ` ${HUB.congresses.length - ok.length} could not be loaded.` : '');
  }
}

// ----------------------------------------------------------- the search

// A letter's Wayback address. search.json gives each letter's place in its
// member's file (payload/member/<id>.json), which holds its URL key and
// capture time; columns come from the explorer's index.json. One fetch per
// member per Congress, shared by every row that needs it.
const MEMBER_FILES = new Map();
function letterUrl(c, id, rowIdx) {
  const idx = INDEXES.get(c.number) || {};
  const key = `${c.number}/${id}`;
  if (!MEMBER_FILES.has(key)) {
    MEMBER_FILES.set(key, fetch(`${base(c)}${idx.data_base || 'payload/member/'}${encodeURIComponent(id)}.json?v=${stampOf(c.number)}`)
      .then(r => (r.ok ? r.json() : null)).catch(() => null));
  }
  return MEMBER_FILES.get(key).then(rows => {
    const row = rows && rows[rowIdx];
    const cols = idx.columns || [];
    const k = row && row[cols.indexOf('key')];
    const ts = row && row[cols.indexOf('timestamp')];
    return k && /^\d{14}$/.test(ts || '') ? `https://web.archive.org/web/${ts}id_/${k}` : null;
  });
}

let searchRun = 0;

// A vocabulary term's letters, exactly: a topic by its tag, a member by who
// wrote the letter, an organization or person by every name the letters use
// for it as recipient ("Navy" and "Secnav" for the Department of the Navy;
// "Wheeler" only in the years that were Wheeler at that office).
function termMatcher(node) {
  if (node.kind === 'topic') {
    return (row) => (row.topics || '').split(/[;,]/).some(t => t.trim() === node.label);
  }
  if (node.kind === 'member') {
    // The letters a member wrote, and those reviews say were addressed to
    // them ("Grassley", "Boehner and Pelosi"): node.names holds only those
    // reviewed recipient names (build_vocabulary.py).
    const id = node.id.slice(2);
    const to = new Set((node.names || []).map(n => n.toLowerCase()));
    return (row) => row.member === id
      || (to.size > 0 && to.has((row.recipient || '').toLowerCase()));
  }
  // A committee: the letters on its stationery, which carry its name as a
  // tag (committees.py), as well as the letters addressed to it.
  const tagged = node.tag
    ? (row) => (row.topics || '').split(/[;,]/).some(t => t.trim() === node.tag)
    : () => false;
  const plain = new Set();
  const dated = [];
  for (const n of node.names || [node.label]) {
    const m = n.match(/^(.*)@(\d{4})-(\d{4})$/);
    if (m) dated.push([m[1].toLowerCase(), m[2], m[3]]); else plain.add(n.toLowerCase());
  }
  return (row) => {
    if (tagged(row)) return true;
    const r = (row.recipient || '').toLowerCase();
    if (!r) return false;
    if (plain.has(r)) return true;
    const y = String(row.year || '');
    return dated.some(([nm, lo, hi]) => nm === r && y >= lo && y <= hi);
  };
}

function findNode(nodes, id) {
  for (const n of nodes || []) {
    if (n.id === id) return n;
    const hit = findNode(n.children, id);
    if (hit) return hit;
  }
  return null;
}

// ------------------------------------------------------------- full text
// Every explorer carries a Pagefind index of its letters' own text
// (build/build_search.py). The home page loads the newest Congress's and
// merges in the others, so one search ranks letters across all of them.
// A Congress whose index is missing is left out and the status says so.
let fullTextLoad = null;
function fullTextIndex() {
  return (fullTextLoad ??= (async () => {
    const byNumber = new Map(HUB.congresses.map(c => [c.number, c]));
    // hub.json says which explorers have an index (build_hub.py).
    const present = [...HUB.congresses].filter(c => c.search).sort((a, b) => b.number - a.number);
    if (!present.length) return null;
    // Absolute addresses: Pagefind otherwise looks for its files beside this
    // page rather than beside the explorer the index belongs to.
    const at = c => new URL(`${c.path}pagefind/`, location.href).href;
    const pf = await import(`${at(present[0])}pagefind.js`);
    await pf.options({ basePath: at(present[0]) });
    for (const c of present.slice(1)) await pf.mergeIndex(at(c));
    return { pf, byNumber, present: present.length };
  })().catch(() => null));
}

// Pagefind escapes the letter's text and wraps matches in <mark>; built as
// nodes, never inserted as markup, so nothing in a letter can become markup.
const decodeEntities = s => s.replace(/&(lt|gt|quot|#39|#x27|amp);/g,
  m => ({ '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&amp;': '&' })[m]);
function excerptNodes(html) {
  const out = [];
  let on = false;
  for (const piece of String(html || '').split(/(<mark>|<\/mark>)/)) {
    if (piece === '<mark>') { on = true; continue; }
    if (piece === '</mark>') { on = false; continue; }
    if (piece) out.push(on ? el('mark', {}, decodeEntities(piece)) : decodeEntities(piece));
  }
  return out;
}

function fullTextSection(query, run) {
  const status = el('p', { class: 'status', role: 'status' }, 'Searching the text of the letters…');
  const list = el('ol', { class: 'fulltext-list' });
  const more = el('button', { class: 'more-btn', type: 'button' });
  const section = el('section', { class: 'fulltext-sec', 'aria-labelledby': 'ft-h' },
    el('h2', { class: 'sec', id: 'ft-h' }, 'In the letters’ own words'), status, list);
  (async () => {
    const ix = await fullTextIndex();
    if (run !== searchRun) return;
    if (!ix) { status.textContent = 'Full-text search is not available yet.'; return; }
    const res = await ix.pf.search(query.trim());
    if (run !== searchRun) return;
    const total = res.results.length;
    const missing = HUB.congresses.length - ix.present;
    status.textContent = (total
      ? `${num(total)} letters contain “${query.trim()}”, across ${ix.present} Congresses.`
      : `No letter’s text contains “${query.trim()}”.`)
      + (missing ? ` ${missing} Congresses are not searchable by text yet.` : '');
    let next = 0;
    const page = async () => {
      const batch = await Promise.all(res.results.slice(next, next + 20).map(r => r.data()));
      next += batch.length;
      list.append(...batch.map(d => {
        const m = d.meta || {};
        const c = ix.byNumber.get(Number(m.congress));
        const ids = (m.member_ids || '').split(';').filter(Boolean);
        const names = (m.members || '').split('; ');
        const who = ids.map((id, i) => c
          ? el('a', { href: congressLink(c, `member=${encodeURIComponent(id)}`) }, names[i] || id)
          : (names[i] || id));
        return el('li', { class: 'fulltext' },
          el('a', { class: 'ft-title', href: d.url, target: '_blank', rel: 'noopener' }, m.title || 'Letter'),
          el('span', { class: 'ft-meta' },
            c ? el('a', { href: congressLink(c) }, `${(INDEXES.get(c.number)?.congress || {}).ordinal || c.number} Congress`) : null,
            c ? ' · ' : null,
            ...who.flatMap((a, i) => (i ? [', ', a] : [a])),
            m.recipient ? ` to ${m.recipient}` : '',
            m.date ? ` · ${m.date}` : '',
            m.source === 'ocr'
              ? el('span', { class: 'ocr', title: 'Read by OCR from a scanned page; the excerpt may contain misreadings' }, 'OCR')
              : null),
          el('p', { class: 'ft-excerpt' }, ...excerptNodes(d.excerpt)));
      }));
      if (next < total) { more.textContent = `Show more — ${num(total - next)} more`; if (!more.isConnected) section.append(more); }
      else more.remove();
    };
    more.addEventListener('click', page);
    if (total) await page();
  })().catch(() => { status.textContent = 'Full-text search is unavailable right now.'; });
  return section;
}

// The vocabulary terms a search names (#1416): topics and organizations whose
// name, or another name for them, contains the query, with letters to show.
// Exact names first, then names that start with it, then by letters.
function topicsFor(query, acro) {
  if (!TREE || fold(query).length < 2) return [];
  // An acronym also names what it stands for: "ai" is Artificial intelligence.
  const meanings = new Set((acro ? acro.list : []).map(m => fold(m.meaning)));
  const out = [];
  const walk = nodes => {
    for (const n of nodes || []) {
      if ((n.kind === 'topic' || n.kind === 'organization') && n.status !== 'candidate' && n.letters) {
        const names = [n.label, ...(n.names || [])].map(x => (x || '').replace(/@\d{4}-\d{4}$/, ''));
        // The topic itself first, then a topic with the word in its name.
        const rank = names.some(x => fold(x) === fold(query) || meanings.has(fold(x))) ? 0
          : names.some(x => topicMatch(x, query)) ? 1 : -1;
        if (rank >= 0) out.push([rank, n]);
      }
      walk(n.children);
    }
  };
  walk(TREE);
  const seen = new Set();
  return out.sort((a, b) => a[0] - b[0] || b[1].letters - a[1].letters)
    .map(([, n]) => n).filter(n => !seen.has(n.id) && seen.add(n.id));
}

// While a search is showing, the hero's banner, introduction, chart, letter
// pages and statistics are hidden, so the results start right under the
// search box (#1416). Clearing the search brings them back.
function searching(on) {
  document.body.classList.toggle('searching', Boolean(on));
}

// The topics page (#2337): the hero's introduction, search box and letter-
// pages graphic are hidden so the vocabulary tree starts right under the
// banner photo, instead of far down the page. Keeps the photo and the
// letters/members/Congresses stats, unlike searching(), which hides those too.
function topicsView(on) {
  document.body.classList.toggle('topics-view', Boolean(on));
}

async function runSearch(query, term, { focus = false } = {}) {
  const run = ++searchRun;
  const needle = term ? '' : (query || '').trim().toLowerCase();
  const match = term ? termMatcher(term) : null;
  const out = $('#results');
  $('#list').hidden = !!(needle || term);
  searching(needle || term);
  if (!needle && !term) { out.replaceChildren(); return; }
  if (needle) await ensureTermIds();       // loads the vocabulary for Topics
  if (run !== searchRun) return;

  const newest = [...HUB.congresses].sort((a, b) => b.number - a.number)
    .filter(c => { const i = INDEXES.get(c.number); return i && !i.failed; });

  // A name matches a search term as a whole word, not a substring: "ai" is
  // not inside Daines, Kaine or McCain, any more than "Robin" is named "Bin"
  // (#1461). Fetched once here and reused (loadSearch caches), so the letter
  // loop below pays nothing extra for it.
  const allData = term ? [] : await Promise.all(newest.map(c => loadSearch(c)));
  if (run !== searchRun) return;
  const acro = term ? null : acronymLookup(allData, query);
  let acroMatched = 0, acroCounted = 0;
  if (acro) {
    for (const data of allData) {
      if (!data || !Array.isArray(data.rows)) continue;
      for (const row of data.rows) {
        const recipient = row[1] >= 0 ? data.recipients[row[1]] : '';
        const r = acro.rank(row[4], recipient, row[6] || '');
        if (r < 2) { acroMatched++; acroCounted++; }
        else if (wordMatch(row[4], query) || wordMatch(recipient, query)
                 || wordMatch(row[6] || '', query)) acroCounted++;
      }
    }
  }

  // Members first: everything they need is already in the indexes.
  const people = new Map();
  for (const c of (term ? [] : newest)) {
    for (const m of INDEXES.get(c.number).members || []) {
      if (!wordMatch(m.name, query)) continue;
      const p = people.get(m.id) || { m, terms: [] };
      p.terms.push([c, m.letters || 0]);
      people.set(m.id, p);
    }
  }
  const peopleList = [...people.values()]
    .sort((a, b) => b.terms.reduce((s, t) => s + t[1], 0) - a.terms.reduce((s, t) => s + t[1], 0));

  const status = el('p', { class: 'status', role: 'status' }, `Searching ${newest.length} Congresses…`);
  // Newest Congress first (#1523): newest is already sorted that way, so the
  // first group here is the most recent. Each Congress's results collapse
  // into a <details>, matching the vocabulary tree's convention (treeNode);
  // only the most recent starts open, the rest collapsed.
  const groups = new Map(newest.map((c, i) => [c.number, el('details', { class: 'group', open: i === 0 })]));
  const topics = term ? [] : topicsFor(query, acro);
  const lettersCount = el('span', { class: 'ct' }, '');

  const topicsSec = topics.length ? el('section', { 'aria-labelledby': 'sr-topics' },
    el('h2', { class: 'sec', id: 'sr-topics' }, 'Topics'),
    el('p', { class: 'secnote' }, 'Subjects and organizations in the vocabulary named by your search. Each opens all its letters, across every Congress. ',
      el('a', { href: '?view=topics' }, 'Browse all topics')),
    el('div', { class: 'chips topic-hits' }, ...topics.slice(0, 18).map(n =>
      el('a', { href: `?term=${encodeURIComponent(n.id)}` },
        marked(n.label, needle), el('span', { class: 'n' }, ` ${num(n.letters)}`)))),
    topics.length > 18
      ? el('p', { class: 'more' }, el('a', { href: `?view=topics&find=${encodeURIComponent(query.trim())}` },
        `All ${num(topics.length)} matching topics in the vocabulary →`))
      : null) : null;

  const membersSec = peopleList.length ? el('section', { 'aria-labelledby': 'sr-members' },
    el('h2', { class: 'sec', id: 'sr-members' }, `Members named “${query.trim()}”`),
    el('div', { class: 'people' }, ...peopleList.slice(0, 24).map(({ m, terms }) =>
      el('div', { class: 'person' },
        el('div', { class: 'nm' }, marked(m.name, needle)),
        el('div', { class: 'meta' }, [m.chamber === 'sen' ? 'Senate' : 'House', m.state, m.party].filter(Boolean).join(' · '),
          ` · ${num(terms.reduce((s, t) => s + t[1], 0))} letters · served in ${terms.length} `
            + (terms.length === 1 ? 'Congress' : 'Congresses')),
        terms.some(([, n]) => n)
          ? null
          : el('div', { class: 'small' }, `No letters found in ${terms.length === 1 ? 'the one Congress' : `any of the ${terms.length} Congresses`} served.`),
        el('div', { class: 'chips' }, ...terms.filter(([, n]) => n).map(([c, n]) =>
          el('a', { href: congressLink(c, `member=${encodeURIComponent(m.id)}`),
                    title: `${m.name} in the ${(INDEXES.get(c.number).congress || {}).ordinal} Congress` },
            `${(INDEXES.get(c.number).congress || {}).ordinal || c.number} · ${num(n)}`))))))) : null;

  // Subjects first; a member's name, when it matches, ahead of them (#1416).
  const nameFirst = peopleList.length > 0;
  const jump = term ? null : el('nav', { class: 'jump', 'aria-label': 'Search results' },
    ...[
      [nameFirst ? membersSec : topicsSec, nameFirst ? 'sr-members' : 'sr-topics',
        nameFirst ? `Members (${num(peopleList.length)})` : `Topics (${num(topics.length)})`],
      [nameFirst ? topicsSec : membersSec, nameFirst ? 'sr-topics' : 'sr-members',
        nameFirst ? `Topics (${num(topics.length)})` : `Members (${num(peopleList.length)})`],
      [true, 'sr-letters', el('span', {}, 'Letters', lettersCount)],
      [true, 'ft-h', 'In the letters’ own words'],
    ].filter(([sec]) => sec).flatMap(([, id, label], i) =>
      [i ? ' · ' : '', el('a', { href: `#${id}` }, label)]),
    ' · ', el('a', { href: '?view=topics' }, 'Browse all topics'));

  fill(out,
    term ? null : el('h2', { class: 'results-h', id: 'sr-h', tabindex: '-1' },
      resultsHeading(query, acro)),
    acro ? acronymNote(acro) : null,
    jump,
    nameFirst ? membersSec : topicsSec,
    nameFirst ? topicsSec : membersSec,
    el('h2', { class: 'sec', id: 'sr-letters' }, term ? `Letters: ${term.label}` : 'Letters'),
    term ? el('p', { class: 'secnote' }, el('a', { href: '?view=topics' }, '← Congress Member or Topic'),
      term.kind === 'member'
        ? ((term.names || []).length
          ? ` · the letters they wrote, and those addressed to them as ${term.names.join(', ')}`
          : ' · the letters they wrote')
        : term.tag && !term.filed ? ' · the letters written on its stationery, and those addressed to it'
        : (term.names || []).length > 1 ? ` · also written as ${term.names.filter(n => n !== term.label).map(n => n.replace(/@(\d{4})-(\d{4})$/, ' ($1–$2)')).join(', ')}` : '',
      ...seeAlso(term, ' · ')) : null,
    status,
    ...groups.values(),
    term ? null : fullTextSection(query, run));
  if (focus) $('#sr-h')?.focus({ preventScroll: true });

  let total = 0, done = 0, failed = 0;
  await Promise.all(newest.map(async c => {
    const data = await loadSearch(c);
    if (run !== searchRun) return;
    done += 1;
    const box = groups.get(c.number);
    const idx = INDEXES.get(c.number);
    const k = idx.congress || {};
    if (!data || data.failed || !Array.isArray(data.rows)) {
      failed += 1;
      box.replaceChildren(
        el('summary', {}, el('h3', {}, el('span', { class: 'nm' }, `${k.ordinal} Congress`))),
        el('p', { class: 'small' }, 'Search could not be loaded.'));
    } else {
      const names = new Map((idx.members || []).map(m => [m.id, m.name]));
      const hits = [];
      // The members whose own name matches, so a search for a member finds
      // the letters they wrote, not only letters that mention them.
      const writers = new Set();
      data.members.forEach((id, i) => {
        if (wordMatch(names.get(id) || '', query)) writers.add(i);
      });
      for (const [mIdx, rIdx, year, rowIdx, subject, exact, topics] of data.rows) {
        const recipient = rIdx >= 0 ? data.recipients[rIdx] : '';
        const acroRank = acro ? acro.rank(subject, recipient, topics || '') : 2;
        if (match ? match({ member: data.members[mIdx], recipient, year, topics })
            : (writers.has(mIdx)
            || wordMatch(subject, query)
            || wordMatch(recipient, query)
            || wordMatch(topics || '', query)
            || acroRank < 2)) {
          hits.push([data.members[mIdx], recipient, year, subject, exact, rowIdx, topics, acroRank]);
          if (hits.length >= CAP) break;
        }
      }
      // An acronym's own letters lead; then letters whose subject matches,
      // then those matched only by recipient or topic tag; when the search
      // is a member's name, that member's own letters lead (#1416, #1448).
      const idOf = new Map(data.members.map((id, i) => [id, i]));
      const rankOf = h => match ? 0
        : acro ? h[7]
        : writers.has(idOf.get(h[0])) ? 0
        : wordMatch(h[3] || '', query) ? 1 : 2;
      hits.sort((a, b) => rankOf(a) - rankOf(b) || (b[2] || 0) - (a[2] || 0) || (b[4] - a[4]));
      total += hits.length;
      if (!hits.length) {
        box.replaceChildren();
      } else {
        const all = `view=search&q=${encodeURIComponent(query.trim())}`;
        const ids = await ensureTermIds();
        if (run !== searchRun) return;
        // The letter's subjects as clickable pills beneath its title, as the
        // member pages show them (#1286): each opens its term's list, or a
        // search for it when it has no term page.
        const topicPills = topics => {
          const tags = [...new Set((topics || '').split(',').map(t => t.trim()).filter(Boolean))];
          if (!tags.length) return null;
          return el('span', { class: 'topics' }, ...tags.map(t => {
            const tid = ids.get(t.toLowerCase());
            return el('a', { class: 'topic', href: tid ? `?term=${encodeURIComponent(tid)}` : `?q=${encodeURIComponent(t)}` }, t);
          }));
        };
        const row = ([id, to, year, subject, exact, rowIdx, topics]) => {
          // The subject opens the letter itself. Until the member's file has
          // given its Wayback address, it opens the member's page instead.
          const open = el('a', { href: congressLink(c, `member=${encodeURIComponent(id)}`),
                                 target: '_blank', rel: 'noopener' },
            marked(subject || 'Open the letter', needle));
          letterUrl(c, id, rowIdx).then(url => {
            if (url) { open.href = url; open.title = 'Opens the letter on the Wayback Machine'; }
          });
          return el('tr', {},
            el('td', { class: 'yr tab', title: exact ? null : 'Year first archived; the letter carries no date' }, year ? `${year}${exact ? '' : '*'}` : ''),
            el('td', { class: 'who' }, el('a', { href: congressLink(c, `member=${encodeURIComponent(id)}`) }, names.get(id) || id)),
            el('td', { class: 'to' }, marked(to, needle)),
            el('td', {}, open, topicPills(topics)));
        };
        const tbody = el('tbody', {}, ...hits.slice(0, PER_CONGRESS).map(row));
        // A term's letters can't be handed to the explorer's own search, so
        // the rest open here; a word search links to the explorer, as before.
        const more = hits.length <= PER_CONGRESS ? null : term
          ? el('button', { class: 'more-btn', type: 'button', onclick: e => {
            tbody.append(...hits.slice(PER_CONGRESS).map(row)); e.target.remove();
          } }, `Show all ${num(hits.length)}`)
          : el('p', { class: 'more' }, el('a', { href: congressLink(c, all) },
            `All ${num(hits.length)} in the ${k.ordinal} Congress →`));
        fill(box,
          el('summary', {}, el('h3', {},
            el('a', { class: 'nm', href: congressLink(c) }, `${k.ordinal} Congress`),
            el('span', { class: 'ct tab' }, `${num(hits.length)}${hits.length >= CAP ? '+' : ''} letters`))),
          el('table', { class: 'hits' }, tbody),
          more);
      }
    }
    lettersCount.textContent = ` (${num(total)}${done < newest.length ? '…' : ''})`;
    status.textContent = done < newest.length
      ? `${num(total)} letters so far; ${newest.length - done} Congresses still to search…`
      : `${num(total)} letters across ${newest.length - failed} Congresses.`
        + (failed ? ` ${failed} could not be searched.` : '')
        + (total ? '' : ' Nothing matched.');
  }));
}

// ------------------------------------------------------------- by topic
//
// The Letters from Congress vocabulary (vocabulary/, build_vocabulary.py) as
// a tree: topics, organizations, members, and the recipients nobody has
// reviewed yet, each level alphabetical. A term opens its letters through the
// search, which matches topics, recipients and member names.

let TREE = null;
// Lowercased term label (and each other name it is written as) -> term id,
// for linking a letter's subjects to their term pages (#1286).
let TERM_IDS = null;
function termIds() {
  if (TERM_IDS || !TREE) return TERM_IDS;
  TERM_IDS = new Map();
  const walk = nodes => {
    for (const n of nodes || []) {
      for (const name of [n.label, ...(n.names || [])]) {
        const k = (name || '').replace(/@\d{4}-\d{4}$/, '').trim().toLowerCase();
        if (k && !TERM_IDS.has(k)) TERM_IDS.set(k, n.id);
      }
      walk(n.children);
    }
  };
  walk(TREE);
  return TERM_IDS;
}
async function ensureTermIds() {
  if (!TREE) {
    try {
      TREE = await (await fetch(`vocabulary-tree.json?v=${HUB.built}`)).json();
    } catch { return new Map(); }
  }
  return termIds() || new Map();
}

// A term's related terms (vocabulary/related.csv), as links: "See also:
// Citigroup" on Citibank, and the reverse. A body that changed its name or
// was replaced says "Formerly:" or "Later:" instead. `before` goes ahead of
// the first group only when there is one.
const SEE_LEADS = [['formerly', 'Formerly: '], ['later', 'Later: '], ['', 'See also: ']];
function seeAlso(node, before = '') {
  const see = node.see || [];
  return SEE_LEADS.map(([how, lead]) => [lead, see.filter(s => (s.as || '') === how)])
    .filter(([, group]) => group.length)
    .flatMap(([lead, group], g) => [(g ? ' · ' : before) + lead, ...group.flatMap((s, i) => [i ? ', ' : '',
      el('a', { href: `?term=${encodeURIComponent(s.id)}` }, s.label)])]);
}
const MEMBERS_SECTION = 'C-congress-members';

function treeNode(n, needle, depth) {
  const kids = (n.children || []).map(c => treeNode(c, needle, depth + 1)).filter(Boolean);
  const hit = needle && n.label.toLowerCase().includes(needle);
  if (needle && !hit && !kids.length) return null;
  const unrev = n.status === 'candidate';
  if (n.kind === 'category') {
    // No count of terms beside a category (EXPLORERS.md, 2026-11-13).
    // Top-level sections start open, except Congress Members: it comes
    // first and stays collapsed, being 1,600 names long. A search opens all.
    const open = (depth === 0 && n.id !== MEMBERS_SECTION) || Boolean(needle);
    return el('li', {}, el('details', { open },
      el('summary', {}, el('span', { class: 'cat' }, marked(n.label, needle))),
      n.id === MEMBERS_SECTION ? el('span', { class: 'hint' },
        'Members with letters. ', el('a', { href: '?view=by-member' },
          'Every member of Congress, letters or not, with years served, party and state →')) : null,
      n.label === 'Committees' ? el('span', { class: 'hint' },
        'Letters written on a committee’s stationery, read from the letterhead, and letters addressed to the committee.') : null,
      n.label === 'Unfiled letters' ? el('span', { class: 'hint' },
        'Recipients as the letters’ file names give them. Not yet checked: some are fragments, some the same name written two ways.') : null,
      el('ul', {}, ...kids)));
  }
  const link = el('a', { href: `?term=${encodeURIComponent(n.id)}`, class: unrev ? 'unrev' : null,
                         title: `Letters for ${n.label}` }, marked(n.label, needle));
  const line = [link,
    n.letters ? el('span', { class: 'n' }, `${num(n.letters)} letters`
      + (n.kind === 'member' && n.to ? ` · ${num(n.to)} to them` : '')) : null,
    (n.see || []).length ? el('span', { class: 'n' }, ...seeAlso(n)) : null];
  if (kids.length) {
    return el('li', {}, el('details', { open: Boolean(needle) },
      el('summary', {}, ...line), el('ul', {}, ...kids)));
  }
  return el('li', {}, ...line);
}

async function showTopics(filter) {
  $('#list').hidden = true;
  const out = $('#results');
  if (!TREE) {
    fill(out, el('p', { class: 'status' }, 'Loading the vocabulary…'));
    try {
      const r = await fetch(`vocabulary-tree.json?v=${HUB.built}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      TREE = await r.json();
    } catch (err) {
      fill(out, el('p', { class: 'status' }, `Could not load the vocabulary: ${err.message || err}`));
      return;
    }
  }
  const needle = (filter || '').trim().toLowerCase();
  // Congress Members comes first, collapsed (EXPLORERS.md, 2026-11-13);
  // the rest keep the vocabulary's order: Congressional committees and caucuses, Executive branch, Legislative branch, Judicial branch,
  // Topics, Companies and organizations, Foreign and international, and
  // Unfiled letters (#1367; Not yet reviewed until 19 November 2026).
  const ordered = [...TREE.filter(n => n.id === MEMBERS_SECTION),
                   ...TREE.filter(n => n.id !== MEMBERS_SECTION)];
  const tree = el('ul', {}, ...ordered.map(n => treeNode(n, needle, 0)).filter(Boolean));
  const box = el('input', { type: 'search', value: filter || '', placeholder: 'Find a topic, an agency, a member…',
                            'aria-label': 'Find a term' });
  box.addEventListener('input', () => {
    clearTimeout(window.__vt);
    window.__vt = setTimeout(() => {
      const q = box.value;
      history.replaceState({}, '', `?view=topics${q ? `&find=${encodeURIComponent(q)}` : ''}`);
      showTopics(q).then(() => { const b = $('.vocab input'); b.focus(); b.setSelectionRange(b.value.length, b.value.length); });
    }, 200);
  });
  fill(out, el('section', { class: 'vocab' },
    el('h2', { class: 'sec' }, 'Congress Member or Topic'),
    el('p', { class: 'secnote' },
      'The Letters from Congress vocabulary: the members who wrote the letters, the committees they wrote for, ',
      'the officials, organizations and people they wrote to, and what the letters are about. ',
      'Alphabetical at every level; select a term to see its letters. ',
      el('a', { href: '?view=by-member' }, 'Members of Congress'),
      ' lists every member, including those with no letters found.'),
    el('div', { class: 'tools' }, box,
      el('button', { type: 'button', onclick: () => out.querySelectorAll('.tree details').forEach(d => { d.open = true; }) }, 'Open all'),
      el('button', { type: 'button', onclick: () => out.querySelectorAll('.tree details').forEach((d, i) => { d.open = false; }) }, 'Close all')),
    el('div', { class: 'tree' }, tree.children.length ? tree : el('p', { class: 'status' }, 'Nothing matches.'))));
}

// ------------------------------------------------------------ by member
//
// Every member of every Congress the explorers cover, letters or not, one row
// per person, gathered from the explorers' index.json files. A member with no
// letters is listed too: each explorer's member page links their website as
// archived during that Congress, which shows it was looked at (#79).
//
// ?view=by-member, not ?view=members: on the Internet Archive Canada address,
// ?view=members is an old 119th-explorer link and is forwarded there
// (publish_iac.sh). ?person= likewise, not ?member=.

function everyMember() {
  const byId = new Map();
  const oldest = [...HUB.congresses].sort((a, b) => a.number - b.number);
  for (const c of oldest) {
    const idx = INDEXES.get(c.number);
    if (!idx || idx.failed) continue;
    for (const m of idx.members || []) {
      const p = byId.get(m.id) || { id: m.id, terms: [], parties: [], states: [], chambers: [],
                                     since: m.since, letters: 0 };
      p.name = m.name; p.last = m.last;       // the newest Congress's spelling
      p.terms.push([c, m.letters || 0]);
      p.letters += m.letters || 0;
      if (m.since && (!p.since || m.since < p.since)) p.since = m.since;
      // Service ends where the newest Congress says it does: its "until", or
      // the date the member left during it; neither means still serving.
      p.until = m.until || (m.left ? +m.left.slice(0, 4) : null);
      for (const [list, v] of [[p.parties, m.party], [p.states, m.state],
                               [p.chambers, m.chamber === 'sen' ? 'Senate' : 'House']]) {
        if (v && !list.includes(v)) list.push(v);
      }
      byId.set(m.id, p);
    }
  }
  return [...byId.values()];
}

const yearsServed = p => (p.since ? `${p.since}–${p.until || 'present'}` : '');

// A party switch arrives as "Democrat → Republican (2004-08-09)", and the
// Congresses before it say just "Democrat". Show the path once, without the
// dates, and drop any party already inside a longer path.
function partyLine(parties) {
  const plain = parties.map(x => x.replace(/\s*\(\d{4}-\d{2}-\d{2}\)/g, '').trim()).filter(Boolean);
  const steps = s => s.split(/\s*→\s*/);
  const keep = plain.filter((x, i) => plain.indexOf(x) === i
    && !plain.some(y => y !== x && steps(y).length > steps(x).length
      && steps(x).every(s => steps(y).includes(s))));
  return keep.join(', ');
}

// A member's own letter topics over time (#42): the same controlled topic
// vocabulary as topics.html (kind=topic, read from the vocabulary tree, never
// a letter's named organizations/offices/members -- #1636's "about what
// letters are about, not who or what they name" rule applies here too), one
// stacked bar per Congress they wrote in. Pulled client-side from each
// Congress's own payload/member/<id>.json (already fetched cross-origin by
// letterUrl() for search), so no new build step or JSON artifact is needed.
const TIMELINE_TOP_N = 6;

function topicLabelSet() {
  const out = new Set();
  const walk = nodes => { for (const n of nodes || []) { if (n.kind === 'topic') out.add(n.label); walk(n.children); } };
  walk(TREE);
  return out;
}

async function memberTopicTimeline(p) {
  await ensureTermIds();
  const labels = topicLabelSet();
  const congresses = [...p.terms].filter(([, n]) => n > 0).map(([c]) => c)
    .filter(c => { const idx = INDEXES.get(c.number); return idx && !idx.failed; })
    .sort((a, b) => a.number - b.number);
  const perCongress = new Map();
  await Promise.all(congresses.map(async c => {
    const idx = INDEXES.get(c.number);
    const cols = idx.columns || [];
    const ci = Object.fromEntries(cols.map((name, i) => [name, i]));
    const key = `${c.number}/${p.id}`;
    if (!MEMBER_FILES.has(key)) {
      MEMBER_FILES.set(key, fetch(`${base(c)}${idx.data_base || 'payload/member/'}${encodeURIComponent(p.id)}.json?v=${stampOf(c.number)}`)
        .then(r => (r.ok ? r.json() : [])).catch(() => []));
    }
    const rows = (await MEMBER_FILES.get(key)) || [];
    const counts = new Map();
    const byTopic = new Map();   // recognized topic label -> this Congress's letters about it (#2398)
    const all = [];              // every counted letter, with its recognized topics
    const seenKeys = new Set();
    let total = 0;
    rows.forEach((row, rowIdx) => {
      if (row[ci.direction] === 'received') return;   // a copy on a recipient's page, #352
      const k = row[ci.key];
      if (seenKeys.has(k)) return;
      seenKeys.add(k);
      total += 1;
      const topics = String(row[ci.topics] || '').split(/[;,]/).map(s => s.trim()).filter(Boolean)
        .filter(t => labels.has(t));
      const entry = { rowIdx, topics, subject: row[ci.subject] || '', recipient: row[ci.recipient] || '',
                       date: row[ci.date] || '' };
      for (const t of topics) {
        counts.set(t, (counts.get(t) || 0) + 1);
        if (!byTopic.has(t)) byTopic.set(t, []);
        byTopic.get(t).push(entry);
      }
      all.push(entry);
    });
    perCongress.set(c.number, { total, counts, byTopic, all, c });
  }));
  const overall = new Map();
  for (const { counts } of perCongress.values()) {
    for (const [t, n] of counts) overall.set(t, (overall.get(t) || 0) + n);
  }
  const top = [...overall.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TIMELINE_TOP_N).map(([t]) => t);
  // "Other topics" (#2398): every letter with no topic that made the cut --
  // not the chart's own residual total-minus-top-N arithmetic (buildTimelineChart
  // keeps that for the segment height), but the actual letters behind it, for
  // the click-to-list feature. The two agree except when a letter carries both
  // a top-N and a non-top-N topic, where the residual slightly undercounts.
  const topSet = new Set(top);
  for (const row of perCongress.values()) {
    row.other = row.all.filter(entry => !entry.topics.some(t => topSet.has(t)));
  }
  return { congresses: congresses.map(c => c.number), perCongress, top };
}

function ordinalOf(n) {
  const idx = INDEXES.get(n);
  return (idx && idx.congress && idx.congress.ordinal) || `${n}th`;
}

// #2398: a segment is a button, not just a hover target -- select() is
// called with the rect, the Congress number, the topic label (null for
// "Other"), and that segment's own letters, and decides what "selected"
// means (toggle, single-selection, rendering the list below).
function buildTimelineChart(congresses, perCongress, top, select) {
  const svg = svgEl('svg', { role: 'img' });
  const maxTotal = Math.max(1, ...congresses.map(n => (perCongress.get(n) || {}).total || 0));
  const W = Math.max(420, congresses.length * 64 + 100);
  const H = 260, padL = 44, padB = 32, padT = 10, padR = 10;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const bw = Math.min(40, plotW / congresses.length - 10);
  const gap = (plotW / congresses.length) - bw;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', W);
  svg.setAttribute('height', H);
  svg.setAttribute('aria-label',
    `Letters by topic, one bar per Congress, top ${top.length} topics plus Other.`);

  const ticks = maxTotal <= 5 ? maxTotal : 4;
  for (let i = 0; i <= ticks; i += 1) {
    const v = Math.round((maxTotal / ticks) * i);
    const y = padT + plotH * (1 - v / maxTotal);
    svg.append(svgEl('line', { x1: padL, x2: W - padR, y1: y, y2: y, stroke: 'var(--gridline)', 'stroke-width': 1 }));
    const t = svgEl('text', { x: padL - 8, y: y + 4, 'text-anchor': 'end', class: 'axis-label' });
    t.textContent = v;
    svg.append(t);
  }

  // A segment is reachable by click or by keyboard (Enter/Space, same as a
  // real button) -- role="img" doesn't get native activation, so both are
  // wired by hand. tabindex="0" was already there for the hover tooltip.
  const makeActivatable = (rect, n, topic, letters) => {
    const activate = () => select(rect, n, topic, letters);
    rect.addEventListener('click', activate);
    rect.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
    });
  };

  congresses.forEach((n, i) => {
    const row = perCongress.get(n) || { total: 0, counts: new Map(), byTopic: new Map(), other: [] };
    const x = padL + i * (bw + gap) + gap / 2;
    let stacked = 0;
    top.forEach((topic, si) => {
      const c = row.counts.get(topic) || 0;
      if (!c) return;
      const segH = (c / maxTotal) * plotH;
      const rect = svgEl('rect', {
        class: 'bar-seg', x, y: padT + plotH - (stacked + c / maxTotal) * plotH,
        width: bw, height: Math.max(segH - 2, 0), fill: SERIES_COLORS[si],
        tabindex: '0', role: 'button', 'aria-pressed': 'false',
        'aria-label': `${topic}, ${ordinalOf(n)} Congress: ${num(c)} letters. Select to list them below.`,
      });
      attachSegTooltip(rect, topic, SERIES_COLORS[si],
        [tooltipRow(SERIES_COLORS[si], topic, num(c)),
          el('div', { class: 'lbl' }, `${ordinalOf(n)} Congress`)]);
      makeActivatable(rect, n, topic, row.byTopic.get(topic) || []);
      svg.append(rect);
      stacked += c / maxTotal;
    });
    const used = top.reduce((s, t) => s + (row.counts.get(t) || 0), 0);
    const other = Math.max(row.total - used, 0);
    if (other > 0) {
      const segH = (other / maxTotal) * plotH;
      const orect = svgEl('rect', {
        class: 'bar-seg', x, y: padT + plotH - (stacked + other / maxTotal) * plotH,
        width: bw, height: Math.max(segH - 2, 0), fill: OTHER_COLOR,
        tabindex: '0', role: 'button', 'aria-pressed': 'false',
        'aria-label': `Other topics, ${ordinalOf(n)} Congress: ${num(other)} letters. Select to list them below.`,
      });
      attachSegTooltip(orect, 'Other topics', OTHER_COLOR,
        [tooltipRow(OTHER_COLOR, 'Other topics', num(other)),
          el('div', { class: 'lbl' }, `${ordinalOf(n)} Congress`)]);
      makeActivatable(orect, n, null, row.other || []);
      svg.append(orect);
    }
    const lbl = svgEl('text', { x: x + bw / 2, y: H - padB + 18, 'text-anchor': 'middle', class: 'axis-label' });
    lbl.textContent = ordinalOf(n);
    svg.append(lbl);
  });
  return svg;
}

function buildTimelineTable(congresses, perCongress, top) {
  return el('table', {},
    el('caption', {}, 'Letters by topic, one row per Congress (top topics plus Other).'),
    el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, ''),
      ...top.map(t => el('th', { scope: 'col' }, t)),
      el('th', { scope: 'col' }, 'Other'), el('th', { scope: 'col' }, 'Total'))),
    el('tbody', {}, ...congresses.map(n => {
      const row = perCongress.get(n) || { total: 0, counts: new Map() };
      const used = top.reduce((s, t) => s + (row.counts.get(t) || 0), 0);
      return el('tr', {}, el('th', { scope: 'row' }, `${ordinalOf(n)} Congress`),
        ...top.map(t => el('td', {}, num(row.counts.get(t) || 0))),
        el('td', {}, num(Math.max(row.total - used, 0))), el('td', {}, num(row.total)));
    })));
}

// #2398: the letters behind one selected segment, below the chart. The
// subject opens the letter itself once letterUrl() resolves (same pattern
// as the search results' row()); until then it opens the member's page.
function renderSegmentLetters(listBox, p, n, topic, letters, c) {
  const ord = ordinalOf(n);
  const noun = letters.length === 1 ? 'letter' : 'letters';
  const heading = topic
    ? `${num(letters.length)} ${noun} about ${topic}, ${ord} Congress`
    : `${num(letters.length)} ${noun} on other topics, ${ord} Congress`;
  if (!letters.length) {
    fill(listBox, el('h4', {}, heading), el('p', { class: 'small' }, 'Nothing to list.'));
    return;
  }
  const items = letters.map(entry => {
    const open = el('a', { href: congressLink(c, `member=${encodeURIComponent(p.id)}`),
                           target: '_blank', rel: 'noopener' }, entry.subject || 'Open the letter');
    letterUrl(c, p.id, entry.rowIdx).then(url => {
      if (url) { open.href = url; open.title = 'Opens the letter on the Wayback Machine'; }
    });
    return el('li', {}, open,
      el('span', { class: 'seg-meta' }, [entry.recipient, entry.date].filter(Boolean).join(' · ')));
  });
  fill(listBox, el('h4', {}, heading), el('ul', { class: 'seg-list' }, ...items));
}

function renderMemberTimeline(p, node) {
  memberTopicTimeline(p).then(({ congresses, perCongress, top }) => {
    if (!congresses.length || !top.length) {
      fill(node, el('p', { class: 'small' }, 'Not enough letters with a recognized topic to chart.'));
      return;
    }
    const listBox = el('div', { class: 'seg-letters', hidden: true, 'aria-live': 'polite' });
    let selected = null;
    const selectSegment = (rect, n, topic, letters) => {
      if (selected === rect) {
        rect.classList.remove('is-selected');
        rect.setAttribute('aria-pressed', 'false');
        selected = null;
        listBox.hidden = true;
        fill(listBox);
        return;
      }
      if (selected) {
        selected.classList.remove('is-selected');
        selected.setAttribute('aria-pressed', 'false');
      }
      rect.classList.add('is-selected');
      rect.setAttribute('aria-pressed', 'true');
      selected = rect;
      renderSegmentLetters(listBox, p, n, topic, letters, (perCongress.get(n) || {}).c);
      listBox.hidden = false;
    };
    const chartWrap = el('div', { class: 'mt-chart-wrap' },
      el('div', { class: 'legend', role: 'list' },
        ...top.map((t, i) => el('span', { class: 'key', role: 'listitem' },
          el('span', { class: 'swatch', style: `background:${SERIES_COLORS[i]}` }), t)),
        el('span', { class: 'key', role: 'listitem' },
          el('span', { class: 'swatch', style: `background:${OTHER_COLOR}` }), 'Other topics')),
      buildTimelineChart(congresses, perCongress, top, selectSegment),
      listBox);
    const tableWrap = el('div', { class: 'table-wrap', hidden: true },
      buildTimelineTable(congresses, perCongress, top));
    const toggle = el('button', { type: 'button', class: 'view-toggle', 'aria-pressed': 'false' }, 'View as table');
    toggle.addEventListener('click', () => {
      const asTable = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.setAttribute('aria-pressed', String(asTable));
      toggle.textContent = asTable ? 'View as chart' : 'View as table';
      chartWrap.hidden = asTable;
      tableWrap.hidden = !asTable;
    });
    fill(node, chartWrap, tableWrap, el('div', { class: 'mt-foot' }, toggle));
  });
}

function showPerson(id, topic) {
  $('#list').hidden = true;   // same as showMembers -- no duplicate Congress grid under a member's page
  const p = everyMember().find(x => x.id === id);
  const out = $('#results');
  if (!p) { fill(out, el('p', { class: 'status' }, 'No member with that ID in these Congresses.')); return; }
  const back = el('a', { href: '?view=by-member' }, '← By member');
  const timelineBody = el('div', { class: 'mt-chart-wrap status' }, 'Loading their letter topics over time…');
  fill(out, el('section', { class: 'members-sec' },
    el('p', { class: 'secnote' }, back),
    el('div', { class: 'person' },
      el('h2', { class: 'nm' }, p.name),
      el('div', { class: 'meta' }, [p.chambers.join(', '), yearsServed(p), partyLine(p.parties),
        p.states.join(', '), `${num(p.letters)} ${p.letters === 1 ? 'letter' : 'letters'}`]
        .filter(Boolean).join(' · ')),
      el('p', { class: 'small' }, p.letters
        ? 'Each Congress they served in. Select one to see their letters there.'
        : 'No letters found in any Congress they served in. Select one to see their website as the Wayback Machine archived it then.'),
      topic ? el('p', { class: 'small' }, `Narrowed to letters about ${topic}; choose a Congress to see them.`) : null,
      el('div', { class: 'chips' }, ...[...p.terms].reverse().map(([c, n]) =>
        el('a', { href: congressLink(c, `member=${encodeURIComponent(p.id)}`
                  + (topic ? `&topic=${encodeURIComponent(topic)}` : '')),
                  title: `${p.name} in the ${(INDEXES.get(c.number).congress || {}).ordinal} Congress` },
          `${(INDEXES.get(c.number).congress || {}).ordinal || c.number} · ${num(n)}`)))),
    p.letters ? el('div', { class: 'member-timeline' },
      el('h3', {}, 'Letter topics over time'), timelineBody) : null));
  if (p.letters) renderMemberTimeline(p, timelineBody);
}

function showMembers(find, sort) {
  $('#list').hidden = true;
  const out = $('#results');
  const all = everyMember();
  const needle = (find || '').trim().toLowerCase();
  const rows = all.filter(p => !needle || p.name.toLowerCase().includes(needle)
    || p.states.some(s => s.toLowerCase() === needle));
  if (sort === 'letters') rows.sort((a, b) => b.letters - a.letters || a.last.localeCompare(b.last));
  else if (sort === 'state') rows.sort((a, b) => a.states[0].localeCompare(b.states[0]) || a.last.localeCompare(b.last));
  else rows.sort((a, b) => a.last.localeCompare(b.last) || a.name.localeCompare(b.name));
  const withLetters = all.filter(p => p.letters).length;

  const url = (f, s) => `?view=by-member${f ? `&find=${encodeURIComponent(f)}` : ''}${s && s !== 'name' ? `&sort=${s}` : ''}`;
  const box = el('input', { type: 'search', value: find || '', placeholder: 'Find a member, or a state (CA)…',
                            'aria-label': 'Find a member' });
  const order = el('select', { 'aria-label': 'Sort by' },
    ...[['name', 'By surname'], ['letters', 'Most letters'], ['state', 'By state']].map(([v, t]) =>
      el('option', { value: v, selected: (sort || 'name') === v }, t)));
  const redo = () => {
    history.replaceState({}, '', url(box.value, order.value));
    showMembers(box.value, order.value);
    const b = $('.members-sec input'); b.focus(); b.setSelectionRange(b.value.length, b.value.length);
  };
  box.addEventListener('input', () => { clearTimeout(window.__mt); window.__mt = setTimeout(redo, 200); });
  order.addEventListener('change', () => { history.replaceState({}, '', url(box.value, order.value)); showMembers(box.value, order.value); });

  fill(out, el('section', { class: 'members-sec' },
    el('h2', { class: 'sec' }, 'By member'),
    el('p', { class: 'secnote' },
      `Every member of Congress in these explorers: ${num(all.length)} people, `
      + `${num(withLetters)} with letters found and ${num(all.length - withLetters)} without. `
      + 'A member with no letters still links to their website as the Wayback Machine archived it, '
      + 'so you can see what was there.'),
    el('div', { class: 'tools' }, box, order),
    el('p', { class: 'status', role: 'status' }, `${num(rows.length)} of ${num(all.length)} members`),
    rows.length
      ? el('table', { class: 'members' },
        el('thead', {}, el('tr', {},
          el('th', { scope: 'col' }, 'Member'), el('th', { scope: 'col' }, 'Years served'),
          el('th', { scope: 'col' }, 'Party'), el('th', { scope: 'col' }, 'State'),
          el('th', { scope: 'col', class: 'n' }, 'Letters'))),
        el('tbody', {}, ...rows.map(p => el('tr', {},
          el('td', { class: 'who' }, el('a', { href: `?view=by-member&person=${encodeURIComponent(p.id)}` },
            marked(p.name, needle)), el('span', { class: 'ch' }, p.chambers.join(', '))),
          el('td', { class: 'tab' }, yearsServed(p)),
          el('td', {}, partyLine(p.parties)),
          el('td', {}, p.states.join(', ')),
          el('td', { class: `n tab${p.letters ? '' : ' none'}` }, num(p.letters))))))
      : el('p', { class: 'status' }, 'No member matches.')));
}

// ------------------------------------------------------------- about
//
// ?view=about: what the whole collection is, how it was built and what it
// misses. Each explorer's own About page keeps that Congress's figures and its
// data download; this one adds them up from the same index.json files.

function showAbout() {
  // Same reasoning as showTopics/showMembers above: without this, the
  // generic "Each Congress" cards grid still renders under the About page's
  // own, narrower table of the same Congresses.
  $('#list').hidden = true;
  const out = $('#results');
  const ok = [...HUB.congresses].sort((a, b) => a.number - b.number)
    .map(c => [c, INDEXES.get(c.number)]).filter(([, i]) => i && !i.failed);
  const letters = ok.reduce((s, [, i]) => s + (i.letters || 0), 0);
  const wrote = everyMember().filter(p => p.letters).length;
  const first = ok[0] && (ok[0][1].congress || {});
  const last = ok.length && (ok[ok.length - 1][1].congress || {});
  const built = ok.map(([, i]) => i.built).filter(Boolean).sort().pop();
  fill(out, el('section', { class: 'about' },
    el('h2', { class: 'sec' }, 'About Letters from Congress'),

    el('p', {}, `Letters that members of Congress published on their own websites — to
      government agencies, companies, the President and each other — as the Wayback
      Machine archived them: ${num(letters)} letters from ${num(wrote)} members, from the
      ${first.ordinal || ''} Congress to the ${last.ordinal || ''}. Each Congress has its
      own explorer; this page searches across them all, by `,
      el('a', { href: '?view=topics' }, 'topic'), ' and by ',
      el('a', { href: '?view=by-member' }, 'member'), '.'),

    el('h3', {}, 'Why the archive matters'),
    el('p', {}, `When a member of Congress leaves office, their website may not remain.
      The Wayback Machine archived these sites, so for many of these letters the archive
      is the only copy left.`),

    // Robin, #1371 (19 November 2026): explain the numbers.
    el('h3', {}, 'How the letters are counted'),
    el('p', {}, `A letter written by several members appears for each of them: every
      co-author who published it on their own website has it listed under their name, so
      the same letter can be counted more than once.`),
    el('p', {}, `A letter written to a member of Congress is included when the member
      published it on their own website. It is filed under that member, as recipient.`),
    el('p', {}, `The numbers will continue to grow and change as regular harvests find
      letters the Wayback Machine has newly archived, and as letters are read and filed.`),

    el('h3', {}, 'What’s missing'),
    el('p', {}, `Only letters the Wayback Machine archived and we have found so far. Older
      Congresses have fewer. A letter posted without “letter” in its file name or web
      address is not here yet, and letters published as web pages or Word files rather than PDFs are only partly here.`),
    el('p', {}, `Members who have left Congress are here too. Each letter is credited to the
      member who held its website address on the letter’s date, because the same address
      can pass from one member to the next.`),
    el('p', {}, `Letters from Congress is incomplete: it holds only what members published on their websites and
      what could be archived from the earliest days of the internet on. Letters in print are not included unless
      they were digitized and published on a member's website.`),

    el('h3', { id: 'images' }, 'The images'),
    el('p', {}, `The images on this site, the letters and the photograph of the Capitol, are in the
      public domain. The photograph is by the Architect of the Capitol; its use implies no endorsement
      by the Architect of the Capitol or the United States Congress. Letters from Congress is not an
      official government website.`),

    el('h3', {}, 'Each Congress, and its data'),
    el('table', { class: 'members' }, el('thead', {}, el('tr', {},
        el('th', { scope: 'col' }, 'Congress'), el('th', { scope: 'col', class: 'n' }, 'Letters'),
        el('th', { scope: 'col' }, 'About and data'))),
      el('tbody', {}, ...[...ok].reverse().map(([c, i]) => {
        const k = i.congress || {};
        return el('tr', {},
          el('td', {}, el('a', { href: congressLink(c) }, `${k.ordinal || c.number} Congress`),
            k.dates ? el('span', { class: 'ch' }, ` ${k.dates}`) : null),
          el('td', { class: 'n tab' }, num(i.letters)),
          el('td', {}, el('a', { href: congressLink(c, 'view=about') },
            `About the ${k.ordinal || c.number} Congress`)));
      }))),

    el('p', {}, 'Built at the Internet Archive from the Wayback Machine’s archive of ',
      `congressional websites, for Democracy’s Library.${built ? ` Updated ${built}.` : ''}`)));
  // The footer's image link (#1339) lands on its section once the view is drawn.
  if (location.hash === '#images') document.getElementById('images')?.scrollIntoView({ block: 'start' });
}

// ------------------------------------------------------------- boot

// Matches patterns.html's own static aria-current="page" on its nav link,
// for the views this one document serves under ?view=. A plain
// search stays on the Home link: the results still render on the home page.
function setNavCurrent(view) {
  const href = view === 'by-member' ? '?view=by-member'
    : view === 'about' ? '?view=about'
    : view === 'topics' ? '?view=topics'
    : './';
  for (const a of document.querySelectorAll('header.bar nav a')) {
    if (a.getAttribute('href') === href) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function fromUrl() {
  const p = new URLSearchParams(location.search);
  searching(false);
  topicsView(p.get('view') === 'topics' && !p.get('q') && !p.get('term'));
  setNavCurrent(p.get('view'));
  const q = p.get('q') || '';
  $('#q').value = q;
  if (p.get('term')) {
    $('#q').value = '';
    const go = () => {
      const node = findNode(TREE, p.get('term'));
      if (node) runSearch('', node);
      else fill($('#results'), el('p', { class: 'status' }, 'That term is not in the vocabulary.'));
    };
    if (TREE) go();
    else fetch(`vocabulary-tree.json?v=${HUB.built}`).then(r => r.json()).then(t => { TREE = t; go(); });
    return;
  }
  if (p.get('view') === 'by-member' && !q) {
    searchRun++;
    if (p.get('person')) showPerson(p.get('person'), p.get('topic'));
    else showMembers(p.get('find') || '', p.get('sort') || 'name');
    $('#results').scrollIntoView({ block: 'start' });
    return;
  }
  if (p.get('view') === 'about' && !q) {
    searchRun++;
    showAbout();
    $('#results').scrollIntoView({ block: 'start' });
    return;
  }
  if (p.get('view') === 'topics' && !q) {
    searchRun++;
    showTopics(p.get('find') || '').then(() => {
      const v = $('.vocab');
      if (v && !p.get('find')) v.scrollIntoView({ block: 'start' });
    });
    return;
  }
  runSearch(q);
}

async function boot() {
  const r = await fetch('hub.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`hub.json: HTTP ${r.status}`);
  HUB = await r.json();
  renderList();
  await Promise.all(HUB.congresses.map(c => loadIndex(c).then(renderList)));

  $('#search').addEventListener('submit', e => {
    e.preventDefault();
    const q = $('#q').value.trim();
    history.pushState({}, '', q ? `?q=${encodeURIComponent(q)}` : location.pathname);
    // Enter or the button: search, then move focus to the results so a
    // keyboard or screen-reader user lands on them (#1416).
    runSearch(q, null, { focus: Boolean(q) });
  });
  $('#q').addEventListener('search', () => {   // the clear button
    if (!$('#q').value) { history.pushState({}, '', location.pathname); runSearch(''); }
  });
  window.addEventListener('popstate', fromUrl);
  fromUrl();
}

boot().catch(err => {
  $('#congresses').replaceChildren(el('p', { class: 'status' }, `Could not load: ${err.message || err}`));
});
