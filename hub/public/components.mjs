export const e = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const paths = {
  support: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2.2c-1.3 1-2 1.4-2 2.8m0 3h.01"/>',
  logo: '<path d="m3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  book: '<path d="M4 19V5a2 2 0 0 1 2-2h14v18H6a2 2 0 0 1 0-4h14M8 7h8M8 11h5"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-4"/><circle cx="10" cy="7" r="4"/><path d="M17 3a4 4 0 0 1 0 8"/>',
  play: '<path d="m8 5 12 7-12 7V5Z"/>',
  chart: '<path d="M3 3v18h18M8 16v-4m5 4V6m5 10V9"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  arrowup: '<path d="M7 17 17 7M7 7h10v10"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  logout: '<path d="M10 17l5-5-5-5m5 5H3m11-8h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
};
export const icon = (name, size = 20) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"
  fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name] ?? paths.layers}</svg>`;
export const logo = () => `<span class="brand-icon">${icon('logo', 21)}</span><span>CaSim</span>`;
export const pretty = value => String(value ?? '').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
export const date = value => value ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value)) : '—';
export const initials = value => value.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
export const pill = (value, variant = '') => `<span class="pill ${e(variant || String(value).toLowerCase().replaceAll(' ', '-'))}">${e(pretty(value))}</span>`;
export const button = (label, action, { glyph, variant = 'secondary', extra = '' } = {}) =>
  `<button type="button" class="button ${e(variant)}" data-action="${e(action)}" ${extra}>${glyph ? icon(glyph, 17) : ''}${e(label)}</button>`;
export const link = (label, href, glyph, variant = 'secondary', extra = '') =>
  `<a class="button ${e(variant)}" href="${e(href)}" ${extra}>${glyph ? icon(glyph, 17) : ''}${e(label)}</a>`;
export const empty = (title, detail, glyph = 'book') =>
  `<div class="empty"><div class="empty-icon">${icon(glyph, 24)}</div><strong>${e(title)}</strong><p>${e(detail)}</p></div>`;
export const field = (label, name, options = {}) =>
  `<label class="field">${e(label)}<input name="${e(name)}" type="${e(options.type || 'text')}" value="${e(options.value ?? '')}"
  ${options.optional ? '' : 'required'} ${options.auto ? `autocomplete="${options.auto}"` : ''}
  ${options.min ? `min="${options.min}"` : ''} ${options.max ? `max="${options.max}"` : ''}
  ${options.minlength ? `minlength="${options.minlength}"` : ''} ${options.hint ? `placeholder="${e(options.hint)}"` : ''}></label>`;
export const select = (label, name, choices, selected = '', placeholder = '') => `<label class="field">${e(label)}<select name="${e(name)}"${placeholder ? ' required' : ''}>
  ${placeholder ? `<option value="" disabled${selected ? '' : ' selected'}>${e(placeholder)}</option>` : ''}${choices.map(choice => {
  const [value, text] = Array.isArray(choice) ? choice : [choice, pretty(choice)];
  return `<option value="${e(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${e(text)}</option>`;
}).join('')}</select></label>`;
export const check = (label, name, checked = false) => `<label class="check"><input name="${e(name)}" type="checkbox" ${checked ? 'checked' : ''}>${e(label)}</label>`;
const cell = value => `<td>${value ?? '—'}</td>`;
export const table = (headers, rows) => `<div class="table-wrap"><table><thead><tr>${headers.map(name => `<th scope="col">${e(name)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(row => `<tr>${row.map(cell).join('')}</tr>`).join('')}</tbody></table></div>`;
export const dialogFooter = (label, glyph) => `<div class="dialog-footer"><button type="button" class="button secondary" data-close>Cancel</button>
  <button class="button primary" type="submit">${glyph ? icon(glyph, 16) : ''}${e(label)}</button></div>`;
