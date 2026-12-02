import AutoImport from 'unplugin-auto-import/vite'
import { autoImportOptionsCfg } from './cfg/auto-import'

async function main() {
  const plugin = AutoImport(autoImportOptionsCfg) as { buildStart?: () => Promise<void> | void }
  await plugin.buildStart?.()
}

void main()
