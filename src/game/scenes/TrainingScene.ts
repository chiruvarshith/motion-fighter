/**
 * Training arena. Left: a front copy of you, straight from the camera (shows tracking
 * quality). Centre: your side-view fighter, which follows your crouch, hops, lean and hand
 * height and performs authored moves when one is recognised, against a dummy.
 * Keyboard works too.
 */
import Phaser from 'phaser';
import { FixedStep } from '@/core/sim/fixedStep';
import {
  createTraining,
  stepTraining,
  type TickInput,
  type TrainingEvent,
  type TrainingState,
} from '@/core/combat/training';
import { GAME_HEIGHT, GAME_WIDTH } from '@/game/config';
import { KeyboardInput, mergeInputs } from '@/input/keyboard';
import { MotionInput } from '@/input/motion';
import { FLOOR_Y, toScreen } from '@/render/arenaView';
import { DummyView, FighterView } from '@/render/fighterView';
import { FrontCopyView } from '@/render/frontCopyView';
import { drawOverlay } from '@/lab/overlay';
import { TrainingOverlay } from '@/ui/trainingOverlay';

const FONT = 'system-ui, -apple-system, sans-serif';

export class TrainingScene extends Phaser.Scene {
  static readonly KEY = 'training';

  private state: TrainingState = createTraining();
  private readonly clock = new FixedStep();
  private hitStop = 0;
  private pending: TickInput['actions'][number][] = [];
  private motion!: MotionInput;
  private keyboard!: KeyboardInput;
  private fighter!: FighterView;
  private front!: FrontCopyView;
  private dummy!: DummyView;
  private overlay!: TrainingOverlay;
  private hud!: Phaser.GameObjects.Text;
  private feed!: Phaser.GameObjects.Text;
  private moveBar!: Phaser.GameObjects.Graphics;
  private moveLabel!: Phaser.GameObjects.Text;
  private fx!: Phaser.GameObjects.Graphics;
  private sparks: { x: number; y: number; age: number; big: boolean }[] = [];

  constructor() {
    super(TrainingScene.KEY);
  }

  create(): void {
    this.state = createTraining();
    this.drawBackdrop();
    this.dummy = new DummyView(this);
    this.fighter = new FighterView(this);
    this.fx = this.add.graphics().setDepth(20);

    this.hud = this.add
      .text(24, 20, '', { fontFamily: FONT, fontSize: '18px', color: '#c9c6d2' })
      .setDepth(30);
    this.feed = this.add
      .text(24, GAME_HEIGHT - 24, '', {
        fontFamily: FONT,
        fontSize: '18px',
        color: '#ecebf2',
        lineSpacing: 4,
      })
      .setOrigin(0, 1)
      .setDepth(30);
    this.add
      .text(
        GAME_WIDTH - 24,
        GAME_HEIGHT - 24,
        'Keyboard: A/D walk · J/K punch · U/I kick (Shift = high) · Space block · C set standing spot',
        { fontFamily: FONT, fontSize: '14px', color: '#6f6c78' },
      )
      .setOrigin(1, 1)
      .setDepth(30);
    this.moveBar = this.add.graphics().setDepth(30);
    this.moveLabel = this.add
      .text(GAME_WIDTH / 2, 64, '', { fontFamily: FONT, fontSize: '16px', color: '#ecebf2' })
      .setOrigin(0.5, 0)
      .setDepth(30);

    this.motion = new MotionInput();
    this.front = new FrontCopyView(this, { x: 24, y: 64, w: 230, h: 300 });
    this.motion.onDetection = (d) => {
      if (d.type === 'punch-3d' && d.side !== 'both')
        this.front.flashHand(d.side, performance.now());
      this.overlay.teach.addDetection(d);
    };
    this.keyboard = new KeyboardInput();
    this.overlay = new TrainingOverlay(this.motion);
    this.input.keyboard?.on('keydown-C', () => this.motion.recenter());

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.keyboard.dispose();
      this.motion.stop();
      this.overlay.destroy();
    });
    // Read-only handle for browser tests and console debugging.
    Object.assign(window, { mfDebug: { training: () => this.state, motion: () => this.motion } });
    this.game.events.emit('ready');
  }

  override update(_time: number, delta: number): void {
    const input = mergeInputs(this.motion.poll(), this.keyboard.poll());
    this.pending.push(...input.actions);

    const { ticks } = this.clock.advance(delta);
    for (let i = 0; i < ticks; i++) {
      if (this.hitStop > 0) {
        this.hitStop--;
        continue;
      }
      const events = stepTraining(this.state, { ...input, actions: this.pending });
      this.pending = [];
      this.handleEvents(events);
    }

    this.fighter.update(this.state.fighter, this.motion.posture, delta);
    this.front.aspect = this.motion.postureReader.aspect;
    this.front.update(
      this.motion.status.phase === 'tracking' ? (this.motion.latest?.pose ?? null) : undefined,
      delta,
      performance.now(),
    );
    this.dummy.update(this.state.dummy, delta);
    this.drawEffects(delta);
    this.drawMovement();
    this.updateHud();
    this.overlay.update(performance.now());
    this.overlay.drawSkeleton((ctx) => drawOverlay(ctx, this.motion.latest, { limbs: new Set() }));
  }

  private handleEvents(events: TrainingEvent[]): void {
    for (const e of events) {
      if (e.type !== 'hit') continue;
      const kick = e.move.startsWith('kick');
      this.hitStop = kick ? 6 : 4;
      this.cameras.main.shake(kick ? 120 : 80, kick ? 0.006 : 0.004);
      const rig = this.fighter.rig;
      const side = e.move.endsWith('left') ? 'L' : 'R';
      const point = rig ? (kick ? rig[`foot${side}`] : rig[`fist${side}`]) : null;
      if (point) this.sparks.push({ x: point.x, y: point.y, age: 0, big: kick });
      this.floatText(`-${e.damage}`, this.state.dummy.x, 1.6, '#fbbf24');
      if (e.ko) this.floatText('K.O.!', this.state.dummy.x, 2.1, '#f97316', 48);
    }
  }

  private floatText(text: string, x: number, y: number, color: string, size = 28): void {
    const p = toScreen(x, y);
    const t = this.add
      .text(p.x, p.y, text, { fontFamily: FONT, fontSize: `${size}px`, fontStyle: 'bold', color })
      .setOrigin(0.5)
      .setDepth(40);
    this.tweens.add({
      targets: t,
      y: p.y - 50,
      alpha: 0,
      duration: 700,
      onComplete: () => t.destroy(),
    });
  }

  private drawEffects(delta: number): void {
    const g = this.fx;
    g.clear();
    this.sparks = this.sparks.filter((s) => (s.age += delta) < 220);
    for (const s of this.sparks) {
      const p = toScreen(s.x, s.y);
      const k = s.age / 220;
      const r = (s.big ? 70 : 50) * (0.4 + k);
      g.lineStyle(4 * (1 - k) + 1, 0xfff3c4, 1 - k);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.3;
        g.lineBetween(
          p.x + Math.cos(a) * r * 0.35,
          p.y + Math.sin(a) * r * 0.35,
          p.x + Math.cos(a) * r,
          p.y + Math.sin(a) * r,
        );
      }
      g.fillStyle(0xffffff, 0.8 * (1 - k));
      g.fillCircle(p.x, p.y, 14 * (1 - k));
    }
  }

  private drawMovement(): void {
    const g = this.moveBar;
    g.clear();
    if (this.motion.status.phase !== 'tracking') {
      this.moveLabel.setText('');
      return;
    }
    const m = this.motion.recognizer.movement;
    const t = this.motion.recognizer.thresholds.movement;
    const w = 360;
    const x0 = GAME_WIDTH / 2 - w / 2;
    const y = 44;
    const toX = (v: number): number =>
      x0 + w / 2 + (Math.max(-1.5, Math.min(1.5, v)) / 1.5) * (w / 2);
    g.fillStyle(0x15151d, 0.85);
    g.fillRoundedRect(x0, y, w, 14, 7);
    g.fillStyle(0xffffff, 0.08);
    g.fillRect(toX(-t.deadZone), y, toX(t.deadZone) - toX(-t.deadZone), 14);
    g.fillStyle(m.current === 'stand' ? 0xecebf2 : 0xf97316, 1);
    g.fillCircle(toX(m.offset), y + 7, 9);
    this.moveLabel.setText(
      !m.hasCenter
        ? 'finding your standing spot…'
        : m.current === 'forward'
          ? 'walking forward →'
          : m.current === 'back'
            ? '← walking back'
            : 'step sideways to walk · C = set standing spot',
    );
  }

  private updateHud(): void {
    const s = this.motion.status;
    const tracking =
      s.phase === 'tracking'
        ? `Tracking ${this.motion.trackingFps.toFixed(0)} fps · body seen ${(this.motion.bodySeen * 100).toFixed(0)}%`
        : s.message;
    this.hud.setText(`TRAINING · ${tracking}`);
    const now = performance.now();
    this.feed.setText(
      this.motion.log
        .filter((l) => now - l.at < 6000)
        .slice(0, 5)
        .map((l) => (l.miss ? `✗ ${l.label}` : `${l.label}  ·  ${l.latencyMs.toFixed(0)} ms`))
        .reverse()
        .join('\n'),
    );
  }

  private drawBackdrop(): void {
    const g = this.add.graphics().setDepth(0);
    g.fillGradientStyle(0x1b1830, 0x1b1830, 0x0b0b10, 0x0b0b10, 1);
    g.fillRect(0, 0, GAME_WIDTH, FLOOR_Y);
    // Distant shapes (placeholder arena until M6 art).
    g.fillStyle(0x221f38, 1);
    for (let i = 0; i < 9; i++) {
      const x = i * 160 - 40;
      const h = 120 + ((i * 53) % 90);
      g.fillRect(x, FLOOR_Y - h, 110, h);
    }
    g.fillStyle(0x15131f, 1);
    g.fillRect(0, FLOOR_Y, GAME_WIDTH, GAME_HEIGHT - FLOOR_Y);
    g.lineStyle(2, 0x3a3550, 1);
    g.lineBetween(0, FLOOR_Y, GAME_WIDTH, FLOOR_Y);
  }
}
