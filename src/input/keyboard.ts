/**
 * Keyboard input (dev and fallback). Produces the same TickInput as motion control.
 *   A / ←  walk back        D / →  walk forward
 *   J  left punch            K  right punch
 *   U  left kick             I  right kick      (hold Shift: high kick)
 *   Space / L  hold to block
 */
import type { ActionCommand, TickInput } from '@/core/combat/training';

export class KeyboardInput {
  private readonly down = new Set<string>();
  private pending: ActionCommand[] = [];
  private readonly onDown = (e: KeyboardEvent): void => {
    if (e.repeat) return;
    const k = e.code;
    this.down.add(k);
    const high = e.shiftKey ? 'high' : 'low';
    if (k === 'KeyJ') this.pending.push({ type: 'punch', side: 'left' });
    else if (k === 'KeyK') this.pending.push({ type: 'punch', side: 'right' });
    else if (k === 'KeyU') this.pending.push({ type: 'kick', side: 'left', height: high });
    else if (k === 'KeyI') this.pending.push({ type: 'kick', side: 'right', height: high });
    if (k === 'Space') e.preventDefault();
  };
  private readonly onUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };
  private readonly onBlur = (): void => this.down.clear();

  constructor(private readonly target: Window = window) {
    target.addEventListener('keydown', this.onDown);
    target.addEventListener('keyup', this.onUp);
    target.addEventListener('blur', this.onBlur);
  }

  /** Current state plus the actions pressed since the last poll. */
  poll(): TickInput {
    const fwd = this.down.has('KeyD') || this.down.has('ArrowRight');
    const back = this.down.has('KeyA') || this.down.has('ArrowLeft');
    const actions = this.pending;
    this.pending = [];
    return {
      walk: fwd && !back ? 'forward' : back && !fwd ? 'back' : 'stand',
      blocking: this.down.has('Space') || this.down.has('KeyL'),
      actions,
    };
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onDown);
    this.target.removeEventListener('keyup', this.onUp);
    this.target.removeEventListener('blur', this.onBlur);
  }
}

/** Combines several sources: any walk wins over standing, block if any blocks, all actions. */
export function mergeInputs(...inputs: TickInput[]): TickInput {
  const walk = inputs.find((i) => i.walk !== 'stand')?.walk ?? 'stand';
  return {
    walk,
    blocking: inputs.some((i) => i.blocking),
    actions: inputs.flatMap((i) => i.actions),
  };
}
