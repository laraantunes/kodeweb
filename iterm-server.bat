@echo off
title KodeWeb - Servidor do Terminal Interativo
echo Iniciando Servidor do Terminal Interativo...
if exist "plugins\interactive_terminal\pty-server.exe" (
    "plugins\interactive_terminal\pty-server.exe"
) else (
    php -f plugins\interactive_terminal\server.php
)
pause
