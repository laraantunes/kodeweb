<!-- Git Explorer Panel -->
<div id="git-explorer-container" class="hidden" style="position: absolute; top: 0; left: 0; right: 0; bottom: 0; background-color: var(--bg-primary); z-index: 5; overflow-y: auto; padding: 20px;">
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px; padding-bottom: 10px; border-bottom: 1px solid var(--border-color);">
        <h3 style="margin: 0; color: var(--text-primary); display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 20px;">🌿</span> Git Integrado
        </h3>
        <div style="display: flex; gap: 8px;">
            <button class="btn btn-sm btn-primary" id="git-refresh-btn" title="Atualizar Status">🔄 Atualizar</button>
        </div>
    </div>
    
    <div style="margin-bottom: 20px;">
        <label style="display: block; margin-bottom: 5px; color: var(--text-muted); font-size: 12px;">Repositório:</label>
        <select id="git-repo-select" class="form-input" style="width: 100%; max-width: 400px;">
            <option value="">Carregando projetos...</option>
        </select>
        <span id="git-current-branch" style="display: none; margin-left: 10px; padding: 3px 8px; background: var(--bg-hover); border-radius: 4px; font-size: 12px; color: var(--accent-primary);"></span>
        <span id="git-sync-status" style="display: none; margin-left: 5px; font-size: 12px; color: var(--text-muted);"></span>
        <div id="git-branch-bar" class="git-branch-bar" style="display: none;">
            <label style="font-size: 12px; color: var(--text-muted);" for="git-branch-select">Branch</label>
            <select id="git-branch-select" class="form-input" style="max-width: 260px; padding: 4px 8px; font-size: 12px;"></select>
            <button class="btn btn-sm" id="git-new-branch-btn" title="Criar uma branch a partir da atual e trocar para ela">＋ Nova branch</button>
            <button class="btn btn-sm" id="git-stash-btn" title="Guardar alterações sem commitar (stash)">📦 Stash ▾</button>
            <button class="btn btn-sm" id="git-undo-commit-btn" title="Desfaz o último commit e mantém as alterações no stage">↶ Desfazer último commit</button>
        </div>
    </div>

    <div style="display: flex; gap: 20px; height: calc(100% - 150px); min-height: 400px;">
        
        <!-- Left Column: Staging Area -->
        <div style="flex: 1; display: flex; flex-direction: column; gap: 15px; border-right: 1px solid var(--border-color); padding-right: 20px;">
            
            <div style="flex: 1; display: flex; flex-direction: column; min-height: 0;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin: 0 0 10px 0;">
                    <h4 style="margin: 0; font-size: 14px;">Staged Changes (A commitar)</h4>
                    <button class="btn btn-sm" id="git-unstage-all-btn" title="Remover todos do Stage" style="font-size:10px; padding:2px 6px;">➖ Todos</button>
                </div>
                <div id="git-staged-files" style="flex: 1; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-secondary); overflow-y: auto; padding: 5px;">
                    <!-- Staged files here -->
                </div>
            </div>

            <div style="flex: 1; display: flex; flex-direction: column; min-height: 0;">
                <div style="display: flex; justify-content: space-between; align-items: center; margin: 0 0 10px 0;">
                    <h4 style="margin: 0; font-size: 14px;">Unstaged Changes</h4>
                    <button class="btn btn-sm btn-primary" id="git-stage-all-btn" title="Adicionar todos ao Stage" style="font-size:10px; padding:2px 6px;">➕ Todos</button>
                </div>
                <div id="git-unstaged-files" style="flex: 1; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-secondary); overflow-y: auto; padding: 5px;">
                    <!-- Unstaged files here -->
                </div>
            </div>
            
            <div style="margin-top: 10px;">
                <input type="text" id="git-commit-msg" class="form-input" placeholder="Mensagem do commit..." style="width: 100%; margin-bottom: 10px;">
                <div style="display: flex; gap: 10px;">
                    <button class="btn btn-primary" id="git-commit-btn" style="flex: 1;">✓ Commit</button>
                    <button class="btn" id="git-pull-btn" title="Git Pull">⬇ Pull</button>
                    <button class="btn" id="git-push-btn" title="Git Push">⬆ Push</button>
                </div>
            </div>
            
        </div>
        
        <!-- Right Column: commit history -->
        <div class="git-history" style="flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0;">
            <div class="git-history-head">
                <h4 style="margin: 0; font-size: 14px;">Histórico</h4>
                <input type="search" id="git-log-search" class="form-input" placeholder="Buscar na mensagem…" autocomplete="off">
                <select id="git-log-scope" class="form-input" title="Quais commits mostrar">
                    <option value="current">Branch atual</option>
                    <option value="all">Todas as branches</option>
                </select>
            </div>
            <div id="git-log-list" class="git-log-list"></div>
        </div>

    </div>
</div>
