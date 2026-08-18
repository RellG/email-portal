// PM2 process file — starts both the Next.js app and the scheduled-send
// worker together: `pm2 start ecosystem.config.js`.
module.exports = {
  apps: [
    {
      name: 'email-portal',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3300',
      cwd: __dirname,
      env: { NODE_ENV: 'production' },
    },
    {
      name: 'email-queue-worker',
      script: 'scripts/queue-worker.js',
      cwd: __dirname,
      env: { NODE_ENV: 'production' },
    },
  ],
};
