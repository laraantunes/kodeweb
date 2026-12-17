        <div id="options-plugins-view" class="hidden">
            <h4 style="margin-bottom: 6px; color: var(--text-primary);">Gerenciador de Plugins</h4>
            <p style="margin: 0 0 12px; font-size: 12px; color: var(--text-muted);">Marque para ligar e desmarque para desligar; ao salvar, a página recarrega. Plugins ligados com ⚙️ Configurar guardam as opções na hora.</p>
            <div id="options-plugins-list" style="display: flex; flex-direction: column; gap: 10px; max-height: 52vh; overflow-y: auto;">
                <div style="text-align: center; color: var(--text-muted); padding: 20px;">Carregando plugins...</div>
            </div>
            <div class="form-actions" style="margin-top: 20px;">
                <button class="btn btn-primary" onclick="savePluginsConfig()">Salvar Plugins</button>
            </div>
        </div>
