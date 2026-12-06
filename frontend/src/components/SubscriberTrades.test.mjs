import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { build } from 'esbuild'

// Bundle the actual components with an in-memory API so tests never place orders.
const result = await build({
  stdin: {
    contents: `
      import React from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { StaticRouter } from 'react-router-dom/server'
      import SubscriberTrades from './SubscriberTrades'
      export { saveCopyRule, copyInProgress, copyStatusLabel } from '../api/follower'
      export { requests } from '../api/client'
      export { navForRole, navDestinations } from '../roles'
      export const renderTrades = events => renderToStaticMarkup(
        <StaticRouter location="/trades"><SubscriberTrades events={events} loading={false} accountError="" connected={false} /></StaticRouter>
      )
    `,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  packages: 'external',
  plugins: [{
    name: 'mock-broker-api',
    setup(builder) {
      builder.onResolve({ filter: /(?:\.\/|\/api\/)client$/ }, () => ({ path: 'client', namespace: 'mock' }))
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `
        export const requests = []
        export const apiClient = { put: async (url, body) => { requests.push({url, body}); return {data: {status: 'SAVED'}} } }
      ` }))
    },
  }],
})
const module = { exports: {} }
runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url) })
const { renderTrades, saveCopyRule, requests, copyInProgress, copyStatusLabel, navForRole, navDestinations } = module.exports
const event = (overrides = {}) => ({
  id: 'copy-1', host_user_id: 'host-1', host_name: 'Test trader', copy_symbol: 'BTCUSD',
  transaction_type: 'BUY', requested_quantity: 7, filled_quantity: 0, limit_price: 60000,
  status: 'QUEUED', status_reason: 'Waiting for automatic execution', execution_mode: 'PAPER',
  copy_mode: 'AUTO', created_at: '2026-09-21T10:00:00Z', ...overrides,
})

test('saved rules preserve the selected approval mode without activating paused live relationships', async () => {
  for (const execution_mode of ['PAPER', 'LIVE']) {
    await saveCopyRule({ host_user_id: 'host/1', copy_mode: 'MANUAL', execution_mode, copy_enabled: false })
    const request = requests.at(-1)
    assert.equal(request.url, '/api/follower/hosts/host%2F1/settings')
    assert.equal(request.body.copy_mode, 'MANUAL')
    assert.equal(request.body.execution_mode, execution_mode)
    assert.equal(request.body.copy_enabled, false)
  }
})

test('open tab shows queued and open executed copies', () => {
  const html = renderTrades([
    event(), event({ id: 'copy-2', status: 'PAPER_EXECUTED', filled_quantity: 1, remaining_quantity: 1, signal_kind: 'OPEN' }),
    event({ id: 'copy-3', status: 'FAILED', status_reason: 'Daily limit reached' }),
  ])
  for (const label of ['queued', 'Executed (simulated)']) assert.ok(html.includes(label))
  assert.ok(!html.includes('Daily limit reached'))
  assert.ok(!html.includes('Approve paper'))
  assert.ok(!html.includes('Execute live'))
})

test('queued orders do not display requested quantity as filled or a reference as entry', () => {
  const html = renderTrades([event()])
  assert.match(html, /<td>0<small[^>]*>Requested 7/)
  assert.match(html, /<td>N\/A<small[^>]*>Reference 60,000/)
  assert.match(html, /<strong>N\/A<\/strong>/)
})

test('optional contract size and remaining quantity are used for copy results', () => {
  const html = renderTrades([event({
    status: 'PAPER_EXECUTED', signal_kind: 'OPEN', requested_quantity: 10,
    filled_quantity: 10, remaining_quantity: 4, execution_price: 100,
    contract_value: 0.01, total_pnl: 1, current_price: 110, price_source: 'DELTA_PUBLIC_MARK',
  })])
  assert.ok(html.includes('Remaining 4'))
  assert.ok(html.includes('10%'))
  assert.ok(html.includes('Open'))
  assert.ok(html.includes('Delta mark'))
  assert.ok(html.includes('Close'))
})

test('empty open copy list explains how to start copying', () => {
  const html = renderTrades([])
  assert.ok(html.includes('No open copied positions'))
  assert.ok(html.includes('Open'))
  assert.ok(html.includes('Closed'))
})

test('manual approval signals remain actionable', () => {
  assert.equal(copyInProgress(event({ status: 'AWAITING_APPROVAL' })), true)
  assert.equal(copyStatusLabel('AWAITING_APPROVAL'), 'Awaiting approval')
  for (const status of ['QUEUED', 'SUBMITTING', 'SUBMITTED']) assert.equal(copyInProgress(event({ status })), true)
})


test('host discovery and account performance are available outside Copy Trading', () => {
  const destinations = mode => navDestinations(navForRole('subscriber', true, mode))
  assert.ok(destinations().includes('/discover'))
  assert.ok(destinations().includes('/performance'))
  assert.ok(destinations('MANUAL').includes('/trades'))
  assert.ok(!destinations().includes('/my-hosts'))
  assert.ok(!destinations('MANUAL').includes('/my-hosts'))
  assert.ok(destinations('COPY').includes('/discover'))
  assert.ok(destinations('COPY').includes('/my-hosts'))
  assert.equal(navForRole('subscriber', true)[0].label, 'Automated trading')
  assert.equal(navForRole('subscriber', true, 'MANUAL')[0].label, 'Manual trading')
})

test('hosts retain their original desk and performance navigation in every stored mode', () => {
  for (const mode of [undefined, 'AUTOMATED', 'MANUAL', 'COPY']) {
    const navigation = navForRole('host', true, mode)
    assert.equal(navigation[0].label, 'Host desk')
    assert.deepEqual(Array.from(navigation, item => item.to), ['/dashboard', '/performance', '/markets', '/account'])
  }
})
