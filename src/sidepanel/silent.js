// By itself: everything Scout does without a click, by the kind of place you're
// in. Built once from src/shared/silent.js; after that only the switches and
// counts change, so a press never loses its place.
import { KEPT, PLACES, SILENT, WHEN, asks, change, isOn, placeOf, tally } from '../shared/silent.js';
import { icon } from '../shared/tools.js';

export function installSilent({ $, el, ask, render, note }) {
  let now = null; // what the worker last said
  let page = ''; // the page the chosen tile was set for
  let place = 'every';
  const rows = new Map();

  const dot = (name, color) => {
    const d = el('i', `dot ${color}`);
    d.innerHTML = icon(name, 18);
    return d;
  };
  const words = (name, about) => {
    const t = el('span', 'grow');
    t.append(el('b', '', name), el('small', '', about));
    return t;
  };

  function rowFor(item) {
    const text = words(item.name, item.about);
    const sends = item.sends ? text.appendChild(el('small', 'goes')) : null;
    const row = el(item.set ? 'label' : item.opens ? 'button' : 'div', 'silent-row');
    row.append(dot(item.icon, item.sends ? 'reaches' : 'teal'), text);
    let box = null;
    let says = null;
    if (item.set) {
      box = Object.assign(el('input'), { type: 'checkbox' });
      box.setAttribute('role', 'switch');
      box.onchange = async () => {
        await ask({ type: 'saveShields', changes: change(item, box.checked, now) }).catch((e) => note(e.message));
        render();
      };
      row.append(box);
    } else {
      says = row.appendChild(el('span', 'always', 'Always on'));
      if (item.opens) {
        row.type = 'button';
        row.dataset.openSettings = item.opens;
        row.insertAdjacentHTML('beforeend', icon('chev', 14));
      }
    }
    rows.set(item, { box, says, sends });
    const li = el('li');
    li.append(row);
    return li;
  }

  function section(key, heading, items) {
    const box = el('section', 'silent-group');
    box.dataset.place = key;
    const list = (of) => {
      const ul = el('ul');
      ul.append(...of.map(rowFor));
      return ul;
    };
    box.append(el('h2', '', heading), list(items.filter((i) => !i.off)));
    const off = items.filter((i) => i.off);
    if (off.length) box.append(el('h3', '', 'Off until you turn it on'), list(off));
    return box;
  }

  for (const [key, name, ic] of PLACES) {
    const b = Object.assign(el('button'), { type: 'button', onclick: () => choose(key) });
    b.dataset.place = key;
    b.append(dot(ic, 'teal'), el('b', '', name));
    $('silent-places').append(b);
  }
  for (const [key, , , heading] of PLACES) {
    const here = SILENT.filter((i) => i.place === key);
    if (key === 'every') $('silent-list').append(...WHEN.map(([when, title]) => section(key, title, here.filter((i) => i.when === when))));
    else $('silent-list').append(section(key, heading, here));
  }
  const kept = el('section', 'silent-group');
  kept.dataset.place = 'kept';
  const ul = el('ul');
  ul.append(...KEPT.map(([name, about]) => {
    const li = el('li');
    const row = el('div', 'silent-row');
    row.append(dot('history', 'sky'), words(name, about));
    li.append(row);
    return li;
  }));
  kept.append(el('h2', '', 'What it remembers, on this computer'), ul);
  $('silent-list').append(kept);

  // A tile shows its own; 'all' shows everything, and what Scout keeps.
  function choose(key) {
    place = key;
    for (const b of $('silent-places').children) b.setAttribute('aria-pressed', String(b.dataset.place === key));
    for (const s of $('silent-list').children) s.hidden = key !== 'all' && s.dataset.place !== key;
    $('silent-all').hidden = key === 'all';
  }
  choose(place);
  $('silent-all').onclick = () => {
    choose('all');
    const first = $('silent-list').firstElementChild;
    first.tabIndex = -1;
    first.focus({ preventScroll: true });
    first.scrollIntoView({ block: 'start' });
  };

  return {
    async render(state, url) {
      now = { shields: state.shields, guards: state.guards, settings: state.settings, spoilers: await ask({ type: 'getSpoilers' }).catch(() => null) };
      // A new page chooses its own tile. On the same one, yours stays.
      const at = `${url}|${placeOf(url, state.tab.stakes)}`;
      if (at !== page) {
        page = at;
        choose(placeOf(url, state.tab.stakes));
      }
      for (const [item, { box, says, sends }] of rows) {
        const on = isOn(item, now);
        if (box) box.checked = on;
        else if (item.opens) says.textContent = on ? 'On' : 'Off';
        if (sends) sends.textContent = `${asks(item, now)}.`;
      }
      const { all, ask: some } = tally(now);
      $('silent-says').textContent = `${all} things run on their own. ${some} ask someone else.`;
      $('silent-all').textContent = 'See everything, and what Scout remembers';
    },
  };
}
