        <div id="options-editor-view" class="hidden">
            <form id="form-options-editor" onsubmit="saveOptionsEditor(event)">
                <div class="form-group" style="margin-top: 15px;">
                    <label class="form-label" for="options-editor-theme">Tema do Editor</label>
                    <select class="form-input" id="options-editor-theme">
                        <optgroup label="Temas Escuros (Dark)">
                            <option value="dracula">Dracula (Padrão)</option>
                            <option value="ambiance">Ambiance</option>
                            <option value="chaos">Chaos</option>
                            <option value="clouds_midnight">Clouds Midnight</option>
                            <option value="cobalt">Cobalt</option>
                            <option value="gob">Green on Black</option>
                            <option value="gruvbox">Gruvbox</option>
                            <option value="idle_fingers">idle Fingers</option>
                            <option value="kr_theme">krTheme</option>
                            <option value="merbivore">Merbivore</option>
                            <option value="merbivore_soft">Merbivore Soft</option>
                            <option value="mono_industrial">Mono Industrial</option>
                            <option value="monokai">Monokai</option>
                            <option value="pastel_on_dark">Pastel on Dark</option>
                            <option value="solarized_dark">Solarized Dark</option>
                            <option value="terminal">Terminal</option>
                            <option value="tomorrow_night">Tomorrow Night</option>
                            <option value="tomorrow_night_blue">Tomorrow Night Blue</option>
                            <option value="tomorrow_night_bright">Tomorrow Night Bright</option>
                            <option value="tomorrow_night_eighties">Tomorrow Night 80s</option>
                            <option value="twilight">Twilight</option>
                            <option value="vibrant_ink">Vibrant Ink</option>
                            <option value="github_dark">GitHub Dark</option>
                        </optgroup>
                        <optgroup label="Temas Claros (Light)">
                            <option value="chrome">Chrome</option>
                            <option value="clouds">Clouds</option>
                            <option value="crimson_editor">Crimson Editor</option>
                            <option value="dawn">Dawn</option>
                            <option value="dreamweaver">Dreamweaver</option>
                            <option value="eclipse">Eclipse</option>
                            <option value="github">GitHub</option>
                            <option value="iplastic">IPlastic</option>
                            <option value="katzenmilch">KatzenMilch</option>
                            <option value="kuroir">Kuroir</option>
                            <option value="solarized_light">Solarized Light</option>
                            <option value="sqlserver">SQL Server</option>
                            <option value="textmate">TextMate</option>
                            <option value="tomorrow">Tomorrow</option>
                            <option value="xcode">XCode</option>
                        </optgroup>
                    </select>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; margin-top: 12px;">
                    <div class="form-group" style="margin: 0;">
                        <label class="form-label" for="options-editor-font">Fonte</label>
                        <select class="form-input" id="options-editor-font">
                            <option value="'Fira Code', monospace">Fira Code</option>
                            <option value="'JetBrains Mono', monospace">JetBrains Mono</option>
                            <option value="Consolas, monospace">Consolas</option>
                            <option value="'Courier New', monospace">Courier New</option>
                            <option value="monospace">Monoespaçada do sistema</option>
                        </select>
                    </div>
                    <div class="form-group" style="margin: 0;">
                        <label class="form-label" for="options-editor-size">Tamanho da fonte</label>
                        <input class="form-input" type="number" id="options-editor-size" min="10" max="28" step="1">
                    </div>
                    <div class="form-group" style="margin: 0;">
                        <label class="form-label" for="options-editor-tab">Tabulação</label>
                        <select class="form-input" id="options-editor-tab">
                            <option value="2">2 espaços</option>
                            <option value="3">3 espaços</option>
                            <option value="4">4 espaços</option>
                            <option value="8">8 espaços</option>
                        </select>
                    </div>
                    <div class="form-group" style="margin: 0;">
                        <label class="form-label" for="options-editor-soft">Ao apertar Tab</label>
                        <select class="form-input" id="options-editor-soft">
                            <option value="1">Inserir espaços</option>
                            <option value="0">Inserir tabulação</option>
                        </select>
                    </div>
                </div>
                <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 14px; font-size: 13px;">
                    <label style="display: flex; gap: 8px; align-items: center; cursor: pointer;"><input type="checkbox" id="options-editor-wrap"> Quebrar linhas longas</label>
                    <label style="display: flex; gap: 8px; align-items: center; cursor: pointer;"><input type="checkbox" id="options-editor-invisibles"> Mostrar espaços e tabulações</label>
                    <label style="display: flex; gap: 8px; align-items: center; cursor: pointer;"><input type="checkbox" id="options-editor-editorconfig"> <span>Respeitar o <code>.editorconfig</code> do projeto (recuo, espaços no fim da linha, linha final)</span></label>
                </div>
                <div class="form-actions" style="margin-top: 15px;">
                    <button type="submit" class="btn btn-primary">Salvar</button>
                </div>
            </form>
        </div>
