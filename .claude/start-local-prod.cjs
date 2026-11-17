// Sobe o build de produção (next start) apontando para o banco LOCAL (5433),
// para conferir telas sem o lock do next dev. Só para verificação local.
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const root = path.resolve(__dirname, '..')
const envLocal = fs.readFileSync(path.join(root, '.env.development.local'), 'utf8')
const url = (envLocal.match(/^\s*DATABASE_URL\s*=\s*"?([^"\r\n]+)"?/m) || [])[1]
if (!url || !/localhost|127\.0\.0\.1/.test(url)) { console.error('DATABASE_URL local não encontrado'); process.exit(1) }
const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url, META_WHATSAPP_TOKEN: '', SMTP_HOST: '', SMTP_PASS: '', FIREBASE_SERVICE_ACCOUNT_B64: '', NODE_ENV: 'production' }
const port = process.env.PORT || '3010'
const child = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '-p', port], { cwd: root, env, stdio: 'inherit' })
child.on('exit', (code) => process.exit(code ?? 0))
