<?php
// login.php

require_once __DIR__ . '/config.php';

// Desktop: no install/login, access is the app's token (auth.php).
if (kw_is_desktop()) {
    header('Location: ./');
    exit;
}

require_once __DIR__ . '/session.php';

$auth_file = kw_data_dir() . '/auth.enc';

if (!file_exists($auth_file)) {
    header("Location: install.php");
    exit;
}

if (!empty($_SESSION['logged_in'])) {
    header("Location: ./");
    exit;
}

$error = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_once 'encryption.php';
    $username = $_POST['username'] ?? '';
    $password = $_POST['password'] ?? '';

    // Brute-force limit: 5 wrong attempts per IP every 15 minutes.
    $attempts_file = kw_data_dir() . '/login_attempts.json';
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $attempts = file_exists($attempts_file) ? (json_decode(file_get_contents($attempts_file), true) ?: []) : [];
    $now = time();
    foreach ($attempts as $k => $list) {
        $attempts[$k] = array_values(array_filter((array)$list, fn($t) => $t > $now - 900));
        if (!$attempts[$k]) unset($attempts[$k]);
    }
    $blocked = count($attempts[$ip] ?? []) >= 5;

    if ($blocked) {
        $error = 'Muitas tentativas. Aguarde 15 minutos e tente de novo.';
    } elseif (empty($username) || empty($password)) {
        $error = 'Por favor, preencha todos os campos.';
    } else {
        $encData = file_get_contents($auth_file);
        $decData = KodeWebEncryption::decrypt($encData);
        if ($decData) {
            $authData = json_decode($decData, true);
            if ($authData && hash_equals((string)$authData['username'], (string)$username) && password_verify($password, $authData['password'])) {
                unset($attempts[$ip]);
                @file_put_contents($attempts_file, json_encode($attempts));
                session_regenerate_id(true); // new id after login (session fixation)
                $_SESSION['logged_in'] = true;
                header("Location: ./");
                exit;
            } else {
                $attempts[$ip][] = $now;
                @file_put_contents($attempts_file, json_encode($attempts));
                $error = 'Usuário ou senha incorretos.';
            }
        } else {
            $error = 'Erro ao ler o arquivo de autenticação.';
        }
    }
}
?>
<!DOCTYPE html>
<html lang="pt-br">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>KodeWeb - Login</title>
    <link rel="icon" type="image/svg+xml" href="logo.svg">
    <link rel="stylesheet" href="<?= kw_asset('style.css') ?>">
    <link rel="stylesheet" href="<?= kw_asset('theme-light.css') ?>">
    
    <!-- PWA configuration -->
    <link rel="manifest" href="manifest.json?v=<?= urlencode($app_version ?? 'v3.13.0') ?>">
    <meta name="theme-color" content="#140523">
    <script src="<?= kw_asset('app/theme.js') ?>" data-theme="<?= kw_interface_theme() ?>"></script>
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
    <link rel="apple-touch-icon" href="icon-192.png">
    <style>
        body {
            display: flex;
            align-items: center;
            justify-content: center;
            height: 100vh;
            background-color: var(--bg-primary);
        }
        .login-card {
            background-color: var(--bg-secondary);
            border: 1px solid var(--border-color);
            border-radius: 8px;
            padding: 30px;
            width: 380px;
            box-shadow: 0 4px 20px rgb(var(--shadow-rgb, 0 0 0) / calc(0.5 * var(--shadow-k, 1)));
            text-align: center;
        }
        .login-card img {
            width: 64px;
            height: 64px;
            margin-bottom: 16px;
        }
        .login-card h2 {
            margin-bottom: 24px;
            color: var(--text-primary);
            font-size: 20px;
            font-weight: 500;
        }
        .form-group {
            text-align: left;
            margin-bottom: 16px;
        }
        .error-message {
            color: var(--accent-danger);
            font-size: 13px;
            margin-bottom: 16px;
            text-align: center;
        }
        .btn-full {
            width: 100%;
            padding: 10px;
            font-size: 14px;
        }
    </style>
</head>
<body>

    <div class="login-card">
        <img src="logo.svg" alt="KodeWeb Logo">
        <h2>KodeWeb IDE</h2>
        
        <?php if ($error): ?>
            <div class="error-message"><?= htmlspecialchars($error) ?></div>
        <?php endif; ?>

        <form method="POST" action="">
            <div class="form-group">
                <label class="form-label" for="username">Usuário</label>
                <input type="text" class="form-input" id="username" name="username" required autofocus>
            </div>
            
            <div class="form-group">
                <label class="form-label" for="password">Senha</label>
                <input type="password" class="form-input" id="password" name="password" required>
            </div>
            
            <button type="submit" class="btn btn-primary btn-full">Entrar</button>
        </form>
    </div>

    <!-- Register Service Worker in login page -->
    <script>
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('sw.js?v=<?= urlencode($app_version ?? 'v3.13.0') ?>', { updateViaCache: 'none' })
                .then(reg => {
                    reg.update();
                    console.log('Service Worker registrado (login):', reg.scope);
                })
                .catch(err => console.error('Erro ao registrar Service Worker (login):', err));
        }

        // Preserve launched files in IndexedDB if user was redirected to login first
        if ('launchQueue' in window && 'indexedDB' in window) {
            window.launchQueue.setConsumer((launchParams) => {
                if (!launchParams || !launchParams.files || launchParams.files.length === 0) return;
                const req = indexedDB.open('kodeweb_pwa_db', 1);
                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    if (!db.objectStoreNames.contains('pending_files')) {
                        db.createObjectStore('pending_files', { autoIncrement: true });
                    }
                };
                req.onsuccess = (e) => {
                    const db = e.target.result;
                    const tx = db.transaction('pending_files', 'readwrite');
                    const store = tx.objectStore('pending_files');
                    launchParams.files.forEach(fileHandle => {
                        if (!fileHandle.kind || fileHandle.kind === 'file') {
                            store.add(fileHandle);
                        }
                    });
                };
            });
        }
    </script>
</body>
</html>
