import React from 'react';
import { FolderPlus, GitBranchPlus } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { KeelMark, ShortcutKeyCombo } from '../icons/KeelIcons';

export function Landing(): React.JSX.Element {
  const addProjectFromPicker = useAppStore((s) => s.addProjectFromPicker);
  const openModal = useAppStore((s) => s.openModal);
  const keybindings = useAppStore((s) => s.config.keybindings);

  const shortcuts = [
    { id: 'search', label: 'Search everything', spec: keybindings.command_palette },
    { id: 'files', label: 'Go to file', spec: 'Mod+P' },
    { id: 'term', label: 'New terminal', spec: keybindings.new_tab },
    { id: 'settings', label: 'Settings', spec: keybindings.open_settings }
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center bg-background px-6 py-12 select-none">
      <div className="flex w-full max-w-lg flex-col items-center text-center">
        <KeelMark className="mb-4 size-20 drop-shadow-[0_10px_24px_rgba(0,0,0,0.45)]" />
        <h1 className="text-4xl font-bold tracking-tight text-foreground">KEEL</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Multi-worktree agent &amp; terminal workbench on a Rust engine
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void addProjectFromPicker()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/80 bg-secondary/70 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            <FolderPlus className="size-4 text-muted-foreground" />
            Add project
          </button>
          <button
            type="button"
            onClick={() => openModal('add-repo')}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/80 bg-secondary/70 px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            <GitBranchPlus className="size-4 text-muted-foreground" />
            Open repository path
          </button>
        </div>

        <div className="mt-7 w-full max-w-xs space-y-2 text-left">
          {shortcuts.map((item) => (
            <div key={item.id} className="grid grid-cols-[1fr_auto] items-center gap-3">
              <span className="text-sm text-muted-foreground">{item.label}</span>
              <ShortcutKeyCombo spec={item.spec} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
