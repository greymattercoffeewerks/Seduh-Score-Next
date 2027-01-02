// The landing page's one moment: the seats around the table fill, once, as the page opens.
import { buildSurfaceSwitch, initConsoleSurface } from '../../core/consoleSurface.js';
import { buildTable } from '../table.js';

const band = document.querySelector('.band');
const table = buildTable(12, 12);
band.prepend(table);

const brand = document.getElementById('brand');
const mark = buildTable(8, 8);
mark.removeAttribute('class');
mark.setAttribute('viewBox', '0 0 640 640');
brand.prepend(mark);

// The host link and the Night switch sit together at the right of the brand row.
const row = document.querySelector('.brandrow');
const hostLink = row.querySelector('a.act');
const tools = document.createElement('div');
tools.className = 'brand-tools';
tools.append(
  hostLink,
  buildSurfaceSwitch({ target: document.documentElement, initial: initConsoleSurface(document) }),
);
row.append(tools);
