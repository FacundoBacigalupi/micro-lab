import { UNO } from './arduino';
import { ATTINY85 } from './attiny';
import { PICO } from './pico';
import type { McuModel } from './mcu';

/** Every microcontroller the program knows, by the type of its part. */
export const MODELS: McuModel[] = [UNO, ATTINY85, PICO];

export const modelOf = (type: string): McuModel | undefined => MODELS.find((m) => m.type === type);
