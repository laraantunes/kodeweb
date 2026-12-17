// Snippets: Ace snippets per language, registered from the plugin settings (or the
// defaults below). Type the name and press Tab, or pick it from the autocomplete list.
(function () {
    if (!window.KodeWeb) return;
    const P = 'snippets';
    const DEFAULTS = {
        "php": "# Laravel\nsnippet route\n\tRoute::${1:get}('${2:/caminho}', [${3:Controller}::class, '${4:index}'])->name('${5:nome}');\nsnippet routeg\n\tRoute::middleware(['${1:auth}'])->group(function () {\n\t\t${2}\n\t});\nsnippet dd\n\tdd(${1:\\$var});\nsnippet rel\n\tpublic function ${1:posts}(): ${2:HasMany}\n\t{\n\t\treturn \\$this->${3:hasMany}(${4:Post}::class);\n\t}\nsnippet scope\n\tpublic function scope${1:Active}(\\$query)\n\t{\n\t\treturn \\$query->where('${2:active}', ${3:true});\n\t}\nsnippet validate\n\t\\$data = \\$request->validate([\n\t\t'${1:campo}' => ['${2:required}'],\n\t]);\nsnippet migcol\n\t\\$table->${1:string}('${2:nome}')${3:->nullable()};\nsnippet fn\n\tpublic function ${1:nome}(${2}): ${3:void}\n\t{\n\t\t${4}\n\t}\nsnippet try\n\ttry {\n\t\t${1}\n\t} catch (Throwable \\$e) {\n\t\t${2:report(\\$e);}\n\t}\n# Livewire\nsnippet lwprop\n\tpublic ${1:string} \\$${2:campo} = ${3:''};\nsnippet lwaction\n\tpublic function ${1:salvar}(): void\n\t{\n\t\t\\$this->validate();\n\t\t${2}\n\t}\nsnippet lwrender\n\tpublic function render()\n\t{\n\t\treturn view('livewire.${1:nome}');\n\t}\n# Blade\nsnippet bif\n\t@if (${1:\\$condicao})\n\t\t${2}\n\t@endif\nsnippet bforeach\n\t@foreach (${1:\\$itens} as ${2:\\$item})\n\t\t${3}\n\t@endforeach\nsnippet bforelse\n\t@forelse (${1:\\$itens} as ${2:\\$item})\n\t\t${3}\n\t@empty\n\t\t${4:Nada por aqui.}\n\t@endforelse\nsnippet bsection\n\t@section('${1:content}')\n\t\t${2}\n\t@endsection\nsnippet bcomp\n\t<x-${1:componente} ${2}>\n\t\t${3}\n\t</x-${1}>\nsnippet bwire\n\twire:${1:click}=\"${2:acao}\"\nsnippet bcsrf\n\t<form method=\"POST\" action=\"{{ route('${1:nome}') }}\">\n\t\t@csrf\n\t\t${2}\n\t</form>\n",
        "javascript": "snippet log\n\tconsole.log(${1});\nsnippet afn\n\tconst ${1:nome} = async (${2}) => {\n\t\t${3}\n\t};\nsnippet fetchj\n\tconst res = await fetch(${1:url}, { method: '${2:POST}', body: ${3:formData} });\n\tconst data = await res.json();\nsnippet qs\n\tdocument.querySelector('${1:#id}')\nsnippet on\n\t${1:el}.addEventListener('${2:click}', (e) => {\n\t\t${3}\n\t});\nsnippet tryc\n\ttry {\n\t\t${1}\n\t} catch (err) {\n\t\t${2:console.error(err);}\n\t}\n",
        "html": "snippet html5\n\t<!DOCTYPE html>\n\t<html lang=\"pt-br\">\n\t<head>\n\t\t<meta charset=\"UTF-8\">\n\t\t<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n\t\t<title>${1:Título}</title>\n\t</head>\n\t<body>\n\t\t${2}\n\t</body>\n\t</html>\nsnippet link\n\t<link rel=\"stylesheet\" href=\"${1:style.css}\">\nsnippet script\n\t<script src=\"${1:script.js}\"></script>\nsnippet img\n\t<img src=\"${1}\" alt=\"${2}\" loading=\"lazy\">\n",
        "css": "snippet flex\n\tdisplay: flex;\n\talign-items: ${1:center};\n\tjustify-content: ${2:space-between};\n\tgap: ${3:8px};\nsnippet grid\n\tdisplay: grid;\n\tgrid-template-columns: repeat(${1:auto-fill}, minmax(${2:200px}, 1fr));\n\tgap: ${3:16px};\nsnippet media\n\t@media (max-width: ${1:768px}) {\n\t\t${2}\n\t}\nsnippet center\n\tposition: absolute;\n\ttop: 50%;\n\tleft: 50%;\n\ttransform: translate(-50%, -50%);\n"
};
    // Ace scopes: blade files use the php mode, so Blade snippets live in "php" too.
    const SCOPES = { php: ['php'], javascript: ['javascript', 'typescript', 'jsx', 'tsx'], html: ['html', 'php'], css: ['css', 'scss', 'less'] };
    let registered = [];

    function manager() {
        try { return ace.require('ace/snippets').snippetManager; } catch (e) { return null; }
    }

    function apply() {
        const sm = manager();
        if (!sm) return;
        applying = true;
        try { applyTo(sm); } finally { applying = false; }
    }

    function applyTo(sm) {
        registered.forEach(([list, scope]) => sm.unregister(list, scope));
        registered = [];
        const s = KodeWeb.settings(P, DEFAULTS);
        Object.keys(SCOPES).forEach(lang => {
            const text = String(s[lang] || '');
            if (!text.trim()) return;
            SCOPES[lang].forEach(scope => {
                const list = sm.parseSnippetFile(text);
                sm.register(list, scope);
                registered.push([list, scope]);
            });
        });
    }

    // Ace loads its own snippets for a language the first time that language opens, and a
    // name both have (try, fn...) would then point to Ace's. Ours register again after it.
    let applying = false, pending = null;
    function watchAce() {
        const sm = manager();
        if (!sm || !sm.on) return;
        // Not filtered by e.scope: Ace 1.32 sends the scope of the last snippet it read
        // (php.js arrives as "html-tag").
        sm.on('registerSnippets', () => {
            if (applying) return;
            clearTimeout(pending);
            pending = setTimeout(apply, 0);
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (state.editor) state.editor.setOptions({ enableSnippets: true });
        apply();
        watchAce();
    });
    KodeWeb.on('settings:' + P, apply);

    KodeWeb.addCommand({
        id: 'snippets.list',
        title: 'Snippets: ver os da linguagem atual',
        run: () => {
            const tab = KodeWeb.activeTab();
            const sm = manager();
            if (!tab || !sm) return;
            const scope = (tab.session.getMode().$id || '').split('/').pop();
            const names = Object.keys((sm.snippetNameMap || {})[scope] || {});
            KodeWeb.toast(names.length ? 'Snippets de ' + scope + ': ' + names.join(', ') : 'Nenhum snippet para ' + scope + '.', 'info');
        }
    });

    const help = 'Formato do Ace: "snippet nome" e o corpo na linha de baixo, recuado com Tab. ${1:texto} marca os campos e \\$ escreve um cifrão.';
    KodeWeb.addOptions(P, KodeWeb.optionsForm([
        { key: 'php', label: 'PHP, Laravel, Livewire e Blade', type: 'textarea', rows: 10, help },
        { key: 'javascript', label: 'JavaScript e TypeScript', type: 'textarea', rows: 8 },
        { key: 'html', label: 'HTML (também vale nos .php)', type: 'textarea', rows: 6 },
        { key: 'css', label: 'CSS, SCSS e Less', type: 'textarea', rows: 6, help: 'Apague o texto de uma linguagem para desligar os snippets dela.' }
    ], DEFAULTS));
})();
