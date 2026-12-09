import React, { useMemo } from 'react';
import { Activity, ClipboardCopy, RefreshCw, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { toast } from 'sonner';
import { writeClipboardText } from '../../lib/clipboard';
import { useAppStore } from '../../store/useAppStore';

export function TerminalDiagnosticsModal(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'terminal-diagnostics');
  const closeModal = useAppStore((s) => s.closeModal);
  const sessions = useAppStore((s) => s.sessions);
  const diagnosticsSessionId = useAppStore((s) => s.diagnosticsSessionId);
  const diagnosticsBySession = useAppStore((s) => s.diagnosticsBySession);
  const rendererBySession = useAppStore((s) => s.terminalRendererBySession);
  const openTerminalDiagnostics = useAppStore((s) => s.openTerminalDiagnostics);

  const selectedId = diagnosticsSessionId ?? sessions[0]?.id ?? null;
  const diag = selectedId ? diagnosticsBySession[selectedId] ?? null : null;
  const renderer = (selectedId ? rendererBySession[selectedId] : undefined) ?? diag?.renderer ?? 'dom';

  const copyPayload = useMemo(() => {
    if (!diag) return '';
    return JSON.stringify({ ...diag, renderer }, null, 2);
  }, [diag, renderer]);

  if (!open) return null;

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && closeModal()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px]" />
        <Dialog.Content
          data-keel-diagnostics-modal=""
          className="fixed top-[8vh] left-1/2 z-50 flex max-h-[84vh] w-[min(780px,94vw)] -translate-x-1/2 flex-col overflow-hidden rounded-[12px] border border-menu-border bg-popover text-popover-foreground shadow-floating outline-none"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <div className="flex items-center gap-2">
              <Activity className="size-4 text-keel-accent" />
              <Dialog.Title className="text-sm font-semibold">Terminal Diagnostics</Dialog.Title>
            </div>
            <div className="flex items-center gap-2">
              {sessions.length > 0 ? (
                <select
                  value={selectedId ?? ''}
                  onChange={(e) => void openTerminalDiagnostics(e.target.value)}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({s.id.slice(0, 8)})
                    </option>
                  ))}
                </select>
              ) : null}
              {selectedId ? (
                <button
                  type="button"
                  onClick={() => void openTerminalDiagnostics(selectedId)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-accent"
                  title="Refresh live telemetry"
                >
                  <RefreshCw className="size-3" />
                  Refresh
                </button>
              ) : null}
              <button
                type="button"
                disabled={!diag}
                onClick={() => {
                  if (!copyPayload) return;
                  void writeClipboardText(copyPayload).then((ok) => {
                    if (ok) toast.success('Terminal diagnostics JSON copied.');
                  });
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-accent disabled:opacity-45"
              >
                <ClipboardCopy className="size-3" />
                Copy
              </button>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close terminal diagnostics"
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          <div className="space-y-4 overflow-y-auto p-4 text-xs scrollbar-sleek">
            {!diag ? (
              <div className="py-8 text-center text-muted-foreground">
                No diagnostics captured for this session yet.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/25 p-3 font-mono text-[11.5px] sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">Launch Mode:</span>{' '}
                    <span className="font-semibold text-foreground">{diag.launch_mode}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Renderer:</span>{' '}
                    <span className="font-semibold text-foreground">{renderer.toUpperCase()}</span>
                  </div>
                  <div className="sm:col-span-2 break-all">
                    <span className="text-muted-foreground">Resolved Command:</span>{' '}
                    <span className="text-foreground">{diag.resolved_command}</span>
                  </div>
                  <div className="sm:col-span-2 break-all">
                    <span className="text-muted-foreground">Args:</span>{' '}
                    <span className="text-foreground">
                      {diag.args.length > 0 ? JSON.stringify(diag.args) : '[]'}
                    </span>
                  </div>
                  <div className="sm:col-span-2 break-all">
                    <span className="text-muted-foreground">Working Directory:</span>{' '}
                    <span className="text-foreground">{diag.cwd || '(none)'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">PTY Size:</span>{' '}
                    <span className="text-foreground">
                      {diag.cols} x {diag.rows}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Last Resize:</span>{' '}
                    <span className="text-foreground">{diag.last_resize ?? '(initial)'}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Traffic (In / Out):</span>{' '}
                    <span className="text-foreground">
                      {diag.bytes_in} B / {diag.bytes_out} B
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Status / Exit:</span>{' '}
                    <span className="text-foreground">
                      {diag.exit_code !== null
                        ? `Exited (${diag.exit_code}) in ${diag.uptime_ms} ms`
                        : `Running (${diag.uptime_ms} ms)`}
                    </span>
                  </div>
                </div>

                {diag.spawn_error ? (
                  <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 font-mono text-[11px] text-destructive">
                    <div className="mb-1 font-sans text-xs font-semibold">Spawn Error</div>
                    {diag.spawn_error}
                  </div>
                ) : null}

                <div>
                  <h3 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Recent Query / Response Sequences ({diag.last_queries.length})
                  </h3>
                  <div className="max-h-28 overflow-auto rounded-lg border border-border bg-background/80 p-2 font-mono text-[11px]">
                    {diag.last_queries.length === 0 ? (
                      <span className="text-muted-foreground">(none seen yet)</span>
                    ) : (
                      diag.last_queries.map((q, i) => <div key={i}>{q}</div>)
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Child Environment Keys ({diag.final_env_keys.length} keys · values redacted)
                  </h3>
                  <div className="flex max-h-32 flex-wrap gap-1 overflow-auto rounded-lg border border-border bg-background/80 p-2 font-mono text-[10.5px]">
                    {diag.final_env_keys.map((key) => (
                      <span
                        key={key}
                        className="rounded border border-border/70 bg-muted/40 px-1.5 py-0.5 text-foreground/85"
                      >
                        {key}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="mb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                    Last Output Lines ({diag.last_output_lines.length})
                  </h3>
                  <pre className="max-h-44 overflow-auto rounded-lg border border-border bg-background/80 p-2 font-mono text-[11px] whitespace-pre-wrap text-foreground/90">
                    {diag.last_output_lines.length > 0
                      ? diag.last_output_lines.join('\n')
                      : '(no output captured)'}
                  </pre>
                </div>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
