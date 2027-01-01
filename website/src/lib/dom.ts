export const $ = <T extends Element = HTMLElement>(s: string, from: ParentNode = document) => from.querySelector<T>(s)!;
export const $$ = <T extends Element = HTMLElement>(s: string, from: ParentNode = document) => [...from.querySelectorAll<T>(s)];
export const press = (list: HTMLElement[], on: HTMLElement) => list.forEach((b) => b.setAttribute('aria-pressed', String(b === on)));
