import React, { useEffect, useMemo, useRef } from 'react';

interface LuaCodeEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  errorLine?: number | null;
  readOnly?: boolean;
}

type TokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'number'
  | 'keyword'
  | 'builtin'
  | 'key'
  | 'punct';

interface LuaToken {
  text: string;
  kind: TokenKind;
}

const LUA_KEYWORDS = new Set([
  'true',
  'false',
  'nil',
  'return',
  'local',
  'function',
  'end',
  'if',
  'then',
  'else',
  'elseif',
  'and',
  'or',
  'not',
]);

const LUA_BUILTINS = new Set(['Color3', 'fromRGB', 'math', 'huge', 'shared', 'getgenv', 'Vector3', 'Vector2']);

function tokenizeLuaLine(line: string, initialInBlockComment: boolean): { tokens: LuaToken[]; inBlockComment: boolean } {
  const tokens: LuaToken[] = [];
  let i = 0;
  let inBlock = initialInBlockComment;

  const push = (text: string, kind: TokenKind) => {
    if (!text) return;
    const prev = tokens[tokens.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      tokens.push({ text, kind });
    }
  };

  while (i < line.length) {
    if (inBlock) {
      const endIdx = line.indexOf(']]', i);
      if (endIdx === -1) {
        push(line.slice(i), 'comment');
        i = line.length;
      } else {
        push(line.slice(i, endIdx + 2), 'comment');
        i = endIdx + 2;
        inBlock = false;
      }
      continue;
    }

    if (line.startsWith('--[[', i)) {
      const endIdx = line.indexOf(']]', i + 4);
      if (endIdx === -1) {
        push(line.slice(i), 'comment');
        inBlock = true;
        i = line.length;
      } else {
        push(line.slice(i, endIdx + 2), 'comment');
        i = endIdx + 2;
      }
      continue;
    }

    if (line.startsWith('--', i)) {
      push(line.slice(i), 'comment');
      break;
    }

    const ch = line[i];

    // Quoted strings (highlight ["Key"] slightly differently if followed by = or ])
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === '\\') {
          j += 2;
          continue;
        }
        if (line[j] === quote) {
          j += 1;
          break;
        }
        j += 1;
      }
      const strText = line.slice(i, j);
      const isTableKey = i > 0 && line[i - 1] === '[' && line[j] === ']';
      push(strText, isTableKey ? 'key' : 'string');
      i = j;
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[0-9.eExXa-fA-F]/.test(line[j])) {
        j += 1;
      }
      push(line.slice(i, j), 'number');
      i = j;
      continue;
    }

    // Identifiers & keywords
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i + 1;
      while (j < line.length && /[a-zA-Z0-9_]/.test(line[j])) {
        j += 1;
      }
      const word = line.slice(i, j);
      if (LUA_KEYWORDS.has(word)) {
        push(word, 'keyword');
      } else if (LUA_BUILTINS.has(word)) {
        push(word, 'builtin');
      } else {
        push(word, 'plain');
      }
      i = j;
      continue;
    }

    if (/[{}[\](),.=]/.test(ch)) {
      push(ch, 'punct');
      i += 1;
      continue;
    }

    push(ch, 'plain');
    i += 1;
  }

  return { tokens, inBlockComment: inBlock };
}

function tokenClassName(kind: TokenKind): string {
  switch (kind) {
    case 'comment':
      return 'text-[#5A6374] italic';
    case 'key':
      return 'text-[#A5CEFF]';
    case 'string':
      return 'text-[#9CD9A6]';
    case 'number':
      return 'text-[#E8B87D]';
    case 'keyword':
      return 'text-[#C792EA] font-medium';
    case 'builtin':
      return 'text-[#7CC4FA]';
    case 'punct':
      return 'text-[#7F8899]';
    default:
      return 'text-[#DCE1EA]';
  }
}

export function LuaCodeEditor({ value, onChange, errorLine, readOnly = false }: LuaCodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  const lines = useMemo(() => {
    const split = value.split('\n');
    let inBlock = false;
    return split.map((rawLine) => {
      const res = tokenizeLuaLine(rawLine, inBlock);
      inBlock = res.inBlockComment;
      return res.tokens;
    });
  }, [value]);

  function syncScroll() {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  }

  useEffect(() => {
    if (typeof errorLine === 'number' && errorLine > 0 && textareaRef.current) {
      const targetTop = Math.max(0, (errorLine - 1) * 20 - 160);
      textareaRef.current.scrollTop = targetTop;
      syncScroll();
    }
  }, [errorLine]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (readOnly) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      const next = `${value.slice(0, start)}    ${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 4;
          textareaRef.current.selectionEnd = start + 4;
        }
      });
    }
  }

  return (
    <div
      className={`relative flex h-[480px] bg-[#08090C] border border-[#1A1E27] rounded-[3px] overflow-hidden font-mono text-[12px] leading-[20px] transition-opacity ${
        readOnly ? 'opacity-65' : ''
      }`}
    >
      {/* Line numbers gutter */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="w-12 shrink-0 bg-[#0A0C10] border-r border-[#171B24] py-3 select-none overflow-hidden text-right"
      >
        {lines.map((_, idx) => {
          const lineNumber = idx + 1;
          const isError = errorLine === lineNumber;
          return (
            <div
              key={lineNumber}
              data-error-line={isError ? 'true' : undefined}
              className={`px-2.5 h-[20px] tabular-nums text-[11px] ${
                isError ? 'bg-rose-500/25 text-rose-300 font-bold' : 'text-[#555D6C]'
              }`}
            >
              {lineNumber}
            </div>
          );
        })}
      </div>

      {/* Synchronized Highlight Layer + Editable Textarea */}
      <div className="relative flex-1 min-w-0 h-full overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="absolute inset-0 m-0 py-3 px-4 overflow-hidden pointer-events-none whitespace-pre font-mono text-[12px] leading-[20px]"
        >
          {lines.map((tokens, idx) => {
            const lineNumber = idx + 1;
            const isError = errorLine === lineNumber;
            return (
              <div
                key={lineNumber}
                className={`h-[20px] ${
                  isError ? 'bg-rose-500/15 border-l-2 border-rose-400 -mx-4 px-4' : ''
                }`}
              >
                {tokens.length === 0 ? (
                  <span>{'\u200b'}</span>
                ) : (
                  tokens.map((tok, tokIdx) => (
                    <span key={tokIdx} className={tokenClassName(tok.kind)}>
                      {tok.text}
                    </span>
                  ))
                )}
              </div>
            );
          })}
        </pre>

        <textarea
          ref={textareaRef}
          aria-label="CELINE Lua configuration editor"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          readOnly={readOnly}
          disabled={readOnly}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          onKeyDown={handleKeyDown}
          wrap="off"
          className="relative z-10 w-full h-full py-3 px-4 bg-transparent text-transparent caret-[#A5CEFF] resize-none focus:outline-none whitespace-pre overflow-auto font-mono text-[12px] leading-[20px] selection:bg-[#89B4E8]/25 disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}
