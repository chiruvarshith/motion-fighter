/** Maps arena units (metres, y up, 0 = floor) to screen pixels. */
import { GAME_HEIGHT, GAME_WIDTH } from '@/game/config';

export const PX_PER_UNIT = 165;
export const FLOOR_Y = GAME_HEIGHT - 120;

export const toScreen = (x: number, y: number): { x: number; y: number } => ({
  x: GAME_WIDTH / 2 + x * PX_PER_UNIT,
  y: FLOOR_Y - y * PX_PER_UNIT,
});
