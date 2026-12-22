# tauro-tws-mock

Temporary stand-in for Badenova's TWS behind the external product catalog app (PDI-2821).
Dev only, fake data, not committed anywhere.

It answers the `product-recommendations` hook of an epilot `EXTERNAL_PRODUCT_CATALOG` app
component, in the format of the External Catalog Integration Interface
(`.epilot-docs/01-apis/specs/pricing-api-external-catalog.yaml`).

## Run

```bash
cd tauro-tws-mock
MOCK_TOKEN=<any-shared-secret> PORT=3000 npm start
npm test
```

No dependencies, Node >= 20.

## Endpoints

| Method | Path | What |
| --- | --- | --- |
| POST | `/catalog/recommendations/proactive` | The hook. Needs header `x-mock-token: $MOCK_TOKEN`. Returns `{ source, offers }` for `context.contract` |
| GET | `/requests` | Last 50 hook calls (contract id/number, flag, offer ids) |
| GET / PUT | `/fixtures` | Read / replace the fixture set (in-place edit of `fixtures.json`) |
| GET | `/health` | `{ ok: true }` |

Every endpoint except `/health` needs the `x-mock-token` header, e.g.
`curl -H "x-mock-token: $MOCK_TOKEN" <url>/requests`.

## Behaviour (mirrors Badenova SB1, Dec 2026)

1. `fixtures.contracts[<contract_number or _id>]` wins: explicit offers per contract
   (`"offers": ["bn-strom-flex", ...]` or full offer objects, `[]` for "no offer").
2. Otherwise, if `require_flag` is on and the contract does not have
   `proaktiver_tarifwechsel: true` → no offers (TWS has no proactive case).
3. Otherwise `offers_per_contract` offers for the contract's commodity (gas if the
   contract's commodity/title mentions gas, else power), rotated per contract so
   different contracts get different tariffs.

**Contact mode** (prototype for PDI-2821, overview without a contract): when the request has no
contract (`contract: {}`), the mock takes the contact's contracts from `fixtures.contacts[<contact _id>]`,
keeps the ones with `proaktiver_tarifwechsel: true`, sorts them by `kundenwert_clv` (highest first),
keeps `contact_mode_cap` (default 3) and returns one offer per contract. Each offer's `metadata` carries
`contact_rank`, `kundenwert_clv` and `context_params`: the journey context params for that offer
(`contract_id`, `vertrag_vertragsnummer`, `vertrag_vertragstitel`, `profile_contact_id`). The pricing API
passes `metadata` through on the offer's product. The portal forwards every
`context_params` entry to the journey, replacing a param configured on the block with the same key.
Each offer also carries its own `source`: that contract's current tariff, which the portal compares the offer with
(price difference on the Overview tiles). The top-level `source` is only a placeholder in this mode.

Every offer carries a `highlight_config`: its first feature as the selling point badge, and the price
difference to `source` (`total.enabled`). Set `highlight_config` on an offer in `fixtures.json` to override it. `/requests` shows `mode: contact|contract`.

Each offer carries the TWS fields from MEP-51 in `metadata`: `tws_rank`, `do_offer`,
`rule_passed`. There is deliberately **no CLV**: that is the gap PDI-2821 is about.
The first offer is marked recommended.

## Wire it into an epilot org

The epilot pricing-api calls the hook server-side, so the URL must be reachable from
AWS (e.g. a tunnel such as `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`).

Hook on the app's `EXTERNAL_PRODUCT_CATALOG` component (same shape as Badenova's
`prod-recommendations-proactive`, without their OAuth step):

```json
{
  "id": "prod-recommendations-proactive",
  "type": "product-recommendations",
  "name": { "en": "Product Recommendations - Proactive", "de": "Produktvorschläge für Tarifwechsel - proaktiv" },
  "call": {
    "url": "{{ env.mock_url }}/catalog/recommendations/proactive",
    "method": "POST",
    "headers": { "x-mock-token": "{{ env.mock_token }}" }
  }
}
```

with app options `mock_url` (text) and `mock_token` (secret).

## Badenova setup to replicate (read from badenova SB1, 16582233)

- Contract schema, group "Tarifwechsel": booleans `proaktiver_tarifwechsel`,
  `reaktiver_tarifwechsel`, `preventiver_tarifwechsel`.
- Targets: contact target "Kunden mit proaktivem Tarifwechsel-Angebot"
  (`contracts.proaktiver_tarifwechsel` TRUE) and contract target "Verträge mit Proaktiver
  Tarifwechsel Möglichkeit" (`proaktiver_tarifwechsel` TRUE); campaign
  "Proaktiver Tarifwechsel" on the contract target.
- Overview (stage 0): group visible for the contact target with a `teaser_v2`
  ("Ihr persönliches Tarifangebot"), an `entity_list` filtered by the contract target linking
  to the contract detail page, and a `product_recommendations` block.
- Contract detail page: `product_recommendations` block, `mode: external`,
  `schema: contract`, visible for the contract target, journey CTA, dismissable.
