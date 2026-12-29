import React, { useState } from 'react';
import { Highlight, themes } from 'prism-react-renderer';
import { Check, Copy, Terminal } from 'lucide-react';

interface CodeBlockProps {
  code: string;
  language?: 'bash' | 'json' | 'typescript' | 'python' | 'yaml';
  label?: string;
  maxHeightClass?: string;
  showLineNumbers?: boolean;
  headerLeft?: React.ReactNode;
  onCopied?: () => void;
}

const LUMIO_CODE_THEME = {
  ...themes.nightOwl,
  plain: {
    color: '#e6edf3',
    backgroundColor: 'transparent',
  },
};

/** Syntax-highlighted developer code console powered by prism-react-renderer. */
export const CodeBlock: React.FC<CodeBlockProps> = ({
  code,
  language = 'bash',
  label,
  maxHeightClass = 'max-h-[340px]',
  showLineNumbers = false,
  headerLeft,
  onCopied,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopied(true);
    onCopied?.();
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="dc-docs-code dc-on-dark rounded-xl overflow-hidden">
      <div className="dc-docs-code-header px-3.5 py-2 flex items-center justify-between gap-2">
        {headerLeft ? (
          headerLeft
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
            <Terminal className="w-3.5 h-3.5 text-emerald-400" />
            <span>{label || language.toUpperCase()}</span>
          </span>
        )}
        <button
          type="button"
          onClick={handleCopy}
          className="dc-code-copy-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-[11px] font-mono text-zinc-200 transition"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <Highlight theme={LUMIO_CODE_THEME} code={code.trim()} language={language}>
        {({ style, tokens, getLineProps, getTokenProps }) => (
          <pre
            style={{ ...style, background: 'transparent' }}
            className={`p-3.5 text-[12px] font-mono overflow-x-auto leading-[1.6] ${maxHeightClass}`}
          >
            {tokens.map((line, i) => (
              <div key={i} {...getLineProps({ line })} className="table-row">
                {showLineNumbers && (
                  <span className="table-cell pr-4 text-right select-none text-zinc-600 text-[11px]">
                    {i + 1}
                  </span>
                )}
                <span className="table-cell">
                  {line.map((token, key) => (
                    <span key={key} {...getTokenProps({ token })} />
                  ))}
                </span>
              </div>
            ))}
          </pre>
        )}
      </Highlight>
    </div>
  );
};
