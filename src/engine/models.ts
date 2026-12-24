import { UNO } from './arduino';
import { ATTINY85 } from './attiny';
import { PICO } from './pico';
import { checkFits, type McuModel } from './mcu';

/** Every microcontroller the program knows, by the type of its part. */
export const MODELS: McuModel[] = [UNO, ATTINY85, PICO];

/** Refuses a program that is too large for the chip of a part (the error says so; the page shows it). */
export const checkProgram = (type: string, words: number[]): void => checkFits(modelOf(type), words);

export const modelOf = (type: string): McuModel | undefined => MODELS.find((m) => m.type === type);
