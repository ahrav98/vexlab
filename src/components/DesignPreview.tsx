import type { CSSProperties } from 'react';
import type { DesignLayout } from '../design';
import { designMotorRoles } from '../design';
import { CATEGORY_META, COLS, ROWS, dims, getPart } from '../parts';
import { motorRoleLabel } from '../robotCheck';
import { PartArt } from './PartArt';

interface Props {
  layout: DesignLayout;
}

const ROLE_BADGE: Record<string, string> = {
  left: 'L',
  right: 'R',
  arm: 'ARM',
  intake: 'IN',
  unused: '—',
};

/** Read-only picture of a design layout on the 16 x 12 grid, with port and motor role badges. */
export function DesignPreview({ layout }: Props) {
  const roles = designMotorRoles(layout);

  return (
    <div className="design-preview">
      <div
        className="design-grid"
        role="group"
        aria-label={`Layout preview: ${layout.title}. ${layout.parts.length} parts on a 16 by 12 grid.`}
      >
        {layout.parts.map((p, i) => {
          const part = getPart(p.partId);
          if (!part) return null;
          const { w, h } = dims(part, p.rotation);
          const color = CATEGORY_META[part.category].color;
          const assignment = roles.get(i);
          const roleText = assignment ? ROLE_BADGE[assignment.role] ?? '' : '';
          const aria = `${p.label}${p.port ? `, port ${p.port}` : ''}${assignment ? `, ${motorRoleLabel(assignment.role)}` : ''}`;
          return (
            <div
              key={i}
              className="design-part"
              role="img"
              aria-label={aria}
              style={{
                left: `${(p.x / COLS) * 100}%`,
                top: `${(p.y / ROWS) * 100}%`,
                width: `${(w / COLS) * 100}%`,
                height: `${(h / ROWS) * 100}%`,
                ['--accent' as string]: color,
              } as CSSProperties}
            >
              <PartArt partId={part.id} rotation={p.rotation} />
              {p.port && <span className="design-port">P{p.port}</span>}
              {roleText && <span className={`design-role role-${assignment!.role}`}>{roleText}</span>}
            </div>
          );
        })}
      </div>
      <p className="design-legend">
        Badges: P = Brain port · L = left drive · R = right drive · ARM = arm · IN = intake · — = unused
      </p>
    </div>
  );
}
