<!-- Save conflict: the file changed on disk after it was opened -->
<div class="modal-overlay" id="modal-save-conflict">
    <div class="modal-content" style="width: 440px;">
        <h3 class="modal-header">Arquivo alterado no disco</h3>
        <p style="font-size: 13px; margin-bottom: 20px; color: var(--text-muted); line-height: 1.5;">
            <strong id="save-conflict-name" style="color: var(--text-primary);"></strong> foi alterado fora deste editor
            (git pull, Explorer ou outra aba) depois que você abriu. Salvar agora apaga essa mudança.
        </p>
        <div class="form-actions" style="flex-wrap: wrap;">
            <button type="button" class="btn" onclick="closeModal('modal-save-conflict')">Cancelar</button>
            <button type="button" class="btn" id="save-conflict-compare-btn">Comparar</button>
            <button type="button" class="btn" id="save-conflict-reload-btn">Recarregar do disco</button>
            <button type="button" class="btn btn-danger" id="save-conflict-force-btn">Salvar mesmo assim</button>
        </div>
    </div>
</div>
