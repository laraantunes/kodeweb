        <div id="options-interface-view" class="hidden">
            <div class="form-group" style="margin-top: 15px;">
                <label class="form-label" for="options-interface-theme">Tema da Interface</label>
                <select class="form-input" id="options-interface-theme" onchange="saveInterfaceTheme(this.value)">
                    <option value="dark">Escuro (Padrão)</option>
                    <option value="light">Claro</option>
                    <option value="auto">Automático (acompanha o sistema)</option>
                </select>
                <p style="font-size: 12px; color: var(--text-muted); margin-top: 8px; line-height: 1.5;">
                    A mudança vale na hora. As cores do código são escolhidas à parte, na aba
                    <a href="#" class="kw-link" onclick="event.preventDefault(); switchOptionsTab('editor')">Editor</a>.
                </p>
            </div>
        </div>
