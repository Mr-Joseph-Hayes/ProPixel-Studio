declare module 'opentype.js' {
  export interface Font {
    getAdvanceWidth(text: string, size: number): number;
    getPath(text: string, x: number, y: number, size: number): { toPathData(decimals?: number): string };
  }
  export function parse(data: ArrayBuffer): Font;
}
