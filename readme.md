# KodeWeb IDE 🚀

**KodeWeb** é uma IDE leve e moderna baseada em PHP e JavaScript, projetada para ser hospedada diretamente em um servidor web. Ela permite gerenciar, criar e editar arquivos, gerenciar conexões com Banco de Dados, Git, FTP e SSH, tudo de forma integrada e segura.

![Kodeweb IDE](kodeweb-view.png)

---

## ✨ Funcionalidades Principais

*   **Editor de Código Ace**: Integrado via CDN com tema Darcula, autocomplete inteligente e suporte a realce de sintaxe para dezenas de linguagens e atalhos globais de salvamento.
*   **Gerenciador de Arquivos**: Árvore de arquivos carregada sob demanda. Suporta criação, renomeação, deleção e drag-and-drop de arquivos locais para upload no servidor.
*   **Busca no Conteúdo (`Ctrl+Shift+F`)**: Procure texto em todos os arquivos do projeto, com diferenciar maiúsculas, palavra inteira, expressão regular e filtros de pastas/arquivos (incluir e excluir). Os resultados aparecem agrupados por arquivo e abrem na linha certa; **Substituir tudo** pede confirmação antes de gravar.
*   **Abrir Arquivo Rápido (`Ctrl+P`)**: Busca aproximada pelo nome e pelo caminho (ex.: `apifil` encontra `api/files.php`). Também pelo ícone 🔍 da barra superior.
*   **Comparar Arquivos**: Clique direito em um arquivo da árvore ou numa aba para comparar com outro arquivo, com a aba ativa ou com outra aba aberta, lado a lado (inclusive alterações ainda não salvas).
*   **Abas mais práticas**: Clique direito na aba para fechar a aba, as outras, as da direita, as salvas ou todas, copiar o caminho e reabrir a última aba fechada (`Alt+Shift+T`).
*   **Conflito ao Salvar**: Se o arquivo mudou no disco enquanto estava aberto, o botão **Comparar** mostra as diferenças antes de você decidir.
*   **Preferências do Editor e `.editorconfig`**: Fonte, tamanho, tabulação, espaços ou tabs, quebra de linha e caracteres invisíveis nas Opções. Arquivos `.editorconfig` do projeto são respeitados (indentação, fim de linha, espaços no fim e linha final ao salvar).
*   **Git Integrado**: Painel visual de versionamento! Veja arquivos modificados (Staged/Unstaged), faça commits, push, pull e navegue pelo **histórico**: lista de commits com o grafo das branches, etiquetas de branch e tag, busca na mensagem, branch atual ou todas, e os arquivos de cada commit com o diff lado a lado. Também:
    *   Trocar e criar **branches** e guardar alterações no **stash** (guardar, aplicar, descartar).
    *   **Diff lado a lado**, com preparar ou retirar do commit **trecho por trecho**.
    *   **Blame** do arquivo (quem alterou cada linha) e **desfazer o último commit** (quando ainda não foi enviado).
*   **Terminal Multitarefa (Local e SSH)**: Um terminal emulado que rastreia diretórios locais de forma inteligente. E mais: você pode salvar credenciais SSH (usando senhas criptografadas no servidor) e abrir abas de terminal conectadas diretamente em seus servidores remotos!
*   **Explorador de Banco de Dados (DB Explorer)**:
    *   Suporte a **MySQL**, **PostgreSQL** e **SQLite**.
    *   Navegue por bancos e tabelas visualmente no painel central da IDE.
    *   Editor global de **Consultas SQL Customizadas** com Syntax Highlighting e atalho `Ctrl+Enter` para rodar instruções livres.
    *   **Autocompletar** com nomes de tabelas e colunas do banco selecionado (inclusive depois de `alias.`).
    *   **Histórico** das consultas executadas e **exportação** do resultado em CSV ou `INSERT`.
    *   Interface elegante para listar, editar e gerenciar as conexões.
*   **Cliente FTP e SFTP Embutido**: Salve conexões FTP ou SFTP (via `phpseclib3`, sem extensão extra) e navegue/edite arquivos de servidores remotos diretamente no KodeWeb como se fossem locais.
*   **Funciona no Celular**: Em telas pequenas a IDE ganha uma barra inferior (Arquivos, Editor, Terminal, Git e Banco) e um menu com os outros painéis. Instalada como app no Android, recebe arquivos e textos pelo **Compartilhar**.
*   **Integração com o KodeWeb Explorer**: Com o [KodeWeb Explorer](https://github.com/laraantunes/kodewebexplorer) instalado na mesma hospedagem, **Abrir na IDE** no Explorer abre o arquivo direto aqui.
*   **Busca Global Avançada**: Encontre qualquer termo ou expressão dentro do seu projeto inteiro através do atalho rápido de busca em arquivos.
*   **Criptografia AES-256-CBC**: Todas as senhas (bancos, FTP, SSH, Login) são salvas em sua máquina host de forma blindada, protegidas via chaves dinâmicas na pasta de conexões.

---

## 🛠️ Requisitos do Sistema

1.  **Servidor Web**: Apache (recomendado, com `mod_rewrite` e arquivos `.htaccess`) ou Nginx.
2.  **PHP**: Versão 7.4 ou superior (Totalmente compatível com PHP 8.x).
3.  **Extensões do PHP**:
    *   `openssl` (necessária para criptografia das credenciais).
    *   `pdo` e drivers (ex: `pdo_mysql`, `pdo_pgsql`, `pdo_sqlite`) para banco de dados.
    *   `ftp` (para conexões FTP; o SFTP usa a `phpseclib3` incluída).
    *   Habilitação das funções shell (`shell_exec`, `exec`, `proc_open`) para funcionamento do Git e Terminal local.
    *   (O terminal SSH utiliza internamente a biblioteca `phpseclib3`, não exigindo extensões nativas extras).

---

## 🔒 Instalação e Configuração

### 1. Download e Instalação (Via Release)
A forma oficial e recomendada de instalar o KodeWeb é baixando a versão já empacotada na página de **Releases** do GitHub.

1. Acesse a página de Releases e baixe o arquivo `kodeweb-release.zip` mais recente.
2. Descompacte todo o conteúdo na pasta pública do seu servidor web (por exemplo, `/var/www/html/kodeweb` ou `public_html/kodeweb`).
*(Nota: O `.zip` oficial já inclui a pasta `vendor` com todas as dependências do Composer).*

**Para desenvolvedores:** Caso prefira fazer o deploy via `git clone`, você deverá executar `composer install` manualmente na pasta.

### 2. Rodando com Docker (Recomendado)
O KodeWeb já vem pronto para rodar em containers! Após clonar o repositório ou extrair os arquivos, basta abrir o terminal na pasta do projeto e executar:

```bash
docker-compose up -d --build
```
A IDE estará disponível em `http://localhost:8080`. O container já configura automaticamente o Apache, PHP, as extensões necessárias e o servidor WebSocket para o Terminal Interativo.

**Acessando arquivos locais:** O arquivo `docker-compose.yml` utiliza a variável `KODEWEB_DOCKER_WORKSPACE_ROOT` definida no arquivo `.env` para mapear arquivos da sua máquina. Assim, ao abrir a IDE, basta navegar até `/workspace` para editar seus projetos locais! (Edite a variável `KODEWEB_DOCKER_WORKSPACE_ROOT="D:\"` no seu `.env` conforme desejar).


### 3. Instalação Inicial e Criação de Usuário
O acesso ao KodeWeb é restrito a você.
1. Acesse a pasta da IDE no seu navegador (ex: `http://localhost/kodeweb` ou `http://localhost:8080` se usar Docker).
2. Você será redirecionado para a tela de **Instalação**.
3. Defina seu **Usuário** e **Senha** mestre.
4. O sistema gerará automaticamente uma chave de criptografia interna forte (`.key`) para proteger senhas de bancos, FTP e SSH.

### 4. Permissões de Pasta
O usuário do servidor web (`www-data` ou `http`) deve possuir permissão de escrita e leitura na pasta raiz do KodeWeb, para conseguir gerenciar e salvar arquivos:
```bash
chown -R www-data:www-data /caminho/para/kodeweb
chmod -R 755 /caminho/para/kodeweb
```
*(Se estiver usando Docker, as permissões já são configuradas automaticamente na imagem).*

### 5. Atualização Inteligente (One-Click Update)
Não é mais necessário usar o terminal para manter a IDE atualizada! O KodeWeb conta com um **Atualizador Integrado**. 
Basta abrir o menu `Opções` -> `Sobre` na interface e clicar em **Buscar Atualizações**. A IDE fará o download silencioso do `.zip` da última release do GitHub e se auto-atualizará sem apagar suas configurações ou bancos de dados salvos.

---

## ⌨️ Atalhos Úteis

*   **Salvar arquivo**: `Ctrl + S` (Windows/Linux) ou `Cmd + S` (macOS).
*   **Fechar aba**: `Alt + W` / `Option + W`.
*   **Abrir arquivo rápido**: `Ctrl + P` / `Cmd + P`.
*   **Buscar no conteúdo dos arquivos**: `Ctrl + Shift + F`.
*   **Reabrir a última aba fechada**: `Alt + Shift + T`.
*   **Rodar SQL**: `Ctrl + Enter` (dentro da tela de Consulta Customizada do DB Explorer).
*   **Alternar painel lateral**: `Ctrl + B` ou arraste a barra de expansão.
*   **Alternar Markdown Preview**: Abra um arquivo `.md` e clique no botão de preview na janela de edição.

## 📱 No celular

A IDE é responsiva: abra no navegador do celular e, no Chrome, use **Instalar app** para ter o ícone na tela inicial e receber arquivos pelo Compartilhar do Android.

O [KodeWeb Lite](https://github.com/laraantunes/kodeweblite), que era a versão para celular, foi aposentado. Se você usava o Lite, a última versão dele copia as conexões salvas (banco, FTP e SSH) para a IDE instalada ao lado.
