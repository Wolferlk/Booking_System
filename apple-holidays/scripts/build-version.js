/**
 * The version shown at the bottom of the sidebar, worked out at build time.
 *
 *   v<major>.<minor>.<commit count>   e.g. v1.1.1538
 *
 * major.minor come from package.json: raise them by hand for a big release.
 * The last number is the commit count, so it goes up by itself with every new
 * piece of code and nobody has to edit a file (an edited tracked file on the
 * server would block `git pull --ff-only`). Rebuilding the same code keeps the
 * number; the build time still changes.
 *
 * Without usable git history (no .git, shallow clone) the package.json version
 * is used as it is.
 */
const { execFileSync } = require('child_process')
const pkg = require('../package.json')

function git(...args) {
  return execFileSync('git', args, { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, windowsHide: true }).trim()
}

function readVersion() {
  try {
    if (git('rev-parse', '--is-shallow-repository') === 'true') return pkg.version
    const commits = git('rev-list', '--count', 'HEAD')
    if (!/^\d+$/.test(commits)) return pkg.version
    const [major, minor] = pkg.version.split('.')
    return `${major}.${minor}.${commits}`
  } catch {
    return pkg.version
  }
}

/**
 * `next build` loads next.config.js again in each worker process. The first
 * load leaves its answer in process.env, which the workers inherit, so the
 * server and browser bundles always carry the same text.
 */
function buildVersion() {
  process.env.OPS_BUILD_VERSION ||= readVersion()
  process.env.OPS_BUILD_TIME ||= new Date().toISOString()
  return { version: process.env.OPS_BUILD_VERSION, builtAt: process.env.OPS_BUILD_TIME }
}

module.exports = { buildVersion }
