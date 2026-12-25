import { useEffect, useId, useState } from 'react';
import type { MotorCartridge, Robot, RobotHardware } from '../types';
import { robotPlatform } from '../codegen';
import {
  CARTRIDGE_OPTIONS,
  HARDWARE_LIMITS,
  MOTOR_CARTRIDGES,
  REVERSE_ROLES,
  defaultHardware,
  drivePreview,
  formatHardwareNumber,
  resolveHardware,
} from '../hardware';

interface Props {
  robot: Robot;
  onHardware: (patch: Partial<RobotHardware>, mergeKey: string) => void;
}

interface NumberFieldProps {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  hint: string;
  onCommit: (value: number) => void;
}

/** Number input that keeps a local draft and commits on blur or Enter. */
function HardwareNumberField({ label, value, unit, min, max, step, hint, onCommit }: NumberFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit() {
    const n = Number(draft);
    if (draft.trim() === '' || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  }

  return (
    <div className="field hardware-field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="hardware-input-row">
        <input
          id={id}
          aria-describedby={hintId}
          className="text-input hardware-input"
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              setDraft(String(value));
              e.currentTarget.blur();
            }
          }}
        />
        <span className="hardware-unit">{unit}</span>
      </div>
      <span className="field-hint" id={hintId}>
        {hint}
      </span>
    </div>
  );
}

/** Per-robot drive hardware settings shown in the Builder robot summary. */
export function HardwareSettings({ robot, onHardware }: Props) {
  const cartridgeId = useId();
  const cartridgeHintId = `${cartridgeId}-hint`;
  const platform = robotPlatform(robot);
  const iq = platform === 'iq';
  const hardware = resolveHardware(robot.hardware, platform);
  const preview = drivePreview(hardware, platform);
  const atDefaults = JSON.stringify(hardware) === JSON.stringify(defaultHardware(platform));

  return (
    <section className="hardware-box" aria-label="Hardware settings">
      <div className="hardware-head">
        <h3>Hardware settings</h3>
        <button
          type="button"
          className="link-btn hardware-reset"
          onClick={() => onHardware(defaultHardware(platform), 'hardware:reset')}
          disabled={atDefaults}
        >
          Reset defaults
        </button>
      </div>
      <p className="hardware-intro">Used by generated code, path planner code, and the dry run for this robot.</p>

      <section className="hardware-preview" aria-label="Drive preview">
        <div className="hardware-preview-head">
          <h4>Drive preview</h4>
          <span className="hardware-preview-note">Estimate at full throttle, no load</span>
        </div>
        <div className="hardware-preview-grid">
          <div className="hardware-preview-stat">
            <span className="hardware-preview-label">Top speed</span>
            <strong>{formatHardwareNumber(preview.topSpeedMs)} m/s</strong>
            <span className="hardware-preview-sub">{formatHardwareNumber(preview.topSpeedMph)} mph</span>
          </div>
          <div className="hardware-preview-stat">
            <span className="hardware-preview-label">Turn rate</span>
            <strong>{formatHardwareNumber(preview.spinDegPerSec)}°/s</strong>
            <span className="hardware-preview-sub">{formatHardwareNumber(preview.fullTurnSec)} s per full turn</span>
          </div>
        </div>
        {preview.warnings.length > 0 && (
          <ul className="hardware-preview-warnings" aria-label="Drive preview warnings">
            {preview.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </section>

      <HardwareNumberField
        label="Wheel size"
        value={hardware.wheelSize}
        unit="mm around"
        min={HARDWARE_LIMITS.wheelSize.min}
        max={HARDWARE_LIMITS.wheelSize.max}
        step={0.01}
        hint="Distance one wheel turn rolls. A 4 in wheel is 319.19 mm; an IQ wheel is 200 mm."
        onCommit={(value) => onHardware({ wheelSize: value }, 'hardware:wheelSize')}
      />

      <HardwareNumberField
        label="Track width"
        value={hardware.trackWidth}
        unit="mm"
        min={HARDWARE_LIMITS.trackWidth.min}
        max={HARDWARE_LIMITS.trackWidth.max}
        step={1}
        hint="Center-to-center distance between the left and right drive wheels."
        onCommit={(value) => onHardware({ trackWidth: value }, 'hardware:trackWidth')}
      />

      <HardwareNumberField
        label="Gear ratio"
        value={hardware.gearRatio}
        unit="×"
        min={HARDWARE_LIMITS.gearRatio.min}
        max={HARDWARE_LIMITS.gearRatio.max}
        step={0.05}
        hint="Motor turns per wheel turn from external gearing. 1 = direct drive."
        onCommit={(value) => onHardware({ gearRatio: value }, 'hardware:gearRatio')}
      />

      <div className="field hardware-field">
        <label className="field-label" htmlFor={cartridgeId}>
          Motor cartridge
        </label>
        <select
          id={cartridgeId}
          aria-describedby={cartridgeHintId}
          className="select-input"
          value={hardware.cartridge}
          disabled={iq}
          onChange={(e) => onHardware({ cartridge: e.target.value as MotorCartridge }, 'hardware:cartridge')}
        >
          {CARTRIDGE_OPTIONS.map((id) => (
            <option key={id} value={id}>
              {MOTOR_CARTRIDGES[id].label}
            </option>
          ))}
        </select>
        <span className="field-hint" id={cartridgeHintId}>
          {iq
            ? 'V5 only. IQ Smart Motors use their own gear setting, so IQ code keeps 1.0.'
            : 'Used in every V5 Motor(...) line as GearSetting.'}
        </span>
      </div>

      <fieldset className="hardware-reverse">
        <legend className="field-label">Reversed motors</legend>
        <div className="hardware-checks">
          {REVERSE_ROLES.map(({ key, label }) => (
            <label key={key} className="hardware-check">
              <input
                type="checkbox"
                checked={hardware[key]}
                onChange={(e) => onHardware({ [key]: e.target.checked }, `hardware:${key}`)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <span className="field-hint">Sets the True/False flag in the Motor(...) line for that motor role.</span>
      </fieldset>
    </section>
  );
}
