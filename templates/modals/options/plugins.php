        <div id="options-plugins-view" class="hidden options-view-fill">
            <h4 style="margin-bottom: 6px; color: var(--text-primary);">Gerenciador de Plugins</h4>
            <p style="margin: 0 0 10px; font-size: 12px; color: var(--text-muted);">Marque para ligar e desmarque para desligar; ao salvar, a página recarrega. Plugins ligados com ⚙️ Configurar guardam as opções na hora.</p>
            <div class="options-plugins-search">
                <svg class="options-plugins-search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                </svg>
                <input type="text" id="options-plugins-search" class="form-input" placeholder="Buscar plugins por nome, descrição ou autor..." autocomplete="off" spellcheck="false" oninput="filterPluginsList()" onkeydown="if (event.key === 'Escape' && this.value) { event.stopPropagation(); clearPluginsSearch(); }">
                <button type="button" id="options-plugins-search-clear" class="options-plugins-search-clear hidden" title="Limpar busca" aria-label="Limpar busca" onclick="clearPluginsSearch()">&times;</button>
            </div>
            <div id="options-plugins-list" class="options-plugins-list">
                <div style="text-align: center; color: var(--text-muted); padding: 20px;">Carregando plugins...</div>
            </div>
            <div class="form-actions" style="margin-top: 14px;">
                <button class="btn btn-primary" onclick="savePluginsConfig()">Salvar Plugins</button>
            </div>
        </div>
