// Offer generation for the mock TWS. Pure functions so they can be tested without a server.
const fs = require('fs')
const path = require('path')

const FIXTURE_FILE = process.env.FIXTURE_FILE || path.join(__dirname, 'fixtures.json')

const loadFixtures = () => JSON.parse(fs.readFileSync(FIXTURE_FILE, 'utf8'))
const saveFixtures = (fixtures) => fs.writeFileSync(FIXTURE_FILE, JSON.stringify(fixtures, null, 2))

const hash = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)

const commodityOf = (contract = {}) => {
  if (['gas', 'power'].includes(contract.branch)) return contract.branch
  const raw = [contract.commodity, contract.sparte, contract.product_type, contract._title]
    .flat()
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  return /gas|erdgas/.test(raw) ? 'gas' : 'power'
}

const price = (name, unitNet, consumption, unit) => {
  const gross = +(unitNet * 1.19).toFixed(4)
  return {
    name,
    is_composite_price: false,
    currency: 'EUR',
    type: 'recurring',
    billing_period: 'monthly',
    variable_price: true,
    unit,
    variable_input: consumption,
    variable_input_period: 'yearly',
    unit_amount_net_decimal: String(unitNet),
    unit_amount_gross_decimal: String(gross),
    amount_subtotal_decimal: (unitNet * consumption).toFixed(2),
    amount_total_decimal: (gross * consumption).toFixed(2),
    billing_duration_amount: 12,
    billing_duration_unit: 'months',
    notice_time_amount: 1,
    notice_time_unit: 'months'
  }
}

const toProduct = (tpl, consumption, extra = {}) => ({
  id: tpl.id,
  name: tpl.name,
  description: tpl.description,
  features: tpl.features,
  price: price(tpl.price_name || tpl.name, tpl.unit_net, consumption, tpl.unit),
  ...extra
})

/**
 * Build the { source, offers } response for one contract, the way Badenova's TWS + catalog app would.
 * Rule set (first match wins):
 *  1. fixtures.contracts[<contract_number or _id>] — explicit per-contract scenario
 *  2. contract.proaktiver_tarifwechsel !== true → no offers (TWS has no proactive case)
 *  3. default offers for the contract's commodity, rotated deterministically per contract
 */
const recommendationsFor = (context = {}, fixtures = loadFixtures()) => {
  const contract = context.contract || {}
  const key = contract.contract_number || contract._id
  const commodity = commodityOf(contract)
  const catalog = fixtures.catalog[commodity]
  const consumption = Number(contract.annual_consumption || contract.jahresverbrauch) || catalog.default_consumption
  const override = fixtures.contracts[key] || fixtures.contracts[contract._id]

  const source = toProduct(override?.source || catalog.source, consumption)

  let offerTemplates
  if (override) {
    offerTemplates = (override.offers || []).map((o) => (typeof o === 'string' ? catalog.offers.find((c) => c.id === o) : o)).filter(Boolean)
  } else if (fixtures.require_flag && contract.proaktiver_tarifwechsel !== true) {
    offerTemplates = []
  } else {
    const shift = hash(key || '') % catalog.offers.length
    const rotated = [...catalog.offers.slice(shift), ...catalog.offers.slice(0, shift)]
    offerTemplates = rotated.slice(0, fixtures.offers_per_contract || 1)
  }

  const offers = offerTemplates.map((tpl, i) =>
    toProduct(tpl, consumption, {
      // Selling point badge and price difference to the source (what the customer pays today)
      highlight_config: tpl.highlight_config || {
        unique_selling_point: tpl.features?.[0],
        total: { enabled: true, format: 'absolute', only_if_better: false }
      },
      ...(i === 0 && {
        recommendation_settings: {
          is_recommended: true,
          recommended_label: 'Unser Angebot für dich',
          recommended_color: '#0b5394',
          recommended_label_color: '#ffffff'
        }
      }),
      // Mirrors the TWS response fields (MEP-51): rank, do_offer, rule_passed. No CLV, on purpose.
      metadata: {
        tws_rank: i + 1,
        do_offer: true,
        rule_passed: 'proactive',
        mock_contract_key: String(key || '')
      }
    })
  )

  return { source, offers }
}

/**
 * Contact mode (no contract in the request, e.g. the portal overview): the catalog decides which of
 * the contact's contracts get an offer. Mirrors what Badenova's catalog app would do with its own data:
 * eligible contracts (proaktiver_tarifwechsel) sorted by CLV, capped, one top-ranked offer each.
 * The contracts come from fixtures.contacts[<contact _id>], since the mock has no access to epilot.
 */
const contactRecommendationsFor = (context = {}, fixtures = loadFixtures()) => {
  const contracts = fixtures.contacts?.[context.contact?._id] || []
  const cap = fixtures.contact_mode_cap ?? 3
  const picked = contracts
    .filter((c) => c.proaktiver_tarifwechsel === true)
    .sort((a, b) => (b.kundenwert_clv || 0) - (a.kundenwert_clv || 0))
    .slice(0, cap)

  const offers = picked.flatMap((c, i) => {
    const { source: current, offers: [offer] = [] } = recommendationsFor(
      { contract: c },
      { ...fixtures, require_flag: false, offers_per_contract: 1 }
    )
    if (!offer) return []
    return [
      {
        ...offer,
        // This contract's current tariff: the portal compares the offer with it (price difference)
        source: current,
        metadata: {
          ...offer.metadata,
          contact_rank: i + 1,
          kundenwert_clv: c.kundenwert_clv,
          // Journey context params for this offer: the portal forwards all of them to the journey,
          // replacing a param configured on the block with the same key.
          context_params: {
            contract_id: c._id,
            vertrag_vertragsnummer: c.contract_number,
            vertrag_vertragstitel: c.label,
            profile_contact_id: context.contact._id
          }
        }
      }
    ]
  })

  // The response format still needs a source product; in contact mode each offer brings its own.
  const source = toProduct(fixtures.catalog.power.source, fixtures.catalog.power.default_consumption)

  return { source, offers }
}

const isContactMode = (context = {}) => !context.contract?._id && !context.contract?.contract_number

module.exports = { recommendationsFor, contactRecommendationsFor, isContactMode, loadFixtures, saveFixtures, commodityOf }
