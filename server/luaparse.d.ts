declare module 'luaparse' {
  export interface LuaAstNode {
    type: string;
    body?: LuaAstNode[];
    arguments?: LuaAstNode[];
    [key: string]: unknown;
  }

  export interface ParseOptions {
    luaVersion?: '5.1' | '5.2' | '5.3';
    locations?: boolean;
    ranges?: boolean;
    comments?: boolean;
  }

  export function parse(code: string, options?: ParseOptions): LuaAstNode;
}
