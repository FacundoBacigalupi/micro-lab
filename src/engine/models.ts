import { UNO } from './arduino';
import type { McuModel } from './mcu';

/** Every microcontroller the program knows, by the type of its part. */
export const MODELS: McuModel[] = [UNO];

export const modelOf = (type: string): McuModel | undefined => MODELS.find((m) => m.type === type);
