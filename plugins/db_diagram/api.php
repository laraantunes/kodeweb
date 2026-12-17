<?php
// Diagrama do banco: tables, columns, primary keys and foreign keys of a saved connection.
if (!defined('KODEWEB_PLUGIN_API')) { http_response_code(403); exit; }

switch ($action) {
    case 'schema':
        $database = (string)($_POST['database'] ?? '');
        $conn = get_pdo_connection((string)($_POST['connection_id'] ?? ''), $database === '' ? null : $database);
        $pdo = $conn['pdo'];
        $driver = $conn['driver'];
        $tables = [];   // name => [columns => [[name, type, pk, nullable]], rows => int|null]
        $fks = [];      // [from, from_col, to, to_col, constraint]
        $limit = 400;   // tables

        if ($driver === 'mysql') {
            $rows = $pdo->query("SELECT c.TABLE_NAME, c.COLUMN_NAME, c.COLUMN_TYPE, c.COLUMN_KEY, c.IS_NULLABLE
                FROM information_schema.COLUMNS c
                JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
                WHERE c.TABLE_SCHEMA = DATABASE() ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION LIMIT 30000")->fetchAll(PDO::FETCH_NUM);
            foreach ($rows as [$t, $c, $type, $key, $null]) {
                $tables[$t]['columns'][] = [$c, $type, $key === 'PRI', $null === 'YES'];
            }
            foreach ($pdo->query("SELECT TABLE_NAME, TABLE_ROWS FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'")->fetchAll(PDO::FETCH_NUM) as [$t, $n]) {
                if (isset($tables[$t])) $tables[$t]['rows'] = $n === null ? null : (int)$n;
            }
            $rows = $pdo->query("SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, CONSTRAINT_NAME
                FROM information_schema.KEY_COLUMN_USAGE
                WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL AND REFERENCED_TABLE_SCHEMA = DATABASE()")->fetchAll(PDO::FETCH_NUM);
            foreach ($rows as $r) $fks[] = $r;
        } elseif ($driver === 'pgsql') {
            // Tables outside "public" are named schema.table, like the DB explorer does.
            $name = function ($s, $t) { return "CASE WHEN $s = 'public' THEN $t ELSE $s || '.' || $t END"; };
            $rows = $pdo->query("SELECT " . $name('c.table_schema', 'c.table_name') . ", c.column_name,
                    CASE WHEN c.data_type = 'USER-DEFINED' THEN c.udt_name
                         WHEN c.character_maximum_length IS NOT NULL THEN c.data_type || '(' || c.character_maximum_length || ')'
                         ELSE c.data_type END,
                    c.is_nullable
                FROM information_schema.columns c
                JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
                WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
                ORDER BY c.table_schema, c.table_name, c.ordinal_position LIMIT 30000")->fetchAll(PDO::FETCH_NUM);
            foreach ($rows as [$t, $c, $type, $null]) $tables[$t]['columns'][] = [$c, $type, false, $null === 'YES'];
            $pks = $pdo->query("SELECT " . $name('tc.table_schema', 'tc.table_name') . ", kcu.column_name
                FROM information_schema.table_constraints tc
                JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
                WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')")->fetchAll(PDO::FETCH_NUM);
            $pkSet = [];
            foreach ($pks as [$t, $c]) $pkSet[$t . "\0" . $c] = true;
            foreach ($tables as $t => &$info) {
                foreach ($info['columns'] as &$col) $col[2] = isset($pkSet[$t . "\0" . $col[0]]);
                unset($col);
            }
            unset($info);
            $rows = $pdo->query("SELECT " . $name('tc.table_schema', 'tc.table_name') . ", kcu.column_name,
                    " . $name('ccu.table_schema', 'ccu.table_name') . ", ccu.column_name, tc.constraint_name
                FROM information_schema.table_constraints tc
                JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
                JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.constraint_schema = tc.table_schema
                WHERE tc.constraint_type = 'FOREIGN KEY'")->fetchAll(PDO::FETCH_NUM);
            foreach ($rows as $r) $fks[] = $r;
        } elseif ($driver === 'sqlite') {
            $names = $pdo->query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name LIMIT $limit")->fetchAll(PDO::FETCH_COLUMN);
            foreach ($names as $t) {
                $q = '"' . str_replace('"', '""', $t) . '"';
                foreach ($pdo->query("PRAGMA table_info($q)")->fetchAll(PDO::FETCH_ASSOC) as $c) {
                    $tables[$t]['columns'][] = [$c['name'], $c['type'] ?: '', (int)$c['pk'] > 0, (int)$c['notnull'] === 0 && (int)$c['pk'] === 0];
                }
                foreach ($pdo->query("PRAGMA foreign_key_list($q)")->fetchAll(PDO::FETCH_ASSOC) as $f) {
                    $fks[] = [$t, $f['from'], $f['table'], $f['to'] ?? 'id', 'fk_' . $t . '_' . $f['id']];
                }
            }
        } else {
            throw new Exception('Banco não suportado pelo diagrama.');
        }

        $out = [];
        foreach (array_slice($tables, 0, $limit, true) as $t => $info) {
            $out[] = ['name' => (string)$t, 'columns' => $info['columns'] ?? [], 'rows' => $info['rows'] ?? null];
        }
        $links = [];
        foreach ($fks as [$from, $fromCol, $to, $toCol, $constraint]) {
            if (!isset($tables[$from]) || !isset($tables[$to])) continue;
            $links[] = ['from' => (string)$from, 'from_col' => (string)$fromCol, 'to' => (string)$to, 'to_col' => (string)($toCol ?? 'id'), 'name' => (string)$constraint];
        }
        return ['driver' => $driver, 'tables' => $out, 'links' => $links, 'truncated' => count($tables) > $limit];

    default:
        throw new Exception("Ação desconhecida: $action");
}
