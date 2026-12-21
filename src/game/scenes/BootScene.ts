import Phaser from 'phaser';
import { SIM_HZ } from '@/core/sim/fixedStep';
import { GAME_HEIGHT, GAME_WIDTH } from '@/game/config';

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
      .text(cx, cy + 30, `M1 tracking spike · sim ${SIM_HZ} Hz · v${__APP_VERSION__}`, {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '20px',
        color: '#8a8794',
      })
      .setOrigin(0.5);

    const lab = this.add
      .text(cx, cy + 110, 'Open the Tracking Lab →', {
        fontFamily: 'system-ui, sans-serif',
        fontSize: '26px',
        color: '#f97316',
      })
      .setOrigin(0.5)
      .setInteractive({ useHandCursor: true });
    lab.on('pointerover', () => lab.setColor('#fdba74'));
    lab.on('pointerout', () => lab.setColor('#f97316'));
    lab.on('pointerup', () => window.location.assign(`${import.meta.env.BASE_URL}lab.html`));

    // Exposed for the Playwright smoke test.
    this.game.events.emit('ready');
  }
}
