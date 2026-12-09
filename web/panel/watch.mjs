import { readSetting, saveSetting } from './appearance.mjs';
import { settingGroup } from './settings.mjs';

export function watchPanel(app, stations, fallback, host, change, title = 'Watch station') {
  const key = app + '.watch';
  const select = document.createElement('select');
  select.setAttribute('aria-label', title);
  select.append(new Option('Off', ''), ...stations.map((s) => new Option(s.name, s.id)));
  const saved = readSetting(key, fallback);
  select.value = saved === '' || stations.some((s) => s.id === saved) ? saved : fallback;
  const unwatch = watchAction('', () => watch(''));
  function updateUnwatch() {
    unwatch.hidden = !select.value;
    unwatch.textContent = select.value ? 'Unwatch ' + select.selectedOptions[0].text : '';
  }
  updateUnwatch();
  function watch(id) {
    select.value = id;
    updateUnwatch();
    saveSetting(key, id);
    change();
  }
  select.onchange = () => watch(select.value);
  const card = document.createElement('aside');
  card.className = 'transport-watch-card';
  card.hidden = true;
  const caption = document.createElement('small'),
    heading = document.createElement('strong'),
    running = document.createElement('span');
  const cardAction = document.createElement('button');
  cardAction.type = 'button';
  const stopWatching = () => watch('');
  card.append(caption, heading, running, cardAction);
  host.append(card);
  let placement;
  function placeFollowCard() {
    placement = undefined;
    const marker = host.querySelector('.followed .ring, .followed-train');
    const target = marker?.getBoundingClientRect();
    const box = card.getBoundingClientRect(),
      bottom = innerHeight - 14;
    const overlaps =
      target &&
      target.width &&
      target.left < box.right &&
      target.right > box.left &&
      target.bottom >= bottom - box.height - 4 &&
      target.top <= bottom + 4;
    card.style.bottom = overlaps ? innerHeight - target.top + 8 + 'px' : '';
  }
  function show(info, stop) {
    if (stop && !placement) placement = requestAnimationFrame(placeFollowCard);
    if (!stop) {
      if (placement !== undefined) cancelAnimationFrame(placement);
      placement = undefined;
      card.style.bottom = '';
    }
    const stationName = select.selectedOptions[0]?.text;
    card.hidden = !info || (!stop && !select.value);
    if (card.hidden) return;
    for (const [el, value] of [
      [caption, stop ? info.context : 'Watching ' + stationName],
      [heading, [info.head, info.route].filter(Boolean).join(' · ')],
      [running, info.running || ''],
      [cardAction, stop ? 'Stop following' : select.value.startsWith('bus:') ? 'Unwatch' : 'Unwatch ' + stationName],
    ])
      if (el.textContent !== value) el.textContent = value;
    cardAction.setAttribute('aria-label', stop ? 'Stop following' : 'Unwatch ' + stationName);
    cardAction.onclick = stop || stopWatching;
  }
  return {
    get station() {
      return stations.find((s) => s.id === select.value);
    },
    watch,
    show,
    group: settingGroup(title, select, unwatch),
  };
}

export function watchAction(caption, action) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'watch-action';
  b.textContent = caption;
  b.onclick = action;
  return b;
}

export function stationPrompt(name, watching, watch, zoom) {
  const dialog = document.createElement('dialog'),
    title = document.createElement('strong');
  dialog.className = 'station-prompt';
  title.textContent = name;
  const run = (fn) => () => {
    dialog.close();
    fn?.();
  };
  dialog.append(title, watchAction(watching ? 'Unwatch ' + name : 'Watch', run(watch)));
  if (zoom) dialog.append(watchAction('Zoom here', run(zoom)));
  dialog.append(watchAction('Close', run()));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
