import { mapAppearance, readSetting, saveSetting } from './appearance.mjs';
import { downloads } from './downloads.mjs';
import { trainSound } from './horn.mjs';
import { timeWindow, inWindow } from './time-window.mjs';

export function settingGroup(title, ...controls) {
  const section = document.createElement('section'),
    heading = document.createElement('h3'),
    row = document.createElement('div');
  section.className = 'settings-group';
  heading.textContent = title;
  row.className = 'settings-row';
  row.append(...controls);
  section.append(heading, row);
  return section;
}
export function trainLabelControl(redraw) {
  const key = 'rail.trainLabel';
  let friendly = readSetting(key) === 'destination';
  const buttons = ['Headcode', 'Operator + destination'].map((caption, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = caption;
    button.onclick = () => {
      friendly = index === 1;
      saveSetting(key, friendly ? 'destination' : 'headcode');
      update();
    };
    return button;
  });
  function mark() {
    buttons.forEach((button, index) => button.setAttribute('aria-pressed', friendly === (index === 1)));
  }
  function update() {
    mark();
    redraw();
  }
  window.addEventListener('storage', (event) => {
    if (event.key === 'transport.' + key || event.key === null) {
      friendly = readSetting(key) === 'destination';
      update();
    }
  });
  mark();
  return {group: settingGroup('Train labels', ...buttons), get friendly() { return friendly; }};
}

export function panelSettings({
  id,
  name,
  toolbar,
  status,
  map,
  initialTheme,
  applyTheme,
  appControls,
  credits,
  installHelp,
}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'transport-settings';
  dialog.setAttribute('aria-labelledby', 'transport-settings-title');
  dialog.innerHTML =
    '<header><div><small></small><h2 id="transport-settings-title">Settings</h2></div><button type="button" class="settings-done">Done</button></header><nav role="tablist" aria-label="Settings"></nav><div class="settings-content"></div>';
  document.body.append(dialog);
  dialog.querySelector('header small').textContent = name;
  const nav = dialog.querySelector('nav'),
    content = dialog.querySelector('.settings-content');
  const pages = {},
    tabs = {};
  function visit(title) {
    for (const key of Object.keys(pages)) {
      const active = key === title;
      pages[key].hidden = !active;
      tabs[key].setAttribute('aria-selected', active);
      tabs[key].tabIndex = active ? 0 : -1;
    }
    content.scrollTop = 0;
    if (title === 'App') library.listApps();
    if (title === 'Downloads') library.check();
  }
  for (const title of ['App', 'Downloads', 'Sound', 'Display', 'Wi-Fi', 'About']) {
    const tab = document.createElement('button'),
      page = document.createElement('div');
    const key = title.toLowerCase();
    tab.type = 'button';
    tab.textContent = title;
    tab.id = 'tab-' + key;
    page.id = 'settings-' + key;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', page.id);
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', tab.id);
    page.hidden = true;
    tab.onclick = () => visit(title);
    tabs[title] = tab;
    pages[title] = page;
    nav.append(tab);
    content.append(page);
  }
  nav.onkeydown = (e) => {
    const items = Object.values(tabs),
      index = items.indexOf(e.target);
    if (index < 0) return;
    const to = {
      ArrowRight: (index + 1) % items.length,
      ArrowLeft: (index + items.length - 1) % items.length,
      Home: 0,
      End: items.length - 1,
    }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      items[to].click();
      items[to].focus();
    }
  };
  const selector = document.createElement('select');
  selector.setAttribute('aria-label', 'Current app');
  pages.App.append(settingGroup('Current app', selector), ...appControls);
  const app = globalThis.transportApp;
  const library = downloads(pages.Downloads, app?.id || id, selector, app?.manifest?.name || name);
  for (const event of ['online', 'offline']) window.addEventListener(event, () => {
    if (dialog.open && !pages.App.hidden) library.listApps();
  });
  if (installHelp) pages.Downloads.append(installHelp);

  function choices(page, title, options, change) {
    const buttons = [];
    for (const [value, caption] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = caption;
      b.value = value;
      b.onclick = () => change(value);
      buttons.push(b);
    }
    page.append(settingGroup(title, ...buttons));
    return (value) => buttons.forEach((b) => b.setAttribute('aria-pressed', b.value === value));
  }
  function slider(page, label, min, value, update) {
    const range = document.createElement('input'),
      out = document.createElement('output');
    range.type = 'range';
    range.min = min;
    range.max = 100;
    range.value = value;
    range.setAttribute('aria-label', label);
    out.textContent = range.value + '%';
    range.oninput = () => {
      out.textContent = range.value + '%';
      update(Number(range.value));
    };
    page.append(settingGroup(label, range, out));
  }
  function scheduleRow(name, initial, change) {
    const row = document.createElement('div');
    row.className = 'settings-schedule';
    const enable = document.createElement('input'), toggle = document.createElement('label');
    enable.type = 'checkbox';
    enable.checked = initial.enabled;
    toggle.append(enable, name);
    row.append(toggle);
    function timeInput(caption, initialTime) {
      const label = document.createElement('label'), input = document.createElement('input');
      input.type = 'time';
      input.value = initialTime;
      input.setAttribute('aria-label', name + ' ' + caption.toLowerCase());
      const captionText = document.createElement('span');
      captionText.textContent = caption;
      label.append(captionText, input);
      row.append(label);
      return input;
    }
    const from = timeInput('From', initial.from), to = timeInput('To', initial.to);
    let saved = initial;
    row.onchange = () => {
      from.value ||= saved.from;
      to.value ||= saved.to;
      saved = { enabled: enable.checked, from: from.value, to: to.value };
      change(saved);
    };
    return row;
  }
  const sound = trainSound();
  const soundChoice = choices(
    pages.Sound,
    id === 'lakes' ? 'Bus and train sounds' : 'Train horn',
    [
      ['off', 'Off'],
      ['stops', id === 'lakes' ? 'Stops only' : 'Stopping trains'],
      ['all', id === 'lakes' ? 'All buses and trains' : 'All trains'],
    ],
    (v) => {
      sound.select(v);
      soundChoice(v);
    },
  );
  soundChoice(sound.mode);
  slider(pages.Sound, 'Volume', 0, sound.volume, (value) => sound.level(value));
  let busLead = 0;
  if (id === 'lakes') {
    const title = 'Alert before a bus arrives at the watched stop';
    const select = document.createElement('select');
    select.setAttribute('aria-label', title);
    select.add(new Option('Off', '0'));
    for (let i = 1; i <= 60; ++i) select.add(new Option(i + (i === 1 ? ' minute' : ' minutes'), String(i)));
    const saved = Number(readSetting('lakes.busLead', 0));
    busLead = Number.isInteger(saved) && saved >= 0 && saved <= 60 ? saved : 0;
    select.value = String(busLead);
    select.onchange = () => { busLead = Number(select.value); saveSetting('lakes.busLead', busLead); };
    pages.Sound.append(settingGroup(title, select));
  }
  const quietRows = Array.from({length: 3}, (_, i) =>
    scheduleRow('Window ' + (i + 1), sound.quietWindow(i), value => sound.setQuietWindow(i, value)));
  const quietGroup = settingGroup('Quiet hours', ...quietRows);
  quietGroup.classList.add('quiet-hours');
  pages.Sound.append(quietGroup);

  toolbar.classList.add('transport-toolbar');
  const gear = document.createElement('button'),
    theme = document.createElement('button'),
    middle = document.createElement('div');
  gear.type = theme.type = 'button';
  gear.className = theme.className = 'transport-icon';
  gear.id = 'open-settings';
  gear.setAttribute('aria-label', 'Settings');
  gear.title = 'Settings';
  gear.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 3 .6-1h4.8l.6 2.5 2 .9 2.3-.8 2.3 4-1.7 1.8v2.5l1.7 1.9-2.3 4-2.4-.8-2 .9-.5 2.5H9.6l-.6-2.5-2-.9-2.3.8-2.3-4 1.7-1.9v-2.5L2.4 8.6l2.3-4 2.4.8 2-.9Z"/><circle cx="12" cy="11.8" r="3.1"/></svg>';
  middle.className = 'transport-caption';
  if (id !== 'lakes') {
    const caption = document.createElement('strong');
    caption.textContent = name;
    middle.append(caption);
  }
  middle.append(status);
  toolbar.replaceChildren(gear, middle, theme);
  function close() {
    if (dialog.open) dialog.close();
  }
  gear.onclick = () => {
    visit('App');
    dialog.showModal();
    tabs.App.focus();
  };
  dialog.querySelector('.settings-done').onclick = close;
  dialog.onclick = (event) => {
    if (event.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (
        event.clientX < r.left ||
        event.clientX > r.right ||
        event.clientY < r.top ||
        event.clientY > r.bottom
      )
        close();
    }
  };
  const themeChoice = choices(
    pages.Display,
    'Map appearance',
    [
      ['light', 'Light'],
      ['dark', 'Dark'],
      ['auto', 'Sunrise / sunset'],
    ],
    (value) => chooseTheme(value),
  );
  const times = document.createElement('p');
  pages.Display.append(times);
  const themeIcons = {
    light: ['Light. Switch to Dark', '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2 2m10.2 10.2 2 2m0-14.2-2 2M6.9 17.1l-2 2"/>'],
    dark: ['Dark. Switch to Sunset (automatic)', '<path d="M20.6 14.1A9 9 0 0 1 9.9 3.4a9 9 0 1 0 10.7 10.7Z"/>'],
    auto: ['Sunset (automatic). Switch to Light', '<path d="M7 15a5 5 0 0 1 10 0M2 15h20M5 19h14M12 4v3M4.5 7.5l2 2m13-2-2 2"/>'],
  };
  const chooseTheme = mapAppearance(
    id,
    initialTheme,
    (value) => {
      applyTheme(value);
      toolbar.dataset.theme = dialog.dataset.theme = value;
    },
    (value, message) => {
      if (theme.dataset.mode !== value) {
        const [caption, glyph] = themeIcons[value];
        theme.dataset.mode = value;
        theme.setAttribute('aria-label', caption);
        theme.title = caption;
        theme.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + glyph + '</svg>';
      }
      themeChoice(value);
      times.textContent = message;
      times.hidden = !message;
    },
  );
  theme.id = 'map-theme';
  theme.onclick = () => chooseTheme('toggle');
  let brightness = Math.max(10, Math.min(100, Number(readSetting('brightness', 100)) || 100));
  let night = timeWindow(readSetting('nightDim')), awakeUntil = 0;
  const pointers = new Set();
  const dim = () => {
    const level = !pointers.size && performance.now() >= awakeUntil && inWindow(night) ? 5 : brightness;
    map.style.filter = level === 100 ? '' : 'brightness(' + level + '%)';
  };
  const wake = () => {
    awakeUntil = performance.now() + 300000;
    dim();
  };
  document.addEventListener('pointerdown', e => { pointers.add(e.pointerId); wake(); }, true);
  for (const event of ['pointerup', 'pointercancel'])
    window.addEventListener(event, e => { if (pointers.delete(e.pointerId)) wake(); }, true);
  window.addEventListener('blur', () => { pointers.clear(); });
  document.addEventListener('keydown', wake, true);
  document.addEventListener('visibilitychange', dim);
  setInterval(() => { if (!document.hidden && night.enabled) dim(); }, 1000);
  slider(pages.Display, 'Map brightness', 10, brightness, (n) => {
    brightness = n;
    saveSetting('brightness', n);
    dim();
  });
  const nightRow = scheduleRow('Dim to 5%', night, value => {
    night = value;
    saveSetting('nightDim', night);
    dim();
  });
  const wakeHint = document.createElement('small');
  wakeHint.textContent = 'Touch anywhere to restore normal brightness for 5 minutes.';
  pages.Display.append(settingGroup('Night dimming', nightRow, wakeHint));
  dim();

  if (document.fullscreenEnabled) {
    const screen = document.createElement('button');
    screen.type = 'button';
    const sync = () => {
      screen.textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen';
    };
    screen.onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        screen.textContent = 'Full screen unavailable';
      }
    };
    document.addEventListener('fullscreenchange', sync);
    sync();
    pages.Display.append(settingGroup('Browser display', screen));
  }
  if (id === 'lakes') {
    const orientation = window.screen.orientation;
    const state = document.createElement('p');
    let locked = false;
    function describeOrientation() {
      const landscape = matchMedia('(orientation: landscape)').matches;
      state.textContent =
        (landscape ? 'Landscape' : 'Portrait') + (locked ? ' · locked' : ' · follows your screen');
    }
    describeOrientation();
    matchMedia('(orientation: landscape)').addEventListener('change', describeOrientation);
    const row = settingGroup('Map orientation', state);
    pages.App.append(row);
    if (orientation?.lock && document.fullscreenEnabled && matchMedia('(pointer:coarse)').matches) {
      for (const [value, title] of [
        ['portrait', 'Portrait'],
        ['landscape', 'Landscape'],
        ['auto', 'Automatic'],
      ]) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = title;
        b.onclick = async () => {
          try {
            if (value === 'auto') {
              orientation.unlock();
              locked = false;
            } else {
              if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
              await orientation.lock(value);
              locked = true;
            }
            describeOrientation();
          } catch {
            state.textContent = 'Rotate your device to change the map orientation.';
          }
        };
        row.lastElementChild.append(b);
      }
      document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) {
          locked = false;
          describeOrientation();
        }
      });
    }
  }
  const network = document.createElement('strong'),
    hint = document.createElement('p');
  hint.textContent = 'Choose a network in your device settings. Saved recordings work offline.';
  const online = () => {
    network.textContent = navigator.onLine ? 'Browser online' : 'Browser offline';
  };
  online();
  window.addEventListener('online', online);
  window.addEventListener('offline', online);
  pages['Wi-Fi'].append(settingGroup('Connection', network), hint);
  const version = document.createElement('p'),
    credit = document.createElement('p');
  version.textContent =
    name + (globalThis.transportApp?.versionName ? ' · v' + transportApp.versionName : '');
  credit.textContent = globalThis.transportApp?.manifest?.credits || credits;
  const made = document.createElement('a');
  made.href = 'https://github.com/rjp44/trains';
  made.textContent = 'created by rjp44';
  const solar = document.createElement('a');
  solar.href = 'https://open-meteo.com/';
  solar.textContent = 'Sunrise and sunset from Open-Meteo';
  pages.About.append(version, made, settingGroup('Data sources', credit), solar);
  return { close, sound, get busLead() { return busLead; } };
}
