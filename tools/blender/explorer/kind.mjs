// The numbers palette.py gives the materials.
import { readFileSync } from 'node:fs';

const names = [...readFileSync(new URL('./palette.py', import.meta.url), 'utf8').matchAll(/^ {4}\('([a-z]+)'/gm)].map((m) => m[1]);
export const KIND = Object.fromEntries(names.map((name, i) => [name, i]));
