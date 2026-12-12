import { operatorTags } from './train-label.mjs';

// Hemel diagram units. Native packages round these dimensions at their panel scale.
export const trainWidth = 50, trainHeight = 21;
export const signalRadius = (small) => small ? 2.7 : 5.3;

export function drawSignalLamp(shape, group, x, y, small) {
  return shape(group, 'circle', {
    cx: x, cy: y, r: signalRadius(small), 'stroke-width': small ? 1.2 : 2, class: 'lamp',
  });
}

export function showSignalAspect(lamp, indication) {
  const ink = indication === 'on' ? 'var(--signal-on)'
    : indication === 'off' ? 'var(--signal-off)' : 'var(--signal-unknown)';
  lamp.setAttribute('fill', indication === 'on' ? ink : 'var(--board)');
  lamp.setAttribute('stroke', ink);
  lamp.setAttribute('stroke-dasharray', indication === 'on' || indication === 'off' ? '' : '2 2');
}

export function drawHeadcode(shape, group, x, y, width, selected = false) {
  const badge = shape(group, 'rect', {
    x: x - width / 2, y: y - trainHeight / 2, width, height: trainHeight, rx: 3,
    stroke: selected ? 'var(--marker-focus)' : 'none', 'stroke-width': 2, class: 'ring',
  });
  const label = shape(group, 'text', {
    x, y, 'dominant-baseline': 'central', 'text-anchor': 'middle', fill: 'var(--train-text)',
    'font-size': Math.min(13, width / 2.85), 'font-weight': 700,
  });
  return { badge, label, group, shape, x, y, width };
}

const cssColour = (rgb) => '#' + rgb.toString(16).padStart(6, '0');

function drawRoundel(shape, parent, centre, y, width) {
  const icon = shape(parent, 'g', { transform: `translate(${centre} ${y}) scale(${Math.min(1, width / 18)})` });
  shape(icon, 'circle', { r: 7.7, fill: '#fff' });
  shape(icon, 'rect', { x: -9.2, y: -2.65, width: 18.4, height: 5.3, rx: 0.2, fill: '#fff' });
  const ring = shape(icon, 'circle', { r: 6.6 });
  shape(icon, 'circle', { r: 4.2, fill: '#fff' });
  shape(icon, 'rect', { x: -8.2, y: -1.65, width: 16.4, height: 3.3, fill: '#0019a8' });
  return ring;
}

export function showHeadcode(symbol, headcode, kind, friendly = '') {
  const { badge, label, group, shape, x, y, width } = symbol;
  const inks = ['transparent', 'var(--train-fill)', 'var(--other-description)', 'var(--stale-description)'];
  badge.setAttribute('fill', inks[kind]);
  const operatorOnly = friendly.length === 2;
  const text = operatorOnly ? headcode : friendly.slice(0, 3) || headcode;
  const operator = width >= 30 && (operatorOnly ? friendly : friendly.slice(3));
  const tagWidth = operator ? Math.round(width * 0.36) : 0;
  label.setAttribute('x', x + tagWidth / 2);
  label.setAttribute('font-size', Math.min(13, (width - tagWidth) / (text.length === 3 ? 2.25 : 2.85)));
  if (label.textContent !== text) label.textContent = text;
  if (!operator) {
    if (symbol.tag) symbol.tag.style.display = 'none';
    return;
  }
  const roundel = operator === 'LO' || operator === 'LT';
  const tagKind = roundel ? 'roundel' : operator === 'px' ? 'star' : 'text';
  if (symbol.tag && symbol.tagKind !== tagKind) {
    symbol.tag.remove();
    symbol.tag = null;
  }
  if (!symbol.tag) {
    const left = x - width / 2 + 1;
    symbol.tagKind = tagKind;
    symbol.tag = shape(group, 'g', {class: 'operator-tag', 'pointer-events': 'none', 'aria-hidden': 'true'});
    if (roundel) {
      symbol.roundelRing = drawRoundel(shape, symbol.tag, left + tagWidth / 2, y, tagWidth);
    } else {
      symbol.block = shape(symbol.tag, 'rect', {x:left, y:y - 9.5, width:tagWidth, height:19, rx:2});
      if (tagKind === 'star') {
        shape(symbol.tag, 'polygon', {class:'polar-star', points:'0,-9 2,-2 8,0 2,2 0,7 -2,2 -8,0 -2,-2',
          transform:`translate(${left + tagWidth / 2} ${y}) scale(${Math.min(1, tagWidth / 18)})`,
          fill:cssColour(operatorTags.px[2])});
      } else {
        symbol.caption = shape(symbol.tag, 'text', {x:left + tagWidth / 2, y,
          'text-anchor':'middle', 'dominant-baseline':'central', 'font-weight':700});
      }
    }
  }
  symbol.tag.style.display = '';
  if (roundel) {
    symbol.roundelRing.setAttribute('fill', operator === 'LO' ? '#d55400' : '#dc241f');
    return;
  }
  const [name, background, foreground] = operatorTags[operator] || [operator, 0x374247, 0xf4f5f6];
  symbol.block.setAttribute('fill', cssColour(background));
  if (tagKind === 'star') return;
  symbol.caption.setAttribute('fill', cssColour(foreground));
  symbol.caption.setAttribute('font-size', Math.min(10, (tagWidth - 1) / (name.length * 0.68)));
  symbol.caption.textContent = name;
}
