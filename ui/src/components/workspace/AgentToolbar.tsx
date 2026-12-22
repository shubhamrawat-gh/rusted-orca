import React, { useMemo } from 'react';
import {
  ChevronDown,
  Columns2,
  Download,
  History,
  MessageSquarePlus,
  Play,
  Rows2,
  Settings,
  ShieldOff,
  TerminalSquare
} from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { cn } from '../../lib/cn';
import type { AgentPreset } from '../../lib/types';
import { useAppStore } from '../../store/useAppStore';
import { sessionAgent } from '../../lib/sessionAgent';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';

function ChatLauncher() {
  const launch = useAppStore(s => s.openChat);
  return <button onClick={() => launch()} className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-background/80 px-2 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-accent/60">
    <MessageSquarePlus className="size-3.5 text-foreground" /> Keel Chat
  </button>;
}

export function AgentToolbar(): React.JSX.Element | null {
  const presets = useAppStore((s) => s.presets);
  const agentCatalog = useAppStore((s) => s.agentCatalog);
  const disabledAgents = useAppStore((s) => s.config.agents.disabled_agents);
  const sessions = useAppStore((s) => s.sessions);
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId);

  const triggerAgentPreset = useAppStore((s) => s.triggerAgentPreset);
  const spawnNewTab = useAppStore((s) => s.spawnNewTab);
  const installAgentCli = useAppStore((s) => s.installAgentCli);
  const openSettings = useAppStore((s) => s.openSettings);

  const catalogById = useMemo(
    () => new Map(agentCatalog.map((c) => [c.id, c])),
    [agentCatalog]
  );

  const visiblePresets = useMemo(() => {
    const disabled = new Set(disabledAgents);
    return presets.filter((p) => !disabled.has(p.id));
  }, [presets, disabledAgents]);

  const activePresetStatus = useMemo(() => {
    const map = new Map<string, string>();
    for (const sess of sessions) {
      if (activeWorktreeId && sess.worktree_id !== activeWorktreeId) continue;
      const preset = sessionAgent(sess);
      if (preset && sess.agent_status !== 'exited') {
        const rank = ['needs-input', 'working', 'done', 'idle'];
        const previous = map.get(preset);
        if (!previous || rank.indexOf(sess.agent_status) < rank.indexOf(previous)) {
          map.set(preset, sess.agent_status);
        }
      }
    }
    return map;
  }, [sessions, activeWorktreeId]);


  const launchPreset = (
    preset: AgentPreset,
    opts?: { split?: boolean; resume?: boolean; yolo?: boolean; openPromptModal?: boolean }
  ) => {
    if (preset.id === 'shell' && !opts?.split && !opts?.openPromptModal) {
      void spawnNewTab();
      return;
    }
    triggerAgentPreset(preset.id, {
      openPromptModal: opts?.openPromptModal,
      splitTargetPaneId: opts?.split ? 'focused' : null,
      splitDirection: 'horizontal',
      resume: opts?.resume,
      yolo: opts?.yolo
    });
  };

  return (
    <div
      data-keel-agent-toolbar=""
      style={{ containerType: 'inline-size' }}
      role="toolbar"
      aria-label="Quick launch agents and shell"
      className="flex h-8 min-h-[32px] shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-card/70 px-2 select-none scrollbar-sleek"
    >
      <span className="launch-caption mr-1 shrink-0 text-[11px] font-medium text-muted-foreground">
        Launch
      </span>
      <ChatLauncher />
      {visiblePresets.map((preset, index) => {
        const entry = catalogById.get(preset.id);
        const isShell = preset.id === 'shell';
        const missing = !isShell && entry?.installed === false;
        const shortcutHint = index < 9 ? `Ctrl+Alt+${index + 1}` : undefined;
        const liveStatus = activePresetStatus.get(preset.id);

        return (
          <div
            key={preset.id}
            data-agent-launcher={preset.id}
            data-missing={missing ? 'true' : 'false'}
            className={cn(
              'inline-flex h-6 shrink-0 items-center rounded-md border text-xs transition-colors',
              missing
                ? 'border-border/50 bg-muted/25 text-muted-foreground/75'
                : 'border-border bg-background/80 text-foreground hover:border-foreground/25 hover:bg-accent/60'
            )}
          >
            <button
              type="button"
              aria-label={missing ? (entry?.install_available ? 'Install ' : 'Configure ') + preset.name : 'Launch ' + preset.name}
              onClick={(ev) => {
                if (missing) {
                  if (entry?.install_available) {
                    void installAgentCli(preset.id);
                  } else {
                    triggerAgentPreset(preset.id);
                  }
                  return;
                }
                const wantsSplit = ev.ctrlKey || ev.metaKey || ev.shiftKey;
                launchPreset(preset, { split: wantsSplit });
              }}
              onAuxClick={(ev) => {
                if (ev.button === 1 && !missing) {
                  ev.preventDefault();
                  launchPreset(preset, { split: true });
                }
              }}
              title={
                missing
                  ? `${preset.name} (${preset.command}) not installed — click to ${entry?.install_available ? 'install' : 'configure'}`
                  : `${preset.name}${shortcutHint ? ` (${shortcutHint})` : ''} · Click: new tab · Ctrl+Click or Middle-click: split`
              }
              className="inline-flex h-full cursor-pointer items-center gap-1.5 rounded-l-md px-2 text-[11.5px] font-medium"
            >
              <span className="relative inline-flex shrink-0 items-center justify-center">
                {isShell ? (
                  <TerminalSquare className="size-3.5 text-muted-foreground" />
                ) : (
                  <AgentPresetIcon
                    presetId={preset.id}
                    command={preset.command}
                    name={preset.name}
                    size={14}
                  />
                )}
                {liveStatus === 'needs-input' ? (
                  <span
                    aria-hidden
                    className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-background bg-agent-question"
                  />
                ) : null}
              </span>
              <span className={cn('launcher-name truncate max-w-[120px]', missing && 'opacity-70')}>
                {preset.name}
              </span>
              {missing && entry?.install_available ? (
                <span className="launcher-install rounded bg-keel-accent/10 px-1 py-px text-[9.5px] font-medium text-agent-question-text">
                  Install
                </span>
              ) : null}
            </button>

            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  aria-label={`More launch actions for ${preset.name}`}
                  title={`${preset.name} options`}
                  className="inline-flex h-full w-4 cursor-pointer items-center justify-center rounded-r-md border-l border-border/60 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <ChevronDown className="size-3" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  align="start"
                  sideOffset={4}
                  className="z-50 min-w-52 rounded-[10px] border border-menu-border bg-popover p-1 text-xs text-popover-foreground shadow-floating"
                >
                  {!missing ? (
                    <>
                      {preset.id === 'codex' && <DropdownMenu.Item
                        onSelect={() => useAppStore.getState().openChat(undefined, true)}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent focus:bg-accent">
                        <MessageSquarePlus className="size-3.5 text-muted-foreground" /> Native Chat
                      </DropdownMenu.Item>}
                      <DropdownMenu.Item
                        onSelect={() => launchPreset(preset)}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Play className="size-3.5 text-muted-foreground" />
                          {preset.id === 'codex' ? 'Terminal Mode' : 'Open in New Tab'}
                        </span>
                        {shortcutHint ? (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {shortcutHint}
                          </span>
                        ) : null}
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        onSelect={() => launchPreset(preset, { split: true })}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                      >
                        <Columns2 className="size-3.5 text-muted-foreground" />
                        Open in Split Right
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        onSelect={() =>
                          triggerAgentPreset(preset.id, {
                            splitTargetPaneId: 'focused',
                            splitDirection: 'vertical'
                          })
                        }
                        className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                      >
                        <Rows2 className="size-3.5 text-muted-foreground" />
                        Open in Split Down
                      </DropdownMenu.Item>
                      {!isShell ? (
                        <>
                          <DropdownMenu.Separator className="my-1 h-px bg-menu-separator" />
                          {preset.resume_args && preset.resume_args.length > 0 ? (
                            <DropdownMenu.Item
                              onSelect={() => launchPreset(preset, { resume: true })}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                            >
                              <History className="size-3.5 text-muted-foreground" />
                              Resume last session
                            </DropdownMenu.Item>
                          ) : null}
                          <DropdownMenu.Item
                            onSelect={() => launchPreset(preset, { openPromptModal: true })}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                          >
                            <MessageSquarePlus className="size-3.5 text-muted-foreground" />
                            Open with prompt…
                          </DropdownMenu.Item>
                          {preset.yolo_args && preset.yolo_args.length > 0 ? (
                            <DropdownMenu.Item
                              onSelect={() => launchPreset(preset, { yolo: true })}
                              className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-amber-400 outline-none hover:bg-amber-500/15"
                            >
                              <ShieldOff className="size-3.5" />
                              Launch YOLO (skip approvals)
                            </DropdownMenu.Item>
                          ) : null}
                        </>
                      ) : null}
                    </>
                  ) : (
                    <>
                      <div className="px-2.5 py-1.5 text-[11px] text-muted-foreground">
                        <span className="font-mono text-foreground">{preset.command}</span> was not found on PATH.
                      </div>
                      {entry?.install_available ? (
                        <DropdownMenu.Item
                          onSelect={() => void installAgentCli(preset.id)}
                          className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 font-medium text-keel-accent outline-none hover:bg-accent"
                        >
                          <Download className="size-3.5" />
                          Install {preset.name} CLI
                        </DropdownMenu.Item>
                      ) : null}
                    </>
                  )}
                  <DropdownMenu.Separator className="my-1 h-px bg-menu-separator" />
                  <DropdownMenu.Item
                    onSelect={() => openSettings('agents')}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 outline-none hover:bg-accent"
                  >
                    <Settings className="size-3.5 text-muted-foreground" />
                    Configure {preset.name}…
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </div>
        );
      })}
    </div>
  );
}
