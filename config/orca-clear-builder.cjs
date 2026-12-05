const upstream = require('./electron-builder.config.cjs')

const {
  CLEAR_DESKTOP_NAME: productName,
  CLEAR_DESKTOP_ID,
  CLEAR_DESKTOP_REPOSITORY
} = require('../src/shared/app-lifecycle/identity/clear-desktop-distribution.ts')
const version = '1.4.215-rc.1'

/** @type {import('electron-builder').Configuration} */
module.exports = {
  ...upstream,
  appId: CLEAR_DESKTOP_ID,
  productName,
  extraMetadata: {
    name: 'orca-clear',
    productName,
    version,
    homepage: CLEAR_DESKTOP_REPOSITORY
  },
  publish: { provider: 'github', owner: 'zxycode7', repo: 'orca-clear', releaseType: 'draft' },
  mac: { ...upstream.mac, identity: '-', notarize: false },
  dmg: { ...upstream.dmg, artifactName: 'Orca-Clear-${version}-macOS-${arch}.${ext}' },
  win: { ...upstream.win, executableName: productName, signtoolOptions: {} },
  nsis: { ...upstream.nsis, artifactName: 'Orca-Clear-${version}-Windows-${arch}.${ext}' }
}
