/**
 * DOM overlay for the training scene: the start panel (camera / keyboard) and a mirrored
 * camera thumbnail with the tracked skeleton, so you can compare yourself with the fighter.
 */
import type { MotionInput, MotionStatus } from '@/input/motion';
import { TeachOverlay } from './teachOverlay';
import './trainingOverlay.css';

export class TrainingOverlay {
  private readonly root: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly message: HTMLParagraphElement;
  private readonly pip: HTMLDivElement;
  private readonly teachButton: HTMLButtonElement;
  readonly teach: TeachOverlay;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  constructor(private readonly motion: MotionInput) {
    this.root = document.createElement('div');
    this.root.className = 'mf-overlay';

    this.panel = document.createElement('div');
    this.panel.className = 'mf-start';
    this.panel.innerHTML = `
      <h2>Training</h2>
      <p>Stand 2–3 m from the camera with your whole body in view, in your fighting stance.
      On the left, a copy of you shows exactly what the camera tracks. Your fighter follows your
      crouch, hops, lean and hands; recognised punches, kicks, blocks and steps become real moves.</p>
      <div class="mf-buttons">
        <button class="mf-primary" data-act="camera">Start camera</button>
        <button data-act="keyboard">Use keyboard only</button>
      </div>
      <p class="mf-msg"></p>
      <p class="mf-note">Your video stays on this device and is never uploaded.</p>`;
    this.message = this.panel.querySelector<HTMLParagraphElement>('.mf-msg')!;
    this.panel.querySelector('[data-act="camera"]')?.addEventListener('click', () => {
      void motion.start();
    });
    this.panel.querySelector('[data-act="keyboard"]')?.addEventListener('click', () => {
      this.panel.classList.add('mf-hidden');
    });

    this.pip = document.createElement('div');
    this.pip.className = 'mf-pip mf-hidden';
    motion.video.className = 'mf-pip-video';
    motion.video.muted = true;
    motion.video.playsInline = true;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'mf-pip-canvas';
    this.canvas.width = 640;
    this.canvas.height = 360;
    this.ctx = this.canvas.getContext('2d');
    const inner = document.createElement('div');
    inner.className = 'mf-pip-mirror';
    inner.append(motion.video, this.canvas);
    const toggle = document.createElement('button');
    toggle.className = 'mf-pip-toggle';
    toggle.textContent = 'hide video';
    toggle.addEventListener('click', () => {
      const hidden = motion.video.classList.toggle('mf-invisible');
      toggle.textContent = hidden ? 'show video' : 'hide video';
    });
    this.pip.append(inner, toggle);

    this.teachButton = document.createElement('button');
    this.teachButton.className = 'mf-teach-btn mf-hidden';
    this.teachButton.textContent = '● Teach your moves (3 min)';
    this.teachButton.addEventListener('click', () => this.teach.open());

    this.root.append(this.panel, this.pip, this.teachButton);
    this.teach = new TeachOverlay(this.root, motion);
    document.getElementById('game')?.append(this.root);
    motion.onStatus = (s) => this.onStatus(s);
  }

  update(now: number): void {
    this.teach.update(now);
    this.teachButton.disabled = this.teach.running;
  }

  drawSkeleton(draw: (ctx: CanvasRenderingContext2D) => void): void {
    if (this.ctx && !this.pip.classList.contains('mf-hidden')) draw(this.ctx);
  }

  destroy(): void {
    this.motion.onStatus = null;
    this.root.remove();
  }

  private onStatus(s: MotionStatus): void {
    this.message.textContent = s.phase === 'tracking' ? '' : s.message;
    this.message.classList.toggle('mf-error', s.phase === 'error');
    if (s.phase === 'tracking') {
      this.panel.classList.add('mf-hidden');
      this.pip.classList.remove('mf-hidden');
      this.teachButton.classList.remove('mf-hidden');
    }
  }
}
