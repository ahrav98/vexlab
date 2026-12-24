import { formatHardwareNumber } from './hardware';
import { buildWiringSheet, formatPortList } from './wiringSheet';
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
    @media (max-width: 560px) {
      .summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media print {
      .no-print { display: none !important; }
      .sheet { max-width: none; padding: 0; }
      .section, .port-grid, table, .check, .test-steps li { break-inside: avoid; }
      h2 { break-after: avoid; }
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
  const bumperNote =
    hasBumper && sheet.platform === 'v5'
      ? '<p class="hint">Bumper Switch: the Builder does not set its 3-wire port. Plug it into a V5 3-wire port and check that port in the Devices window.</p>'
      : hasBumper
        ? '<p class="hint">Bumper Switch: the Builder does not set its 3-wire port. The built-in code supports it on V5 only.</p>'
        : '';
  const otherSection =
    sheet.otherParts.length > 0
      ? `<section class="section">
          <h2>Other parts on the robot</h2>
          <table>
            <thead><tr><th>Part name</th><th>Part type</th><th>Group</th></tr></thead>
            <tbody>
              ${sheet.otherParts
                .map(
                  (part) =>
                    `<tr><td><strong>${esc(part.label)}</strong></td><td>${esc(part.partName)}</td><td>${esc(
                      part.typeLabel,
                    )}</td></tr>`,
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

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Wiring map - ${esc(sheet.robotName)}</title>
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
        <p class="eyebrow">VEX robot wiring sheet</p>
        <h1>${esc(sheet.robotName)}</h1>
        <p class="subtle">Wiring map and first-test steps</p>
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

    <p class="sheet-foot">Printed from the Builder parts, ports, and hardware settings. Check each plug before you power on the robot.</p>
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
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
