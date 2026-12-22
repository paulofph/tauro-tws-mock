const test = require('node:test')
const assert = require('node:assert')
const { recommendationsFor } = require('../catalog')
const fixtures = require('../fixtures.json')

test('no proactive flag → no offers', () => {
  const r = recommendationsFor({ contract: { _id: 'a', contract_number: 'V-1' } }, fixtures)
  assert.equal(r.offers.length, 0)
  assert.ok(r.source.price)
})

test('flagged power contract → one offer with TWS-style metadata', () => {
  const r = recommendationsFor({ contract: { _id: 'b', contract_number: 'V-2', proaktiver_tarifwechsel: true } }, fixtures)
  assert.equal(r.offers.length, 1)
  assert.equal(r.offers[0].metadata.tws_rank, 1)
  assert.match(r.offers[0].id, /^bn-strom-/)
})

test('gas contract gets gas offers', () => {
  const r = recommendationsFor({ contract: { _id: 'c', _title: 'Erdgas Musterstr.', proaktiver_tarifwechsel: true } }, fixtures)
  assert.match(r.offers[0].id, /^bn-gas-/)
})

test('per-contract override wins', () => {
  const f = { ...fixtures, contracts: { 'V-9': { offers: ['bn-strom-flex', 'bn-strom-fix24'] } } }
  const r = recommendationsFor({ contract: { contract_number: 'V-9' } }, f)
  assert.deepEqual(r.offers.map((o) => o.id), ['bn-strom-flex', 'bn-strom-fix24'])
})

test('branch decides the commodity even if the title does not say gas', () => {
  const r = recommendationsFor({ contract: { _id: 'g', _title: 'Vertrag 123', branch: 'gas', proaktiver_tarifwechsel: true } }, fixtures)
  assert.match(r.offers[0].id, /^bn-gas-/)
})

test('contact mode: eligible contracts by CLV, capped at 3, with their journey context params', () => {
  const { contactRecommendationsFor, isContactMode } = require('../catalog')
  const context = { contract: {}, contact: { _id: 'd6c059a7-c5a4-4a13-9ea9-e009d066ec48' } }
  assert.ok(isContactMode(context))
  const r = contactRecommendationsFor(context, fixtures)
  assert.deepEqual(r.offers.map((o) => o.metadata.context_params.vertrag_vertragsnummer), ['SIM-BN-04', 'SIM-BN-01', 'SIM-BN-02'])
  assert.match(r.offers[2].id, /^bn-gas-/)
  // Each offer brings its contract's current tariff
  assert.deepEqual(r.offers.map((o) => o.source.id), ['bn-strom-basis', 'bn-strom-basis', 'bn-gas-basis'])
  assert.deepEqual(r.offers[0].metadata.context_params, {
    contract_id: '522fb952-9782-474e-979d-43ac27629a01',
    vertrag_vertragsnummer: 'SIM-BN-04',
    vertrag_vertragstitel: 'Strom · Emmendingen (SIM-BN-04)',
    profile_contact_id: 'd6c059a7-c5a4-4a13-9ea9-e009d066ec48'
  })
  assert.ok(r.source.price)
})

test('offers carry a highlight config: selling point and price difference', () => {
  const r = recommendationsFor({ contract: { _id: 'h', branch: 'power', proaktiver_tarifwechsel: true } }, fixtures)
  assert.equal(r.offers[0].highlight_config.unique_selling_point, r.offers[0].features[0])
  assert.equal(r.offers[0].highlight_config.total.enabled, true)
  assert.equal(r.source.highlight_config, undefined)
})
