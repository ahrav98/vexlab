import { formatHardwareNumber } from './hardware';
import { COLS, ROWS } from './parts';
import { buildWiringSheet, formatPortList } from './wiringSheet';
import type { WiringBuildItem, WiringLayoutPart, WiringSheet } from './wiringSheet';
import type { Robot } from './types';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function countText(n: number, singular: string): string {
  return `${n} ${singular}${n === 1 ? '' : 's'}`;
}

/** Shorten a part label so it fits inside its box in the robot picture. Tall, narrow parts read top to bottom. */
function fitLayoutLabel(label: string, w: number, h: number): string {
  const clean = label.replace(/\s+/g, ' ').trim() || 'Part';
  const vertical = h > w && w <= 1;
  const length = vertical ? h : w;
  const thickness = vertical ? w : h;
  const max = Math.max(3, Math.floor(length * 6 * (thickness >= 2 ? 1.2 : 1)));
  return clean.length > max ? `${clean.slice(0, Math.max(1, max - 1))}…` : clean;
}

function renderLayoutPart(p: WiringLayoutPart): string {
  const esc = escapeHtml;
  const x = p.x + 0.07;
  const y = p.y + 0.07;
  const w = Math.max(0.2, p.w - 0.14);
  const h = Math.max(0.2, p.h - 0.14);
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  const small = p.w === 1 && p.h === 1;
  const labelSize = small ? 0.19 : p.w >= 4 ? 0.3 : 0.25;
  const hasTopBadge = Boolean(p.role || p.port !== null);
  const vertical = h > w && p.w <= 1 && p.h >= 3;
  const labelY = small ? p.y + p.h - 0.12 : vertical ? cy + 0.04 : cy + (hasTopBadge ? 0.14 : 0.04);
  const labelTransform = vertical ? ` transform="rotate(-90 ${cx.toFixed(2)} ${cy.toFixed(2)})"` : '';
  const shapes: string[] = [
    `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" rx="0.16" fill="${p.color}" fill-opacity="0.24" stroke="${p.color}" stroke-width="0.07" />`,
  ];
  // A corner dot marks a part that is turned, so rotation is visible as well as measured.
  if (p.rotation !== 0) {
    shapes.push(
      `<circle class="layout-rot" cx="${(p.x + 0.22).toFixed(2)}" cy="${(p.y + p.h - 0.22).toFixed(2)}" r="0.07" fill="${p.color}" />`,
    );
  }
  if (p.role) {
    shapes.push(
      `<text class="layout-role" x="${(p.x + 0.14).toFixed(2)}" y="${(p.y + 0.36).toFixed(2)}" font-size="0.22" font-weight="800">${esc(p.role)}</text>`,
    );
  }
  if (p.port !== null) {
    shapes.push(
      `<text class="layout-port" x="${(p.x + p.w - 0.14).toFixed(2)}" y="${(p.y + 0.36).toFixed(2)}" text-anchor="end" font-size="0.22" font-weight="800">P${p.port}</text>`,
    );
  }
  if (p.wireLabel) {
    shapes.push(
      `<text class="layout-wire" x="${(p.x + p.w - 0.14).toFixed(2)}" y="${(p.y + p.h - 0.16).toFixed(2)}" text-anchor="end" font-size="0.2" font-weight="700">${esc(p.wireLabel)}</text>`,
    );
  }
  shapes.push(
    `<text class="layout-label" x="${cx}" y="${labelY.toFixed(2)}" text-anchor="middle" font-size="${labelSize}"${labelTransform}>${esc(fitLayoutLabel(p.label, p.w, p.h))}</text>`,
  );
  const titleBits = [p.label, `${p.w}×${p.h} cells`, `rotation ${p.rotation}°`];
  if (p.port !== null) titleBits.push(`Brain port ${p.port}`);
  if (p.roleLabel) titleBits.push(p.roleLabel);
  if (p.wireLabel) titleBits.push(`3-wire ${p.wireLabel.replace(/^3W\s*/, '')}`);
  return `<g class="layout-part" data-part-id="${esc(p.partId)}" data-x="${p.x}" data-y="${p.y}" data-w="${p.w}" data-h="${p.h}" data-rotation="${p.rotation}"><title>${esc(titleBits.join(' · '))}</title>${shapes.join('')}</g>`;
}

/** Inline robot picture for the design sheet. It uses only inline SVG, so it prints offline. */
export function renderRobotLayoutSvg(sheet: WiringSheet): string {
  const esc = escapeHtml;
  const grid: string[] = [];
  for (let x = 0; x <= COLS; x += 1) {
    grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="${ROWS}" />`);
  }
  for (let y = 0; y <= ROWS; y += 1) {
    grid.push(`<line x1="0" y1="${y}" x2="${COLS}" y2="${y}" />`);
  }
  const parts = sheet.layout.map(renderLayoutPart).join('');
  const empty =
    sheet.layout.length === 0
      ? `<text class="layout-empty-text" x="${COLS / 2}" y="${ROWS / 2}" text-anchor="middle">No parts placed yet</text>`
      : '';
  const label = `Robot layout: ${sheet.robotName}. ${countText(sheet.layout.length, 'placed part')}.`;
  return `<svg class="layout-svg" viewBox="-0.25 -0.25 ${COLS + 0.5} ${ROWS + 0.5}" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">
        <rect class="layout-bg" x="0" y="0" width="${COLS}" height="${ROWS}" rx="0.2" />
        <g class="layout-grid">${grid.join('')}</g>
        ${parts}${empty}
      </svg>`;
}

function renderLayoutLegend(layout: WiringLayoutPart[]): string {
  const seen = new Map<string, string>();
  for (const p of layout) {
    if (!seen.has(p.categoryLabel)) seen.set(p.categoryLabel, p.color);
  }
  return [...seen.entries()]
    .map(
      ([label, color]) =>
        `<span class="legend-item"><span class="legend-swatch" style="background:${color}"></span>${escapeHtml(label)}</span>`,
    )
    .join('');
}

function renderBuildList(items: WiringBuildItem[], total: number): string {
  const esc = escapeHtml;
  if (items.length === 0) {
    return '<p class="empty">No parts placed yet. Add parts in the Builder, then print a new sheet.</p>';
  }
  const rows = items
    .map(
      (item) => `<tr>
          <td><strong>${esc(item.partName)}</strong></td>
          <td>${esc(item.categoryLabel)}</td>
          <td>${esc(item.kit)}</td>
          <td class="qty">${item.quantity}</td>
          <td>${item.labels.map(esc).join(', ')}</td>
        </tr>`,
    )
    .join('');
  return `<table class="build-table">
        <thead><tr><th>Part</th><th>Type</th><th>Kit</th><th class="qty">Qty</th><th>Placed as</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td colspan="3">Total count</td><td class="qty">${total}</td><td>${countText(items.length, 'part type')}</td></tr></tfoot>
      </table>`;
}

const SHEET_CSS = `
    @page { margin: 14mm; }
    * { box-sizing: border-box; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      margin: 0;
      background: #fff;
      color: #111827;
      font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 13px;
      line-height: 1.45;
    }
    .toolbar {
      max-width: 920px;
      margin: 16px auto 0;
      padding: 0 24px;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .print-btn {
      padding: 10px 18px;
      border: 0;
      border-radius: 8px;
      background: #111827;
      color: #fff;
      font: inherit;
      font-weight: 700;
      cursor: pointer;
    }
    .print-btn:hover { background: #1f2937; }
    .toolbar-note { color: #4b5563; font-size: 12px; }
    .sheet { max-width: 920px; margin: 0 auto; padding: 24px; }
    .sheet-head {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      justify-content: space-between;
      gap: 12px;
      border-bottom: 2px solid #111827;
      padding-bottom: 12px;
    }
    .eyebrow {
      margin: 0 0 3px;
      color: #1d4ed8;
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.09em;
      text-transform: uppercase;
    }
    h1 { margin: 0; font-size: 26px; line-height: 1.15; overflow-wrap: anywhere; }
    .subtle { margin: 4px 0 0; color: #4b5563; font-size: 13px; }
    .head-meta { color: #374151; font-size: 12px; text-align: right; }
    .badge {
      display: inline-block;
      margin-bottom: 5px;
      padding: 3px 9px;
      border: 1px solid #1d4ed8;
      border-radius: 999px;
      color: #1d4ed8;
      font-weight: 700;
    }
    .summary {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      margin-top: 14px;
    }
    .summary div {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 7px 9px;
      background: #f8fafc;
    }
    .summary span { display: block; color: #4b5563; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.04em; }
    .summary strong { display: block; margin-top: 2px; font-size: 13px; overflow-wrap: anywhere; }
    .section { margin-top: 20px; }
    .section h2 { margin: 0 0 8px; font-size: 16px; }
    .hint { margin: 8px 0 0; color: #4b5563; font-size: 11.5px; }
    .port-grid { display: grid; gap: 6px; margin-top: 10px; }
    .ports-v5 { grid-template-columns: repeat(7, minmax(0, 1fr)); }
    .ports-iq { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .port {
      min-height: 42px;
      padding: 5px 6px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      background: #fff;
      font-size: 11px;
    }
    .port.used { border-color: #1d4ed8; background: #eff6ff; }
    .port-num { display: block; color: #1d4ed8; font-size: 12px; font-weight: 800; }
    .port-part { display: block; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
    th, td { padding: 6px 8px; border: 1px solid #cbd5e1; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; letter-spacing: 0.03em; }
    .port-cell { white-space: nowrap; font-weight: 700; }
    .empty { margin: 0; color: #4b5563; font-style: italic; }
    td.empty { text-align: center; }
    .check-list, .test-steps { margin: 8px 0 0; padding-left: 20px; }
    .check-list { list-style: none; padding-left: 0; }
    .check {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      margin-top: 6px;
      padding: 7px 9px;
      border-left: 4px solid #d97706;
      background: #fffbeb;
      break-inside: avoid;
    }
    .check.error { border-left-color: #b91c1c; background: #fef2f2; }
    .check-level { flex: none; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; }
    .check p { margin: 2px 0 0; color: #374151; font-size: 12px; }
    .test-steps li { margin-top: 10px; break-inside: avoid; }
    .test-steps li > p { margin: 2px 0 0; color: #374151; }
    .test-steps li > ul { margin: 5px 0 0; padding-left: 18px; }
    .test-steps li > ul li { margin-top: 3px; }
    .sheet-foot { margin-top: 22px; padding-top: 10px; border-top: 1px solid #cbd5e1; color: #4b5563; font-size: 11px; }
    .layout-wrap { max-width: 720px; }
    .layout-svg {
      display: block;
      width: 100%;
      max-width: 720px;
      height: auto;
      margin-top: 10px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      background: #f8fafc;
    }
    .layout-bg { fill: #ffffff; }
    .layout-grid line { stroke: #e2e8f0; stroke-width: 0.025; }
    .layout-label { fill: #111827; font-weight: 700; font-family: inherit; }
    .layout-role { fill: #1d4ed8; }
    .layout-port { fill: #b91c1c; }
    .layout-wire { fill: #6d28d9; }
    .layout-empty-text { fill: #64748b; font-size: 0.5px; font-weight: 600; }
    .layout-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 9px; font-size: 11.5px; color: #374151; }
    .legend-item { display: inline-flex; align-items: center; gap: 5px; }
    .legend-swatch { display: inline-block; width: 13px; height: 13px; border-radius: 3px; border: 1px solid #94a3b8; }
    .layout-badges { margin: 6px 0 0; color: #4b5563; font-size: 11.5px; }
    .build-table { table-layout: auto; }
    .build-table th.qty, .build-table td.qty { width: 52px; text-align: right; white-space: nowrap; }
    .build-table tfoot td { background: #f8fafc; font-weight: 700; }
    @media (max-width: 560px) {
      .summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media print {
      .no-print { display: none !important; }
      .sheet { max-width: none; padding: 0; }
      .section, .port-grid, table, .check, .test-steps li, .layout-wrap { break-inside: avoid; }
      h2 { break-after: avoid; }
      .layout-svg { max-width: 620px; }
    }
  `;

/** Build a complete, self-contained HTML page for the printable wiring sheet. */
export function renderWiringSheetHtml(robot: Robot): string {
  const sheet = buildWiringSheet(robot);
  const esc = escapeHtml;

  const labelsByPort = new Map<number, string[]>();
  for (const row of sheet.ports) {
    if (row.port === null) continue;
    const list = labelsByPort.get(row.port) ?? [];
    list.push(row.label);
    labelsByPort.set(row.port, list);
  }
  const portCells = Array.from({ length: sheet.maxPorts }, (_, i) => i + 1)
    .map((n) => {
      const labels = labelsByPort.get(n) ?? [];
      const used = labels.length > 0;
      return `<div class="port${used ? ' used' : ''}"><span class="port-num">${n}</span><span class="port-part">${
        used ? labels.map(esc).join(', ') : 'Free'
      }</span></div>`;
    })
    .join('');

  const portRows =
    sheet.ports
      .map(
        (row) => `<tr>
          <td class="port-cell">${row.port === null ? 'Not connected' : `Port ${row.port}`}</td>
          <td><strong>${esc(row.label)}</strong></td>
          <td>${esc(row.partName)}</td>
          <td>${row.role ? esc(row.role) : '—'}</td>
        </tr>`,
      )
      .join('') || '<tr><td colspan="4" class="empty">No motors or sensors use Brain ports yet.</td></tr>';

  const hasBumper = sheet.otherParts.some((part) => part.partName === 'Bumper Switch');
  const bumperNote = !hasBumper
    ? ''
    : sheet.platform === 'v5'
      ? '<p class="hint">Bumper Switch: plug it into its V5 3-wire port and check that port in the Devices window.</p>'
      : '<p class="hint">Bumper Switch: the built-in code supports it on V5 only.</p>';
  const otherSection =
    sheet.otherParts.length > 0
      ? `<section class="section">
          <h2>Other parts on the robot</h2>
          <table>
            <thead><tr><th>Part name</th><th>Part type</th><th>Group</th><th>3-wire port</th></tr></thead>
            <tbody>
              ${sheet.otherParts
                .map(
                  (part) =>
                    `<tr><td><strong>${esc(part.label)}</strong></td><td>${esc(part.partName)}</td><td>${esc(
                      part.typeLabel,
                    )}</td><td>${esc(part.wireLabel || '—')}</td></tr>`,
                )
                .join('')}
            </tbody>
          </table>
          ${bumperNote}
        </section>`
      : '';

  const checksHtml =
    sheet.checks.length > 0
      ? `<ul class="check-list">${sheet.checks
          .map(
            (item) => `<li class="check ${item.level}">
              <span class="check-level">${item.level === 'error' ? 'Error' : 'Warning'}</span>
              <div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div>
            </li>`,
          )
          .join('')}</ul>`
      : `<p class="empty">${
          sheet.counts.parts > 0
            ? 'No problems found. Parts, ports, power, and motor roles look good.'
            : 'No parts yet.'
        }</p>`;

  const stepsHtml = sheet.steps
    .map(
      (step) => `<li>
        <strong>${esc(step.title)}</strong>
        <p>${esc(step.detail)}</p>
        ${
          step.items.length > 0
            ? `<ul>${step.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>`
            : ''
        }
      </li>`,
    )
    .join('');

  const countsLine = `${countText(sheet.counts.parts, 'part')} · ${countText(
    sheet.counts.motors,
    'motor',
  )} · ${countText(sheet.counts.sensors, 'sensor')}`;
  const robotPicture = renderRobotLayoutSvg(sheet);
  const legend = renderLayoutLegend(sheet.layout);
  const buildTable = renderBuildList(sheet.buildList, sheet.counts.parts);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Design sheet and build list - ${esc(sheet.robotName)}</title>
  <style>${SHEET_CSS}</style>
</head>
<body>
  <div class="toolbar no-print">
    <button type="button" class="print-btn" onclick="window.print()">Print or save as PDF</button>
    <span class="toolbar-note">Use the print dialog to print this sheet or save it as a PDF.</span>
  </div>
  <main class="sheet" id="wiring-sheet">
    <header class="sheet-head">
      <div>
        <p class="eyebrow">VEX robot design sheet</p>
        <h1>${esc(sheet.robotName)}</h1>
        <p class="subtle">Robot picture, build list, wiring map, and first-test steps</p>
      </div>
      <div class="head-meta">
        <span class="badge">${esc(sheet.platformLabel)}</span>
        <div>${countsLine}</div>
      </div>
    </header>

    <section class="summary" aria-label="Robot setup">
      <div><span>Brain ports</span><strong>${sheet.maxPorts}</strong></div>
      <div><span>Wheel size</span><strong>${esc(formatHardwareNumber(sheet.drive.wheelSize))} mm</strong></div>
      <div><span>Track width</span><strong>${esc(formatHardwareNumber(sheet.drive.trackWidth))} mm</strong></div>
      <div><span>Gear ratio</span><strong>${esc(formatHardwareNumber(sheet.drive.gearRatio))} ×</strong></div>
      <div><span>Motor cartridge</span><strong>${esc(sheet.drive.cartridge)}</strong></div>
      <div><span>Reversed motors</span><strong>${esc(sheet.drive.reversed)}</strong></div>
    </section>

    <section class="section">
      <h2>Robot layout</h2>
      <p class="hint">Top view of the 16 × 12 build grid. Each box shows the part's grid position and size, with its label. Rotated parts have a corner dot.</p>
      <div class="layout-wrap">
        ${robotPicture}
        ${legend ? `<div class="layout-legend" aria-label="Part type colors">${legend}</div>` : ''}
        <p class="layout-badges">Badges: <strong>P</strong> = Brain port · <strong>L</strong> = left drive · <strong>R</strong> = right drive · <strong>ARM</strong> = arm / lift · <strong>IN</strong> = intake / roller · <strong>—</strong> = unused · <strong>3W</strong> = 3-wire port</p>
      </div>
    </section>

    <section class="section">
      <h2>Build list</h2>
      <p class="hint">All parts placed on the robot, grouped by part.</p>
      ${buildTable}
    </section>

    <section class="section">
      <h2>Brain port map</h2>
      <p class="hint">Plug each part into the Brain port shown. Free ports stay empty.</p>
      <div class="port-grid ports-${sheet.platform}">${portCells}</div>
    </section>

    <section class="section">
      <h2>Parts and ports</h2>
      <table>
        <thead><tr><th>Brain port</th><th>Part name</th><th>Part type</th><th>Role / use</th></tr></thead>
        <tbody>${portRows}</tbody>
      </table>
      <p class="hint">Free Brain ports: ${esc(formatPortList(sheet.freePorts))}</p>
    </section>

    ${otherSection}

    <section class="section">
      <h2>Robot check</h2>
      ${checksHtml}
    </section>

    <section class="section">
      <h2>First test steps</h2>
      <ol class="test-steps">${stepsHtml}</ol>
    </section>

    <p class="sheet-foot">Printed from the Builder parts, ports, and hardware settings. The robot picture uses the 16 × 12 build grid. Check each plug before you power on the robot.</p>
  </main>
</body>
</html>`;
}

/** Open a print-ready wiring sheet in a new tab. Returns false when the browser blocks the tab. */
export function openWiringSheet(robot: Robot): boolean {
  const blob = new Blob([renderWiringSheetHtml(robot)], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    URL.revokeObjectURL(url);
    return false;
  }
  // The sheet must not get a handle back to the app window.
  try {
    win.opener = null;
  } catch {
    // Some browsers block this change; the sheet is still our own local page.
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
