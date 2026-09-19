// Files a person has to reach from outside the app: the browser extension Chrome
// loads, and the helper's config.
//
// In a checkout both sit in the repo and nothing is copied. Inside Tokenburn.app
// they cannot stay where they are: Chrome's Load unpacked dialog does not browse
// into an .app, and the bundle is signed, so a config written there either fails
// or invalidates the signature and is wiped by the next install. So a bundled
// store publishes them into the same Application Support folder the data lives
// in, every start, which also keeps the loaded extension in step with the app.
import { existsSync, mkdirSync, rmSync, cpSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const supportDir = (env = process.env, home = homedir()) =>
  env.TOKENBURN_SUPPORT_DIR || join(home, 'Library', 'Application Support', 'Tokenburn')

// root is the directory holding local/, helper/, extension/ — the repo in a
// checkout, Contents/Resources/resources in the app.
export function publishUserFiles(root, { env = process.env, home = homedir() } = {}) {
  const inBundle = root.includes('.app/Contents/')
  const fromDiskImage = root.startsWith('/Volumes/')
  const bundledExtension = join(root, 'extension')
  const example = join(root, 'helper', 'local-config.example.json')

  if (!inBundle) {
    return {
      extensionDir: existsSync(join(bundledExtension, 'manifest.json')) ? bundledExtension : null,
      helperConfigPath: join(root, 'helper', 'local-config.json'),
      helperConfigExample: existsSync(example) ? example : null,
    }
  }

  const dir = supportDir(env, home)
  const out = { extensionDir: null, helperConfigPath: join(dir, 'local-config.json'), helperConfigExample: null }
  // A mounted disk image is not an install. Publishing from it would leave
  // files behind for an app the person may never keep.
  if (fromDiskImage) return out
  try {
    mkdirSync(dir, { recursive: true })
    if (existsSync(join(bundledExtension, 'manifest.json'))) {
      const target = join(dir, 'extension')
      rmSync(target, { recursive: true, force: true })
      cpSync(bundledExtension, target, { recursive: true })
      out.extensionDir = target
    }
    if (existsSync(example)) {
      const target = join(dir, 'local-config.example.json')
      copyFileSync(example, target)
      out.helperConfigExample = target
    }
  } catch (e) {
    console.error(`could not publish the extension and config example to ${dir}: ${e.message}`)
  }
  return out
}
