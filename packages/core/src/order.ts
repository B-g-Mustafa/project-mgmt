import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

/** A key strictly between a and b (null = open end). Moves and inserts write one row. */
export const positionBetween = (a: string | null, b: string | null): string => generateKeyBetween(a, b);
/** n ascending keys strictly between a and b. */
export const positionsBetween = (a: string | null, b: string | null, n: number): string[] =>
  n <= 0 ? [] : generateNKeysBetween(a, b, n);

/** Plain code-unit comparison: required by fractional-indexing (never localeCompare). Ties broken by id. */
export const compareByPosition = (x: { position: string; id: string }, y: { position: string; id: string }): number =>
  x.position < y.position ? -1 : x.position > y.position ? 1 : x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
