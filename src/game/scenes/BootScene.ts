import Phaser from 'phaser';
import { SIM_HZ } from '@/core/sim/fixedStep';
import { GAME_HEIGHT, GAME_WIDTH } from '@/game/config';
import { TrainingScene } from './TrainingScene';

/** M0 placeholder scene: proves Phaser, aliases and the core module are wired up. */
export class BootScene extends Phaser.Scene {
  static readonly KEY = 'boot';

  constructor() {
    super(BootScene.KEY);
  }

  create(): void {
    const cx = GAME_WIDTH / 2;
    const cy = GAME_HEIGHT / 2;

    this.add
      .text(cx, cy - 40, 'MOTION FIGHTER', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '72px',
        fontStyle: 'bold',
        color: '#f4f1ea',
      })
      .setOrigin(0.5);

    this.add
      .text(cx, cy + 30, `training prototype · sim ${SIM_HZ} Hz · v${__APP_VERSION__}`, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '20px',
        color: '#8a8794',
      })
      .setOrigin(0.5);

    const button = (y: number, label: string, color: string, onClick: () => void): void => {
      const t = this.add
        .text(cx, y, label, { fontFamily: 'system-ui, sans-serif', fontSize: '28px', color })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      t.on('pointerover', () => t.setAlpha(0.75));
      t.on('pointerout', () => t.setAlpha(1));
      t.on('pointerup', onClick);
    };
    button(cy + 110, '▶  Start training', '#f97316', () => this.scene.start(TrainingScene.KEY));
    button(cy + 160, 'Tracking Lab (diagnostics) →', '#8a8794', () =>
      window.location.assign(`${import.meta.env.BASE_URL}lab.html`),
    );
    // Other experiences in the same app (plan §1, D15). Not built yet.
    this.add
      .text(cx, cy + 215, 'Sign Translator · coming later', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '20px',
        color: '#4a4856',
      })
      .setOrigin(0.5);

    // Exposed for the Playwright smoke test.
    this.game.events.emit('ready');
  }
}
