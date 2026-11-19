import { pluginE2eConfig } from '@shadestack/e2e/plugin-config'

// The admin, against SHADE's test instance with this plugin installed as a package (SHADE's e2e/plugin-config.ts),
// with the collections of its tests' fixture (test/testing/fixtures/editorial-probe) to schedule, review and release.
export default pluginE2eConfig(new URL('..', import.meta.url), { plugins: [new URL('../test/testing/fixtures/editorial-probe', import.meta.url)] })
