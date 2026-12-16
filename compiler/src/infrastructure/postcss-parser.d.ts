// PostCSS exports these runtime subpaths without declarations.
declare module 'postcss/lib/tokenize' {
  import type { CssSyntaxError } from 'postcss';

  export type PostcssToken = [type: string, text: string, start?: number, inclusiveEnd?: number];
  export interface Tokenizer {
    position(): number;
    endOfFile(): boolean;
    nextToken(): PostcssToken | undefined;
    back(token: PostcssToken): void;
  }
  export default function tokenize(input: {
    css: string;
    error(message: string, offset: number): CssSyntaxError;
  }): Tokenizer;
}

declare module 'postcss/lib/parser' {
  import type { Input, Root } from 'postcss';
  import type { Tokenizer } from 'postcss/lib/tokenize';

  export default class Parser {
    constructor(input: Input);
    tokenizer: Tokenizer;
    parse(): void;
    root: Root;
  }
}
