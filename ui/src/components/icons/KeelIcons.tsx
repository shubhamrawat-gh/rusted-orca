import React from 'react';
import {
  CircleDashed,
  File,
  FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Terminal
} from 'lucide-react';
import { cn } from '../../lib/cn';
import keelLogoUrl from '../../assets/keel-logo.png';
import type { AgentStatus } from '../../lib/types';

export function KeelMark({ className }: { className?: string }): React.JSX.Element {
  return (
    <img
      src={keelLogoUrl}
      alt=""
      aria-hidden
      draggable={false}
      className={cn('block shrink-0 object-contain select-none', className)}
    />
  );
}

export function KeelTitlebarGlyph({ className }: { className?: string }): React.JSX.Element {
  return (
    <img
      src={keelLogoUrl}
      alt=""
      aria-hidden
      draggable={false}
      className={cn('block shrink-0 rounded-[4px] object-contain select-none', className)}
    />
  );
}

export function SidebarToggleIcon({
  side,
  size = 16,
  className
}: {
  side: 'left' | 'right';
  size?: number;
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className={className}
    >
      <rect x="1.5" y="3.5" width="13" height="9" rx="2.2" stroke="currentColor" strokeWidth="1.4" />
      {side === 'left' ? (
        <path
          d="M3.7 3.5H6V12.5H3.7A2.2 2.2 0 0 1 1.5 10.3V5.7A2.2 2.2 0 0 1 3.7 3.5Z"
          fill="currentColor"
        />
      ) : (
        <path
          d="M12.3 3.5H10V12.5H12.3A2.2 2.2 0 0 0 14.5 10.3V5.7A2.2 2.2 0 0 0 12.3 3.5Z"
          fill="currentColor"
        />
      )}
    </svg>
  );
}

export function AgentStatusGlyph({
  status,
  className
}: {
  status: AgentStatus;
  className?: string;
}): React.JSX.Element {
  if (status === 'working' || status === 'needs-input' || status === 'done') {
    const label = { working: 'Working', 'needs-input': 'Needs input', done: 'Completed' }[status];
    return (
      <svg viewBox="0 0 16 16" role="img" aria-label={label} fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
        className={cn('size-4 shrink-0', status === 'working' && 'text-agent-working-text',
          status === 'needs-input' && 'text-agent-question-text', status === 'done' && 'text-status-success', className)}>
        <title>{label}</title>
        {status === 'working' ? (
          <g className="origin-center motion-safe:animate-spin">
            <path d="M8 2a6 6 0 0 1 6 6" />
            <path d="M13.2 11a6 6 0 0 1-8.2 2.2" opacity=".65" />
            <path d="M2.8 11a6 6 0 0 1 2.2-8.2" opacity=".35" />
          </g>
        ) : status === 'needs-input' ? (
          <path d="M5 2.5h6a3 3 0 0 1 3 3v3a3 3 0 0 1-3 3H7l-4 2v-2.75a3 3 0 0 1-1-2.25v-3a3 3 0 0 1 3-3ZM5.5 7h5" />
        ) : (
          <path d="m1.5 8.5 3 3 6.3-7m-3 6.3.8.8 6-6.7" />
        )}
      </svg>
    );
  }
  if (status === 'exited') {
    return <CircleDashed className={cn('size-3 text-muted-foreground/60', className)} />;
  }
  return <Terminal className={cn('size-3 text-muted-foreground/75', className)} />;
}

export function FileTypeIcon({
  path,
  isDir = false,
  isOpen = false,
  className
}: {
  path: string;
  isDir?: boolean;
  isOpen?: boolean;
  className?: string;
}): React.JSX.Element {
  if (isDir) {
    return isOpen ? (
      <FolderOpen className={cn('size-3.5 text-muted-foreground', className)} />
    ) : (
      <Folder className={cn('size-3.5 text-muted-foreground', className)} />
    );
  }
  const lower = path.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.toml') || lower.endsWith('.yaml') || lower.endsWith('.yml')) {
    return <FileJson className={cn('size-3.5 text-amber-500/80', className)} />;
  }
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.tsx') ||
    lower.endsWith('.js') ||
    lower.endsWith('.jsx') ||
    lower.endsWith('.rs') ||
    lower.endsWith('.py') ||
    lower.endsWith('.css') ||
    lower.endsWith('.html')
  ) {
    return <FileCode2 className={cn('size-3.5 text-sky-500/80', className)} />;
  }
  if (lower.endsWith('.md') || lower.endsWith('.txt')) {
    return <FileText className={cn('size-3.5 text-muted-foreground', className)} />;
  }
  return <File className={cn('size-3.5 text-muted-foreground', className)} />;
}

export function ShortcutKeyCombo({
  spec,
  className,
  keyCapClassName
}: {
  spec: string;
  className?: string;
  keyCapClassName?: string;
}): React.JSX.Element {
  const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
  const keys = spec.split('+').map((part) => {
    const p = part.trim();
    if (p === 'Mod') return isMac ? '⌘' : 'Ctrl';
    if (p === 'Alt') return isMac ? '⌥' : 'Alt';
    if (p === 'Shift') return isMac ? '⇧' : 'Shift';
    return p;
  });
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)}>
      {keys.map((k, idx) => (
        <kbd
          key={`${k}-${idx}`}
          className={cn(
            'inline-flex min-w-4 items-center justify-center rounded border border-border/80 bg-muted/60 px-1 py-px font-sans text-[10px] font-medium leading-none text-muted-foreground',
            keyCapClassName
          )}
        >
          {k}
        </kbd>
      ))}
    </span>
  );
}
