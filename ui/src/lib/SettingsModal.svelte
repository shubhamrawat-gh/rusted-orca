<script lang="ts">
  import type { AppConfig, ShellOption } from './types';

  interface Props {
    config: AppConfig;
    configPath: string | null;
    shells: ShellOption[];
    saving: boolean;
    onSave: (next: AppConfig) => Promise<void>;
    onClose: () => void;
  }

  let { config, configPath, shells, saving, onSave, onClose }: Props = $props();

  let draft = $state<AppConfig | null>(null);
  let scrollbackMb = $state(4);

  $effect(() => {
    draft = structuredClone(config);
    scrollbackMb = Math.max(1, Math.round(config.scrollback_cap_bytes / (1024 * 1024)));
  });

  async function submit(ev: SubmitEvent): Promise<void> {
    ev.preventDefault();
    if (!draft || saving) return;
    const next: AppConfig = {
      ...draft,
      scrollback_cap_bytes: Math.max(1, Math.min(64, Math.round(scrollbackMb))) * 1024 * 1024
    };
    await onSave(next);
  }
</script>

{#if draft}
  <div
    class="modal-backdrop"
    role="presentation"
    onclick={(ev) => {
      if (ev.target === ev.currentTarget) onClose();
    }}
  >
    <div class="settings-card" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header class="settings-head">
        <div>
          <h2 id="settings-title">Settings</h2>
          {#if configPath}
            <p class="config-path" title={configPath}>TOML (hot-reloaded): <code>{configPath}</code></p>
          {/if}
        </div>
        <button type="button" class="close-btn" aria-label="Close settings" onclick={onClose}>×</button>
      </header>

      <form class="settings-form" onsubmit={submit}>
        <div class="grid-two">
          <label class="field">
            <span>Theme</span>
            <select class="input" bind:value={draft.theme}>
              <option value="dark">Dark (default)</option>
              <option value="light">Light</option>
            </select>
          </label>
          <label class="field">
            <span>Default Shell</span>
            <select
              class="input"
              value={draft.default_shell ?? ''}
              onchange={(ev) => {
                if (draft) {
                  draft.default_shell = ev.currentTarget.value || null;
                }
              }}
            >
              <option value="">Auto-detect</option>
              {#each shells as sh (sh.id)}
                <option value={sh.id}>{sh.label}</option>
              {/each}
            </select>
          </label>
        </div>

        <div class="grid-two">
          <label class="field">
            <span>Terminal Font Size (px)</span>
            <input class="input" type="number" min="9" max="28" bind:value={draft.font_size} />
          </label>
          <label class="field">
            <span>Per-Session Scrollback Cap (MiB)</span>
            <input class="input" type="number" min="1" max="64" bind:value={scrollbackMb} />
          </label>
        </div>

        <label class="field">
          <span>Terminal Font Family</span>
          <input class="input" type="text" bind:value={draft.font_family} />
        </label>

        <label class="toggle-row">
          <input type="checkbox" bind:checked={draft.notifications_muted} />
          <span>Mute desktop &amp; in-app agent notifications</span>
        </label>

        <div class="kb-section">
          <p class="kb-title">Keybindings (Mod = Ctrl / Cmd)</p>
          <div class="grid-two">
            <label class="field">
              <span>Command Palette</span>
              <input class="input" type="text" bind:value={draft.keybindings.command_palette} />
            </label>
            <label class="field">
              <span>New Tab</span>
              <input class="input" type="text" bind:value={draft.keybindings.new_tab} />
            </label>
            <label class="field">
              <span>Split Right</span>
              <input class="input" type="text" bind:value={draft.keybindings.split_right} />
            </label>
            <label class="field">
              <span>Split Down</span>
              <input class="input" type="text" bind:value={draft.keybindings.split_down} />
            </label>
            <label class="field">
              <span>Close Pane</span>
              <input class="input" type="text" bind:value={draft.keybindings.close_pane} />
            </label>
            <label class="field">
              <span>Zoom Pane</span>
              <input class="input" type="text" bind:value={draft.keybindings.zoom_pane} />
            </label>
            <label class="field">
              <span>Toggle Git Panel</span>
              <input class="input" type="text" bind:value={draft.keybindings.toggle_git} />
            </label>
            <label class="field">
              <span>Toggle Files Explorer</span>
              <input class="input" type="text" bind:value={draft.keybindings.toggle_files} />
            </label>
            <label class="field">
              <span>Open Settings</span>
              <input class="input" type="text" bind:value={draft.keybindings.open_settings} />
            </label>
          </div>
        </div>

        <div class="actions">
          <button type="button" class="icon-btn" onclick={onClose}>Cancel</button>
          <button type="submit" class="primary-btn" disabled={saving}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 55;
    background: rgba(0, 0, 0, 0.55);
    display: grid;
    place-items: center;
  }

  .settings-card {
    width: min(560px, 94vw);
    max-height: 86vh;
    overflow-y: auto;
    background: var(--bg-elevated);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: 16px;
    box-shadow: var(--shadow-floating);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .settings-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 8px;
  }

  .settings-head h2 {
    margin: 0;
    font-size: var(--text-lg);
  }

  .config-path {
    margin: 4px 0 0;
    font-size: var(--text-2xs);
    color: var(--text-muted);
    word-break: break-all;
  }

  .close-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    font-size: var(--text-lg);
    cursor: pointer;
  }

  .settings-form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .grid-two {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: var(--text-xs);
    color: var(--text-secondary);
  }

  .input {
    background: var(--bg-terminal);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 5px 8px;
    font-size: var(--text-xs);
    font-family: var(--font-mono);
  }

  .toggle-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--text-sm);
    color: var(--text-primary);
    cursor: pointer;
  }

  .kb-section {
    border-top: 1px solid var(--border-subtle);
    padding-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kb-title {
    margin: 0;
    font-size: var(--text-xs);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    font-weight: 600;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }

  .icon-btn {
    background: transparent;
    color: var(--text-secondary);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    padding: 4px 10px;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .primary-btn {
    background: var(--accent);
    color: var(--text-inverse);
    border: none;
    border-radius: var(--radius-sm);
    padding: 4px 12px;
    font-size: var(--text-xs);
    font-weight: 600;
    cursor: pointer;
  }
</style>
