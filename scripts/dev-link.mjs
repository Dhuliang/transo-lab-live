/**
 * Link or unlink @transo/transo-lab-live into the local Transo Desktop
 * development profile (`transo-agent-dsh/apps/desktop/.desktop-build/development/home/profiles/desktop`)
 * and/or user desktop profile (`~/.dsh/profiles/desktop`) without disturbing
 * unrelated local plugins or lockfiles.
 *
 * Usage:
 *   node scripts/dev-link.mjs            # link into Transo Dev profile
 *   node scripts/dev-link.mjs --all      # link into both Transo Dev and ~/.dsh/profiles/desktop
 *   node scripts/dev-link.mjs --remove   # unlink from Transo Dev profile
 */
import { access, lstat, mkdir, readFile, readlink, rename, symlink, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'

const pluginDir = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(await readFile(resolve(pluginDir, 'package.json'), 'utf8'))
const pkgName = pkg.name
const remove = process.argv.includes('--remove')
const includeUserDesktop = process.argv.includes('--all')

const targets = [
  {
    label: 'Transo Dev Desktop',
    profileDir: resolve(
      pluginDir,
      '../transo-agent-dsh/apps/desktop/.desktop-build/development/home/profiles/desktop',
    ),
  },
  ...(includeUserDesktop
    ? [{ label: 'Transo User Desktop (~/.dsh)', profileDir: resolve(homedir(), '.dsh/profiles/desktop') }]
    : []),
]

async function syncTarget(label, profileDir) {
  const manifestPath = resolve(profileDir, 'package.json')
  const linkPath = resolve(profileDir, 'node_modules', pkgName)
  const text = await readFile(manifestPath, 'utf8')
  const metadata = JSON.parse(text)
  const bundles = metadata.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) {
    throw new Error(`[${label}] Missing dsh.profile.bundles in ${manifestPath}`)
  }

  const spec = `link:${pluginDir}`
  metadata.dependencies ??= {}

  if (metadata.dependencies[pkgName] !== undefined && metadata.dependencies[pkgName] !== spec) {
    throw new Error(`[${label}] Profile uses a different copy of ${pkgName}: ${metadata.dependencies[pkgName]}`)
  }

  const existingLink = await lstat(linkPath).catch((error) => {
    if (error && error.code === 'ENOENT') return undefined
    throw error
  })
  if (existingLink !== undefined) {
    if (!existingLink.isSymbolicLink() || resolve(dirname(linkPath), await readlink(linkPath)) !== pluginDir) {
      throw new Error(`[${label}] Another non-matching entry exists at ${linkPath}`)
    }
  }

  if (remove) {
    if (metadata.dependencies[pkgName] === spec) {
      delete metadata.dependencies[pkgName]
      metadata.dsh.profile.bundles = bundles.filter(id => id !== pkgName)
    }
  } else {
    await access(resolve(pluginDir, 'lib/index.js'))
    await access(resolve(pluginDir, 'lib/client.js'))
    if (existingLink === undefined) {
      await mkdir(dirname(linkPath), { recursive: true })
      await symlink(pluginDir, linkPath, 'dir')
    }
    metadata.dependencies[pkgName] = spec
    if (!bundles.includes(pkgName)) {
      bundles.push(pkgName)
    }
  }

  if (text !== (await readFile(manifestPath, 'utf8'))) {
    throw new Error(`[${label}] Profile package.json changed concurrently; please retry.`)
  }

  const next = `${JSON.stringify(metadata, null, 2)}\n`
  if (next !== text) {
    const tempPath = `${manifestPath}.lab-live-${process.pid}`
    await writeFile(tempPath, next, { mode: 0o600, flag: 'wx' })
    await rename(tempPath, manifestPath)
  }

  if (remove && existingLink !== undefined) {
    await unlink(linkPath)
  }

  console.log(`${remove ? 'Unlinked from' : 'Linked to'} ${label}: ${profileDir}`)
}

for (const target of targets) {
  await syncTarget(target.label, target.profileDir)
}
