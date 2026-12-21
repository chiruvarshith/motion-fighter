import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '@/game/config';
import { BootScene } from '@/game/scenes/BootScene';
import { TrainingScene } from '@/game/scenes/TrainingScene';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: '#0b0b10',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  fps: { target: 60 },
  scene: [BootScene, TrainingScene],
});

game.events.once('ready', () => {
  document.body.dataset['gameReady'] = 'true';
});
