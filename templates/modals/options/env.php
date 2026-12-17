        <div id="options-env-view" class="hidden">
            <section class="kw-ws" aria-labelledby="kw-ws-title">
                <div class="kw-ws-head">
                    <h3 id="kw-ws-title" class="kw-ws-title">Workspaces</h3>
                    <span class="kw-ws-count" id="kw-ws-count"></span>
                </div>
                <p class="kw-ws-help">A pasta que a IDE abre na árvore de arquivos, no terminal e na busca. Cada workspace guarda as próprias abas abertas.</p>
                <div class="kw-ws-list" id="kw-ws-list" role="list">
                    <div class="kw-ws-empty">Carregando…</div>
                </div>

                <form class="kw-ws-add" id="kw-ws-add-form" onsubmit="kwWsAdd(event)">
                    <div class="kw-ws-add-title">Adicionar workspace</div>
                    <div class="kw-ws-add-row">
                        <div class="kw-ws-field kw-ws-field-name">
                            <label class="form-label" for="kw-ws-name">Nome (opcional)</label>
                            <input type="text" class="form-input" id="kw-ws-name" maxlength="60" placeholder="Ex.: Clientes" autocomplete="off">
                        </div>
                        <div class="kw-ws-field kw-ws-field-path">
                            <label class="form-label" for="kw-ws-path">Caminho da pasta no servidor</label>
                            <input type="text" class="form-input kw-ws-mono" id="kw-ws-path" placeholder="<?= htmlspecialchars(str_replace('\\', '/', dirname(dirname(dirname(dirname(__DIR__)))))) ?>/projeto" autocomplete="off" spellcheck="false">
                        </div>
                        <button type="submit" class="btn btn-primary kw-ws-add-btn">Adicionar</button>
                    </div>
                    <div class="kw-ws-msg" id="kw-ws-msg" role="status">A IDE confere se a pasta existe e se pode ler antes de guardar. Remover só tira da lista: a pasta e os arquivos continuam no disco.</div>
                </form>
            </section>

            <form id="form-options-env" onsubmit="saveOptionsEnv(event)" style="margin-top: 22px;">
                <div class="form-group" style="display: flex; align-items: center; gap: 8px;">
                    <input type="checkbox" id="options-env-local" style="width: 16px; height: 16px;">
                    <label class="form-label" for="options-env-local" style="margin-bottom: 0; cursor: pointer;">Ambiente Local (LOCAL_ENV=1)</label>
                </div>
                <div class="form-actions" style="margin-top: 15px;">
                    <button type="submit" class="btn btn-primary">Salvar Ambiente</button>
                </div>
            </form>
        </div>
