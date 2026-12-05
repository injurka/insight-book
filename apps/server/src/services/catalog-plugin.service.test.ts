import AdmZip from 'adm-zip'
import { expect, it } from 'bun:test'
import { CatalogPluginService, sanitizeDownloadFilename, validateRelativePluginAssetPath } from './catalog-plugin.service'

it('rejects an update archive for another plugin before accessing storage', async () => {
  const zip = new AdmZip()
  zip.addFile('manifest.json', Buffer.from(JSON.stringify({
    id: 'another-plugin',
    name: 'Another plugin',
    version: '2.0.0',
    entryUrl: './remoteEntry.js',
  })))
  const file = new File([new Uint8Array(zip.toBuffer())], 'plugin.zip')
  await expect(new CatalogPluginService().uploadPlugin(1, file, 'selected-plugin'))
    .rejects
    .toThrow('Archive plugin ID does not match the plugin being updated')
})

it('rejects external URLs, data URIs, and traversal in entryUrl/styleUrl', () => {
  expect(validateRelativePluginAssetPath('./remoteEntry.js', 'entryUrl')).toBe('remoteEntry.js')
  expect(validateRelativePluginAssetPath('assets/style.css', 'styleUrl')).toBe('assets/style.css')

  for (const bad of [
    'https://evil.example/remoteEntry.js',
    '//evil.example/remoteEntry.js',
    'data:text/javascript,alert(1)',
    '/etc/passwd',
    '../other/remoteEntry.js',
  ]) {
    expect(() => validateRelativePluginAssetPath(bad, 'entryUrl')).toThrow()
  }

  expect(sanitizeDownloadFilename('my-plugin-v1.0.0"\r\n.zip')).toBe('my-plugin-v1.0.0___.zip')
})
