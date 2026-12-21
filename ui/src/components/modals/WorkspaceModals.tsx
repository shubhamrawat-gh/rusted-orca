import React, { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { AlertTriangle, FolderGit2, GitBranchPlus, Zap } from 'lucide-react';
import { engineClient } from '../../engine/client';
import { useAppStore } from '../../store/useAppStore';
import { AgentPresetIcon } from '../icons/AgentPresetIcon';

function ModalFrame({
  open,
  onClose,
  title,
  widthClass = 'w-[480px]',
  children
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  widthClass?: string;
  children: React.ReactNode;
}): React.JSX.Element | null {
  if (!open) return null;
  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[1px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className={`fixed top-1/2 left-1/2 z-50 ${widthClass} max-w-[94vw] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-floating-border bg-[var(--dialog-surface)] p-5 text-foreground shadow-floating outline-none`}
        >
          <Dialog.Title className="mb-3 text-[15px] font-semibold">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function WorkspaceModals(): React.JSX.Element {
  const activeModal = useAppStore((s) => s.activeModal);
  const closeModal = useAppStore((s) => s.closeModal);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const projects = useAppStore((s) => s.projects);
  const presets = useAppStore((s) => s.presets);
  const modalAgentPresetId = useAppStore((s) => s.modalAgentPresetId);
  const pendingDeleteWorktree = useAppStore((s) => s.pendingDeleteWorktree);
  const pendingDiscardChange = useAppStore((s) => s.pendingDiscardChange);

  const addProjectPath = useAppStore((s) => s.addProjectPath);
  const createWorktree = useAppStore((s) => s.createWorktree);
  const deleteWorktree = useAppStore((s) => s.deleteWorktree);
  const launchAgent = useAppStore((s) => s.launchAgent);
  const fanOutAgents = useAppStore((s) => s.fanOutAgents);
  const confirmDiscardFile = useAppStore((s) => s.confirmDiscardFile);

  const [repoPath, setRepoPath] = useState('');
  const [wtBranch, setWtBranch] = useState('');
  const [wtBase, setWtBase] = useState('');
  const [wtLabel, setWtLabel] = useState('');
  const [branches, setBranches] = useState<string[]>([]);
  const [agentPrompt, setAgentPrompt] = useState('');
  const [fanOutPrompt, setFanOutPrompt] = useState('');
  const [fanOutSelected, setFanOutSelected] = useState<string[]>(['claude', 'codex', 'antigravity']);
  const [busy, setBusy] = useState(false);
  const submittingAgentRef = useRef(false);

  useEffect(() => {
    if ((activeModal === 'create-worktree' || activeModal === 'fan-out') && activeProjectId) {
      void engineClient
        .listProjectBranches(activeProjectId)
        .then((list) => {
          setBranches(list);
          if (!wtBase && list[0]) setWtBase(list[0]);
        })
        .catch(() => setBranches([]));
    }
    if (activeModal === 'agent-prompt') setAgentPrompt('');
    if (activeModal === 'create-worktree') {
      setWtBranch('');
      setWtLabel('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeModal, activeProjectId]);

  const targetProjectId = activeProjectId ?? projects[0]?.id ?? null;

  return (
    <>
      {/* Add Project or Repository by Path */}
      <ModalFrame open={activeModal === 'add-repo'} onClose={closeModal} title="Add Project or Git Repository">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!repoPath.trim() || busy) return;
            setBusy(true);
            try {
              await addProjectPath(repoPath.trim());
              setRepoPath('');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3"
        >
          <label className="block space-y-1 text-xs">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <FolderGit2 className="size-3.5" />
              Local folder or Git repository path
            </span>
            <input
              autoFocus
              value={repoPath}
              onChange={(e) => setRepoPath(e.target.value)}
              placeholder="C:\Repos\my-project"
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono text-xs outline-none focus:border-ring"
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 cursor-pointer rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !repoPath.trim()}
              className="h-8 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-45"
            >
              {busy ? 'Adding...' : 'Add Project'}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Create Worktree */}
      <ModalFrame
        open={activeModal === 'create-worktree'}
        onClose={closeModal}
        title="Create Worktree"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!targetProjectId || !wtBranch.trim() || busy) return;
            setBusy(true);
            try {
              await createWorktree(
                targetProjectId,
                wtBranch.trim(),
                wtBase.trim() || null,
                wtLabel.trim() || null
              );
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <label className="block space-y-1">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <GitBranchPlus className="size-3.5" />
              New branch name
            </span>
            <input
              autoFocus
              value={wtBranch}
              onChange={(e) => setWtBranch(e.target.value)}
              placeholder="feat/my-task"
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono outline-none focus:border-ring"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-muted-foreground">Base branch / ref</span>
            <select
              value={wtBase}
              onChange={(e) => setWtBase(e.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 font-mono outline-none"
            >
              <option value="">Current HEAD</option>
              {branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-muted-foreground">Sidebar label (optional)</span>
            <input
              value={wtLabel}
              onChange={(e) => setWtLabel(e.target.value)}
              placeholder="Defaults to branch name"
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 outline-none focus:border-ring"
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 cursor-pointer rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !wtBranch.trim()}
              className="h-8 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-45"
            >
              {busy ? 'Creating...' : 'Create Worktree'}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Launch Agent With Prompt */}
      <ModalFrame
        open={activeModal === 'agent-prompt'}
        onClose={closeModal}
        title={`Launch ${presets.find((p) => p.id === modalAgentPresetId)?.name ?? modalAgentPresetId}`}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || submittingAgentRef.current) return;
            submittingAgentRef.current = true;
            setBusy(true);
            try {
              await launchAgent(modalAgentPresetId, agentPrompt.trim() || null);
            } finally {
              submittingAgentRef.current = false;
              setBusy(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <label className="block space-y-1">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <AgentPresetIcon presetId={modalAgentPresetId} size={15} />
              Initial prompt (leave empty for interactive session)
            </span>
            <textarea
              autoFocus
              rows={3}
              value={agentPrompt}
              onChange={(e) => setAgentPrompt(e.target.value)}
              placeholder="Explain what the agent should work on..."
              className="w-full rounded-md border border-input bg-background p-2.5 outline-none focus:border-ring"
            />
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 cursor-pointer rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-8 cursor-pointer rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground"
            >
              {busy ? 'Launching...' : 'Launch Agent'}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Fan-Out Modal */}
      <ModalFrame
        open={activeModal === 'fan-out'}
        onClose={closeModal}
        title="Fan-Out Prompt to Multiple Agents"
        widthClass="w-[520px]"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!targetProjectId || fanOutSelected.length === 0 || !fanOutPrompt.trim() || busy) return;
            setBusy(true);
            try {
              await fanOutAgents(targetProjectId, fanOutSelected, fanOutPrompt.trim(), wtBase || null);
              setFanOutPrompt('');
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3 text-xs"
        >
          <p className="text-muted-foreground">
            Spawns N agents in N isolated git worktrees side by side in a balanced split grid.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {presets
              .filter((p) => p.id !== 'shell')
              .map((p) => {
                const selected = fanOutSelected.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setFanOutSelected((prev) =>
                        selected ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                      )
                    }
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium transition-colors ${
                      selected
                        ? 'border-ring bg-accent text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <AgentPresetIcon
                      presetId={p.id}
                      command={p.command}
                      name={p.name}
                      size={14}
                    />
                    {p.name}
                  </button>
                );
              })}
          </div>
          <textarea
            autoFocus
            rows={3}
            value={fanOutPrompt}
            onChange={(e) => setFanOutPrompt(e.target.value)}
            placeholder="Shared prompt dispatched to each isolated worktree..."
            className="w-full rounded-md border border-input bg-background p-2.5 outline-none focus:border-ring"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 cursor-pointer rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || fanOutSelected.length === 0 || !fanOutPrompt.trim()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-45"
            >
              <Zap className="size-3.5" />
              {busy ? 'Launching...' : `Launch ${fanOutSelected.length} Worktrees`}
            </button>
          </div>
        </form>
      </ModalFrame>

      {/* Force Delete Dirty Worktree */}
      <ModalFrame
        open={activeModal === 'force-delete' && pendingDeleteWorktree !== null}
        onClose={closeModal}
        title="Delete Dirty Worktree?"
        widthClass="w-[420px]"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-start gap-2.5 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-foreground">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div>
              <strong>{pendingDeleteWorktree?.worktree.label}</strong> has{' '}
              {pendingDeleteWorktree?.changedCount} uncommitted file(s). Force deleting will
              permanently discard those changes and close its terminals.
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 cursor-pointer rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() =>
                pendingDeleteWorktree && void deleteWorktree(pendingDeleteWorktree.worktree.id, true)
              }
              className="h-8 cursor-pointer rounded-md bg-destructive px-3 text-xs font-medium text-destructive-foreground"
            >
              Force Delete
            </button>
          </div>
        </div>
      </ModalFrame>

      {/* Discard File Confirmation */}
      <ModalFrame
        open={activeModal === 'discard-file' && pendingDiscardChange !== null}
        onClose={closeModal}
        title="Discard File Changes?"
        widthClass="w-[420px]"
      >
        <div className="space-y-3 text-xs">
          <p className="text-muted-foreground">
            {pendingDiscardChange?.isUntracked
              ? 'Delete untracked file '
              : 'Revert uncommitted changes in '}
            <code className="font-mono text-foreground">{pendingDiscardChange?.change.path}</code>?
            This cannot be undone.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="h-8 cursor-pointer rounded-md border border-border px-3 text-xs hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirmDiscardFile()}
              className="h-8 cursor-pointer rounded-md bg-destructive px-3 text-xs font-medium text-destructive-foreground"
            >
              Discard
            </button>
          </div>
        </div>
      </ModalFrame>
    </>
  );
}
