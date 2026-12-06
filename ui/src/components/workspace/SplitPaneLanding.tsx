import React, { useMemo, useState } from 'react';
import { Command } from 'cmdk';
import { FileSearch, TerminalSquare, Zap } from 'lucide-react';
import { cn } from '../../lib/cn';
import { useAppStore } from '../../store/useAppStore';
import { AgentInstallButton, AgentPresetIcon } from '../icons/AgentPresetIcon';
import { ShortcutKeyCombo } from '../icons/KeelIcons';

export function SplitPaneLanding(): React.JSX.Element {
  const [query, setQuery] = useState('');
  const presets = useAppStore((s) => s.presets);
  const agentCatalog = useAppStore((s) => s.agentCatalog);
  const projects = useAppStore((s) => s.projects);
  const keybindings = useAppStore((s) => s.config.keybindings);
  const spawnNewTab = useAppStore((s) => s.spawnNewTab);
  const triggerAgentPreset = useAppStore((s) => s.triggerAgentPreset);
  const installAgentCli = useAppStore((s) => s.installAgentCli);
  const openModal = useAppStore((s) => s.openModal);

  const q = query.trim().toLowerCase();
  const hasGitProject = projects.some((p) => p.kind !== 'folder');

  const catalogById = useMemo(
    () => new Map(agentCatalog.map((c) => [c.id, c])),
    [agentCatalog]
  );

  const orderedPresets = useMemo(() => {
    const filtered = presets.filter(
      (p) => p.id !== 'shell' && (!q || p.name.toLowerCase().includes(q) || p.command.toLowerCase().includes(q))
    );
    if (catalogById.size === 0) return filtered;
    return [...filtered].sort((a, b) => {
      const ai = catalogById.get(a.id)?.installed ?? true;
      const bi = catalogById.get(b.id)?.installed ?? true;
      return Number(bi) - Number(ai);
    });
  }, [presets, catalogById, q]);

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-background px-4 py-8 scrollbar-sleek">
      <div className="w-full max-w-[380px] rounded-[12px] border border-border bg-card shadow-floating">
        <Command shouldFilter={false} loop className="overflow-hidden rounded-[12px]">
          <Command.Input
            autoFocus
            value={query}
            onValueChange={setQuery}
            placeholder="Search agents and actions"
            className="h-10 w-full border-b border-border bg-transparent px-[18px] text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
          />
          <Command.List className="max-h-[min(380px,58vh)] overflow-y-auto p-1.5 scrollbar-sleek">
            <Command.Empty className="py-6 text-center text-xs text-muted-foreground">
              No matching actions.
            </Command.Empty>

            {'terminal'.includes(q) ? (
              <Command.Item
                value="terminal"
                onSelect={() => void spawnNewTab()}
                className="flex h-9 cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] text-foreground outline-none aria-selected:bg-accent"
              >
                <span className="flex items-center gap-2.5">
                  <TerminalSquare className="size-4 text-muted-foreground" />
                  <span>Terminal</span>
                </span>
                <ShortcutKeyCombo spec={keybindings.new_tab} />
              </Command.Item>
            ) : null}

            {orderedPresets.map((preset) => {
              const entry = catalogById.get(preset.id);
              const missing = entry?.installed === false;
              return (
                <Command.Item
                  key={preset.id}
                  value={`agent-${preset.id}`}
                  onSelect={() => triggerAgentPreset(preset.id)}
                  className={cn(
                    'flex h-9 cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] text-foreground outline-none aria-selected:bg-accent',
                    missing && 'opacity-85'
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <AgentPresetIcon
                      presetId={preset.id}
                      command={preset.command}
                      name={preset.name}
                      size={16}
                    />
                    <span>{preset.name}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    {missing ? (
                      entry?.install_available ? (
                        <AgentInstallButton
                          installCommand={entry.install_command}
                          onInstall={() => void installAgentCli(preset.id)}
                        />
                      ) : (
                        <span className="rounded border border-border px-1.5 py-px text-[9.5px] text-muted-foreground">
                          Not installed
                        </span>
                      )
                    ) : null}
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {preset.command}
                    </span>
                  </span>
                </Command.Item>
              );
            })}

            {'go to file quick open'.includes(q) ? (
              <Command.Item
                value="quick-open"
                onSelect={() => openModal('quick-open')}
                className="flex h-9 cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] text-foreground outline-none aria-selected:bg-accent"
              >
                <span className="flex items-center gap-2.5">
                  <FileSearch className="size-4 text-muted-foreground" />
                  <span>Go to file</span>
                </span>
                <ShortcutKeyCombo spec="Mod+P" />
              </Command.Item>
            ) : null}

            {hasGitProject && 'fan-out agents'.includes(q) ? (
              <Command.Item
                value="fan-out"
                onSelect={() => openModal('fan-out')}
                className="flex h-9 cursor-pointer items-center justify-between rounded-[7px] px-2.5 text-[13px] text-foreground outline-none aria-selected:bg-accent"
              >
                <span className="flex items-center gap-2.5">
                  <Zap className="size-4 text-amber-500" />
                  <span>Fan-Out agents</span>
                </span>
              </Command.Item>
            ) : null}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
