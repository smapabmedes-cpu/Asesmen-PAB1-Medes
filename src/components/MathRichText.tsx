import katex from 'katex';
import React from 'react';

interface MathRichTextProps {
  text: string;
  className?: string;
}

type Segment =
  | { kind: 'text'; content: string }
  | { kind: 'inline'; content: string }
  | { kind: 'block'; content: string };

function tokenizeMathAndText(input: string): Segment[] {
  const segments: Segment[] = [];
  // Match $$...$$ (block) or $...$ (inline)
  const regex = /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', content: input.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ kind: 'block', content: token.slice(2, -2).trim() });
    } else {
      segments.push({ kind: 'inline', content: token.slice(1, -1).trim() });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', content: input.slice(lastIndex) });
  }
  return segments;
}

// Render simple **bold** and *italic* safely inside plain text nodes
function renderInlineEmphasis(line: string, keyPrefix: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={`${keyPrefix}-i-${idx}`} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
  });
}

export const MathRichText: React.FC<MathRichTextProps> = ({ text, className = '' }) => {
  if (!text) return null;
  const segments = tokenizeMathAndText(text);

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'block') {
          const html = katex.renderToString(seg.content, {
            displayMode: true,
            throwOnError: false,
            strict: false,
            trust: false,
          });
          return (
            <span
              key={idx}
              className="my-2 block overflow-x-auto py-1 text-center"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }
        if (seg.kind === 'inline') {
          const html = katex.renderToString(seg.content, {
            displayMode: false,
            throwOnError: false,
            strict: false,
            trust: false,
          });
          return (
            <span
              key={idx}
              className="inline-block align-middle"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        }

        // Plain text preserving newlines safely
        const lines = seg.content.split('\n');
        return (
          <React.Fragment key={idx}>
            {lines.map((ln, lIdx) => (
              <React.Fragment key={`${idx}-${lIdx}`}>
                {lIdx > 0 && <br />}
                {renderInlineEmphasis(ln, `${idx}-${lIdx}`)}
              </React.Fragment>
            ))}
          </React.Fragment>
        );
      })}
    </span>
  );
};
