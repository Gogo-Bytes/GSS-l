// Type the lightweight runtime subpaths without loading CSSTree's full grammar dictionaries.
declare module 'css-tree/utils' {
  export { ident, string } from 'css-tree';
}

declare module 'css-tree/tokenizer' {
  export const tokenTypes: Readonly<Record<'Ident' | 'String' | 'WhiteSpace' | 'Comment' | 'Function' |
    'LeftParenthesis' | 'RightParenthesis' | 'LeftSquareBracket' | 'RightSquareBracket' | 'LeftCurlyBracket' | 'RightCurlyBracket' |
    'Percentage' | 'Number' | 'Dimension' | 'Hash' | 'AtKeyword' | 'Delim' | 'Url' | 'BadUrl' | 'Comma' | 'Colon' | 'Semicolon', number>>;
  export function tokenize(source: string, onToken: (type: number, start: number, end: number) => void): void;
}
