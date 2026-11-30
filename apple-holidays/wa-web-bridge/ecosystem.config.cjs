/**
 * PM2 config for the Temp WhatsApp bridge. One copy only (fork mode): two
 * copies would fight over the same phone logins.
 *
 *   cd wa-web-bridge && npm ci --omit=dev && pm2 start ecosystem.config.cjs && pm2 save
 */
module.exports = {
  apps: [{
    name: 'wa-web-bridge',
    script: 'server.mjs',
    cwd: __dirname,
    exec_mode: 'fork',
    instances: 1,
    autorestart: true,
    restart_delay: 5000,
    max_restarts: 20,
    max_memory_restart: '500M',
    kill_timeout: 5000,
    env: { NODE_ENV: 'production' },
  }],
}
