# n8n-nodes-crawldart

An n8n community node that returns Indian B2B supplier rows from IndiaMART, TradeIndia or ExportersIndia.

crawldart builds and maintains the three Apify actors this node calls: `crawldart/indiamart-scraper`, `crawldart/tradeindia-scraper` and `crawldart/exportersindia-scraper`. Each run happens on your own Apify account, and Apify bills that account. The actors read public, logged-out pages only.

## Install

In n8n, open **Settings > Community Nodes > Install** and enter `n8n-nodes-crawldart`.

For a self-hosted n8n installed with npm, you can also run this in your n8n folder (usually `~/.n8n/nodes`) and restart n8n:

```
npm install n8n-nodes-crawldart
```

The node has no runtime dependencies.

## Credential

Create a **Crawldart Apify API** credential:

1. Copy your API token from https://console.apify.com/account/integrations
2. Paste it into **Apify API Token**. The token is stored as a password field and sent as a Bearer header.
3. Save. n8n tests the token with `GET https://api.apify.com/v2/users/me`.

## Fields

| Field | Required | What it does |
| --- | --- | --- |
| Source | yes | IndiaMART, TradeIndia or ExportersIndia. |
| Search Query | yes | A product keyword such as `led bulb`, or a URL from the chosen site: a category page, a city category page, or (TradeIndia and ExportersIndia) a supplier profile. |
| City | no | An Indian city such as `Mumbai`. Leave empty for all of India. |
| Max Results | no | Default 20, minimum 1. Up to 200 for IndiaMART, up to 5000 for TradeIndia and ExportersIndia. |
| Options > Max Cost Per Run (USD) | no | Sent to Apify as `maxTotalChargeUsd`. The run stops at this cost and keeps the rows it already found. Not added, or 0, means no cap. The smallest cap is $0.00155 for IndiaMART, $0.00365 for TradeIndia and $0.00364 for ExportersIndia. |

The node sends only the input keys each actor accepts and leaves out empty optional fields. TradeIndia buy leads and proxy settings are not exposed.

## Price

Prices are pay per result, charged by Apify to your account. Error rows, duplicates and the run summary are free.

| Source | Per 1,000 rows | Start fee per run |
| --- | --- | --- |
| IndiaMART | $1.50 | $0.00005 |
| TradeIndia | $3.60 | $0.00005 |
| ExportersIndia | $3.59 | $0.00005 |

## Example

Source **IndiaMART**, Search Query `led bulb`, Max Results `20`. One output item per supplier, for example:

```json
{
  "id": "2853975686230",
  "source": "indiamart",
  "source_url": "https://www.indiamart.com/proddetail/20w-dome-bulb-cy-t-80-ready-with-box-2853975686230.html",
  "scraped_at": "2026-12-04T10:31:39.519Z",
  "input_query": "led bulb",
  "company": "Bhagwati Lighting Industries",
  "product": "20W Dome Bulb CY T-80 Ready With Box",
  "price": 71.7,
  "currency": "INR",
  "price_unit": "Piece",
  "city": "New Delhi",
  "gst_verified": true,
  "member_since": "11 yrs",
  "member_years": 11,
  "rating": 3.8,
  "rating_count": 2162,
  "error_code": null,
  "error": null
}
```

## Output fields

Every row has `id`, `source`, `source_url`, `scraped_at` (ISO 8601 UTC) and `input_query`, then the fields below, then `error_code` and `error` (both null on a normal row). Missing values are null.

**IndiaMART:** `company`, `product`, `price` (number), `currency` (`INR` when a price is set), `price_unit`, `city`, `gst_verified` (boolean), `member_since` (text such as `8 yrs`), `member_years`, `rating` (5-point scale), `rating_count`.

**TradeIndia:** `company`, `products` (up to 10 matching product names), `city`, `state`, `gst_status`, `member_years`, `listing_url`.

**ExportersIndia:** `company`, `products` (up to 10 matching product names), `city`, `state`, `gst_no`, `year_established`, `business_type` (such as Manufacturer, Exporter, Supplier or Wholesaler), `listing_url`.

### GST fields differ by source

- IndiaMART: `gst_verified` is IndiaMART's own badge on the listing. It is not a GSTIN and not a check against the GST portal.
- TradeIndia: `gst_status` is `listed` when the profile shows a GSTIN and `not_listed` when it shows none. The number itself is not returned.
- ExportersIndia: the only source that returns a GST number, in `gst_no`, when the company profile shows one. It is not checked against the GST portal.

## Errors and empty results

- Zero matches is a valid result: the node returns no items for that input.
- If the run returns only error rows (for example `blocked`, `rate_limited` or `unsupported_input`), the node fails with the actor's error message instead of returning an empty success.
- If a run returns supplier rows plus some error rows, the supplier rows are returned and n8n shows a warning that error rows were left out.
- With **Continue On Fail** turned on, a failed input item becomes one output item with an `error` field, and the next input items still run.
- Several input items run one after another, one Apify run each. Each output item is paired with the input item that produced it.
- The node is marked usable as a tool, so n8n AI agents can call it.

## Limits

- Apify returns results directly only for runs that finish within 300 seconds. A longer run is stopped and the node shows an error. Rows found before the stop are still billed; open the run in Apify Console to get them. For large pulls, set Max Cost Per Run or lower Max Results.
- IndiaMART caps Max Results at 200 per run. A keyword has to match an IndiaMART category; if it does not, the actor tries up to four suggested labels, and a word that is not a category returns 0 rows.
- TradeIndia: very large Max Results values may return fewer rows than asked, because search and numbered pages are not read.
- No phone numbers or email addresses are returned by any source.
- Pages that a site's robots.txt disallows (such as search pages) are skipped.

## Support

support@crawldart.dev, https://crawldart.dev

## License

MIT
